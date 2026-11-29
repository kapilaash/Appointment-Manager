import { BellRing } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePushConfigQuery, usePushDevicesQuery } from './api';

/** Warns an admin who would miss new client requests: no device with notifications on. */
export function AlertReadiness() {
  const config = usePushConfigQuery();
  const devices = usePushDevicesQuery(undefined, { skip: !config.data?.enabled });
  if (!config.data?.enabled || !devices.data || devices.data.length > 0) return null;
  const emailOff = config.data.email_enabled === false;
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-xl border border-warning-200 bg-warning-50 p-4 text-sm text-warning-900 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="flex items-start gap-2">
        <BellRing size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
        {emailOff
          ? 'Email is off, so new client requests only reach you in the app. Turn on notifications on your phone or computer so you hear about them.'
          : 'Turn on notifications on your phone or computer to hear about new client requests straight away.'}
      </p>
      <Link
        to="/profile#notifications"
        className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-surface px-4 font-semibold text-warning-900 ring-1 ring-inset ring-warning-300 hover:bg-warning-100"
      >
        Turn on notifications
      </Link>
    </div>
  );
}
