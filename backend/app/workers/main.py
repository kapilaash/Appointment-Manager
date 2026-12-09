import asyncio
import hashlib
from datetime import UTC, datetime, timedelta
from typing import Any, ClassVar
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
import structlog
from arq.connections import RedisSettings
from arq.cron import cron
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import selectinload

from app.auth.notices import ACCOUNT_EVENT_PREFIX, account_notice_email
from app.calendar_sync import sync as calendar_sync
from app.core.config import settings
from app.core.mailer import build_message, send_message
from app.db.session import AsyncSessionLocal
from app.insights import activity
from app.notifications import booking_texts as texts
from app.notifications.delivery import (
    ACCOUNT,
    CHANGE_REQUESTS,
    Alert,
    alert_users,
    push_to_booking_followers,
)
from app.observability.error_tracking import (
    capture_exception,
    configure_error_tracking,
    worker_span,
)
from app.organizations.access import active_admins, member_active
from app.organizations.models import Organization
from app.organizations.terms import Terms, capitalised, lower, with_article
from app.scheduling import bookings, reminders
from app.scheduling import change_requests as cr
from app.scheduling.academy_settings import load_academy_settings
from app.scheduling.models import Appointment, ChangeRequest, NotificationEvent, OutboxEvent
from app.search.indexing import rebuild_appointment_index, sync_appointment
from app.search.meili import SEARCH_EVENT_TYPE, ensure_appointment_index
from app.tenancy import BYPASS_KEY, bind_organization, bypass_scope, current_organization_id
from app.users.models import Instructor, User
from app.workers.maintenance import run_purge
from app.workers.metrics import (
    record_worker_failure,
    record_worker_success,
    set_oldest_unprocessed,
    set_outbox_count,
    set_worker_search_available,
    set_worker_uptime_heartbeat_enabled,
    set_worker_uptime_heartbeat_success,
    start_worker_metrics,
    stop_worker_metrics,
)

configure_error_tracking()


def _trusted_session() -> Any:
    """The worker serves every organisation: its sessions start in cross-organisation mode.

    Delivery narrows to one organisation with bind_organization() before touching its data.
    """
    session = AsyncSessionLocal()
    session.info[BYPASS_KEY] = True
    return session


logger = structlog.get_logger(__name__)


def _booking_notification_body(
    *,
    event_label: str,
    student_name: str,
    parent_name: str,
    contact: str,
    coach_name: str,
    student_local_time: str,
    coach_local_time: str,
    meeting_url: str,
    reason: str | None,
    booking_reference: str,
    terms: Terms | None = None,
    answers: list[dict] | None = None,
) -> str:
    terms = terms or Terms()
    reason_line = f"Reason: {reason}\n" if reason else ""
    answer_lines = "".join(
        f"{answer.get('label')}: {answer.get('display')}\n" for answer in answers or []
    )
    return (
        f"{capitalised(with_article(terms.session))} has been {event_label}.\n\n"
        f"{terms.client}: {student_name}\n"
        f"Parent/guardian: {parent_name}\n"
        f"Contact: {contact}\n"
        f"{answer_lines}"
        f"{terms.staff}: {coach_name}\n"
        f"When: {student_local_time}\n"
        f"{terms.staff}'s local time: {coach_local_time}\n"
        f"Meeting link: {meeting_url}\n"
        f"{reason_line}"
        f"Booking reference: {booking_reference}\n"
    )


