import { useState } from 'react';
import { CheckCircle2, Circle, Rocket, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card } from '../../components/ui/Card';
import { useGettingStartedQuery } from '../organization/api';
import { useWords } from '../organization/useWords';

const hiddenKey = (organizationId: string) => `getting-started-hidden:${organizationId}`;

/** First-week checklist for admins; disappears when everything is done or it's hidden. */
export function GettingStarted({ organizationId }: { organizationId: string }) {
  const status = useGettingStartedQuery();
  const w = useWords();
  const [hidden, setHidden] = useState(() => localStorage.getItem(hiddenKey(organizationId)) === '1');
  const data = status.data;
  if (!data || hidden) return null;

  const steps = [
    { done: data.staff_added, label: `Invite your first ${w.staff}`, to: '/coaches' },
    { done: data.hours_set, label: `Set your ${w.staffs}’ weekly hours`, to: '/availability' },
    { done: data.words_chosen, label: 'Choose the words your organisation uses', to: '/organization' },
    {
      done: data.fields_set_up,
      label: `Add questions and skills, so ${w.clients} get the right ${w.staff} (optional)`,
      to: '/fields',
    },
    { done: data.notifications_on, label: 'Turn on notifications on this device', to: '/profile#notifications' },
    { done: data.first_booking, label: 'Share your booking page and take your first booking', to: '/organization' },
  ];
  const finished = steps.filter((step) => step.done).length;
  if (finished === steps.length) return null;

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-50 text-accent-700">
            <Rocket size={18} aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-semibold text-heading">Get set up</h3>
            <p className="text-sm text-neutral-500">
              {finished} of {steps.length} done
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Hide the set-up checklist"
          onClick={() => {
            localStorage.setItem(hiddenKey(organizationId), '1');
            setHidden(true);
          }}
          className="grid h-9 w-9 place-items-center rounded-lg text-neutral-500 hover:bg-neutral-100"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div
        className="mt-4 h-2 overflow-hidden rounded-full bg-neutral-100"
        role="progressbar"
        aria-label="Set-up progress"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={finished}
      >
        <div
          className="h-full rounded-full bg-accent transition-all duration-500"
          style={{ width: `${(finished / steps.length) * 100}%` }}
        />
      </div>
      <ol className="mt-4 grid gap-1 sm:grid-cols-2">
        {steps.map((step) => (
          <li key={step.label}>
            <Link
              to={step.to}
              className={`flex min-h-11 items-center gap-2.5 rounded-lg px-2 text-sm transition hover:bg-neutral-50 ${step.done ? 'text-neutral-500' : 'font-medium text-neutral-800'}`}
            >
              {step.done ? (
                <CheckCircle2 size={17} className="shrink-0 text-success-600" aria-label="Done" />
              ) : (
                <Circle size={17} className="shrink-0 text-neutral-300" aria-label="To do" />
              )}
              <span className={step.done ? 'line-through decoration-neutral-300' : ''}>{step.label}</span>
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}
