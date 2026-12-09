"""Fields & matching: admins define fields; coaches fill in skills; booking pages filter coaches."""

import secrets
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user, require_admin
from app.custom_fields import logic, service
from app.custom_fields.models import FIELD_TYPES, MATCH_RULES, MAX_FIELDS, CustomField
from app.custom_fields.templates import TEMPLATES, template_fields
from app.db.session import get_db_session
from app.organizations.access import coach_is_active_here
from app.organizations.models import Organization
from app.organizations.public import public_organization
from app.scheduling.routes import _enforce_public_rate_limit
from app.users.models import Instructor, User, UserRole

router = APIRouter(prefix="/api/v1", tags=["Fields & matching"])
Db = Depends(get_db_session)
Admin = Depends(require_admin)
Member = Depends(get_current_user)

NUMBER_TYPES = ("number",)
CHOICE_TYPES = ("choice", "multi_choice")


class OptionIn(BaseModel):
    id: str | None = Field(default=None, max_length=12)
    label: str = Field(min_length=1, max_length=80)
    archived: bool = False


class FieldChanges(BaseModel):
    """Everything an admin may change after creating a field (not its type or match rule)."""

    model_config = ConfigDict(extra="forbid")
    label: str | None = Field(default=None, min_length=1, max_length=80)
    help_text: str | None = Field(default=None, max_length=300)
    options: list[OptionIn] | None = Field(default=None, max_length=logic.MAX_CHOICES)
    min_value: float | None = None
    max_value: float | None = None
    ask_coaches: bool | None = None
    ask_clients: bool | None = None
    coach_required: bool | None = None
    client_required: bool | None = None
    coach_editable: bool | None = None
    ask_on_signup: bool | None = None


class FieldIn(FieldChanges):
    label: str = Field(min_length=1, max_length=80)
    field_type: str
    match_rule: str = "none"


class OrderIn(BaseModel):
    ids: list[UUID] = Field(max_length=200)


class AnswersIn(BaseModel):
    answers: dict[str, Any] = Field(default_factory=dict, max_length=60)


class ValuesIn(BaseModel):
    values: dict[str, Any] = Field(default_factory=dict, max_length=60)


def field_out(
    field: CustomField, filled: int | None = None, *, in_use: bool | None = None
) -> dict[str, Any]:
    return {
        "id": str(field.id),
        "key": field.key,
        "label": field.label,
        "help_text": field.help_text,
        "field_type": field.field_type,
        "options": field.options,
        "min_value": field.min_value,
        "max_value": field.max_value,
        "ask_coaches": field.ask_coaches,
        "ask_clients": field.ask_clients,
        "coach_required": field.coach_required,
        "client_required": field.client_required,
        "coach_editable": field.coach_editable,
        "ask_on_signup": field.ask_on_signup,
        "match_rule": field.match_rule,
        "position": field.position,
        "archived": field.archived_at is not None,
        **({"coaches_filled": filled} if filled is not None else {}),
        # Answered by a coach or on a booking: can be archived but not deleted.
        **({"in_use": in_use} if in_use is not None else {}),
    }


def _clean_options(field_type: str, given: list[OptionIn], current: list[dict]) -> list[dict]:
    """New options get permanent ids; options left out are archived, never deleted."""
    if field_type not in CHOICE_TYPES:
        return []
    known = {option["id"]: option for option in current}
    result: list[dict] = []
    seen_labels: set[str] = set()
    for option in given:
        label = option.label.strip()
        if not label:
            raise HTTPException(422, "Options need a name")
        if not option.archived:
            if label.lower() in seen_labels:
                raise HTTPException(422, f"“{label}” is listed twice")
            seen_labels.add(label.lower())
        if option.id and option.id in known:
            option_id = option.id
        elif option.id:
            raise HTTPException(422, "An option no longer exists. Refresh the page.")
        else:
            option_id = secrets.token_hex(3)
        result.append({"id": option_id, "label": label, "archived": option.archived})
    given_ids = {item["id"] for item in result}
    result += [{**option, "archived": True} for option in current if option["id"] not in given_ids]
    if not any(not option["archived"] for option in result):
        raise HTTPException(422, "Add at least one option")
    return result


