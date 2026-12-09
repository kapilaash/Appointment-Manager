"""Checking answers against an organisation's fields, and matching clients with coaches.

Pure functions (no database), so every rule is easy to test.

Value shapes (keyed by field id in ``Instructor.custom_values`` and in client answers):

- text / long_text: a string; number: a number; date: "YYYY-MM-DD"; boolean: true/false
- choice: an option id; multi_choice: a list of option ids
- A coach's value for a matching field describes what they can take:
  range -> {"min": n | null, "max": n | null}; at_most / at_least -> a number;
  includes / overlaps -> a list of option ids.

Matching: a coach matches when every matching field the client answered is satisfied. A
field the coach hasn't filled in yet doesn't restrict them (so adding a new field never
hides every coach at once); admins see which coaches still need to fill it in.
"""

import math
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any, Protocol

TEXT_LIMITS = {"text": 200, "long_text": 2000}
MAX_CHOICES = 50


class FieldLike(Protocol):
    id: Any
    key: str
    label: str
    field_type: str
    options: list
    min_value: float | None
    max_value: float | None
    match_rule: str
    client_required: bool
    coach_required: bool


class AnswerError(ValueError):
    """An answer that doesn't fit its field; the message is safe to show to people."""


@dataclass(frozen=True)
class Mismatch:
    field_id: str
    label: str
    reason: str

    def as_dict(self) -> dict[str, str]:
        return {"field_id": self.field_id, "label": self.label, "reason": self.reason}


def slug_key(label: str) -> str:
    key = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")
    return (key or "field")[:40]


def _options(field: FieldLike, *, include_archived: bool) -> dict[str, str]:
    return {
        option["id"]: option["label"]
        for option in field.options
        if include_archived or not option.get("archived")
    }


def _number(field: FieldLike, value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float):
        try:
            value = float(str(value).strip())
        except ValueError as exc:
            raise AnswerError(f"{field.label}: enter a number") from exc
    if not math.isfinite(value):
        raise AnswerError(f"{field.label}: enter a number")
    if field.min_value is not None and value < field.min_value:
        raise AnswerError(f"{field.label}: the lowest allowed is {_show_number(field.min_value)}")
    if field.max_value is not None and value > field.max_value:
        raise AnswerError(f"{field.label}: the highest allowed is {_show_number(field.max_value)}")
    return int(value) if float(value).is_integer() else float(value)


