import { useState } from 'react';
import { formatInTimeZone } from 'date-fns-tz';
import { Check, Copy, Hourglass, Inbox, MessageCircle, Phone, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import { cn } from '../../lib/cn';
import { useNow } from '../../lib/useNow';
import { fillTemplate, telLink, whatsappLink, type TemplateValues } from '../../lib/whatsapp';
import {
  useAppointmentsQuery,
  useConfirmBookingRequestMutation,
  useDeclineBookingRequestMutation,
  useSettingsQuery,
  type Appointment,
  type AppointmentStatus,
} from '../appointments/api';
import { useWords } from '../organization/useWords';

const views: { id: Extract<AppointmentStatus, 'requested' | 'declined' | 'expired'>; label: string }[] = [
  { id: 'requested', label: 'Waiting' },
  { id: 'declined', label: 'Declined' },
  { id: 'expired', label: 'Expired' },
];

const FALLBACK_CONFIRM =
  'Hello {client}, your booking with {coach} on {date} at {time} is confirmed. Booking reference: {reference}.';
const FALLBACK_DECLINE =
  "Hello {client}, sorry, we can't confirm your booking on {date} at {time}. Would another time suit you? Booking reference: {reference}.";

function templateValues(item: Appointment): TemplateValues {
  const zone = item.student?.timezone || item.instructor_timezone;
  return {
    client: item.student?.parent_name || item.student?.name || 'there',
    date: formatInTimeZone(new Date(item.starts_at), zone, 'EEEE d MMMM'),
    time: formatInTimeZone(new Date(item.starts_at), zone, 'h:mm a zzz'),
    coach: item.instructor_name,
    reference: item.reference,
  };
}

function timeLeft(until: string | null | undefined, now: number) {
  if (!until) return null;
  const minutes = Math.round((new Date(until).getTime() - now) / 60_000);
  if (minutes <= 0) return 'Hold ending now';
  if (minutes < 60) return `Held for ${minutes} more min`;
  const hours = Math.floor(minutes / 60);
  return `Held for ${hours} h ${minutes % 60} min more`;
}

/** Client booking requests: contact the client, then confirm or decline. */
export function BookingRequestsPanel() {
  const w = useWords();
  const [searchParams] = useSearchParams();
  const highlighted = searchParams.get('ref');
  const [view, setView] = useState<(typeof views)[number]['id']>(() => {
    const requested = searchParams.get('status');
    return requested === 'declined' || requested === 'expired' ? requested : 'requested';
  });
  const requests = useAppointmentsQuery(
    { status: view },
    { pollingInterval: 30_000, skipPollingIfUnfocused: true, refetchOnFocus: true },
  );
  const settings = useSettingsQuery();
  const [confirm, confirmResult] = useConfirmBookingRequestMutation();
  const [decline, declineResult] = useDeclineBookingRequestMutation();
  const [declineTarget, setDeclineTarget] = useState<Appointment | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [error, setError] = useState('');
  const { notify } = useToast();
  const now = useNow(30_000);
  const busy = confirmResult.isLoading || declineResult.isLoading;
  const items = [...(requests.currentData ?? [])].sort((a, b) =>
    view === 'requested'
      ? new Date(a.hold_expires_at ?? a.starts_at).getTime() - new Date(b.hold_expires_at ?? b.starts_at).getTime()
      : new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime(),
  );

  function message(item: Appointment, kind: 'confirm' | 'decline') {
    const template =
      kind === 'confirm'
        ? settings.data?.whatsapp_confirm_template || FALLBACK_CONFIRM
        : settings.data?.whatsapp_decline_template || FALLBACK_DECLINE;
    return fillTemplate(template, templateValues(item));
  }

  async function copyMessage(item: Appointment, kind: 'confirm' | 'decline') {
    try {
      await navigator.clipboard.writeText(message(item, kind));
      notify('Message copied. Paste it into SMS or any chat app.');
    } catch {
      notify('Copying isn’t allowed in this browser. Use the WhatsApp button instead.', 'info');
    }
  }

  async function confirmRequest(item: Appointment) {
    setError('');
    try {
      await confirm(item.id).unwrap();
      notify(`Confirmed ${item.reference}. The ${w.staff} has been notified.`);
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The request could not be confirmed. Refresh and try again.');
    }
  }

  async function confirmDecline() {
    if (!declineTarget) return;
    setError('');
    try {
      await decline({ id: declineTarget.id, reason: declineReason.trim() }).unwrap();
      notify(`Declined ${declineTarget.reference}. The time is free again.`);
      setDeclineTarget(null);
      setDeclineReason('');
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The request could not be declined. Refresh and try again.');
    }
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Filter booking requests" className="flex flex-wrap gap-2">
        {views.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={view === item.id}
            onClick={() => setView(item.id)}
            className={cn(
              'min-h-10 rounded-full px-4 text-sm font-semibold transition',
              view === item.id
                ? 'bg-accent text-on-accent shadow-sm'
                : 'bg-surface text-neutral-600 ring-1 ring-inset ring-neutral-200 hover:bg-neutral-50',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}

      {requests.isLoading ? (
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-2xl bg-surface" />
          ))}
        </div>
      ) : requests.isError ? (
        <Card className="p-6">
          <p role="alert" className="text-sm text-danger-700">
            Booking requests could not be loaded.
          </p>
          <Button variant="secondary" className="mt-3" onClick={() => void requests.refetch()}>
            Retry
          </Button>
        </Card>
      ) : items.length === 0 ? (
        <Card className="grid place-items-center gap-2 p-12 text-center">
          <Inbox size={28} className="text-neutral-300" aria-hidden="true" />
          <p className="font-medium text-neutral-700">
            {view === 'requested' ? `No ${w.client} requests waiting` : 'Nothing here yet'}
          </p>
          {view === 'requested' && (
            <p className="max-w-sm text-sm text-neutral-500">
              When {w.aClient} books on your booking page, the request appears here and every admin is notified.
            </p>
          )}
        </Card>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const student = item.student;
            const clientZone = student?.timezone || item.instructor_timezone;
            const phone = student?.phone ?? null;
            const hold = timeLeft(item.hold_expires_at, now);
            return (
              <Card
                key={item.id}
                className={cn(
                  'ui-enter p-5 sm:p-6',
                  highlighted === item.reference && 'ring-2 ring-accent-400 ring-offset-2 ring-offset-canvas',
                )}
              >
                <article aria-label={`Booking request ${item.reference}`} className="space-y-4">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wide text-accent-700">
                        {w.Session} request · <span className="font-mono">{item.reference}</span>
                      </p>
                      <h3 className="mt-1 font-semibold text-heading">{student?.name ?? `Deleted ${w.client}`}</h3>
                      {student?.parent_name && (
                        <p className="text-sm text-neutral-600">Parent / guardian: {student.parent_name}</p>
                      )}
                    </div>
                    {view === 'requested' && hold && (
                      <span className="inline-flex shrink-0 items-center gap-1 self-start rounded-full bg-warning-50 px-2.5 py-1 text-xs font-medium text-warning-900">
                        <Hourglass size={12} aria-hidden="true" />
                        {hold}
                      </span>
                    )}
                  </div>

                  <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-xs text-neutral-500">{w.Staff}</dt>
                      <dd className="font-medium text-neutral-800">{item.instructor_name}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-neutral-500">{w.Staff}’s time</dt>
                      <dd className="font-medium text-neutral-800">
                        {formatInTimeZone(new Date(item.starts_at), item.instructor_timezone, 'EEE d MMM, h:mm a zzz')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-neutral-500">Contact</dt>
                      <dd className="font-medium text-neutral-800">
                        {phone ?? 'No phone'}
                        {phone && student?.whatsapp ? ' · WhatsApp' : ''}
                        {student?.email ? <span className="block font-normal">{student.email}</span> : null}
                      </dd>
                    </div>
                    {clientZone !== item.instructor_timezone && (
                      <div>
                        <dt className="text-xs text-neutral-500">{w.Client}’s time</dt>
                        <dd className="font-medium text-neutral-800">
                          {formatInTimeZone(new Date(item.starts_at), clientZone, 'EEE d MMM, h:mm a zzz')}
                        </dd>
                      </div>
                    )}
                  </dl>
                  {item.decline_reason && (
                    <p className="rounded-lg border-l-4 border-neutral-300 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
                      <span className="font-medium">Reason given:</span> {item.decline_reason}
                    </p>
                  )}

                  {view === 'requested' && (
                    <div className="space-y-3 border-t border-neutral-100 pt-4">
                      <p className="text-xs text-neutral-500">
                        1. Contact the client · 2. Confirm or decline. Confirming notifies the coach.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {phone && student?.whatsapp && (
                          <a
                            href={whatsappLink(phone, message(item, 'confirm'))}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-success-50 px-4 text-sm font-semibold text-success-800 ring-1 ring-inset ring-success-200 hover:bg-success-100"
                          >
                            <MessageCircle size={16} aria-hidden="true" />
                            WhatsApp
                          </a>
                        )}
                        {phone && (
                          <a
                            href={telLink(phone)}
                            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold text-neutral-700 ring-1 ring-inset ring-neutral-300 hover:bg-neutral-50"
                          >
                            <Phone size={16} aria-hidden="true" />
                            Call
                          </a>
                        )}
                        <Button variant="ghost" onClick={() => void copyMessage(item, 'confirm')}>
                          <Copy size={16} aria-hidden="true" />
                          Copy message
                        </Button>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                        <Link
                          to={`/calendar?appointment=${item.id}`}
                          className="inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-semibold text-neutral-600 hover:bg-neutral-100"
                        >
                          View in calendar
                        </Link>
                        <Button
                          variant="secondary"
                          disabled={busy}
                          onClick={() => {
                            setDeclineTarget(item);
                            setDeclineReason('');
                            setError('');
                          }}
                        >
                          <X size={15} aria-hidden="true" />
                          Decline
                        </Button>
                        <Button disabled={busy} onClick={() => void confirmRequest(item)}>
                          <Check size={15} aria-hidden="true" />
                          Confirm booking
                        </Button>
                      </div>
                    </div>
                  )}
                  {view === 'declined' && phone && student?.whatsapp && (
                    <div className="flex flex-wrap gap-2 border-t border-neutral-100 pt-4">
                      <a
                        href={whatsappLink(phone, message(item, 'decline'))}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold text-success-800 ring-1 ring-inset ring-success-200 hover:bg-success-50"
                      >
                        <MessageCircle size={16} aria-hidden="true" />
                        Send the “can’t confirm” message
                      </a>
                    </div>
                  )}
                </article>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog
        open={Boolean(declineTarget)}
        title="Decline this request?"
        description={
          declineTarget
            ? `The time is released for other bookings. If ${declineTarget.student?.name ?? `the ${w.client}`} follows the booking, they see the reason on their status page.`
            : undefined
        }
        confirmLabel="Decline request"
        cancelLabel="Go back"
        destructive
        busy={declineResult.isLoading}
        onClose={() => setDeclineTarget(null)}
        onConfirm={() => void confirmDecline()}
      >
        <label className="block text-sm font-medium text-neutral-700">
          Reason for the {w.client} (optional)
          <textarea
            autoFocus
            maxLength={1000}
            value={declineReason}
            onChange={(event) => setDeclineReason(event.target.value)}
            placeholder={`For example, the ${w.staff} is away that week. Please choose another day.`}
            className="mt-2 block min-h-24 w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-sm"
          />
        </label>
      </Dialog>
    </div>
  );
}