def change_request_email(
    *,
    event_type: str,
    request: ChangeRequest,
    coach_name: str,
    coach_timezone: str,
    reviewer_email: str | None,
) -> tuple[str, str]:
    """Return (subject, body) for a change-request email."""
    label = cr.REQUEST_LABELS.get(request.request_type, "Change request")
    summary = cr.describe_request(request.request_type, request.payload, coach_timezone)
    if event_type == cr.SUBMITTED_EVENT:
        note = f"Coach note: {request.coach_note}\n" if request.coach_note else ""
        return (
            f"Approval needed: {label} from {coach_name}",
            (
                f"{coach_name} has asked for a change that needs your approval.\n\n"
                f"Request: {label}\n"
                f"Details: {summary}\n"
                f"{note}\n"
                f"Review it here: {settings.FRONTEND_URL.rstrip('/')}/requests\n"
                f"Request reference: {request.id}\n"
            ),
        )
    outcome = "approved" if request.status == cr.APPROVED else "not approved"
    note = f"Admin note: {request.review_note}\n" if request.review_note else ""
    reviewer = f"Reviewed by: {reviewer_email}\n" if reviewer_email else ""
    return (
        f"Your request was {outcome}: {label}",
        (
            f"Hello {coach_name},\n\n"
            f"Your request has been {outcome}.\n\n"
            f"Request: {label}\n"
            f"Details: {summary}\n"
            f"{note}{reviewer}\n"
            f"See your requests: {settings.FRONTEND_URL.rstrip('/')}/my-requests\n"
            f"Request reference: {request.id}\n"
        ),
    )


async def _send_once(
    db: Any,
    *,
    address: str,
    subject: str,
    body: str,
    event_key: str,
    event_type: str,
    appointment_id: Any = None,
    change_request_id: Any = None,
    user_id: Any = None,
) -> None:
    """Send one email per (outbox event, recipient), surviving worker retries."""
    if not settings.EMAIL_ENABLED or not address:
        return
    record_query = select(NotificationEvent).where(
        NotificationEvent.event_key == event_key,
        NotificationEvent.recipient == address,
    )
    record = await db.scalar(record_query)
    if record and record.delivery_status == "provider_accepted":
        return
    if record is None:
        record = NotificationEvent(
            appointment_id=appointment_id,
            change_request_id=change_request_id,
            user_id=user_id,
            event_type=event_type,
            event_key=event_key,
            recipient=address,
            delivery_status="queued",
            attempt_count=0,
        )
        db.add(record)
        await db.flush()
    record.delivery_status = "attempting"
    record.attempt_count += 1
    record.last_error = None
    await db.commit()

    message = build_message(address, subject, body)
    address_digest = hashlib.sha256(address.strip().lower().encode()).hexdigest()[:16]
    sender_domain = settings.MAIL_FROM.rpartition("@")[2] or "localhost"
    message["Message-ID"] = f"<{event_key}.{address_digest}@{sender_domain}>"
    try:
        await send_message(message)
    except Exception as exc:
        await db.rollback()
        record = await db.scalar(record_query)
        if record:
            record.delivery_status = "queued"
            record.last_error = type(exc).__name__
            await db.commit()
        raise
    record = await db.scalar(record_query)
    if record:
        record.delivery_status = "provider_accepted"
        record.provider_reference = message["Message-ID"]
        record.last_error = None
        await activity.record_activity(db, activity.EMAIL_SENT, current_organization_id(db))
        await db.commit()


async def _deliver_change_request_event(
    db: Any, *, event_key: str, event_type: str, request_id: Any
) -> None:
    request = await db.get(ChangeRequest, request_id)
    if request is None:
        return  # The coach (and their requests) were deleted; nothing left to tell anyone.
    coach = await db.get(Instructor, request.instructor_id)
    coach_user = await db.get(User, coach.user_id) if coach else None
    reviewer = await db.get(User, request.reviewed_by) if request.reviewed_by else None
    label = cr.REQUEST_LABELS.get(request.request_type, "Change request")
    coach_name = coach.display_name if coach else "A coach"
    if event_type == cr.SUBMITTED_EVENT:
        people = await _active_admins(db)
        alert = Alert(CHANGE_REQUESTS, "Approval needed", f"{coach_name}: {label}", "/requests")
    elif event_type == cr.REVIEWED_EVENT:
        people = await _coach_here(db, coach_user)
        outcome = "approved" if request.status == cr.APPROVED else "not approved"
        alert = Alert(CHANGE_REQUESTS, f"Request {outcome}", label, "/my-requests")
    else:
        raise ValueError(f"Unsupported change request event: {event_type}")
    recipients = [person.email for person in people]
    await alert_users(
        db,
        users=people,
        alert=alert,
        event_key=event_key,
        event_type=event_type,
        subject={"change_request_id": request.id},
    )
    subject, body = change_request_email(
        event_type=event_type,
        request=request,
        coach_name=coach.display_name if coach else "A coach",
        coach_timezone=coach.timezone if coach else "UTC",
        reviewer_email=reviewer.email if reviewer else None,
    )
    for address in dict.fromkeys(recipients):
        await _send_once(
            db,
            address=address,
            subject=subject,
            body=body,
            event_key=event_key,
            event_type=event_type,
            change_request_id=request.id,
        )


