import secrets
from datetime import date, datetime, time
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    PrimaryKeyConstraint,
    String,
    Text,
    Time,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.schema import conv

from app.core.config import settings
from app.db.base import (
    Base,
    OptionalOrganizationMixin,
    OrganizationScopedMixin,
    TimestampMixin,
    UUIDPrimaryKeyMixin,
)
from app.users.models import Instructor


class AvailabilityRule(OrganizationScopedMixin, Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "availability_rules"
    instructor_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("instructors.id", ondelete="CASCADE"), index=True
    )
    day_of_week: Mapped[int] = mapped_column(Integer, nullable=False)
    start_local_time: Mapped[time] = mapped_column(Time, nullable=False)
    end_local_time: Mapped[time] = mapped_column(Time, nullable=False)
    effective_from: Mapped[date | None] = mapped_column(Date)
    effective_until: Mapped[date | None] = mapped_column(Date)
    __table_args__ = (
        CheckConstraint("day_of_week between 0 and 6", name=conv("ck_availability_weekday")),
        CheckConstraint("start_local_time < end_local_time", name=conv("ck_availability_interval")),
    )


class AvailabilityException(OrganizationScopedMixin, Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "availability_exceptions"
    instructor_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("instructors.id", ondelete="CASCADE"), index=True
    )
    exception_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    start_local_time: Mapped[time | None] = mapped_column(Time)
    end_local_time: Mapped[time | None] = mapped_column(Time)
    exception_type: Mapped[str] = mapped_column(String(30), nullable=False)
    reason: Mapped[str | None] = mapped_column(String(240))
    __table_args__ = (
        CheckConstraint(
            "exception_type in ('unavailable', 'additional_available')",
            name=conv("ck_availability_exception_type"),
        ),
        CheckConstraint(
            "(start_local_time is null) = (end_local_time is null)",
            name=conv("ck_availability_exception_bounds"),
        ),
        CheckConstraint(
            "start_local_time is null or start_local_time < end_local_time",
            name=conv("ck_availability_exception_order"),
        ),
    )


class Student(OrganizationScopedMixin, Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "students"
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    parent_name: Mapped[str | None] = mapped_column(String(160))
    # Clients may have no email address; a phone number (E.164) is then the way to reach them.
    email: Mapped[str | None] = mapped_column(String(320), nullable=True, index=True)
    phone: Mapped[str | None] = mapped_column(String(40))
    whatsapp: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    timezone: Mapped[str] = mapped_column(String(80), nullable=False)
    country_code: Mapped[str | None] = mapped_column(String(2))
    # When the client (or their parent/guardian) agreed to the privacy notice on the public
    # booking page. Bookings made by staff don't set it.
    privacy_consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (
        CheckConstraint("email is not null or phone is not null", name=conv("ck_students_contact")),
    )


# Statuses that occupy a coach's time. A client's booking request holds its slot until an
# admin confirms or declines it, or the hold expires.
BLOCKING_STATUSES = ("confirmed", "requested")
APPOINTMENT_STATUSES = (
    "requested",
    "confirmed",
    "declined",
    "expired",
    "cancelled",
    "completed",
    # The client didn't come (marked by staff after the booking ended).
    "no_show",
)

# No 0/O/1/I, so a reference reads clearly over the phone. 32^6 ≈ 10^9 combinations.
REFERENCE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def new_booking_reference(prefix: str | None = None) -> str:
    code = "".join(secrets.choice(REFERENCE_ALPHABET) for _ in range(6))
    return f"{prefix or settings.BOOKING_REFERENCE_PREFIX}-{code}"


class Appointment(OrganizationScopedMixin, Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "appointments"
    instructor_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("instructors.id"), nullable=False)
    student_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("students.id", ondelete="SET NULL"), nullable=True
    )
    # Public client bookings do not have an authenticated workspace user.
    created_by: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("users.id"), nullable=True)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    occupied_from: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    occupied_until: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="confirmed")
    meeting_url: Mapped[str | None] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    cancellation_reason: Mapped[str | None] = mapped_column(String(1000))
    reschedule_reason: Mapped[str | None] = mapped_column(String(1000))
    decline_reason: Mapped[str | None] = mapped_column(String(1000))
    # Human-friendly code (e.g. TCA-4F7K) a client can quote on the phone. Not a secret.
    reference: Mapped[str] = mapped_column(
        String(12), nullable=False, unique=True, default=new_booking_reference
    )
    # Only for status 'requested': when the held slot is released automatically.
    hold_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    # The client's answers as asked at booking time (label and value kept, so later edits to
    # the questions don't change history).
    custom_answers: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    # Set when an admin booked a coach who doesn't match: who, why, and what didn't match.
    match_override: Mapped[dict | None] = mapped_column(JSONB)
    # Reminder marks already sent for the current time, e.g. [24, 2] (hours before).
    reminders_sent: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    student: Mapped[Student | None] = relationship()
    instructor: Mapped["Instructor"] = relationship()
    __table_args__ = (
        CheckConstraint("starts_at < ends_at", name=conv("ck_appointment_order")),
        CheckConstraint(
            "occupied_from <= starts_at and ends_at <= occupied_until",
            name=conv("ck_appointment_occupied_bounds"),
        ),
        CheckConstraint(
            "status in ('requested', 'confirmed', 'declined', 'expired', 'cancelled', 'completed', "
            "'no_show')",
            name=conv("ck_appointment_status"),
        ),
        CheckConstraint(
            "(status = 'requested') = (hold_expires_at is not null)",
            name=conv("ck_appointment_request_hold"),
        ),
        UniqueConstraint("created_by", "idempotency_key", name="uq_appointments_idempotency_key"),
        Index(
            "uq_appointments_public_idempotency_key",
            "idempotency_key",
            unique=True,
            postgresql_where=text("created_by IS NULL"),
        ),
        Index("ix_appointments_instructor_starts", "instructor_id", "starts_at"),
        Index(
            "ix_appointments_request_hold",
            "hold_expires_at",
            postgresql_where=text("status = 'requested'"),
        ),
    )


