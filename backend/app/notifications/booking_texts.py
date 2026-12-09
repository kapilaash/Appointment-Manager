"""What staff and clients are told about each booking event, per channel.

Push and bell texts never include phone numbers or email addresses; emails may.
"""

from dataclasses import dataclass, field
from datetime import datetime

from app.notifications.delivery import BOOKING_REQUESTS, BOOKING_UPDATES, Alert
from app.notifications.push import PushMessage
from app.organizations.terms import Terms, lower

REQUESTED = "booking.requested"
CONFIRMED = "booking.confirmed"
DECLINED = "booking.declined"
EXPIRED = "booking.expired"
CREATED = "booking.created"
RESCHEDULED = "booking.rescheduled"
CANCELLED = "booking.cancelled"
REMINDER = "booking.reminder"
BOOKING_EVENTS = (
    REQUESTED,
    CONFIRMED,
    DECLINED,
    EXPIRED,
    CREATED,
    RESCHEDULED,
    CANCELLED,
    REMINDER,
)


@dataclass(frozen=True)
class BookingFacts:
    reference: str
    client_name: str
    coach_name: str
    # Pre-formatted, e.g. "Sat 30 Nov, 10:00 IST".
    coach_time: str
    client_time: str
    reason: str | None = None
    # The organisation's name and its own words (Coach/Teacher, Demo class/Appointment).
    organization: str = "the organisation"
    terms: Terms = field(default_factory=Terms)


def short_time(moment: datetime) -> str:
    return f"{moment:%a %d %b, %H:%M} {moment.tzname() or ''}".strip()


def first_name(name: str) -> str:
    return (name.split() or ["Client"])[0]


def staff_alert(event_type: str, facts: BookingFacts) -> Alert | None:
    """Bell + push for staff. Requests and expiries go to admins; the rest to the staff member."""
    who = first_name(facts.client_name)
    session = facts.terms.session
    link = f"/requests?tab=bookings&ref={facts.reference}"
    if event_type == REQUESTED:
        return Alert(
            BOOKING_REQUESTS,
            f"New {lower(session)} request",
            f"{who} with {facts.coach_name} · {facts.coach_time}. Confirm or decline.",
            link,
        )
    if event_type == EXPIRED:
        return Alert(
            BOOKING_REQUESTS,
            f"{session} request expired",
            f"No one confirmed {who}'s request ({facts.coach_time}); the slot is free again.",
            "/requests?tab=bookings&status=expired",
        )
    calendar = "/appointments"
    if event_type in (CONFIRMED, CREATED):
        return Alert(BOOKING_UPDATES, f"{session} booked", f"{who} · {facts.coach_time}", calendar)
    if event_type == RESCHEDULED:
        return Alert(
            BOOKING_UPDATES, f"{session} moved", f"{who} · now {facts.coach_time}", calendar
        )
    if event_type == CANCELLED:
        return Alert(
            BOOKING_UPDATES, f"{session} cancelled", f"{who} · was {facts.coach_time}", calendar
        )
    if event_type == REMINDER:
        return Alert(
            BOOKING_UPDATES, f"Coming up: {lower(session)}", f"{who} · {facts.coach_time}", calendar
        )
    return None


def client_push(event_type: str, facts: BookingFacts) -> PushMessage | None:
    link = "/booking-status"
    session = lower(facts.terms.session)
    texts = {
        CONFIRMED: (f"Your {session} is confirmed", f"{facts.client_time} with {facts.coach_name}"),
        DECLINED: (
            f"We couldn't confirm your {session} request",
            facts.reason or f"Please choose another time or contact {facts.organization}.",
        ),
        EXPIRED: (
            f"Your {session} request has expired",
            f"Please book a new time or contact {facts.organization}.",
        ),
        RESCHEDULED: (f"Your {session} has moved", f"Now {facts.client_time}"),
        CANCELLED: (f"Your {session} was cancelled", facts.reason or facts.client_time),
        REMINDER: (f"Reminder: your {session}", f"{facts.client_time} with {facts.coach_name}"),
    }
    if event_type not in texts:
        return None
    title, body = texts[event_type]
    return PushMessage(title, body, link, tag=f"booking-{facts.reference}")


def client_email(
    event_type: str, facts: BookingFacts, *, contact_phone: str | None
) -> tuple[str, str] | None:
    """Email to the client, when email is on and they gave an address."""
    organization = facts.organization
    session = lower(facts.terms.session)
    contact = f"Questions? Contact {organization}: {contact_phone}\n" if contact_phone else ""
    reason = f"Reason: {facts.reason}\n" if facts.reason else ""
    footer = f"\nBooking reference: {facts.reference}\n{contact}"
    if event_type == REQUESTED:
        return (
            f"We received your {session} request",
            (
                f"Hello {facts.client_name},\n\n"
                f"Thank you! Your request has been sent. {organization} will contact you to "
                "confirm it.\n\n"
                f"Requested time: {facts.client_time}\n"
                f"{facts.terms.staff}: {facts.coach_name}\n{footer}"
            ),
        )
    if event_type == DECLINED:
        return (
            f"Your {session} request could not be confirmed",
            (
                f"Hello {facts.client_name},\n\n"
                "Sorry, we couldn't confirm the time you asked for.\n"
                f"{reason}\nYou're welcome to choose another time.\n{footer}"
            ),
        )
    if event_type == REMINDER:
        return (
            f"Reminder: your {session} with {organization}",
            (
                f"Hello {facts.client_name},\n\n"
                f"This is a reminder of your {session} with {facts.coach_name} on "
                f"{facts.client_time}.\n"
                "If you can't make it, please let us know as soon as possible.\n"
                f"{footer}"
            ),
        )
    if event_type == EXPIRED:
        return (
            f"Your {session} request has expired",
            (
                f"Hello {facts.client_name},\n\n"
                f"We weren't able to confirm your request for {facts.client_time} in time, "
                "so the slot has been released. Please book a new time or contact us.\n"
                f"{footer}"
            ),
        )
    return None
