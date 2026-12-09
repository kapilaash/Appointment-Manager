import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { BellOff, BellRing, Monitor, Send, Smartphone, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import {
  currentPushSubscription,
  isIos,
  notificationPermission,
  pushSupport,
  subscribeToPush,
  unsubscribeFromPush,
} from '../../lib/pwa';
import {
  useAddPushDeviceMutation,
  useNotificationPreferencesQuery,
  usePushConfigQuery,
  usePushDevicesQuery,
  useRemovePushDeviceMutation,
  useSaveNotificationPreferencesMutation,
  useSendTestPushMutation,
  type NotificationPreferences,
} from './api';

const PREFERENCES: { key: keyof NotificationPreferences; label: string; hint: string; adminOnly?: boolean }[] = [
  {
    key: 'booking_requests',
    label: 'New booking requests',
    hint: 'Someone asked to book, or a request expired unanswered.',
    adminOnly: true,
  },
  {
    key: 'change_requests',
    label: 'Change requests from your team',
    hint: 'Waiting for approval, approved or not approved.',
  },
  { key: 'booking_updates', label: 'Bookings with me', hint: 'Confirmed, moved or cancelled bookings.' },
];

/** Profile section: turn push on for this device, test it, and choose what to be told about. */
export function NotificationSettings({ isAdmin }: { isAdmin: boolean }) {
  const config = usePushConfigQuery();
  const devices = usePushDevicesQuery();
  const preferences = useNotificationPreferencesQuery();
  const [addDevice, addResult] = useAddPushDeviceMutation();
  const [removeDevice] = useRemovePushDeviceMutation();
  const [sendTest, testResult] = useSendTestPushMutation();
  const [savePreferences] = useSaveNotificationPreferencesMutation();
  const { notify } = useToast();
  const [thisEndpoint, setThisEndpoint] = useState<string | null>(null);
  const [error, setError] = useState('');
  const support = pushSupport();
  const permission = notificationPermission();
  const location = useLocation();

  // The bell and dashboard link to /profile#notifications; bring this section into view.
  useEffect(() => {
    if (location.hash === '#notifications') {
      document.getElementById('notifications')?.scrollIntoView({ block: 'start' });
    }
  }, [location.hash]);

  useEffect(() => {
    let active = true;
    void currentPushSubscription().then((subscription) => {
      if (active) setThisEndpoint(subscription?.endpoint ?? null);
    });
    return () => {
      active = false;
    };
  }, []);

  const thisDevice = thisEndpoint
    ? devices.data?.find((device) => thisEndpoint.endsWith(device.endpoint_hint))
    : undefined;
  const serverReady = config.data?.enabled && config.data.public_key;

  async function turnOn() {
    setError('');
    if (!config.data?.public_key) return;
    try {
      const subscription = await subscribeToPush(config.data.public_key);
      if (!subscription) {
        setError('Notifications were not allowed. You can allow them in this browser’s site settings.');
        return;
      }
      await addDevice(subscription).unwrap();
      setThisEndpoint(subscription.endpoint);
      notify('Notifications are on for this device.');
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'Notifications could not be turned on. Try again in a moment.');
    }
  }

  async function turnOff() {
    setError('');
    const endpoint = await unsubscribeFromPush();
    const match = endpoint ? devices.data?.find((device) => endpoint.endsWith(device.endpoint_hint)) : thisDevice;
    if (match) await removeDevice(match.id);
    setThisEndpoint(null);
    notify('Notifications are off for this device.');
  }

  async function test() {
    setError('');
    try {
      const result = await sendTest().unwrap();
      notify(
        result.delivered > 0
          ? `Test sent to ${result.delivered} of ${result.devices} device${result.devices === 1 ? '' : 's'}.`
          : 'The test could not reach your devices. Turn notifications off and on again.',
      );
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The test notification could not be sent.');
    }
  }

  return (
    <Card id="notifications" className="scroll-mt-24 p-5 sm:p-6">
      <h3 className="text-lg font-semibold text-heading">Notifications</h3>
      <p className="mt-1 text-sm text-neutral-500">
        Get an alert on your phone or computer when something needs you. Everything also appears under the bell at the
        top of the page.
      </p>

      <div className="mt-5 rounded-xl border border-neutral-200 p-4">
        <p className="text-sm font-semibold text-neutral-800">This device</p>
        {!serverReady ? (
          <p className="mt-1 text-sm text-neutral-600">
            Push notifications aren’t set up on this server yet. You’ll still see everything under the bell.
          </p>
        ) : support === 'needs-install' ? (
          <p className="mt-1 text-sm leading-6 text-neutral-600">
            On iPhone and iPad, first add this app to your Home Screen: tap <strong>Share</strong>, then{' '}
            <strong>Add to Home Screen</strong>. Open it from the new icon and come back here.
          </p>
        ) : support === 'unsupported' ? (
          <p className="mt-1 text-sm text-neutral-600">
            This browser can’t receive notifications. Try Chrome, Edge, Firefox or Safari.
          </p>
        ) : thisDevice ? (
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="inline-flex items-center gap-2 text-sm font-medium text-success-700">
              <BellRing size={16} aria-hidden="true" />
              Notifications are on
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={testResult.isLoading} onClick={() => void test()}>
                <Send size={15} aria-hidden="true" />
                {testResult.isLoading ? 'Sending…' : 'Send test notification'}
              </Button>
              <Button variant="ghost" onClick={() => void turnOff()}>
                <BellOff size={15} aria-hidden="true" />
                Turn off
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-neutral-600">
              {permission === 'denied'
                ? 'Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.'
                : 'Notifications are off on this device.'}
            </p>
            <Button disabled={addResult.isLoading || permission === 'denied'} onClick={() => void turnOn()}>
              <BellRing size={15} aria-hidden="true" />
              {addResult.isLoading ? 'Turning on…' : 'Turn on notifications'}
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-danger-700">
            {error}
          </p>
        )}
      </div>

      {(devices.data?.length ?? 0) > 0 && (
        <div className="mt-5">
          <p className="text-sm font-semibold text-neutral-800">Your devices</p>
          <ul className="mt-2 divide-y divide-neutral-100 rounded-xl border border-neutral-200">
            {devices.data?.map((device) => {
              const phone = /Android|iPhone|iPad/.test(device.label);
              const Icon = phone ? Smartphone : Monitor;
              return (
                <li key={device.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon size={18} className="shrink-0 text-neutral-500" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-neutral-800">
                        {device.label}
                        {device.id === thisDevice?.id ? ' (this device)' : ''}
                      </span>
                      <span className="block text-xs text-neutral-500">
                        {device.failing
                          ? 'Recent notifications didn’t arrive'
                          : device.last_success_at
                            ? `Last notified ${new Date(device.last_success_at).toLocaleDateString()}`
                            : `Added ${new Date(device.created_at).toLocaleDateString()}`}
                      </span>
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void removeDevice(device.id)}
                    aria-label={`Remove ${device.label}`}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-neutral-500 hover:bg-danger-50 hover:text-danger-700"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <fieldset className="mt-5">
        <legend className="text-sm font-semibold text-neutral-800">Tell me about</legend>
        <div className="mt-2 space-y-1">
          {PREFERENCES.filter((item) => isAdmin || !item.adminOnly).map((item) => (
            <label key={item.key} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-1 py-2">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-neutral-300 accent-accent-600"
                checked={preferences.data?.[item.key] ?? true}
                disabled={!preferences.data}
                onChange={(event) =>
                  preferences.data && void savePreferences({ ...preferences.data, [item.key]: event.target.checked })
                }
              />
              <span>
                <span className="block text-sm font-medium text-neutral-800">{item.label}</span>
                <span className="block text-xs text-neutral-500">{item.hint}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-neutral-500">
          Account security alerts (password or sign-in changes) are always sent.
          {isIos() ? ' On iPhone, notifications work only from the Home Screen app.' : ''}
        </p>
      </fieldset>
    </Card>
  );
}
