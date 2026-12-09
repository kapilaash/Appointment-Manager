"""Everything an organisation has stored, as one ZIP file its admins can download.

Data portability: an organisation can always take its data elsewhere. Spreadsheets (CSV) for
people and bookings; JSON for settings and field definitions. Passwords, sign-in secrets and
other organisations' data are never included.
"""

import csv
import io
import json
import zipfile
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.custom_fields import logic as field_logic
from app.custom_fields.service import load_fields
from app.organizations.models import Membership, Organization
from app.scheduling.academy_settings import load_academy_settings
from app.scheduling.models import Appointment, Student
from app.users.models import Instructor, User


def safe_cell(value: Any) -> Any:
    """Spreadsheet apps run cells starting with = + - @ as formulas; neutralise them."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{value}"
    if isinstance(value, datetime):
        return value.astimezone(UTC).isoformat()
    return "" if value is None else value


def _csv(header: list[str], rows: list[list[Any]]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(header)
    for row in rows:
        writer.writerow([safe_cell(value) for value in row])
    # A byte-order mark so Excel reads names in any language correctly.
    return "﻿" + buffer.getvalue()


async def build_export(db: AsyncSession, organization: Organization) -> bytes:
    """The ZIP's bytes. ``db`` must be bound to this organisation."""
    terms = organization.terms
    fields = await load_fields(db, include_archived=True)
    by_id = {str(field.id): field for field in fields}

    team = (
        await db.execute(
            select(User, Membership)
            .join(Membership, Membership.user_id == User.id)
            .where(Membership.organization_id == organization.id)
            .order_by(User.full_name)
        )
    ).all()
    profiles = {
        profile.user_id: profile for profile in (await db.scalars(select(Instructor))).all()
    }
    team_rows = []
    for user, membership in team:
        profile = profiles.get(user.id)
        skills = "; ".join(
            f"{by_id[key].label}: {field_logic.display(by_id[key], value)}"
            for key, value in ((profile.custom_values or {}) if profile else {}).items()
            if key in by_id
        )
        team_rows.append(
            [
                user.full_name,
                user.email,
                "admin" if membership.role == "admin" else terms["staff"],
                "yes" if membership.is_active and user.is_active else "no",
                profile.display_name if profile else "",
                profile.timezone if profile else "",
                skills,
            ]
        )

    clients = (await db.scalars(select(Student).order_by(Student.created_at))).all()
    client_rows = [
        [
            client.name,
            client.parent_name,
            client.email,
            client.phone,
            "yes" if client.whatsapp else "no",
            client.country_code,
            client.timezone,
            client.privacy_consent_at,
            client.created_at,
        ]
        for client in clients
    ]

    appointments = (
        await db.scalars(
            select(Appointment)
            .options(selectinload(Appointment.student), selectinload(Appointment.instructor))
            .order_by(Appointment.starts_at)
        )
    ).all()
    booking_rows = [
        [
            item.reference,
            item.status,
            item.starts_at,
            item.ends_at,
            item.instructor.display_name if item.instructor else "",
            item.student.name if item.student else "(deleted)",
            "; ".join(f"{a.get('label')}: {a.get('display')}" for a in item.custom_answers or []),
            item.notes,
            item.cancellation_reason or item.decline_reason or item.reschedule_reason,
            (item.match_override or {}).get("reason"),
            item.meeting_url,
            item.created_at,
        ]
        for item in appointments
    ]

    organization_json = {
        "exported_at": datetime.now(UTC).isoformat(),
        "name": organization.name,
        "web_name": organization.slug,
        "country_code": organization.country_code,
        "timezone": organization.timezone,
        "contact_phone": organization.contact_phone,
        "plan": organization.plan.name,
        "words": terms,
        "booking_settings": await load_academy_settings(db),
    }
    fields_json = [
        {
            "key": field.key,
            "label": field.label,
            "help_text": field.help_text,
            "type": field.field_type,
            "options": field.options,
            "min": field.min_value,
            "max": field.max_value,
            "asked_of_staff": field.ask_coaches,
            "asked_of_clients": field.ask_clients,
            "matching": field.match_rule,
            "archived": field.archived_at is not None,
        }
        for field in fields
    ]

    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "README.txt",
            f"{organization.name}: data export\n\n"
            "organisation.json  details, your words and booking settings\n"
            "team.csv           admins and staff, with their skills\n"
            "clients.csv        everyone who booked, with contact details\n"
            "bookings.csv       every booking, including the client's answers\n"
            "fields.json        your fields & matching set-up\n\n"
            "This file contains personal data. Store it securely and delete it when no longer "
            "needed.\n",
        )
        archive.writestr("organisation.json", json.dumps(organization_json, indent=2, default=str))
        archive.writestr(
            "team.csv",
            _csv(
                ["Name", "Email", "Role", "Active", "Display name", "Time zone", "Skills"],
                team_rows,
            ),
        )
        archive.writestr(
            "clients.csv",
            _csv(
                [
                    "Name",
                    "Parent / guardian",
                    "Email",
                    "Phone",
                    "WhatsApp",
                    "Country",
                    "Time zone",
                    "Privacy consent",
                    "First booked",
                ],
                client_rows,
            ),
        )
        archive.writestr(
            "bookings.csv",
            _csv(
                [
                    "Reference",
                    "Status",
                    "Starts (UTC)",
                    "Ends (UTC)",
                    terms["staff"],
                    terms["client"],
                    "Answers",
                    "Notes",
                    "Reason",
                    "Booked outside matching because",
                    "Meeting link",
                    "Created (UTC)",
                ],
                booking_rows,
            ),
        )
        archive.writestr("fields.json", json.dumps(fields_json, indent=2))
    return output.getvalue()