async def _deliver_account_event(db: Any, *, event_key: str, event_type: str, user_id: Any) -> None:
    """Security notices go to the account owner only, even if the account was since deactivated."""
    user = await db.get(User, user_id)
    if user is None:
        return
    subject, body = account_notice_email(
        event_type,
        name=user.full_name,
        reset_url=f"{settings.FRONTEND_URL.rstrip('/')}/forgot-password",
    )
    await alert_users(
        db,
        users=[user],
        alert=Alert(
            ACCOUNT, subject, "If this wasn't you, contact an academy admin now.", "/profile"
        ),
        event_key=event_key,
        event_type=event_type,
        subject={"user_id": user.id},
    )
    await _send_once(
        db,
        address=user.email,
        subject=subject,
        body=body,
        event_key=event_key,
        event_type=event_type,
        user_id=user.id,
    )


PLATFORM_TEXTS = {
    "platform.organization_registered": (
        "New organisation waiting for approval",
        "{name} ({slug}) registered. Review it in the owner console.",
        "/owner/organizations?status=pending",
    ),
    "platform.upgrade_requested": (
        "Upgrade request",
        "{name} would like the {plan} plan. {note}",
        "/owner/organizations",
    ),
    "platform.seat_request_submitted": (
        "Seat request",
        "{name} asked for more seats.",
        "/owner/seat-requests",
    ),
}
ORGANIZATION_TEXTS = {
    "organization.approved": (
        "Your organisation is approved",
        (
            f"Welcome to {settings.PRODUCT_NAME}! {{name}} is ready: invite your team and share "
            "your booking page."
        ),
        "/",
    ),
    "organization.declined": (
        "Organisation registration declined",
        "{name} wasn't approved. {note}",
        "/",
    ),
    "organization.suspended": (
        "Organisation suspended",
        "{name} has been suspended. {note}",
        "/",
    ),
    "organization.reactivated": ("Organisation reactivated", "{name} is active again.", "/"),
    "organization.seat_request_decided": (
        "Seat request {outcome}",
        "Your request for more seats was {outcome}. {note}",
        "/organization",
    ),
    "organization.plan_changed": (
        "Plan changed",
        "{name} is now on the {plan} plan.",
        "/organization",
    ),
}


async def _deliver_platform_event(
    db: Any, *, event_key: str, event_type: str, payload: dict[str, Any]
) -> None:
    """Alerts for the platform owner (no organisation) and for an organisation's admins."""
    from app.organizations.models import Organization

    await bypass_scope(db)
    organization = await db.get(Organization, UUID(payload["organization_id"]))
    if organization is None:
        return
    values = {
        "name": organization.name,
        "slug": organization.slug,
        "note": payload.get("note") or "",
        "outcome": payload.get("outcome") or "",
        "plan": payload.get("plan") or organization.plan.name,
    }
    if event_type in PLATFORM_TEXTS:
        title, body, link = (part.format(**values) for part in PLATFORM_TEXTS[event_type])
        people = list(
            (
                await db.scalars(
                    select(User).where(User.is_platform_owner.is_(True), User.is_active.is_(True))
                )
            ).all()
        )
        await bind_organization(db, None)
        addresses = [person.email for person in people]
        if settings.PLATFORM_OWNER_EMAIL:
            addresses.append(settings.PLATFORM_OWNER_EMAIL)
        subject_ids: dict[str, Any] = {"user_id": people[0].id} if people else {}
    elif event_type in ORGANIZATION_TEXTS:
        title, body, link = (
            part.format(**values).strip() for part in ORGANIZATION_TEXTS[event_type]
        )
        people = await active_admins(db, organization.id)
        await bind_organization(db, organization.id)
        addresses = [person.email for person in people]
        subject_ids = {"user_id": people[0].id} if people else {}
    else:
        raise ValueError(f"Unsupported platform event: {event_type}")
    await alert_users(
        db,
        users=people,
        alert=Alert(ACCOUNT, title, body, link),
        event_key=event_key,
        event_type=event_type,
        subject=subject_ids,
    )
    if not subject_ids:
        return
    for address in dict.fromkeys(addresses):
        await _send_once(
            db,
            address=address,
            subject=title,
            body=f"{body}\n\n{settings.FRONTEND_URL.rstrip('/')}{link}\n\n{settings.PRODUCT_NAME}",
            event_key=event_key,
            event_type=event_type,
            **subject_ids,
        )


