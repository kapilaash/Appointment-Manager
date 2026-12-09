import { useState } from 'react';
import { Save } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useMeQuery } from '../auth/api';
import { AppearancePage } from '../appearance/AppearancePage';
import { apiErrorDetail } from '../../lib/apiError';
import { fillTemplate } from '../../lib/whatsapp';
import { useSaveSettingsMutation, useSettingsQuery, type AcademySettings } from '../appointments/api';
import { usePushConfigQuery } from '../notifications/api';
import { useWords } from '../organization/useWords';

type Settings = AcademySettings;

const defaults: Settings = {
  demo_duration_minutes: 60,
  slot_interval_minutes: 30,
  buffer_before_minutes: 0,
  buffer_after_minutes: 0,
  request_hold_hours: 24,
  reminder_first_hours: 24,
  reminder_second_hours: 2,
  client_change_notice_hours: 24,
  academy_contact_phone: '',
  whatsapp_confirm_template: '',
  whatsapp_decline_template: '',
};

type NumberKey = {
  [K in keyof Settings]: Settings[K] extends number ? K : never;
}[keyof Settings];

const fields: { key: NumberKey; label: string; min: number; max: number }[] = [
  { key: 'demo_duration_minutes', label: 'Duration (minutes)', min: 15, max: 180 },
  { key: 'slot_interval_minutes', label: 'Start time interval (minutes)', min: 5, max: 180 },
  { key: 'buffer_before_minutes', label: 'Break before (minutes)', min: 0, max: 120 },
  { key: 'buffer_after_minutes', label: 'Break after (minutes)', min: 0, max: 120 },
  { key: 'request_hold_hours', label: 'Hold a booking request for (hours)', min: 1, max: 168 },
  { key: 'reminder_first_hours', label: 'First reminder (hours before, 0 = off)', min: 0, max: 168 },
  { key: 'reminder_second_hours', label: 'Second reminder (hours before, 0 = off)', min: 0, max: 168 },
  {
    key: 'client_change_notice_hours',
    label: 'Clients can cancel or move online until (hours before, 0 = never)',
    min: 0,
    max: 336,
  },
];

const PREVIEW = {
  client: 'Priya',
  date: 'Saturday 6 December',
  time: '10:00 AM IST',
  coach: 'Coach Asha',
  reference: 'TCA-4F7K2M',
};

export function SettingsPage() {
  const currentUser = useMeQuery();
  if (currentUser.data?.role === 'instructor') return <AppearancePage />;
  if (!currentUser.data)
    return (
      <div role="status" className="grid min-h-64 place-items-center text-sm text-neutral-500">
        Loading settings…
      </div>
    );
  return <AcademySettingsPage />;
}