def _show_number(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else f"{value:g}"


def _choice_ids(field: FieldLike, value: Any, *, many: bool) -> list[str]:
    known = _options(field, include_archived=False)
    values = value if isinstance(value, list) else [value]
    if not many and len(values) != 1:
        raise AnswerError(f"{field.label}: choose one option")
    if len(values) > MAX_CHOICES:
        raise AnswerError(f"{field.label}: too many options")
    chosen = []
    for item in values:
        if not isinstance(item, str) or item not in known:
            raise AnswerError(f"{field.label}: choose from the list")
        if item not in chosen:
            chosen.append(item)
    return chosen


def clean_plain(field: FieldLike, value: Any) -> Any:
    """Check and normalise one answer in the field's own type; None means "not answered"."""
    if value is None or value == "" or value == []:
        return None
    kind = field.field_type
    if kind in TEXT_LIMITS:
        if not isinstance(value, str):
            raise AnswerError(f"{field.label}: enter text")
        text = value.strip()
        if len(text) > TEXT_LIMITS[kind]:
            raise AnswerError(f"{field.label}: keep it under {TEXT_LIMITS[kind]} characters")
        return text or None
    if kind == "number":
        return _number(field, value)
    if kind == "date":
        try:
            return date.fromisoformat(str(value)).isoformat()
        except ValueError as exc:
            raise AnswerError(f"{field.label}: enter a date") from exc
    if kind == "boolean":
        if not isinstance(value, bool):
            raise AnswerError(f"{field.label}: choose yes or no")
        return value
    if kind == "choice":
        return _choice_ids(field, value, many=False)[0]
    if kind == "multi_choice":
        return _choice_ids(field, value, many=True)
    raise AnswerError(f"{field.label}: unsupported field")


def clean_coach_value(field: FieldLike, value: Any) -> Any:
    """A coach's value; matching fields describe the clients they can take."""
    rule = field.match_rule
    if value is None or value == "" or value == [] or value == {}:
        return None
    if rule == "range":
        if not isinstance(value, dict):
            raise AnswerError(f"{field.label}: enter a range")
        low = _number(field, value["min"]) if value.get("min") not in (None, "") else None
        high = _number(field, value["max"]) if value.get("max") not in (None, "") else None
        if low is None and high is None:
            return None
        if low is not None and high is not None and low > high:
            raise AnswerError(f"{field.label}: 'from' must not be more than 'to'")
        return {"min": low, "max": high}
    if rule in ("at_most", "at_least"):
        return _number(field, value)
    if rule in ("includes", "overlaps"):
        return _choice_ids(field, value, many=True)
    return clean_plain(field, value)


def clean_answers(
    fields: Sequence[FieldLike],
    answers: dict[str, Any],
    *,
    coach: bool,
    enforce_required: bool,
    keep: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Check answers for these fields (coach values or client answers) and return clean ones.

    ``keep``: stored values for fields not in ``fields`` (e.g. admin-only fields when a coach
    edits their own skills), preserved unchanged.
    """
    by_id = {str(field.id): field for field in fields}
    unknown = set(answers) - set(by_id)
    if unknown:
        raise AnswerError("Some answers are for questions that no longer exist. Refresh the page.")
    clean: dict[str, Any] = dict(keep or {})
    for field_id, field in by_id.items():
        value = (clean_coach_value if coach else clean_plain)(field, answers.get(field_id))
        required = field.coach_required if coach else field.client_required
        if value is None:
            clean.pop(field_id, None)
            if required and enforce_required:
                raise AnswerError(f"{field.label}: this is required")
        else:
            clean[field_id] = value
    return clean


def display(field: FieldLike, value: Any) -> str:
    """A person-readable form of a stored value (also for archived choices)."""
    if value is None:
        return ""
    labels = _options(field, include_archived=True)
    if field.match_rule == "range" and isinstance(value, dict):
        low, high = value.get("min"), value.get("max")
        if low is not None and high is not None:
            return f"{_show_number(low)} to {_show_number(high)}"
        if low is not None:
            return f"from {_show_number(low)}"
        return f"up to {_show_number(high)}" if high is not None else ""
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, list):
        return ", ".join(labels.get(item, "(removed option)") for item in value)
    if field.field_type in ("choice", "multi_choice") and isinstance(value, str):
        return labels.get(value, "(removed option)")
    if isinstance(value, int | float):
        return _show_number(value)
    return str(value)


def snapshot(fields: Sequence[FieldLike], answers: dict[str, Any]) -> list[dict[str, Any]]:
    """Answers as stored on a booking: label and readable value kept with the raw value."""
    return [
        {
            "field_id": str(field.id),
            "key": field.key,
            "label": field.label,
            "value": answers[str(field.id)],
            "display": display(field, answers[str(field.id)]),
        }
        for field in fields
        if str(field.id) in answers
    ]


def mismatches(
    fields: Sequence[FieldLike], coach_values: dict[str, Any], answers: dict[str, Any]
) -> list[Mismatch]:
    """Why a coach doesn't suit these client answers (empty list = a match)."""
    found = []
    for field in fields:
        if field.match_rule == "none":
            continue
        field_id = str(field.id)
        wanted, offered = answers.get(field_id), coach_values.get(field_id)
        if wanted is None or offered is None:
            continue
        reason = _mismatch(field, wanted, offered)
        if reason:
            found.append(Mismatch(field_id, field.label, reason))
    return found


def _mismatch(field: FieldLike, wanted: Any, offered: Any) -> str | None:
    rule = field.match_rule
    if rule == "range":
        low, high = offered.get("min"), offered.get("max")
        if low is not None and wanted < low:
            return f"{_show_number(wanted)} is below this coach's range ({display(field, offered)})"
        if high is not None and wanted > high:
            return f"{_show_number(wanted)} is above this coach's range ({display(field, offered)})"
        return None
    if rule == "at_most":
        return (
            f"{_show_number(wanted)} is more than this coach's limit of {_show_number(offered)}"
            if wanted > offered
            else None
        )
    if rule == "at_least":
        return (
            f"{_show_number(wanted)} is less than this coach's minimum of {_show_number(offered)}"
            if wanted < offered
            else None
        )
    asked = set(wanted if isinstance(wanted, list) else [wanted])
    covered = set(offered)
    if rule == "includes" and not asked <= covered:
        missing = [item for item in asked if item not in covered]
        return f"doesn't offer {display(field, missing)}"
    if rule == "overlaps" and asked and not asked & covered:
        return f"doesn't offer {display(field, sorted(asked))}"
    return None


def unfilled(fields: Sequence[FieldLike], coach_values: dict[str, Any]) -> list[str]:
    """Labels of matching fields this coach hasn't filled in (they match everyone on those)."""
    return [
        field.label
        for field in fields
        if field.match_rule != "none" and coach_values.get(str(field.id)) is None
    ]
