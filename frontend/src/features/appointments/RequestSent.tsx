import { useState } from 'react';
import { CalendarPlus, Check, Copy, Hourglass, MessageCircle } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { addToCalendar } from '../../lib/ics';
import { statusLink } from '../../lib/savedBookings';
import { whatsappLink } from '../../lib/whatsapp';
import type { PublicBookingReceipt } from './api';
import { FollowBooking } from './FollowBooking';
import type { Words } from '../organization/terms';

/** Shown to a client right after they send a booking request. */
export function RequestSent({
  receipt,
  coachName,
  organizationName,
  words,
  clientTimezone,
  contactPhone,
  publicKey,
  onBookAnother,
}: {
  receipt: PublicBookingReceipt;
  coachName: string;
  organizationName: string;
  words: Words;
  clientTimezone: string;
  contactPhone: string | null;
  publicKey: string | null;
  onBookAnother: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const link = receipt.status_token ? statusLink(receipt.status_token) : null;
  const when = new Date(receipt.starts_at).toLocaleString([], {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: clientTimezone,
  });

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Card className="mx-auto max-w-xl p-6 text-center sm:p-8">
      <span className="text-warning-800 mx-auto grid h-14 w-14 place-items-center rounded-full bg-warning-100">
        <Hourglass size={24} aria-hidden="true" />
      </span>
      <h3 className="mt-5 text-xl font-semibold text-heading">Request sent</h3>
      <p className="mt-2 text-sm leading-6 text-neutral-600">
        Thank you! {organizationName} will contact you by WhatsApp or phone to confirm your {words.session} with{' '}
        {coachName} on <span className="font-medium text-neutral-800">{when}</span>.
      </p>
      <div className="mx-auto mt-5 max-w-xs rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3">
        <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">Your booking reference</p>
        <p className="mt-1 font-mono text-2xl font-semibold tracking-wider text-heading">{receipt.reference}</p>
        <p className="mt-1 text-xs text-neutral-500">Quote it if you call or message {organizationName}.</p>
      </div>

      <div className="mt-6 flex flex-col items-stretch gap-2 sm:flex-row sm:justify-center">
        {link && (
          <Button variant="secondary" onClick={() => void copyLink()}>
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            {copied ? 'Link copied' : 'Copy status link'}
          </Button>
        )}
        <Button
          variant="secondary"
          onClick={() =>
            addToCalendar({
              reference: receipt.reference,
              starts_at: receipt.starts_at,
              ends_at: receipt.ends_at,
              coachName,
              confirmed: false,
              sessionName: words.Session,
              staffName: words.Staff,
            })
          }
        >
          <CalendarPlus size={16} aria-hidden="true" />
          Add to calendar
        </Button>
      </div>
      {link && (
        <p className="mt-3 text-xs leading-5 text-neutral-500">
          The status link shows whether your request is confirmed. Keep it private; anyone with it can see this booking.{' '}
          <a href={link} className="font-medium text-accent-700 underline underline-offset-2">
            Open status page
          </a>
        </p>
      )}

      {receipt.status_token && (
        <div className="mt-5 flex justify-center">
          <FollowBooking token={receipt.status_token} publicKey={publicKey} />
        </div>
      )}
      {contactPhone && (
        <a
          href={whatsappLink(contactPhone, `Hello, I sent a ${words.session} request. Reference: ${receipt.reference}`)}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-success-800 hover:bg-success-50"
        >
          <MessageCircle size={16} aria-hidden="true" />
          Message {organizationName} on WhatsApp
        </a>
      )}
      <div className="mt-6 border-t border-neutral-100 pt-5">
        <Button variant="ghost" onClick={onBookAnother}>
          Book another {words.session}
        </Button>
      </div>
    </Card>
  );
}
