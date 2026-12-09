import { useEffect, useState, useSyncExternalStore } from 'react';
import { CalendarPlus, CheckCircle2, Clock3, ExternalLink, Hourglass, MessageCircle, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { addToCalendar } from '../../lib/ics';
import { forgetBooking, rememberBooking } from '../../lib/savedBookings';
import { whatsappLink } from '../../lib/whatsapp';
import { useBookingStatusQuery, type AppointmentStatus } from './api';
import { LegalLinks } from '../legal/TermsCheckbox';
import { ChangeBooking } from './ChangeBooking';
import { EraseMyDetails } from './EraseMyDetails';
import { FollowBooking } from './FollowBooking';
import { PRODUCT_NAME } from '../../lib/brand';
import { wordsFrom } from '../organization/terms';
import { brandStyle } from '../organization/branding';
import { OrganizationMark } from '../organization/OrganizationMark';

const STATUS_VIEW: Record<AppointmentStatus, { label: string; tone: string; icon: typeof Clock3 }> = {
  requested: { label: 'Waiting for confirmation', tone: 'bg-warning-100 text-warning-900', icon: Hourglass },
  confirmed: { label: 'Confirmed', tone: 'bg-success-100 text-success-800', icon: CheckCircle2 },
  completed: { label: 'Completed', tone: 'bg-success-100 text-success-800', icon: CheckCircle2 },
  no_show: { label: 'Missed', tone: 'bg-neutral-100 text-neutral-700', icon: XCircle },
  declined: { label: 'Not confirmed', tone: 'bg-neutral-100 text-neutral-700', icon: XCircle },
  expired: { label: 'Expired', tone: 'bg-neutral-100 text-neutral-700', icon: XCircle },
  cancelled: { label: 'Cancelled', tone: 'bg-neutral-100 text-neutral-700', icon: XCircle },
};

function tokenFromHash() {
  return window.location.hash.replace(/^#/, '').trim();
}

function onHashChange(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

/** Public page behind a client's private link: /booking-status#<token>. No account needed. */
export function BookingStatusPage() {
  // Opening another status link in the same tab only changes the #fragment, so follow it.
  const token = useSyncExternalStore(onHashChange, tokenFromHash, () => '');
  const [erased, setErased] = useState(false);
  const status = useBookingStatusQuery(token, {
    skip: token.length < 20 || erased,
    pollingInterval: 60_000,
    skipPollingIfUnfocused: true,
    refetchOnFocus: true,
  });
  const booking = status.data;
  const w = wordsFrom(booking?.terms);
  const organization = booking?.organization_name || 'the organisation';

  // Remember the link on this device so it can be found again (e.g. from the installed app).
  useEffect(() => {
    if (booking && token) rememberBooking({ reference: booking.reference, token, starts_at: booking.starts_at });
  }, [booking, token]);

  const view = booking ? STATUS_VIEW[booking.status] : null;
  const when = booking
    ? new Date(booking.starts_at).toLocaleString([], {
        dateStyle: 'full',
        timeStyle: 'short',
        timeZone: booking.client_timezone,
      })
    : '';

  return (
    <main
      style={brandStyle(booking?.branding?.brand_color)}
      className="min-h-screen bg-neutral-50 px-4 py-8 sm:px-6 sm:py-12"
    >
      <div className="mx-auto max-w-xl">
        <header className="mb-8 flex items-center gap-3">
          <OrganizationMark branding={booking?.branding} name={booking?.organization_name} />
          <div>
            <p className="text-xs font-medium uppercase tracking-[.14em] text-neutral-500">
              {booking?.organization_name || PRODUCT_NAME}
            </p>
            <h1 className="text-lg font-semibold text-heading">Your {w.session}</h1>
          </div>
        </header>

        {erased ? (
          <Card className="p-6 text-center sm:p-8">
            <CheckCircle2 size={28} className="mx-auto text-success-600" aria-hidden="true" />
            <h2 className="mt-3 text-lg font-semibold text-heading">Your details have been deleted</h2>
            <p className="mt-2 text-sm leading-6 text-neutral-600">
              {organization} no longer has your name, contact details or answers for this booking.
            </p>
          </Card>
        ) : token.length < 20 || status.isError ? (
          <Card className="p-6 text-center sm:p-8">
            <h2 className="text-lg font-semibold text-heading">This link isn’t working</h2>
            <p className="mt-2 text-sm leading-6 text-neutral-600">
              It may be incomplete or expired. Check that you copied the whole link, or contact the organisation with
              your booking reference.
            </p>
            <Link
              to="/book-demo"
              className="mt-5 inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-on-accent"
            >
              Book again
            </Link>
          </Card>
        ) : !booking || !view ? (
          <Card className="space-y-3 p-6 sm:p-8" aria-busy="true">
            <div className="h-6 w-40 animate-pulse rounded bg-neutral-100" />
            <div className="h-4 w-full animate-pulse rounded bg-neutral-100" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-neutral-100" />
          </Card>
        ) : (
          <Card className="ui-enter p-6 sm:p-8">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold ${view.tone}`}
            >
              <view.icon size={15} aria-hidden="true" />
              {view.label}
            </span>
            <h2 className="mt-4 text-xl font-semibold text-heading">
              {booking.client_first_name ? `${booking.client_first_name}’s demo` : 'Demo class'} with{' '}
              {booking.coach_name}
            </h2>
            <p className="mt-1 text-sm text-neutral-700">{when}</p>
            <p className="mt-1 text-xs text-neutral-500">
              Reference <span className="font-mono font-semibold text-neutral-700">{booking.reference}</span> · times in{' '}
              {booking.client_timezone}
            </p>

            <p className="mt-5 rounded-lg bg-neutral-50 p-3 text-sm leading-6 text-neutral-700" role="status">
              {booking.next_steps}
              {booking.reason ? (
                <span className="mt-1 block">
                  <span className="font-medium">Note from {organization}:</span> {booking.reason}
                </span>
              ) : null}
            </p>

            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {booking.meeting_url && (
                <a
                  href={booking.meeting_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-on-accent"
                >
                  <ExternalLink size={16} aria-hidden="true" />
                  Open meeting link
                </a>
              )}
              {(booking.status === 'requested' || booking.status === 'confirmed') && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    addToCalendar({
                      sessionName: w.Session,
                      staffName: w.Staff,
                      reference: booking.reference,
                      starts_at: booking.starts_at,
                      ends_at: booking.ends_at,
                      coachName: booking.coach_name,
                      confirmed: booking.status === 'confirmed',
                    })
                  }
                >
                  <CalendarPlus size={16} aria-hidden="true" />
                  Add to calendar
                </Button>
              )}
              {booking.academy_contact_phone && (
                <a
                  href={whatsappLink(
                    booking.academy_contact_phone,
                    `Hello, I'm asking about my ${w.session}. Reference: ${booking.reference}`,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-success-800 ring-1 ring-inset ring-success-200 hover:bg-success-50"
                >
                  <MessageCircle size={16} aria-hidden="true" />
                  WhatsApp {organization}
                </a>
              )}
              {(booking.status === 'declined' || booking.status === 'expired') && (
                <Link
                  to="/book-demo"
                  className="inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-on-accent"
                >
                  Choose another time
                </Link>
              )}
            </div>

            {booking.push_public_key && (booking.status === 'requested' || booking.status === 'confirmed') && (
              <div className="mt-6 border-t border-neutral-100 pt-5">
                <FollowBooking token={token} publicKey={booking.push_public_key} />
              </div>
            )}
            <ChangeBooking token={token} booking={booking} words={w} organization={organization} />
            <EraseMyDetails
              token={token}
              organization={organization}
              onErased={() => {
                forgetBooking(booking.reference);
                setErased(true);
              }}
            />
          </Card>
        )}
        <p className="mx-auto mt-8 max-w-md text-center text-xs leading-5 text-neutral-500">
          Keep this link private: anyone with it can see this booking. It stops working 30 days after the {w.session}.
        </p>
        <LegalLinks className="mt-3" />
      </div>
    </main>
  );
}