async def _active_admins(db: Any) -> list[User]:
    """Admins of the organisation this event belongs to."""
    organization_id = current_organization_id(db)
    return await active_admins(db, organization_id) if organization_id else []


async def _coach_here(db: Any, coach_user: User | None) -> list[User]:
    """The coach, if still active in this organisation."""
    organization_id = current_organization_id(db)
    if coach_user is None or organization_id is None:
        return []
    return [coach_user] if await member_active(db, coach_user.id, organization_id) else []


async def _deliver_booking_event(
    db: Any, *, event_key: str, event_type: str, appointment_id: Any, payload: dict[str, Any]
) -> None:
    """Tell staff (bell + push), the client (push on a followed device) and, if email is on,
    everyone with an address."""
    if event_type not in texts.BOOKING_EVENTS:
        raise ValueError(f"Unsupported notification event: {event_type}")
    appointment = await db.scalar(
        select(Appointment)
        .options(selectinload(Appointment.student))
        .where(Appointment.id == appointment_id)
    )
    if appointment is None:
        raise ValueError("Booking no longer exists")
    if event_type == texts.REMINDER and appointment.status != "confirmed":
        return  # Cancelled (or moved) since the reminder was queued.
    student = appointment.student
    instructor = await db.get(Instructor, appointment.instructor_id)
    coach_user = await db.get(User, instructor.user_id) if instructor else None
    creator = await db.get(User, appointment.created_by) if appointment.created_by else None
    academy = await load_academy_settings(db)

    coach_zone = ZoneInfo(instructor.timezone if instructor else "UTC")
    client_zone = ZoneInfo(student.timezone) if student else coach_zone
    starts = (
        datetime.fromisoformat(payload["starts_at"])
        if payload.get("starts_at")
        else appointment.starts_at
    )
    ends = (
        datetime.fromisoformat(payload["ends_at"])
        if payload.get("ends_at")
        else appointment.ends_at
    )
    reason = payload.get("reason") or (
        appointment.decline_reason if event_type == texts.DECLINED else None
    )
    organization = (
        await db.get(Organization, appointment.organization_id)
        if appointment.organization_id
        else None
    )
    terms = Terms.of(organization)
    facts = texts.BookingFacts(
        reference=appointment.reference,
        client_name=student.name if student else f"Deleted {lower(terms.client)}",
        coach_name=instructor.display_name if instructor else terms.staff,
        coach_time=texts.short_time(starts.astimezone(coach_zone)),
        client_time=texts.short_time(starts.astimezone(client_zone)),
        reason=reason,
        organization=organization.name if organization else "the organisation",
        terms=terms,
    )
    subject_ids = {"appointment_id": appointment.id}

    # Mirror the booking in the staff member's Google Calendar, if they connected one.
    await calendar_sync.sync_booking(
        db,
        staff_user_id=instructor.user_id if instructor else None,
        appointment=appointment,
        event_type=event_type,
        session_word=terms.session,
        client_name=facts.client_name,
        organization_name=facts.organization,
    )

    # 1. Staff: requests and expiries go to every admin; everything else to the coach.
    alert = texts.staff_alert(event_type, facts)
    if alert is not None:
        staff = (
            await _active_admins(db)
            if event_type in (texts.REQUESTED, texts.EXPIRED)
            else await _coach_here(db, coach_user)
        )
        await alert_users(
            db,
            users=staff,
            alert=alert,
            event_key=event_key,
            event_type=event_type,
            subject=subject_ids,
        )

    # 2. The client's own devices, if they asked to be notified.
    message = texts.client_push(event_type, facts)
    if message is not None:
        await push_to_booking_followers(
            db,
            appointment_id=appointment.id,
            message=message,
            event_key=event_key,
            event_type=event_type,
        )

    # 3. Email (skipped inside _send_once when email is off or there is no address).
    client_address = student.email if student else None
    simple = texts.client_email(
        event_type, facts, contact_phone=academy["academy_contact_phone"] or None
    )
    if simple is not None:
        subject, body = simple
        await _send_once(
            db,
            address=client_address or "",
            subject=subject,
            body=body,
            event_key=event_key,
            event_type=event_type,
            **subject_ids,
        )
    if event_type in (texts.DECLINED, texts.EXPIRED, texts.REMINDER):
        return
    if event_type == texts.REQUESTED:
        staff_addresses = [admin.email for admin in await _active_admins(db)]
        label = "requested"
    else:
        staff_addresses = [
            address
            for address in (
                coach_user.email if coach_user else None,
                creator.email if creator else None,
                client_address,
            )
            if address
        ]
        label = {
            texts.CREATED: "booked",
            texts.CONFIRMED: "confirmed",
            texts.RESCHEDULED: "rescheduled",
            texts.CANCELLED: "cancelled",
        }[event_type]
    contact = " · ".join(
        part for part in ((student.phone if student else None), client_address) if part
    )
    body = _booking_notification_body(
        event_label=label,
        student_name=facts.client_name,
        parent_name=(student.parent_name or "Not provided") if student else "Not provided",
        contact=contact or "Removed",
        coach_name=facts.coach_name,
        student_local_time=(
            f"{starts.astimezone(client_zone):%A, %B %d, %Y at %I:%M %p %Z} – "
            f"{ends.astimezone(client_zone):%I:%M %p %Z}"
        ),
        coach_local_time=(
            f"{starts.astimezone(coach_zone):%A, %B %d, %Y at %I:%M %p %Z} – "
            f"{ends.astimezone(coach_zone):%I:%M %p %Z}"
        ),
        meeting_url=appointment.meeting_url or "Not set",
        reason=reason,
        booking_reference=appointment.reference,
        terms=terms,
        answers=appointment.custom_answers,
    )
    for address in dict.fromkeys(staff_addresses):
        await _send_once(
            db,
            address=address,
            subject=f"{terms.session} {label}",
            body=body,
            event_key=event_key,
            event_type=event_type,
            **subject_ids,
        )


