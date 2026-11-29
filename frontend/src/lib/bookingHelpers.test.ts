import { describe, expect, it } from 'vitest';
import { calendarFile } from './ics';
import { normalisedPhone } from './phone';
import { fillTemplate, telLink, whatsappLink, whatsappShareLink } from './whatsapp';

describe('phone numbers', () => {
  it('normalises local numbers using the chosen country', () => {
    expect(normalisedPhone('098765 43210', 'IN')).toBe('+919876543210');
    expect(normalisedPhone('+44 20 7946 0958', '')).toBe('+442079460958');
  });

  it('rejects numbers that cannot be right', () => {
    expect(normalisedPhone('12345', 'IN')).toBeNull();
    expect(normalisedPhone('', 'IN')).toBeNull();
  });
});

describe('WhatsApp follow-up', () => {
  const values = { client: 'Priya', date: 'Sat 6 Dec', time: '10:00 AM', coach: 'Asha', reference: 'TCA-4F7K2M' };

  it('fills every placeholder and leaves other braces alone', () => {
    expect(fillTemplate('Hi {client}, {date} {time} with {coach} ({reference}) {unknown}', values)).toBe(
      'Hi Priya, Sat 6 Dec 10:00 AM with Asha (TCA-4F7K2M) {unknown}',
    );
  });

  it('builds click-to-chat and call links from an international number', () => {
    expect(whatsappLink('+91 98765-43210', 'Hello & welcome')).toBe(
      'https://wa.me/919876543210?text=Hello%20%26%20welcome',
    );
    expect(telLink('+91 98765 43210')).toBe('tel:+919876543210');
    expect(whatsappShareLink('a b')).toBe('https://wa.me/?text=a%20b');
  });
});

describe('calendar file', () => {
  it('is a tentative event until confirmed, with escaped text', () => {
    const file = calendarFile({
      uid: 'TCA-4F7K2M',
      title: 'Demo, chess; class',
      description: 'Line one\nLine two',
      start: new Date('2026-12-05T04:30:00Z'),
      end: new Date('2026-12-05T05:30:00Z'),
      tentative: true,
    });
    expect(file).toContain('DTSTART:20261205T043000Z');
    expect(file).toContain('STATUS:TENTATIVE');
    expect(file).toContain('SUMMARY:Demo\\, chess\\; class');
    expect(file).toContain('DESCRIPTION:Line one\\nLine two');
    expect(file.endsWith('\r\n')).toBe(true);
  });
});
