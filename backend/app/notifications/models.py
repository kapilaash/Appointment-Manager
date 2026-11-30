from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.schema import conv

from app.db.base import CURRENT_ORGANIZATION, Base, UUIDPrimaryKeyMixin


class Notification(Base, UUIDPrimaryKeyMixin):
    """One entry in a staff member's in-app notification bell (the reliable record; push is the alert)."""

    __tablename__ = "notifications"
    # The organisation the alert concerns; empty for platform-owner alerts.
    organization_id: Mapped[UUID | None] = mapped_column(
        Uuid,
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
        server_default=CURRENT_ORGANIZATION,
    )
    user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # The outbox event that produced it, so worker retries never create duplicates.
    event_key: Mapped[str] = mapped_column(String(36), nullable=False)
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    body: Mapped[str] = mapped_column(String(500), nullable=False)
    link: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=text("now()")
    )
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (
        Index("uq_notifications_user_event", "user_id", "event_key", unique=True),
        Index("ix_notifications_user_unread", "user_id", "read_at", "created_at"),
    )


class PushSubscription(Base, UUIDPrimaryKeyMixin):
    """A browser or installed app that agreed to receive Web Push notifications."""

    __tablename__ = "push_subscriptions"
    # A staff member's device, or a client's device following one booking.
    user_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    appointment_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("appointments.id", ondelete="CASCADE"), nullable=True, index=True
    )
    endpoint: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    p256dh: Mapped[str] = mapped_column(String(200), nullable=False)
    auth: Mapped[str] = mapped_column(String(100), nullable=False)
    device_label: Mapped[str | None] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=text("now()")
    )
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    failure_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    __table_args__ = (
        CheckConstraint(
            "num_nonnulls(user_id, appointment_id) = 1",
            name=conv("ck_push_subscriptions_owner"),
        ),
    )