def _apply(field: CustomField, changes: dict[str, Any]) -> None:
    """Apply changes and keep the field's settings consistent with each other."""
    if "label" in changes:
        changes["label"] = changes["label"].strip()
        if not changes["label"]:
            raise HTTPException(422, "Give the field a name")
    if "help_text" in changes:
        changes["help_text"] = (changes["help_text"] or "").strip() or None
    if "options" in changes:
        changes["options"] = _clean_options(
            field.field_type,
            [OptionIn(**option) for option in changes["options"] or []],
            field.options or [],
        )
    for name, value in changes.items():
        setattr(field, name, value)
    if field.field_type not in NUMBER_TYPES:
        field.min_value = field.max_value = None
    if (
        field.min_value is not None
        and field.max_value is not None
        and field.min_value > field.max_value
    ):
        raise HTTPException(422, "The lowest value must not be more than the highest")
    if field.field_type in CHOICE_TYPES and not field.options:
        raise HTTPException(422, "Add at least one option")
    if field.match_rule != "none":
        # Matching compares a client's answer with a coach's value, so both are asked.
        field.ask_coaches = field.ask_clients = True
    if not (field.ask_coaches or field.ask_clients):
        raise HTTPException(422, "Choose who answers this: coaches, clients or both")
    field.coach_required = bool(field.coach_required and field.ask_coaches)
    field.client_required = bool(field.client_required and field.ask_clients)
    field.coach_editable = bool(field.coach_editable and field.ask_coaches)
    field.ask_on_signup = bool(field.ask_on_signup and field.ask_coaches and field.coach_editable)


def _check_type_and_rule(field_type: str, match_rule: str) -> None:
    if field_type not in FIELD_TYPES:
        raise HTTPException(422, "Unknown field type")
    if match_rule not in MATCH_RULES:
        raise HTTPException(422, "Unknown matching rule")
    if match_rule in ("range", "at_most", "at_least") and field_type != "number":
        raise HTTPException(422, "Ranges and limits need a number field")
    if match_rule in ("includes", "overlaps") and field_type not in CHOICE_TYPES:
        raise HTTPException(422, "This matching rule needs a list of options")


async def _unique_key(db: AsyncSession, label: str) -> str:
    base = logic.slug_key(label)
    taken = set((await db.scalars(select(CustomField.key))).all())
    key, number = base, 2
    while key in taken:
        suffix = f"_{number}"
        key, number = base[: 40 - len(suffix)] + suffix, number + 1
    return key


async def _field(db: AsyncSession, field_id: UUID) -> CustomField:
    field = await db.scalar(select(CustomField).where(CustomField.id == field_id).with_for_update())
    if field is None:
        raise HTTPException(404, "Field not found")
    return field


async def _filled_counts(db: AsyncSession) -> dict[str, int]:
    counts: dict[str, int] = {}
    for values in (await db.scalars(select(Instructor.custom_values))).all():
        for field_id in values or {}:
            counts[field_id] = counts.get(field_id, 0) + 1
    return counts


async def _next_position(db: AsyncSession) -> int:
    fields = await service.load_fields(db, include_archived=True)
    return max((field.position for field in fields), default=0) + 1


async def _check_room(db: AsyncSession, adding: int = 1) -> None:
    if len(await service.load_fields(db)) + adding > MAX_FIELDS:
        raise HTTPException(
            409, f"Up to {MAX_FIELDS} fields are allowed. Archive one you no longer need."
        )


# --- Admin: the field builder


async def _booked_field_ids(db: AsyncSession) -> set[str]:
    """Fields that appear in at least one booking's saved answers."""
    rows = await db.scalars(
        text(
            "select distinct answer ->> 'field_id' "
            "from appointments, jsonb_array_elements(appointments.custom_answers) as answer"
        )
    )
    return {value for value in rows.all() if value}


async def _admin_fields(db: AsyncSession, *, include_archived: bool) -> list[dict]:
    fields = await service.load_fields(db, include_archived=include_archived)
    filled = await _filled_counts(db)
    booked = await _booked_field_ids(db)
    return [
        field_out(
            field,
            filled.get(str(field.id), 0),
            in_use=bool(filled.get(str(field.id))) or str(field.id) in booked,
        )
        for field in fields
    ]


@router.get("/custom-fields")
async def list_fields(
    include_archived: bool = False, user: User = Member, db: AsyncSession = Db
) -> list[dict]:
    if user.role != UserRole.ADMIN:
        fields = await service.load_fields(db)
        return [field_out(field) for field in service.coach_fields(fields)]
    return await _admin_fields(db, include_archived=include_archived)