async def _process_outbox(ctx: dict[str, Any]) -> int:
    processed = 0
    for _ in range(25):
        async with _trusted_session() as db:
            async with db.begin():
                event = await db.scalar(
                    select(OutboxEvent)
                    .where(
                        or_(
                            OutboxEvent.processing_status == "pending",
                            and_(
                                OutboxEvent.processing_status == "processing",
                                OutboxEvent.processing_started_at
                                < datetime.now(UTC) - timedelta(minutes=10),
                            ),
                        ),
                        OutboxEvent.event_type != SEARCH_EVENT_TYPE,
                    )
                    .order_by(OutboxEvent.created_at)
                    .with_for_update(skip_locked=True)
                    .limit(1)
                )
                if event is None:
                    return processed
                event.processing_status = "processing"
                event.attempt_count += 1
                event.processing_started_at = datetime.now(UTC)
                if event.attempt_count == 1 and event.event_type in activity.BOOKING_METRICS:
                    # Counted once, when first picked up (commits with the claim), whether or
                    # not the notifications later succeed.
                    await activity.record_activity(db, event.event_type, event.organization_id)
                event_id = event.id
                event_key = str(event.id)
                event_type = event.event_type
                appointment_id = event.aggregate_id
                event_payload = dict(event.payload)
                event_organization = event.organization_id
            # Everything below happens inside the event's organisation (or none, for
            # account-level notices).
            await bind_organization(db, event_organization)
            try:
                if event_type.startswith(("platform.", "organization.")):
                    await _deliver_platform_event(
                        db, event_key=event_key, event_type=event_type, payload=event_payload
                    )
                elif event_type.startswith(ACCOUNT_EVENT_PREFIX):
                    await _deliver_account_event(
                        db, event_key=event_key, event_type=event_type, user_id=appointment_id
                    )
                elif event_type.startswith(cr.CHANGE_REQUEST_EVENT_PREFIX):
                    await _deliver_change_request_event(
                        db,
                        event_key=event_key,
                        event_type=event_type,
                        request_id=appointment_id,
                    )
                else:
                    await _deliver_booking_event(
                        db,
                        event_key=event_key,
                        event_type=event_type,
                        appointment_id=appointment_id,
                        payload=event_payload,
                    )

                event = await db.get(OutboxEvent, event_id)
                if event:
                    event.processing_status = "processed"
                    event.processed_at = datetime.now(UTC)
                    event.processing_started_at = None
                await db.commit()
                processed += 1
            except Exception as exc:
                record_worker_failure("notification_delivery")
                capture_exception(exc)
                logger.exception("booking_notification_failed", outbox_event_id=str(event_id))
                await db.rollback()
                event = await db.get(OutboxEvent, event_id)
                if event:
                    event.processing_status = "failed" if event.attempt_count >= 6 else "pending"
                    event.processing_started_at = None
                pending_records = (
                    await db.scalars(
                        select(NotificationEvent).where(
                            NotificationEvent.event_key == str(event_id),
                            NotificationEvent.delivery_status.in_(["queued", "attempting"]),
                        )
                    )
                ).all()
                gave_up = bool(event and event.attempt_count >= 6)
                for record in pending_records:
                    record.delivery_status = "failed" if gave_up else "queued"
                    record.last_error = type(exc).__name__
                emails_failed = sum(1 for record in pending_records if record.channel == "email")
                if gave_up and emails_failed:
                    await activity.record_activity(
                        db, activity.EMAIL_FAILED, event_organization, emails_failed
                    )
                await db.commit()
                break
    return processed


