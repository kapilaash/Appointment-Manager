"""Organisations (tenants), memberships, plans, seat requests and the platform audit log.

None of these tables are row-level-security scoped: they are how a request finds out which
organisation it belongs to. See docs/multi-organisation-design.md.
"""

import enum
from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, deferred, mapped_column, relationship
from sqlalchemy.schema import conv

from app.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class OrganizationStatus(str, enum.Enum):
    PENDING = "pending"  # registered, waiting for the platform owner
    ACTIVE = "active"
    SUSPENDED = "suspended"  # cannot sign in, booking page closed, data kept
    DECLINED = "declined"  # registration refused


class MemberRole(str, enum.Enum):
    ADMIN = "admin"
    COACH = "coach"


# Web names that would clash with app pages or confuse people.
RESERVED_SLUGS = frozenset(
    {
        "admin", "api", "app", "appointments", "availability", "billing", "book", "book-demo",
        "booking-status", "calendar", "coaches", "dashboard", "docs", "forgot-password", "health",
        "help", "infinity", "instructors", "meeting-scheduler", "timeokay", "time-okay", "login", "logout", "my-requests", "owner", "platform",
        "privacy", "profile", "register", "requests", "reset-password", "settings", "signin", "signup",
        "terms", "fields", "pricing", "about", "contact", "features",
        "static", "students", "support", "team", "www",
    }
)  # fmt: skip
SLUG_PATTERN = r"^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$"


