"""Fields each organisation defines for itself: coach skills and client questions.

A chess academy asks for a FIDE rating, a school for a subject and grade. Nothing here is
specific to one kind of organisation. See docs/custom-fields.md.
"""

from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.schema import conv

from app.db.base import Base, OrganizationScopedMixin, TimestampMixin, UUIDPrimaryKeyMixin

FIELD_TYPES = ("text", "long_text", "number", "date", "boolean", "choice", "multi_choice")
# How a client's answer is compared with a coach's value.
MATCH_RULES = ("none", "range", "at_most", "at_least", "includes", "overlaps")
NUMBER_RULES = ("range", "at_most", "at_least")
CHOICE_RULES = ("includes", "overlaps")
MAX_FIELDS = 30


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} in ({', '.join(repr(value) for value in values)})"


class CustomField(OrganizationScopedMixin, Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "custom_fields"
    # Stable machine name (from the first label); never changes, so exports stay consistent.
    key: Mapped[str] = mapped_column(String(40), nullable=False)
    label: Mapped[str] = mapped_column(String(80), nullable=False)
    help_text: Mapped[str | None] = mapped_column(String(300))
    # Fixed once created: changing the type would make existing answers meaningless.
    field_type: Mapped[str] = mapped_column(String(20), nullable=False)
    # Choices: [{"id": "c1a2", "label": "Beginner", "archived": false}]. Ids never change, so
    # renaming a choice keeps old answers correct.
    options: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    min_value: Mapped[float | None] = mapped_column(Float)
    max_value: Mapped[float | None] = mapped_column(Float)
    ask_coaches: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    ask_clients: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    coach_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    client_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # False: only admins fill it in for coaches (e.g. the rating range a coach may teach).
    coach_editable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Also asked when a coach accepts their invitation.
    ask_on_signup: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Fixed once created, like the type.
    match_rule: Mapped[str] = mapped_column(String(12), nullable=False, default="none")
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Archived fields keep their answers but are no longer asked or matched.
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (
        UniqueConstraint("organization_id", "key", name="uq_custom_fields_organization_key"),
        CheckConstraint(_in("field_type", FIELD_TYPES), name=conv("ck_custom_fields_type")),
        CheckConstraint(_in("match_rule", MATCH_RULES), name=conv("ck_custom_fields_rule")),
        CheckConstraint(
            "match_rule = 'none' or (ask_coaches and ask_clients)",
            name=conv("ck_custom_fields_match_needs_both"),
        ),
        CheckConstraint(
            f"not ({_in('match_rule', NUMBER_RULES)}) or field_type = 'number'",
            name=conv("ck_custom_fields_number_rule"),
        ),
        CheckConstraint(
            f"not ({_in('match_rule', CHOICE_RULES)}) or field_type in ('choice', 'multi_choice')",
            name=conv("ck_custom_fields_choice_rule"),
        ),
        CheckConstraint("ask_coaches or ask_clients", name=conv("ck_custom_fields_audience")),
    )