async def process_outbox(ctx: dict[str, Any]) -> int:
    try:
        with worker_span("notifications.process") as span:
            processed = await _process_outbox(ctx)
            if span is not None:
                span.set_data("events_processed", processed)
            record_worker_success("notifications")
            await refresh_outbox_metrics()
            await maybe_send_worker_heartbeat(ctx)
            return processed
    except Exception as exc:
        record_worker_failure("notification_worker")
        capture_exception(exc)
        raise


async def initialize_search(ctx: dict[str, Any]) -> None:
    try:
        await ensure_appointment_index()
        async with _trusted_session() as db:
            count = await rebuild_appointment_index(db)
        ctx["search_index_ready"] = True
        set_worker_search_available(True)
        logger.info("appointment_search_index_ready", indexed_appointments=count)
    except Exception as exc:  # noqa: BLE001 - search startup must not stop notification delivery.
        ctx["search_index_ready"] = False
        set_worker_search_available(False)
        record_worker_failure("search_index_startup")
        capture_exception(exc)
        logger.warning("appointment_search_startup_sync_failed", error_type=type(exc).__name__)


async def _process_search_outbox(ctx: dict[str, Any]) -> int:
    if not ctx.get("search_index_ready", False):
        try:
            await ensure_appointment_index()
            async with _trusted_session() as db:
                count = await rebuild_appointment_index(db)
            ctx["search_index_ready"] = True
            set_worker_search_available(True)
            logger.info("appointment_search_index_recovered", indexed_appointments=count)
        except Exception as exc:  # noqa: BLE001 - search startup must not stop notification delivery.
            set_worker_search_available(False)
            record_worker_failure("search_index_recovery")
            capture_exception(exc)
            logger.warning("appointment_search_index_unavailable", error_type=type(exc).__name__)
            return 0

    processed = 0
    for _ in range(50):
        async with _trusted_session() as db, db.begin():
            event = await db.scalar(
                select(OutboxEvent)
                .where(
                    OutboxEvent.event_type == SEARCH_EVENT_TYPE,
                    or_(
                        OutboxEvent.processing_status == "pending",
                        and_(
                            OutboxEvent.processing_status == "processing",
                            OutboxEvent.processing_started_at
                            < datetime.now(UTC) - timedelta(minutes=10),
                        ),
                    ),
                )
                .order_by(OutboxEvent.created_at)
                .with_for_update(skip_locked=True)
                .limit(1)
            )
            if event is None:
                return processed
            event.processing_status = "processing"
            event.attempt_count += 1
            event.processing_started_at = datetime.now(UTC)
            event_id = event.id
            appointment_id = event.aggregate_id

        try:
            async with _trusted_session() as db:
                await sync_appointment(db, appointment_id)
            async with _trusted_session() as db, db.begin():
                event = await db.get(OutboxEvent, event_id)
                if event:
                    event.processing_status = "processed"
                    event.processed_at = datetime.now(UTC)
                    event.processing_started_at = None
            processed += 1
        except Exception as exc:  # noqa: BLE001 - isolated search events must not stop the worker.
            ctx["search_index_ready"] = False
            set_worker_search_available(False)
            record_worker_failure("search_index_sync")
            capture_exception(exc)
            logger.warning(
                "appointment_search_sync_failed",
                outbox_event_id=str(event_id),
                error_type=type(exc).__name__,
            )
            async with _trusted_session() as db, db.begin():
                event = await db.get(OutboxEvent, event_id)
                if event:
                    event.processing_status = "failed" if event.attempt_count >= 10 else "pending"
                    event.processing_started_at = None
    return processed


