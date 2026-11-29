/** Booking status links remembered on the client's own device (never sent anywhere). */

export type SavedBooking = { reference: string; token: string; starts_at: string };

const KEY = 'chess-academy.bookings';
const LIMIT = 5;

export function savedBookings(): SavedBooking[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedBooking =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as SavedBooking).reference === 'string' &&
        typeof (item as SavedBooking).token === 'string' &&
        typeof (item as SavedBooking).starts_at === 'string',
    );
  } catch {
    return [];
  }
}

export function rememberBooking(booking: SavedBooking) {
  try {
    const others = savedBookings().filter((item) => item.reference !== booking.reference);
    localStorage.setItem(KEY, JSON.stringify([booking, ...others].slice(0, LIMIT)));
  } catch {
    // Private browsing or storage disabled: the copied link still works.
  }
}

export function forgetBooking(reference: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify(savedBookings().filter((item) => item.reference !== reference)));
  } catch {
    // Nothing to clean up.
  }
}

export function statusLink(token: string) {
  // The token stays in the URL fragment, so it never reaches server logs or other sites.
  return `${window.location.origin}/booking-status#${token}`;
}