@router.post("/custom-fields", status_code=201)
async def create_field(data: FieldIn, _: User = Admin, db: AsyncSession = Db) -> dict:
    _check_type_and_rule(data.field_type, data.match_rule)
    await _check_room(db)
    field = CustomField(
        key=await _unique_key(db, data.label),
        field_type=data.field_type,
        match_rule=data.match_rule,
        options=[],
        position=await _next_position(db),
        ask_coaches=False,
        ask_clients=False,
        coach_required=False,
        client_required=False,
        coach_editable=False,
        ask_on_signup=False,
    )
    changes = data.model_dump(exclude={"field_type", "match_rule"}, exclude_unset=True)
    changes["label"] = data.label
    _apply(field, changes)
    db.add(field)
    await db.commit()
    return field_out(field, 0, in_use=False)


@router.patch("/custom-fields/{field_id}")
async def update_field(
    field_id: UUID, data: FieldChanges, _: User = Admin, db: AsyncSession = Db
) -> dict:
    field = await _field(db, field_id)
    _apply(field, data.model_dump(exclude_unset=True))
    await db.commit()
    return field_out(field, (await _filled_counts(db)).get(str(field.id), 0))


@router.post("/custom-fields/{field_id}/archive")
async def archive_field(field_id: UUID, _: User = Admin, db: AsyncSession = Db) -> dict:
    field = await _field(db, field_id)
    field.archived_at = field.archived_at or datetime.now(UTC)
    await db.commit()
    return field_out(field)


@router.post("/custom-fields/{field_id}/restore")
async def restore_field(field_id: UUID, _: User = Admin, db: AsyncSession = Db) -> dict:
    field = await _field(db, field_id)
    if field.archived_at is not None:
        await _check_room(db)
        field.archived_at = None
        field.position = await _next_position(db)
    await db.commit()
    return field_out(field)


@router.delete("/custom-fields/{field_id}", status_code=204)
async def delete_field(field_id: UUID, _: User = Admin, db: AsyncSession = Db) -> None:
    """Remove a field nobody has answered (e.g. a mistake). Answered fields are archived."""
    field = await _field(db, field_id)
    if (await _filled_counts(db)).get(str(field.id)) or str(field.id) in await _booked_field_ids(
        db
    ):
        raise HTTPException(
            409,
            "People have already answered this field. Archive it instead, so their answers stay "
            "readable.",
        )
    await db.delete(field)
    await db.commit()


@router.put("/custom-fields/order")
async def reorder_fields(data: OrderIn, _: User = Admin, db: AsyncSession = Db) -> list[dict]:
    fields = {field.id: field for field in await service.load_fields(db, include_archived=True)}
    for position, field_id in enumerate(data.ids, 1):
        if field_id in fields:
            fields[field_id].position = position
    await db.commit()
    return [field_out(field) for field in await service.load_fields(db)]


@router.get("/custom-fields/templates")
async def list_templates(_: User = Admin) -> list[dict]:
    return [
        {
            "code": code,
            "name": template["name"],
            "description": template["description"],
            "fields": [field["label"] for field in template["fields"]],
        }
        for code, template in TEMPLATES.items()
    ]


@router.post("/custom-fields/templates/{code}")
async def apply_template(code: str, _: User = Admin, db: AsyncSession = Db) -> dict:
    """Add the template's fields; ones the organisation archived earlier are brought back."""
    if code not in TEMPLATES:
        raise HTTPException(404, "Template not found")
    existing = {field.key: field for field in await service.load_fields(db, include_archived=True)}
    definitions = template_fields(code)
    new = [field for field in definitions if field["key"] not in existing]
    archived = [
        existing[field["key"]]
        for field in definitions
        if field["key"] in existing and existing[field["key"]].archived_at is not None
    ]
    await _check_room(db, len(new) + len(archived))
    position = await _next_position(db)
    for offset, definition in enumerate(new):
        db.add(CustomField(**definition, position=position + offset))
    for offset, field in enumerate(archived, len(new)):
        field.archived_at = None
        field.position = position + offset
    await db.commit()
    return {
        "added": len(new),
        "restored": len(archived),
        "fields": await _admin_fields(db, include_archived=True),
    }


# --- Coach skills


async def _coach(db: AsyncSession, user: User, instructor_id: UUID) -> Instructor:
    coach = await db.scalar(select(Instructor).where(Instructor.id == instructor_id))
    if coach is None:
        raise HTTPException(404, "Coach not found")
    if user.role != UserRole.ADMIN and coach.user_id != user.id:
        raise HTTPException(403, "You can only see your own skills")
    return coach


