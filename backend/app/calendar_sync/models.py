"""Google Calendar connections (one per person) and which Google event mirrors which booking."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, String, Text, UniqueConstraint, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDPrimaryKeyMixin


class CalendarConnection(Base, UUIDPrimaryKeyMixin):
    """A person's Google Calendar, connected with their consent. Covers all their organisations."""

    __tablename__ = "calendar_connections"
    user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    provider: Mapped[str] = mapped_column(String(20), nullable=False, default="google")
    account_email: Mapped[str | None] = mapped_column(String(320))
    # Encrypted with a key derived from SECRET_KEY; useless without the server.
    refresh_token_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    calendar_id: Mapped[str] = mapped_column(String(200), nullable=False, default="primary")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=text("now()")
    )
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Shown to the person when Google stops accepting the connection.
    last_error: Mapped[str | None] = mapped_column(String(300))


class CalendarEventLink(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "calendar_event_links"
    appointment_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("appointments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    event_id: Mapped[str] = mapped_column(String(300), nullable=False)
    __table_args__ = (
        UniqueConstraint("appointment_id", "user_id", name="uq_calendar_event_links_booking_user"),
    )
