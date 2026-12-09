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
  /** Marked "tentative" while the academy hasn't confirmed it yet. */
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

/** Download the demo class as a calendar file; tentative until the academy confirms it. */
export function addToCalendar({
  reference,
  starts_at,
  ends_at,
  coachName,
  confirmed,
}: {
  reference: string;
  starts_at: string;
  ends_at: string;
  coachName: string;
  confirmed: boolean;
}) {
  downloadCalendarFile(
    `chess-demo-${reference}.ics`,
    calendarFile({
      uid: reference,
      title: confirmed ? 'Chess demo class' : 'Chess demo class (awaiting confirmation)',
      description: `Coach: ${coachName}\nBooking reference: ${reference}\nBooked with ${PRODUCT_NAME}`,
      start: new Date(starts_at),
      end: new Date(ends_at),
      tentative: !confirmed,
    }),
  );
}