def _skills_out(fields: list[CustomField], coach: Instructor, user: User) -> dict:
    asked = service.coach_fields(fields)
    values = coach.custom_values or {}
    admin = user.role == UserRole.ADMIN
    return {
        "coach_id": str(coach.id),
        "fields": [field_out(field) for field in asked],
        "values": {
            key: value for key, value in values.items() if key in {str(f.id) for f in asked}
        },
        "display": {
            str(field.id): logic.display(field, values[str(field.id)])
            for field in asked
            if str(field.id) in values
        },
        "editable": [str(field.id) for field in asked if admin or field.coach_editable],
    }


@router.get("/instructors/{instructor_id}/custom-values")
async def get_skills(instructor_id: UUID, user: User = Member, db: AsyncSession = Db) -> dict:
    coach = await _coach(db, user, instructor_id)
    return _skills_out(await service.load_fields(db), coach, user)


@router.put("/instructors/{instructor_id}/custom-values")
async def save_skills(
    instructor_id: UUID, data: ValuesIn, user: User = Member, db: AsyncSession = Db
) -> dict:
    coach = await _coach(db, user, instructor_id)
    fields = await service.load_fields(db)
    asked = service.coach_fields(fields)
    editable = asked if user.role == UserRole.ADMIN else [f for f in asked if f.coach_editable]
    editable_ids = {str(field.id) for field in editable}
    stored = coach.custom_values or {}
    # Values the editor may not change (admin-only fields, archived fields) stay as they are.
    keep = {key: value for key, value in stored.items() if key not in editable_ids}
    given = {key: value for key, value in data.values.items() if key in editable_ids}
    if set(data.values) - editable_ids - set(stored):
        raise HTTPException(422, "Some values are for fields you can't change. Refresh the page.")
    try:
        coach.custom_values = logic.clean_answers(
            editable, given, coach=True, enforce_required=True, keep=keep
        )
    except logic.AnswerError as exc:
        raise HTTPException(422, str(exc)) from exc
    await db.commit()
    return _skills_out(fields, coach, user)


# --- Matching coaches to a client's answers


async def _bookable_coaches(db: AsyncSession) -> list[Instructor]:
    return list(
        (
            await db.scalars(
                select(Instructor)
                .join(User, User.id == Instructor.user_id)
                .where(Instructor.is_available_for_booking.is_(True), coach_is_active_here())
                .order_by(Instructor.display_name)
            )
        ).all()
    )


@router.post("/instructors/matching")
async def match_coaches(data: AnswersIn, _: User = Admin, db: AsyncSession = Db) -> dict:
    """Every bookable coach, with whether they suit the client and why not."""
    fields = await service.load_fields(db)
    answers = service.clean_client_answers(fields, data.answers, enforce_required=False)
    matching = service.matching_fields(fields)
    coaches = []
    for coach in await _bookable_coaches(db):
        values = coach.custom_values or {}
        problems = logic.mismatches(matching, values, answers)
        coaches.append(
            {
                "id": str(coach.id),
                "display_name": coach.display_name,
                "timezone": coach.timezone,
                "matches": not problems,
                "mismatches": [problem.as_dict() for problem in problems],
                "unfilled": logic.unfilled(matching, values),
            }
        )
    return {"has_matching_fields": bool(matching), "coaches": coaches}


@router.get("/public/booking-form")
async def public_booking_form(
    request: Request,
    _org: Organization = Depends(public_organization),
    db: AsyncSession = Db,
) -> dict:
    await _enforce_public_rate_limit(request, scope="form", limit=120, window_seconds=60)
    fields = service.client_fields(await service.load_fields(db))
    return {
        "fields": [
            service.public_field_out(field, required=field.client_required) for field in fields
        ]
    }


@router.post("/public/instructors/matching")
async def public_match_coaches(
    data: AnswersIn,
    request: Request,
    _org: Organization = Depends(public_organization),
    db: AsyncSession = Db,
) -> list[dict[str, str]]:
    """Only the coaches who suit the client's answers (names and time zones only)."""
    await _enforce_public_rate_limit(request, scope="matching", limit=120, window_seconds=60)
    fields = await service.load_fields(db)
    answers = service.clean_client_answers(fields, data.answers, enforce_required=False)
    matching = service.matching_fields(fields)
    return [
        {"id": str(coach.id), "display_name": coach.display_name, "timezone": coach.timezone}
        for coach in await _bookable_coaches(db)
        if not logic.mismatches(matching, coach.custom_values or {}, answers)
    ]
