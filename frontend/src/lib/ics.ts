import { PRODUCT_NAME } from './brand';

/** A calendar file (RFC 5545) the client can add to Google, Apple or Outlook calendars. */

function stamp(date: Date) {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

function escapeText(value: string) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/[,;]/g, (char) => `\\${char}`);
}

export function calendarFile({
  uid,
  title,
  description,
  start,
  end,
  tentative,
}: {
  uid: string;
  title: string;
  description: string;
  start: Date;
  end: Date;
  /** Marked "tentative" until the organisation confirms it. */
  tentative: boolean;
}) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${PRODUCT_NAME}//Booking//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}@thirumal-chess-academy`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${escapeText(title)}`,
    `DESCRIPTION:${escapeText(description)}`,
    `STATUS:${tentative ? 'TENTATIVE' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.join('\r\n')}\r\n`;
}

export function downloadCalendarFile(filename: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Download the booking as a calendar file; tentative until the organisation confirms it. */
export function addToCalendar({
  reference,
  starts_at,
  ends_at,
  coachName,
  confirmed,
  sessionName = 'Appointment',
  staffName = 'Coach',
}: {
  reference: string;
  starts_at: string;
  ends_at: string;
  coachName: string;
  confirmed: boolean;
  /** The organisation's words, e.g. "Demo class" and "Coach". */
  sessionName?: string;
  staffName?: string;
}) {
  downloadCalendarFile(
    `booking-${reference}.ics`,
    calendarFile({
      uid: reference,
      title: confirmed ? sessionName : `${sessionName} (awaiting confirmation)`,
      description: `${staffName}: ${coachName}\nBooking reference: ${reference}\nBooked with ${PRODUCT_NAME}`,
      start: new Date(starts_at),
      end: new Date(ends_at),
      tentative: !confirmed,
    }),
  );
}