async def process_search_outbox(ctx: dict[str, Any]) -> int:
    try:
        with worker_span("search.process") as span:
            processed = await _process_search_outbox(ctx)
            if span is not None:
                span.set_data("events_processed", processed)
            if ctx.get("search_index_ready", False):
                record_worker_success("search")
            await refresh_outbox_metrics()
            await maybe_send_worker_heartbeat(ctx)
            return processed
    except Exception as exc:
        record_worker_failure("search_worker")
        capture_exception(exc)
        raise


async def refresh_outbox_metrics() -> None:
    queues = ("notifications", "search")
    statuses = ("pending", "processing", "failed")
    counts = {(queue, status): 0 for queue in queues for status in statuses}
    oldest = {queue: 0.0 for queue in queues}
    async with _trusted_session() as db:
        rows = (
            await db.execute(
                select(
                    OutboxEvent.event_type,
                    OutboxEvent.processing_status,
                    func.count(),
                    func.min(OutboxEvent.created_at),
                )
                .where(OutboxEvent.processing_status.in_(statuses))
                .group_by(OutboxEvent.event_type, OutboxEvent.processing_status)
            )
        ).all()
    for event_type, status, count, oldest_created_at in rows:
        queue = "search" if event_type == SEARCH_EVENT_TYPE else "notifications"
        counts[(queue, status)] += count
        if status in {"pending", "processing"} and oldest_created_at is not None:
            timestamp = oldest_created_at.timestamp()
            oldest[queue] = timestamp if not oldest[queue] else min(oldest[queue], timestamp)
    for (queue, status), count in counts.items():
        set_outbox_count(queue, status, count)
    for queue, timestamp in oldest.items():
        set_oldest_unprocessed(queue, timestamp)


