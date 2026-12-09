import type { Series, SeriesPoint } from './api';

export type SeriesKey = Exclude<keyof SeriesPoint, 'start'>;

export const SERIES_LABELS: Record<SeriesKey, string> = {
  bookings_made: 'Bookings made',
  cancelled: 'Cancelled',
  rescheduled: 'Rescheduled',
  emails_sent: 'Emails sent',
};

const numberFormat = new Intl.NumberFormat('en-IN');
export const formatNumber = (value: number) => numberFormat.format(value);

function parseDay(value: string) {
  const [year = 1970, month = 1, day = 1] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function pointLabel(start: string, granularity: Series['granularity'], long = false) {
  const date = parseDay(start);
  return granularity === 'month'
    ? date.toLocaleDateString(undefined, { month: long ? 'long' : 'short', year: 'numeric' })
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(long ? { weekday: 'short' } : {}) });
}
