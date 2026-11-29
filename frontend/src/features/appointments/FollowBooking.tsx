import { useState } from 'react';
import { BellRing, Check } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { notificationPermission, pushSupport, subscribeToPush } from '../../lib/pwa';
import { useFollowBookingOnDeviceMutation } from './api';

/** Lets a client get a notification on this device when the academy confirms or changes the booking. */
export function FollowBooking({ token, publicKey }: { token: string; publicKey: string | null }) {
  const [follow, result] = useFollowBookingOnDeviceMutation();
  const [state, setState] = useState<'idle' | 'done' | 'denied' | 'failed'>('idle');
  const support = pushSupport();
  if (!publicKey || support === 'unsupported') return null;

  if (support === 'needs-install') {
    return (
      <p className="rounded-lg bg-neutral-50 p-3 text-left text-sm leading-6 text-neutral-600">
        <BellRing size={15} className="mr-1.5 inline text-accent-600" aria-hidden="true" />
        To get a notification on this iPhone, tap <strong>Share</strong> then <strong>Add to Home Screen</strong>, and
        open this page from there.
      </p>
    );
  }

  async function turnOn() {
    if (!publicKey) return;
    try {
      const subscription = await subscribeToPush(publicKey);
      if (!subscription) {
        setState('denied');
        return;
      }
      await follow({ token, subscription }).unwrap();
      setState('done');
    } catch {
      setState('failed');
    }
  }

  if (state === 'done') {
    return (
      <p role="status" className="inline-flex items-center gap-2 text-sm font-medium text-success-700">
        <Check size={16} aria-hidden="true" />
        You’ll get a notification on this device when your booking changes.
      </p>
    );
  }
  const blocked = state === 'denied' || notificationPermission() === 'denied';
  return (
    <div className="space-y-2">
      <Button variant="secondary" disabled={result.isLoading || blocked} onClick={() => void turnOn()}>
        <BellRing size={16} aria-hidden="true" />
        {result.isLoading ? 'Turning on…' : 'Notify me on this device'}
      </Button>
      {blocked && (
        <p className="text-xs text-neutral-500">
          Notifications are blocked for this site. You can allow them in your browser settings, or simply check this
          page again later.
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="text-xs text-danger-700">
          Notifications couldn’t be turned on. Your booking is safe; check this page again later.
        </p>
      )}
    </div>
  );
}
