"""Academy-wide settings stored in the academy_settings table, with defaults."""

from typing import Any

from sqlalchemy import select

from app.scheduling.models import AcademySetting

NUMBER_DEFAULTS: dict[str, int] = {
    "demo_duration_minutes": 60,
    "slot_interval_minutes": 30,
    "buffer_before_minutes": 0,
    "buffer_after_minutes": 0,
    # How long a client's booking request holds its slot while waiting for an admin.
    "request_hold_hours": 24,
    # Reminders before a confirmed booking (hours before it starts; 0 = off).
    "reminder_first_hours": 24,
    "reminder_second_hours": 2,
    # Clients may cancel or move a booking online until this many hours before it (0 = never).
    "client_change_notice_hours": 24,
}

# Placeholders: {client} {date} {time} {coach} {reference}
TEXT_DEFAULTS: dict[str, str] = {
    # Shown to clients on their booking status page (WhatsApp/phone).
    "academy_contact_phone": "",
    "whatsapp_confirm_template": (
        "Hello {client}, your booking with {coach} on {date} at {time} is confirmed. "
        "Booking reference: {reference}. See you there!"
    ),
    "whatsapp_decline_template": (
        "Hello {client}, sorry, we can't confirm your booking on {date} at {time}. "
        "Would another time suit you? Booking reference: {reference}."
    ),
}


async def load_academy_settings(db: Any) -> dict[str, Any]:
    rows = (await db.scalars(select(AcademySetting))).all()
    stored = {row.key: row.value for row in rows}
    values: dict[str, Any] = {
        key: int(stored.get(key, default)) for key, default in NUMBER_DEFAULTS.items()
    }
    values.update({key: stored.get(key, default) for key, default in TEXT_DEFAULTS.items()})
    return values