async def maybe_send_worker_heartbeat(ctx: dict[str, Any]) -> None:
    heartbeat_url = settings.UPTIME_WORKER_HEARTBEAT_URL
    if not heartbeat_url:
        return
    if not ctx.get("search_index_ready", False):
        set_worker_uptime_heartbeat_success(False)
        return
    loop = asyncio.get_running_loop()
    now = loop.time()
    last_sent = ctx.get("uptime_heartbeat_last_sent", 0.0)
    if now - last_sent < settings.UPTIME_HEARTBEAT_INTERVAL_SECONDS:
        return
    ctx["uptime_heartbeat_last_sent"] = now
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            response = await client.get(heartbeat_url)
            response.raise_for_status()
        set_worker_uptime_heartbeat_success(True)
    except Exception as exc:  # noqa: BLE001 - provider delivery status is also exposed as a metric.
        set_worker_uptime_heartbeat_success(False)
        logger.warning("worker_external_uptime_heartbeat_failed", error_type=type(exc).__name__)


async def worker_startup(ctx: dict[str, Any]) -> None:
    await start_worker_metrics(ctx)
    set_worker_uptime_heartbeat_enabled(bool(settings.UPTIME_WORKER_HEARTBEAT_URL))
    if settings.UPTIME_WORKER_HEARTBEAT_URL:
        set_worker_uptime_heartbeat_success(False)
    await initialize_search(ctx)
    try:
        await refresh_outbox_metrics()
    except Exception as exc:  # noqa: BLE001 - worker can recover while metrics report its dependency state.
        record_worker_failure("outbox_metrics_refresh")
        logger.warning(
            "worker_outbox_metrics_initial_refresh_failed", error_type=type(exc).__name__
        )


async def worker_shutdown(ctx: dict[str, Any]) -> None:
    await stop_worker_metrics(ctx)


async def purge_expired_records(ctx: dict[str, Any]) -> dict[str, int]:
    """Daily housekeeping; failures surface through the existing worker failure alerts."""
    try:
        removed = await run_purge(ctx)
    except Exception as exc:
        record_worker_failure("maintenance_purge")
        capture_exception(exc)
        raise
    record_worker_success("maintenance_purge")
    return removed


async def expire_booking_requests(ctx: dict[str, Any]) -> int:
    """Release slots held by client requests that no admin answered in time."""
    try:
        async with _trusted_session() as db:
            expired = await bookings.expire_overdue_requests(db)
    except Exception as exc:
        record_worker_failure("expire_booking_requests")
        capture_exception(exc)
        raise
    record_worker_success("expire_booking_requests")
    if expired:
        logger.info("booking_requests_expired", count=expired)
    return expired


async def send_booking_reminders(ctx: dict[str, Any]) -> int:
    """Queue reminders before confirmed bookings; the outbox delivers them."""
    try:
        async with _trusted_session() as db:
            queued = await reminders.queue_due_reminders(db)
    except Exception as exc:
        record_worker_failure("send_booking_reminders")
        capture_exception(exc)
        raise
    record_worker_success("send_booking_reminders")
    if queued:
        logger.info("booking_reminders_queued", count=queued)
    return queued


class WorkerSettings:
    functions: ClassVar[list] = [
        process_outbox,
        process_search_outbox,
        purge_expired_records,
        expire_booking_requests,
        send_booking_reminders,
    ]
    on_startup = worker_startup
    on_shutdown = worker_shutdown
    cron_jobs: ClassVar[list] = [
        cron(process_outbox, second={0, 15, 30, 45}, run_at_startup=True),
        cron(process_search_outbox, second=set(range(0, 60, 3)), run_at_startup=True),
        cron(
            expire_booking_requests, minute=set(range(0, 60, 5)), second={30}, run_at_startup=True
        ),
        cron(send_booking_reminders, minute=set(range(2, 60, 5)), second={10}),
        # Quiet hour for most users; a missed run simply catches up the next day.
        cron(purge_expired_records, hour={3}, minute={17}, second={0}),
    ]
    redis_settings = RedisSettings.from_dsn(settings.REDIS_URL)
    max_jobs = 2
