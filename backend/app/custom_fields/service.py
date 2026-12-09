"""Database helpers for custom fields: loading them, and checking a booking's answers."""

from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.custom_fields import logic
from app.custom_fields.models import CustomField
from app.users.models import Instructor, User


async def load_fields(db: AsyncSession, *, include_archived: bool = False) -> list[CustomField]:
    """This organisation's fields in display order (row-level security picks the organisation)."""
    query = select(CustomField).order_by(CustomField.position, CustomField.created_at)
    if not include_archived:
        query = query.where(CustomField.archived_at.is_(None))
    return list((await db.scalars(query)).all())


def client_fields(fields: list[CustomField]) -> list[CustomField]:
    return [field for field in fields if field.ask_clients and field.archived_at is None]


def coach_fields(fields: list[CustomField]) -> list[CustomField]:
    return [field for field in fields if field.ask_coaches and field.archived_at is None]


def matching_fields(fields: list[CustomField]) -> list[CustomField]:
    return [field for field in fields if field.match_rule != "none" and field.archived_at is None]


def clean_client_answers(
    fields: list[CustomField], answers: dict[str, Any], *, enforce_required: bool
) -> dict[str, Any]:
    try:
        return logic.clean_answers(
            client_fields(fields), answers, coach=False, enforce_required=enforce_required
        )
    except logic.AnswerError as exc:
        raise HTTPException(422, str(exc)) from exc


def explain(coach_name: str, problems: list[logic.Mismatch]) -> str:
    details = "; ".join(f"{problem.label}: {problem.reason}" for problem in problems)
    return f"{coach_name} doesn't match these answers ({details})."


async def check_booking(
    db: AsyncSession,
    coach: Instructor,
    answers: dict[str, Any],
    *,
    public: bool,
    override_reason: str | None,
    actor: User | None,
) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    """Validate the client's answers and that the coach suits them.

    Returns the answers to store on the booking and, when an admin booked a coach who
    doesn't match, the recorded override. Clients can never book a coach who doesn't match.
    """
    fields = await load_fields(db)
    clean = clean_client_answers(fields, answers, enforce_required=public)
    problems = logic.mismatches(matching_fields(fields), coach.custom_values or {}, clean)
    override = None
    if problems:
        if public:
            raise HTTPException(
                409, "This coach isn't available for these answers. Choose another."
            )
        if not override_reason:
            raise HTTPException(
                409, explain(coach.display_name, problems) + " Add a reason to book anyway."
            )
        override = {
            "reason": override_reason,
            "by": str(actor.id) if actor else None,
            "by_name": actor.full_name if actor else None,
            "at": datetime.now(UTC).isoformat(),
            "mismatches": [problem.as_dict() for problem in problems],
        }
    return logic.snapshot(client_fields(fields), clean), override


def signup_fields(fields: list[CustomField]) -> list[CustomField]:
    """Skills a coach fills in when accepting an invitation."""
    return [field for field in coach_fields(fields) if field.ask_on_signup and field.coach_editable]


async def clean_signup_values(db: AsyncSession, values: dict[str, Any]) -> dict[str, Any]:
    """Check a new coach's answers (the organisation must already be bound on ``db``)."""
    try:
        return logic.clean_answers(
            signup_fields(await load_fields(db)), values, coach=True, enforce_required=True
        )
    except logic.AnswerError as exc:
        raise HTTPException(422, str(exc)) from exc


def public_field_out(field: CustomField, *, required: bool) -> dict[str, Any]:
    """A question as shown to the person answering it: no internal settings."""
    return {
        "id": str(field.id),
        "label": field.label,
        "help_text": field.help_text,
        "field_type": field.field_type,
        "match_rule": field.match_rule,
        "options": [
            {"id": option["id"], "label": option["label"]}
            for option in field.options
            if not option.get("archived")
        ],
        "min_value": field.min_value,
        "max_value": field.max_value,
        "required": required,
    }
