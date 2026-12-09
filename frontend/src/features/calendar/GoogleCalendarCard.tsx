import { useState } from 'react';
import { CalendarCheck2, Link2Off } from 'lucide-react';
import { api } from '../../app/store/api';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';

type CalendarStatus = {
  available: boolean;
  connected: boolean;
  account_email: string | null;
  last_synced_at: string | null;
  problem: string | null;
};

const calendarApi = api.injectEndpoints({
  endpoints: (build) => ({
    googleCalendar: build.query<CalendarStatus, void>({ query: () => '/calendar/google', providesTags: ['Security'] }),
    connectGoogleCalendar: build.mutation<{ url: string }, void>({
      query: () => ({ url: '/calendar/google/connect', method: 'POST' }),
    }),
    disconnectGoogleCalendar: build.mutation<void, void>({
      query: () => ({ url: '/calendar/google', method: 'DELETE' }),
      invalidatesTags: ['Security'],
    }),
  }),
});
const { useGoogleCalendarQuery, useConnectGoogleCalendarMutation, useDisconnectGoogleCalendarMutation } = calendarApi;

/** Staff connect their own Google Calendar: bookings appear there, and busy times block bookings. */
export function GoogleCalendarCard() {
  const status = useGoogleCalendarQuery();
  const [connect, connectResult] = useConnectGoogleCalendarMutation();
  const [disconnect, disconnectResult] = useDisconnectGoogleCalendarMutation();
  const [error, setError] = useState('');
  const { notify } = useToast();
  const outcome = new URLSearchParams(window.location.search).get('calendar');
  const data = status.data;
  if (!data) return null;

  return (
    <Card className="p-6" id="calendar">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-heading">Google Calendar</h3>
          <p className="mt-1 text-sm text-neutral-600">
            Your bookings appear in your Google Calendar, and times you’re busy there can’t be booked.
          </p>
        </div>
        <CalendarCheck2 size={20} className="shrink-0 text-neutral-400" aria-hidden="true" />
      </div>
      {outcome === 'connected' && data.connected && (
        <p role="status" className="mt-4 rounded-lg bg-success-50 p-3 text-sm text-success-900">
          Connected. New and changed bookings will appear in your calendar.
        </p>
      )}
      {outcome === 'failed' && (
        <p role="alert" className="mt-4 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          The connection didn’t finish. Please try again, and allow access to your calendar events.
        </p>
      )}
      {!data.available ? (
        <p className="mt-4 rounded-lg bg-neutral-50 p-3 text-sm text-neutral-600">
          Calendar connection isn’t switched on for this service yet.
        </p>
      ) : data.connected ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-neutral-800">
            Connected{data.account_email ? ` as ${data.account_email}` : ''}.
            {data.last_synced_at && (
              <span className="text-neutral-500"> Last update {new Date(data.last_synced_at).toLocaleString()}.</span>
            )}
          </p>
          {data.problem && (
            <p role="alert" className="rounded-lg bg-warning-50 p-3 text-sm text-warning-900">
              {data.problem}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {data.problem && (
              <Button
                disabled={connectResult.isLoading}
                onClick={() =>
                  void connect()
                    .unwrap()
                    .then(({ url }) => window.location.assign(url))
                    .catch((failure: unknown) => setError(apiErrorDetail(failure) ?? 'Couldn’t start the connection.'))
                }
              >
                Reconnect
              </Button>
            )}
            <Button
              variant="secondary"
              disabled={disconnectResult.isLoading}
              onClick={() =>
                void disconnect()
                  .unwrap()
                  .then(() => notify('Google Calendar disconnected.'))
                  .catch((failure: unknown) => setError(apiErrorDetail(failure) ?? 'Couldn’t disconnect.'))
              }
            >
              <Link2Off size={15} aria-hidden="true" />
              Disconnect
            </Button>
          </div>
        </div>
      ) : (
        <Button
          className="mt-4"
          disabled={connectResult.isLoading}
          onClick={() =>
            void connect()
              .unwrap()
              .then(({ url }) => window.location.assign(url))
              .catch((failure: unknown) => setError(apiErrorDetail(failure) ?? 'Couldn’t start the connection.'))
          }
        >
          Connect Google Calendar
        </Button>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
    </Card>
  );
}
