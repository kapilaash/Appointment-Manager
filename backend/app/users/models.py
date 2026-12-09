import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.schema import conv

from app.db.base import Base, OrganizationScopedMixin, TimestampMixin, UUIDPrimaryKeyMixin


class UserRole(str, enum.Enum):
    """A person's role in the active organisation (membership roles admin/coach)."""

    ADMIN = "admin"
    INSTRUCTOR = "instructor"

    @classmethod
    def from_membership(cls, role: str) -> "UserRole":
        return cls.ADMIN if role == "admin" else cls.INSTRUCTOR


class User(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "users"

    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    # Empty for people who only sign in with Google.
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Google's stable account id ("sub"), set when the person links Google sign-in.
    google_sub: Mapped[str | None] = mapped_column(String(255), unique=True)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The separate account that runs Infinity Scheduler itself (approves organisations).
    is_platform_owner: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    full_name: Mapped[str] = mapped_column(String(150), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Appearance theme saved to the account so it follows the user across devices (null = default).
    theme_preference: Mapped[str | None] = mapped_column(String(16))
    # Two-step sign-in: the authenticator secret is encrypted at rest (see app/auth/mfa.py);
    # recovery codes are stored only as keyed hashes and removed once used.
    mfa_secret_encrypted: Mapped[str | None] = mapped_column(Text)
    mfa_enabled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    mfa_recovery_code_hashes: Mapped[list[str] | None] = mapped_column(JSONB)
    password_changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Which notification types this person wants (missing keys mean "on"); see app/notifications.
    notification_prefs: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    # Role and organisation of the *current request*, from the active membership (not stored).
    # app.auth.dependencies sets them; None means no active organisation.
    @property
    def role(self) -> "UserRole | None":
        return self.__dict__.get("_active_role")

    @role.setter
    def role(self, value: "UserRole | None") -> None:
        self.__dict__["_active_role"] = value

    @property
    def organization_id(self) -> uuid.UUID | None:
        return self.__dict__.get("_active_organization_id")

    @organization_id.setter
    def organization_id(self, value: uuid.UUID | None) -> None:
        self.__dict__["_active_organization_id"] = value

    @property
    def mfa_enabled(self) -> bool:
        return self.mfa_enabled_at is not None and self.mfa_secret_encrypted is not None

    __table_args__ = (
        CheckConstraint(
            "theme_preference IS NULL OR theme_preference IN ('light', 'classic', 'dark', 'system')",
            name=conv("ck_users_theme_preference"),
        ),
    )

    instructor_profile: Mapped["Instructor"] = relationship(
        "Instructor", back_populates="user", uselist=False, cascade="all, delete-orphan"
    )


class Instructor(OrganizationScopedMixin, Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """A coach's profile in one organisation (a person coaching in two has two profiles)."""

    __tablename__ = "instructors"
    __table_args__ = (
        UniqueConstraint("organization_id", "user_id", name="uq_instructors_organization_user"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    display_name: Mapped[str] = mapped_column(String(150), nullable=False)
    timezone: Mapped[str] = mapped_column(String(50), default="Asia/Kolkata", nullable=False)
    country_code: Mapped[str | None] = mapped_column(String(2))
    meeting_url: Mapped[str | None] = mapped_column(Text)
    is_available_for_booking: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Answers to the organisation's coach fields (skills), keyed by custom field id.
    custom_values: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    user: Mapped["User"] = relationship("User", back_populates="instructor_profile")