function AcademySettingsPage() {
  const w = useWords();
  const query = useSettingsQuery();
  const [save, result] = useSaveSettingsMutation();
  const [values, setValues] = useState<Settings>(defaults);

  const [loaded, setLoaded] = useState(query.data);
  if (query.data && query.data !== loaded) {
    setLoaded(query.data);
    // Fields an older server doesn't send yet keep their defaults.
    setValues({ ...defaults, ...query.data });
  }

  const push = usePushConfigQuery();

  function change(key: NumberKey, value: string) {
    setValues((current) => ({ ...current, [key]: Number(value) }));
  }

  function changeText(key: Exclude<keyof Settings, NumberKey>, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function saveValues() {
    try {
      // Never overwrite a message template with an empty one.
      const { whatsapp_confirm_template, whatsapp_decline_template, ...rest } = values;
      await save({
        ...rest,
        ...(whatsapp_confirm_template.trim() ? { whatsapp_confirm_template } : {}),
        ...(whatsapp_decline_template.trim() ? { whatsapp_decline_template } : {}),
      }).unwrap();
    } catch {
      // The mutation error state is shown inline.
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight text-heading">Settings</h2>
        <p className="mt-1 text-sm text-neutral-500">
          Choose your appearance and set your organisation’s booking defaults.
        </p>
      </header>

      <AppearancePage />

      <Card className="p-5 sm:p-6">
        <h3 className="font-semibold text-neutral-900">{w.Session} defaults</h3>
        <p className="mt-1 text-sm text-neutral-500">
          Changes are saved in the database and apply to new availability searches.
        </p>
        {query.isError && (
          <p role="alert" className="mt-4 text-sm text-danger-700">
            Settings could not be loaded.
          </p>
        )}
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {fields.map(({ key, label, min, max }) => (
            <label key={key} className="text-sm font-medium text-neutral-700">
              {label}
              <input
                type="number"
                min={min}
                max={max}
                value={values[key]}
                onChange={(event) => change(key, event.target.value)}
                className="mt-2 block w-full rounded-lg border border-neutral-300 px-3 py-2.5"
              />
            </label>
          ))}
        </div>
        {result.isError && (
          <p role="alert" className="mt-4 text-sm text-danger-700">
            {apiErrorDetail(result.error) ?? 'Settings could not be saved. Check the allowed ranges and try again.'}
          </p>
        )}
        {result.isSuccess && (
          <p role="status" className="mt-4 text-sm text-success-700">
            Settings saved.
          </p>
        )}
        <div className="mt-5 flex justify-end">
          <Button
            className="w-full sm:w-auto"
            onClick={() => void saveValues()}
            disabled={result.isLoading || query.isLoading}
          >
            <Save size={15} />
            {result.isLoading ? 'Saving…' : 'Save settings'}
          </Button>
        </div>
      </Card>

      <Card className="p-5 sm:p-6">
        <h3 className="font-semibold text-neutral-900">{w.Client} requests and WhatsApp</h3>
        <p className="mt-1 text-sm text-neutral-500">
          {w.Clients} who book online send a request. Admins contact them, then confirm or decline in Approvals.
        </p>
        <div className="mt-5 space-y-4">
          <label className="block text-sm font-medium text-neutral-700">
            Contact number (shown to {w.clients})
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={values.academy_contact_phone}
              onChange={(event) => changeText('academy_contact_phone', event.target.value)}
              placeholder="+91 98765 43210"
              className="mt-2 block w-full rounded-lg border border-neutral-300 px-3 py-2.5"
            />
            <span className="mt-1 block text-xs font-normal text-neutral-500">
              Include the country code. {w.Clients} can tap it to message you on WhatsApp.
            </span>
          </label>
          {(
            [
              ['whatsapp_confirm_template', 'Confirmation message'],
              ['whatsapp_decline_template', '“Can’t confirm” message'],
            ] as const
          ).map(([key, label]) => (
            <div key={key}>
              <label className="block text-sm font-medium text-neutral-700">
                {label}
                <textarea
                  maxLength={500}
                  value={values[key]}
                  onChange={(event) => changeText(key, event.target.value)}
                  className="mt-2 block min-h-24 w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-sm"
                />
              </label>
              <p className="mt-1 rounded-lg bg-neutral-50 px-3 py-2 text-xs leading-5 text-neutral-600">
                <span className="font-semibold">Preview:</span> {fillTemplate(values[key], PREVIEW)}
              </p>
            </div>
          ))}
          <p className="text-xs text-neutral-500">
            Placeholders: {'{client}'} {'{date}'} {'{time}'} {'{coach}'} {'{reference}'}. Save with the button above.
          </p>
        </div>
      </Card>

      <Card className="p-5 sm:p-6">
        <h3 className="font-semibold text-neutral-900">How people are notified</h3>
        <ul className="mt-3 space-y-2 text-sm leading-6 text-neutral-600">
          <li>
            <span className="font-medium text-neutral-800">In the app:</span> every alert appears under the bell, and on
            devices where people turned on notifications ({push.data?.enabled ? 'available' : 'not set up yet'}).
          </li>
          <li>
            <span className="font-medium text-neutral-800">Email:</span>{' '}
            {push.data?.email_enabled === false
              ? `switched off. Admins contact ${w.clients} by WhatsApp or phone, and share password links themselves.`
              : 'on. Booking and account emails are sent by the background worker (Mailpit at http://localhost:8025 when running locally).'}
          </li>
        </ul>
      </Card>
    </div>
  );
}