class Plan(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """A subscription plan; prices and limits are edited by the platform owner."""

    __tablename__ = "plans"
    code: Mapped[str] = mapped_column(String(30), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    # Smallest currency unit (paise for INR). 0 = free.
    price_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    billing_interval: Mapped[str] = mapped_column(String(10), nullable=False, default="month")
    max_admins: Mapped[int] = mapped_column(Integer, nullable=False)
    max_coaches: Mapped[int] = mapped_column(Integer, nullable=False)
    is_public: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # The matching Razorpay plan, created by the owner in the Razorpay dashboard.
    razorpay_plan_id: Mapped[str | None] = mapped_column(String(64))
    __table_args__ = (
        CheckConstraint("price_minor >= 0", name=conv("ck_plans_price")),
        CheckConstraint("max_admins >= 1 and max_coaches >= 0", name=conv("ck_plans_limits")),
        CheckConstraint("billing_interval in ('month', 'year')", name=conv("ck_plans_interval")),
    )


class Organization(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "organizations"
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    slug: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=OrganizationStatus.PENDING.value
    )
    country_code: Mapped[str | None] = mapped_column(String(2))
    timezone: Mapped[str] = mapped_column(String(80), nullable=False, default="UTC")
    contact_phone: Mapped[str | None] = mapped_column(String(40))
    # Prefix of this organisation's booking references, e.g. TCA-4F7K2M.
    reference_prefix: Mapped[str] = mapped_column(String(4), nullable=False, default="BK")
    plan_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("plans.id"), nullable=False)
    # Seats granted by the platform owner on top of the plan.
    extra_admins: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    extra_coaches: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_by: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    reviewed_by: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    review_note: Mapped[str | None] = mapped_column(String(1000))
    # Billing (Razorpay); the plan above is what the organisation is entitled to now.
    subscription_status: Mapped[str | None] = mapped_column(String(24))
    razorpay_subscription_id: Mapped[str | None] = mapped_column(String(64), unique=True)
    current_period_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The organisation's own words for its staff and its clients (e.g. Teacher / Pupil),
    # used across screens, booking pages and messages.
    staff_term: Mapped[str] = mapped_column(String(40), nullable=False, default="Coach")
    staff_term_plural: Mapped[str] = mapped_column(String(40), nullable=False, default="Coaches")
    client_term: Mapped[str] = mapped_column(String(40), nullable=False, default="Student")
    client_term_plural: Mapped[str] = mapped_column(String(40), nullable=False, default="Students")
    session_term: Mapped[str] = mapped_column(String(40), nullable=False, default="Appointment")
    session_term_plural: Mapped[str] = mapped_column(
        String(40), nullable=False, default="Appointments"
    )
    # Branding on the public booking pages: a colour (#RRGGBB) and a small logo image.
    brand_color: Mapped[str | None] = mapped_column(String(7))
    # Loaded only when the logo itself is requested (it can be up to 256 KB).
    logo: Mapped[bytes | None] = deferred(mapped_column(LargeBinary))
    logo_type: Mapped[str | None] = mapped_column(String(20))
    logo_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Which version of the terms the registering admin accepted, and when.
    terms_version: Mapped[str | None] = mapped_column(String(20))
    terms_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    plan: Mapped[Plan] = relationship(lazy="joined")

    @property
    def branding(self) -> dict[str, str | None]:
        """What the public booking pages need: colour and a cache-safe logo address."""
        logo_url = None
        if self.logo_updated_at:
            version = int(self.logo_updated_at.timestamp())
            logo_url = f"/api/v1/public/organizations/{self.slug}/logo?v={version}"
        return {"brand_color": self.brand_color, "logo_url": logo_url}

    @property
    def terms(self) -> dict[str, str]:
        return {
            "staff": self.staff_term or "Coach",
            "staff_plural": self.staff_term_plural or "Coaches",
            "client": self.client_term or "Student",
            "client_plural": self.client_term_plural or "Students",
            "session": self.session_term or "Appointment",
            "session_plural": self.session_term_plural or "Appointments",
        }

    __table_args__ = (
        CheckConstraint(
            "status in ('pending', 'active', 'suspended', 'declined')",
            name=conv("ck_organizations_status"),
        ),
        CheckConstraint(SLUG_PATTERN.join(["slug ~ '", "'"]), name=conv("ck_organizations_slug")),
        CheckConstraint(
            "extra_admins >= 0 and extra_coaches >= 0", name=conv("ck_organizations_extra_seats")
        ),
        Index("ix_organizations_status_created", "status", "created_at"),
    )

    @property
    def admin_limit(self) -> int:
        return self.plan.max_admins + self.extra_admins

    @property
    def coach_limit(self) -> int:
        return self.plan.max_coaches + self.extra_coaches


class Membership(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """A person's role in one organisation. People can belong to several organisations."""

    __tablename__ = "memberships"
    user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    organization_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role: Mapped[str] = mapped_column(String(10), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    organization: Mapped[Organization] = relationship(lazy="joined")
    __table_args__ = (
        UniqueConstraint("user_id", "organization_id", name="uq_memberships_user_organization"),
        CheckConstraint("role in ('admin', 'coach')", name=conv("ck_memberships_role")),
    )


class SeatRequest(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """An organisation asking the platform owner for more admin or coach seats."""

    __tablename__ = "seat_requests"
    organization_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    requested_by: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    extra_admins: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    extra_coaches: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    note: Mapped[str | None] = mapped_column(String(1000))
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="pending")
    reviewed_by: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    review_note: Mapped[str | None] = mapped_column(String(1000))
    organization: Mapped[Organization] = relationship(lazy="joined")
    __table_args__ = (
        CheckConstraint(
            "status in ('pending', 'approved', 'declined', 'withdrawn')",
            name=conv("ck_seat_requests_status"),
        ),
        CheckConstraint(
            "extra_admins >= 0 and extra_coaches >= 0 and extra_admins + extra_coaches > 0",
            name=conv("ck_seat_requests_amount"),
        ),
        Index(
            "uq_seat_requests_one_pending",
            "organization_id",
            unique=True,
            postgresql_where=text("status = 'pending'"),
        ),
    )


class PlatformAuditEvent(Base, UUIDPrimaryKeyMixin):
    """Every platform-owner action and billing change, for accountability."""

    __tablename__ = "platform_audit_events"
    actor_id: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("users.id", ondelete="SET NULL"))
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    organization_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="SET NULL"), index=True
    )
    detail: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=text("now()"), index=True
    )


class BillingEvent(Base, UUIDPrimaryKeyMixin):
    """Razorpay webhook events, stored once each so retries are never applied twice."""

    __tablename__ = "billing_events"
    provider: Mapped[str] = mapped_column(String(20), nullable=False, default="razorpay")
    event_id: Mapped[str] = mapped_column(String(100), nullable=False)
    event_type: Mapped[str] = mapped_column(String(60), nullable=False)
    organization_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="SET NULL"), index=True
    )
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=text("now()")
    )
    note: Mapped[str | None] = mapped_column(Text)
    __table_args__ = (
        UniqueConstraint("provider", "event_id", name="uq_billing_events_provider_event"),
    )
