import { useState } from 'react';
import { CalendarCheck2 } from 'lucide-react';
import { savedBookings } from '../../lib/savedBookings';

/** On a client's device (e.g. the installed app opened at the sign-in page), links back to their bookings. */
export function SavedBookingLinks() {
  const [bookings] = useState(savedBookings);
  if (bookings.length === 0) return null;
  return (
    <section aria-label="Your demo bookings" className="mt-7 rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <p className="text-sm font-semibold text-neutral-800">Booked a demo class?</p>
      <ul className="mt-2 space-y-1">
        {bookings.map((booking) => (
          <li key={booking.reference}>
            <a
              href={`/booking-status#${booking.token}`}
              className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-accent-700 hover:bg-surface"
            >
              <CalendarCheck2 size={16} aria-hidden="true" />
              {booking.reference} ·{' '}
              {new Date(booking.starts_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
