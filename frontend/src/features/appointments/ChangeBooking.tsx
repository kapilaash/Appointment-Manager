import { useMemo, useState } from 'react';
import { addDays, format } from 'date-fns';
import { CalendarClock, XCircle } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import type { Words } from '../organization/terms';
import {
  useClientCancelBookingMutation,
  useClientRescheduleBookingMutation,
  useClientRescheduleSlotsQuery,
  type BookingStatus,
} from './api';

/** On the client's status page: move or cancel their own booking before the notice deadline. */
export function ChangeBooking({
  token,
  booking,
  words,
  organization,
}: {
  token: string;
  booking: BookingStatus;
  words: Words;
  organization: string;
}) {
  const [mode, setMode] = useState<'idle' | 'move' | 'cancel'>('idle');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [cancel, cancelResult] = useClientCancelBookingMutation();
  const { notify } = useToast();
  const zone = booking.client_timezone;
  const deadline = booking.change_deadline
    ? new Date(booking.change_deadline).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short', timeZone: zone })
    : null;

  if (!booking.can_cancel) {
    if (!booking.change_notice_hours || !['requested', 'confirmed'].includes(booking.status)) return null;
    return (
      <p className="mt-6 border-t border-neutral-100 pt-5 text-left text-sm text-neutral-600">
        Need to change this {words.session}? It’s now less than {booking.change_notice_hours} hours away, so please
        contact {organization} directly.
      </p>
    );
  }

  return (
    <div className="mt-6 border-t border-neutral-100 pt-5 text-left">
      <h3 className="text-sm font-semibold text-neutral-800">Need to change it?</h3>
      <p className="mt-1 text-xs text-neutral-500">You can do it here until {deadline}.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {booking.can_reschedule && (
          <Button
            variant="secondary"
            aria-expanded={mode === 'move'}
            onClick={() => setMode(mode === 'move' ? 'idle' : 'move')}
          >
            <CalendarClock size={16} aria-hidden="true" />
            Move to another time
          </Button>
        )}
        <Button
          variant="ghost"
          className="text-danger-700"
          onClick={() => {
            setError('');
            setMode('cancel');
          }}
        >
          <XCircle size={16} aria-hidden="true" />
          {booking.status === 'requested' ? 'Withdraw request' : `Cancel ${words.session}`}
        </Button>
      </div>
      {mode === 'move' && <MoveBooking token={token} zone={zone} onDone={() => setMode('idle')} />}
      <Dialog
        open={mode === 'cancel'}
        title={booking.status === 'requested' ? 'Withdraw your request?' : `Cancel your ${words.session}?`}
        description={`${organization} will be told, and the time is freed for someone else.`}
        confirmLabel={booking.status === 'requested' ? 'Withdraw request' : `Cancel ${words.session}`}
        cancelLabel="Keep it"
        destructive
        busy={cancelResult.isLoading}
        onClose={() => setMode('idle')}
        onConfirm={() =>
          void cancel({ token, reason: reason.trim() })
            .unwrap()
            .then(() => {
              setMode('idle');
              notify(`Done. ${organization} has been told.`);
            })
            .catch((failure: unknown) => setError(apiErrorDetail(failure) ?? 'That didn’t work. Please try again.'))
        }
      >
        <label className="block text-sm font-medium text-neutral-700">
          Reason <span className="font-normal text-neutral-500">(optional)</span>
          <textarea
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="mt-1.5 block w-full rounded-lg border border-neutral-300 bg-surface px-3 py-2 text-sm"
          />
        </label>
        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
            {error}
          </p>
        )}
      </Dialog>
    </div>
  );
}

/** Calendar date of an instant in a time zone, as yyyy-MM-dd (sortable, used as a key). */
function dayIn(value: Date, zone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    value,
  );
}

function MoveBooking({ token, zone, onDone }: { token: string; zone: string; onDone: () => void }) {
  // One request for the next two weeks, so days without free times can be shown as unavailable
  // and the picker opens on the first day that has some (the notice period often empties tomorrow).
  const days = useMemo(() => Array.from({ length: 15 }, (_unused, index) => addDays(new Date(), index)), []);
  const slots = useClientRescheduleSlotsQuery({
    token,
    start: format(days[0] ?? new Date(), 'yyyy-MM-dd'),
    end: format(days[days.length - 1] ?? new Date(), 'yyyy-MM-dd'),
  });
  const byDay = useMemo(() => {
    const grouped = new Map<string, string[]>();
    for (const value of slots.data?.slots ?? []) {
      const key = dayIn(new Date(value), zone);
      grouped.set(key, [...(grouped.get(key) ?? []), value]);
    }
    return grouped;
  }, [slots.data, zone]);
  const dayKeys = useMemo(() => [...new Set(days.map((item) => dayIn(item, zone)))], [days, zone]);
  const [picked, setPicked] = useState('');
  const day = picked || dayKeys.find((key) => byDay.has(key)) || '';
  const times = byDay.get(day) ?? [];
  const [chosen, setChosen] = useState('');
  const [move, result] = useClientRescheduleBookingMutation();
  const [error, setError] = useState('');
  const { notify } = useToast();
  const label = (key: string, options: Intl.DateTimeFormatOptions) =>
    new Date(`${key}T12:00:00Z`).toLocaleDateString([], { ...options, timeZone: 'UTC' });

  return (
    <div className="mt-4 rounded-xl border border-neutral-200 p-4">
      <p className="text-sm font-medium text-neutral-800">Choose a new day</p>
      {slots.isLoading ? (
        <div className="mt-2 h-28 animate-pulse rounded-lg bg-neutral-100" aria-busy="true" />
      ) : byDay.size === 0 ? (
        <p className="mt-2 text-sm text-neutral-500">No free times in the next two weeks. Please contact us instead.</p>
      ) : (
        <>
          <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
            {dayKeys.map((key) => {
              const free = byDay.has(key);
              return (
                <button
                  key={key}
                  type="button"
                  disabled={!free}
                  aria-pressed={key === day}
                  aria-label={`${label(key, { weekday: 'long', day: 'numeric', month: 'long' })}${free ? '' : ', no free times'}`}
                  onClick={() => {
                    setPicked(key);
                    setChosen('');
                  }}
                  className={`min-w-14 shrink-0 rounded-lg border px-2 py-2 text-center text-xs disabled:cursor-not-allowed disabled:border-dashed disabled:text-neutral-400 ${key === day ? 'border-accent-600 bg-accent-50 text-accent-800' : 'border-neutral-200 text-neutral-700'}`}
                >
                  <span className="block">{label(key, { weekday: 'short' })}</span>
                  <span className="block text-base font-semibold">{label(key, { day: 'numeric' })}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-neutral-500">Times in {zone}</p>
          <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
            {times.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={chosen === value}
                onClick={() => setChosen(value)}
                className={`min-h-10 rounded-lg border text-sm font-semibold ${chosen === value ? 'border-accent-600 bg-accent text-on-accent' : 'border-neutral-200 text-accent-700 hover:bg-accent-50'}`}
              >
                {new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: zone })}
              </button>
            ))}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end">
        <Button
          disabled={!chosen || result.isLoading}
          onClick={() =>
            void move({ token, starts_at: chosen })
              .unwrap()
              .then(() => {
                notify('Moved. You’ll get the new time confirmed here.');
                onDone();
              })
              .catch((failure: unknown) =>
                setError(apiErrorDetail(failure) ?? 'That time couldn’t be booked. Choose another.'),
              )
          }
        >
          {result.isLoading ? 'Moving…' : 'Move to this time'}
        </Button>
      </div>
    </div>
  );
}