class BookingAccessToken(OrganizationScopedMixin, Base, UUIDPrimaryKeyMixin):
    """Hashed secret behind a client's private booking-status link (no account needed)."""

    __tablename__ = "booking_access_tokens"
    appointment_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("appointments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=text("now()")
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class OutboxEvent(OptionalOrganizationMixin, Base, UUIDPrimaryKeyMixin):
    __tablename__ = "outbox_events"
    event_type: Mapped[str] = mapped_column(String(80), nullable=False)
    aggregate_id: Mapped[UUID] = mapped_column(Uuid, nullable=False, index=True)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)
    processing_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="pending", index=True
    )
    attempt_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    processing_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=text("now()")
    )


class ChangeRequest(OrganizationScopedMixin, Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """A coach-submitted change that only takes effect after an administrator approves it."""

    __tablename__ = "change_requests"
    instructor_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("instructors.id", ondelete="CASCADE"), nullable=False, index=True
    )
    requested_by: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    request_type: Mapped[str] = mapped_column(String(40), nullable=False)
    # The proposed change plus a "before" snapshot taken when the request was submitted.
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)
    appointment_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("appointments.id", ondelete="SET NULL")
    )
    exception_id: Mapped[UUID | None] = mapped_column(Uuid)
    coach_note: Mapped[str | None] = mapped_column(String(1000))
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    reviewed_by: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    review_note: Mapped[str | None] = mapped_column(String(1000))
    __table_args__ = (
        CheckConstraint(
            "request_type in ('weekly_availability', 'exception_add', 'exception_remove', "
            "'timezone_change', 'appointment_cancel', 'appointment_reschedule')",
            name=conv("ck_change_requests_type"),
        ),
        CheckConstraint(
            "status in ('pending', 'approved', 'rejected', 'withdrawn', 'superseded')",
            name=conv("ck_change_requests_status"),
        ),
        Index("ix_change_requests_status_created", "status", "created_at"),
        Index(
            "uq_change_requests_pending_weekly",
            "instructor_id",
            unique=True,
            postgresql_where=text("status = 'pending' AND request_type = 'weekly_availability'"),
        ),
        Index(
            "uq_change_requests_pending_timezone",
            "instructor_id",
            unique=True,
            postgresql_where=text("status = 'pending' AND request_type = 'timezone_change'"),
        ),
        Index(
            "uq_change_requests_pending_appointment",
            "appointment_id",
            unique=True,
            postgresql_where=text("status = 'pending' AND appointment_id IS NOT NULL"),
        ),
        Index(
            "uq_change_requests_pending_exception_remove",
            "exception_id",
            unique=True,
            postgresql_where=text("status = 'pending' AND request_type = 'exception_remove'"),
        ),
    )


class NotificationEvent(OptionalOrganizationMixin, Base, UUIDPrimaryKeyMixin):
    __tablename__ = "notification_events"
    # Exactly one of appointment_id / change_request_id identifies what the message is about.
    appointment_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("appointments.id", ondelete="CASCADE"), nullable=True, index=True
    )
    change_request_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("change_requests.id", ondelete="CASCADE"), nullable=True, index=True
    )
    # Account security notices (password changed, two-step sign-in on/off) concern a user, not a booking.
    user_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    event_type: Mapped[str] = mapped_column(String(60), nullable=False)
    event_key: Mapped[str] = mapped_column(String(36), nullable=False)
    # 'email' recipients are addresses; 'push' recipients are "push:<subscription id>".
    channel: Mapped[str] = mapped_column(
        String(10), nullable=False, default="email", server_default="email"
    )
    recipient: Mapped[str] = mapped_column(String(320), nullable=False)
    delivery_status: Mapped[str] = mapped_column(String(30), nullable=False, default="queued")
    attempt_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(String(500))
    provider_reference: Mapped[str | None] = mapped_column(String(240))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=text("now()")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("now()"),
        onupdate=text("now()"),
    )
    __table_args__ = (
        Index("uq_notification_event_recipient", "event_key", "recipient", unique=True),
        CheckConstraint(
            "num_nonnulls(appointment_id, change_request_id, user_id) = 1",
            name=conv("ck_notification_events_subject"),
        ),
        CheckConstraint(
            "channel in ('email', 'push')", name=conv("ck_notification_events_channel")
        ),
    )


class AcademySetting(OrganizationScopedMixin, Base):
    """One organisation's setting (booking defaults, WhatsApp templates, contact phone)."""

    __tablename__ = "academy_settings"
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    __table_args__ = (PrimaryKeyConstraint("organization_id", "key", name="pk_academy_settings"),)
    value: Mapped[str] = mapped_column(String(500), nullable=False)
