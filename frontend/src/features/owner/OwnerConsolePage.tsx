import { useState } from 'react';
import { Building2, Check, Crown, Hourglass, Ticket, Users, X } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import { formatPrice, type Plan } from '../organization/api';
import {
  useOwnerAuditQuery,
  useOwnerDecideSeatsMutation,
  useOwnerOverviewQuery,
  useOwnerPlansQuery,
  useOwnerSeatRequestsQuery,
  useOwnerUpdatePlanMutation,
} from './api';
import { OwnerInsightsPage } from './OwnerInsightsPage';
import { OwnerOrganizations } from './OwnerOrganizations';
import { PRODUCT_NAME } from '../../lib/brand';

/** The platform owner's console; the section comes from the address (/owner/...). */
export function OwnerConsolePage() {
  const { pathname } = useLocation();
  if (pathname.startsWith('/owner/organizations')) return <OwnerOrganizations />;
  if (pathname.startsWith('/owner/seat-requests')) return <SeatRequests />;
  if (pathname.startsWith('/owner/plans')) return <Plans />;
  if (pathname.startsWith('/owner/audit')) return <Audit />;
  if (pathname.startsWith('/owner/insights')) return <OwnerInsightsPage />;
  return <Overview />;
}

function Stat({
  label,
  value,
  icon: Icon,
  to,
}: {
  label: string;
  value: number | undefined;
  icon: typeof Users;
  to?: string;
}) {
  const body = (
    <Card className="flex items-center gap-4 p-5 transition hover:shadow-md">
      <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-50 text-accent-700">
        <Icon size={20} aria-hidden="true" />
      </span>
      <div>
        <p className="text-sm text-neutral-500">{label}</p>
        <p className="text-2xl font-semibold tabular-nums text-heading">{value ?? '—'}</p>
      </div>
    </Card>
  );
  return to ? (
    <Link
      to={to}
      className="block rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
    >
      {body}
    </Link>
  ) : (
    body
  );
}

function Overview() {
  const overview = useOwnerOverviewQuery(undefined, { pollingInterval: 60_000, skipPollingIfUnfocused: true });
  const data = overview.data;
  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight text-heading">{PRODUCT_NAME}</h2>
        <p className="mt-1 text-sm text-neutral-500">Everything that needs you, and how the platform is doing.</p>
      </header>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat
          label="Waiting for approval"
          value={data?.organizations.pending}
          icon={Hourglass}
          to="/owner/organizations?status=pending"
        />
        <Stat label="Seat requests" value={data?.pending_seat_requests} icon={Ticket} to="/owner/seat-requests" />
        <Stat
          label="Active organisations"
          value={data?.organizations.active}
          icon={Building2}
          to="/owner/organizations?status=active"
        />
        <Stat label="Premium organisations" value={data?.premium_organizations} icon={Crown} />
        <Stat label="People" value={data?.people} icon={Users} />
        <Stat label="Bookings (all organisations)" value={data?.bookings} icon={Check} to="/owner/insights" />
      </div>
      <Card className="p-5 text-sm leading-6 text-neutral-600">
        <p>
          See bookings, cancellations, reschedules and emails per organisation in{' '}
          <Link to="/owner/insights" className="font-semibold text-accent-700 underline underline-offset-2">
            Insights
          </Link>
          . You see organisations, their admins and counts. You never see another organisation’s clients or bookings:
          the database itself keeps each organisation’s data separate. Every action you take here is recorded in the{' '}
          <Link to="/owner/audit" className="font-semibold text-accent-700 underline underline-offset-2">
            audit log
          </Link>
          .
        </p>
      </Card>
    </div>
  );
}

function SeatRequests() {
  const [status, setStatus] = useState('pending');
  const requests = useOwnerSeatRequestsQuery({ status });
  const [decide, decideResult] = useOwnerDecideSeatsMutation();
  const [declining, setDeclining] = useState<{ id: string; name: string } | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const { notify } = useToast();

  async function approve(id: string, name: string) {
    setError('');
    try {
      await decide({ id, decision: 'approve' }).unwrap();
      notify(`Seats added for ${name}.`);
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'That didn’t work.');
    }
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-heading">Seat requests</h2>
          <p className="mt-1 text-sm text-neutral-500">Organisations asking for more admin or coach seats.</p>
        </div>
        <select
          aria-label="Show requests"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          className="rounded-lg border border-neutral-300 bg-surface px-3 py-2 text-sm"
        >
          <option value="pending">Waiting</option>
          <option value="approved">Approved</option>
          <option value="declined">Declined</option>
          <option value="">All</option>
        </select>
      </header>
      {error && (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
      {(requests.data?.length ?? 0) === 0 ? (
        <Card className="p-10 text-center text-sm text-neutral-500">No seat requests here.</Card>
      ) : (
        requests.data?.map((item) => (
          <Card key={item.id} className="p-5">
            <article aria-label={`Seat request from ${item.organization.name}`} className="space-y-2">
              <div className="flex flex-col justify-between gap-2 sm:flex-row">
                <div>
                  <h3 className="font-semibold text-heading">{item.organization.name}</h3>
                  <p className="text-sm text-neutral-600">
                    Asks for +{item.extra_admins} admins and +{item.extra_coaches} coaches · {item.organization.plan}{' '}
                    plan (already +{item.organization.extra_admins}/+{item.organization.extra_coaches})
                  </p>
                  {item.note && <p className="mt-1 text-sm text-neutral-700">“{item.note}”</p>}
                </div>
                <span className="self-start text-xs capitalize text-neutral-500">{item.status}</span>
              </div>
              {item.status === 'pending' && (
                <div className="flex justify-end gap-2 border-t border-neutral-100 pt-3">
                  <Button
                    variant="secondary"
                    disabled={decideResult.isLoading}
                    onClick={() => {
                      setNote('');
                      setDeclining({ id: item.id, name: item.organization.name });
                    }}
                  >
                    <X size={15} aria-hidden="true" />
                    Decline
                  </Button>
                  <Button
                    disabled={decideResult.isLoading}
                    onClick={() => void approve(item.id, item.organization.name)}
                  >
                    <Check size={15} aria-hidden="true" />
                    Approve
                  </Button>
                </div>
              )}
            </article>
          </Card>
        ))
      )}
      <Dialog
        open={Boolean(declining)}
        title={`Decline ${declining?.name ?? ''}’s request?`}
        description="They see your reason and can upgrade or ask again later."
        confirmLabel="Decline request"
        destructive
        busy={decideResult.isLoading}
        confirmDisabled={note.trim().length < 3}
        onClose={() => setDeclining(null)}
        onConfirm={() =>
          declining &&
          void decide({ id: declining.id, decision: 'decline', note: note.trim() })
            .unwrap()
            .then(() => setDeclining(null))
            .catch((failure: unknown) => setError(apiErrorDetail(failure) ?? 'That didn’t work.'))
        }
      >
        <label className="block text-sm font-medium text-neutral-700">
          Reason
          <textarea
            autoFocus
            maxLength={1000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="mt-2 block min-h-24 w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-sm"
          />
        </label>
      </Dialog>
    </div>
  );
}

function PlanEditor({ plan }: { plan: Plan }) {
  const [draft, setDraft] = useState({
    name: plan.name,
    price: (plan.price_minor / 100).toString(),
    max_admins: plan.max_admins,
    max_coaches: plan.max_coaches,
    is_public: plan.is_public,
    razorpay_plan_id: plan.razorpay_plan_id ?? '',
  });
  const [save, result] = useOwnerUpdatePlanMutation();
  const { notify } = useToast();
  const [error, setError] = useState('');
  const free = plan.code === 'free';

  async function submit() {
    setError('');
    try {
      await save({
        id: plan.id,
        name: draft.name.trim(),
        price_minor: Math.round(Number(draft.price) * 100),
        max_admins: draft.max_admins,
        max_coaches: draft.max_coaches,
        is_public: draft.is_public,
        razorpay_plan_id: draft.razorpay_plan_id.trim() || null,
      }).unwrap();
      notify(`${draft.name} saved.`);
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The plan could not be saved.');
    }
  }

  const field = 'mt-1.5 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm';
  return (
    <Card className="p-5">
      <div className="flex items-baseline justify-between">
        <h3 className="font-semibold text-heading">{plan.name}</h3>
        <span className="text-sm text-neutral-500">{formatPrice(plan)}</span>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="text-sm text-neutral-700">
          Name
          <input className={field} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <label className="text-sm text-neutral-700">
          Price per {plan.billing_interval} ({plan.currency})
          <input
            className={field}
            inputMode="decimal"
            disabled={free}
            value={draft.price}
            onChange={(e) => setDraft({ ...draft, price: e.target.value.replace(/[^\d.]/g, '') })}
          />
        </label>
        <label className="text-sm text-neutral-700">
          Razorpay plan id
          <input
            className={field}
            disabled={free}
            placeholder={free ? 'Not needed' : 'plan_...'}
            value={draft.razorpay_plan_id}
            onChange={(e) => setDraft({ ...draft, razorpay_plan_id: e.target.value })}
          />
        </label>
        <label className="text-sm text-neutral-700">
          Admins included
          <input
            className={field}
            type="number"
            min={1}
            value={draft.max_admins}
            onChange={(e) => setDraft({ ...draft, max_admins: Math.max(1, Number(e.target.value)) })}
          />
        </label>
        <label className="text-sm text-neutral-700">
          Coaches included
          <input
            className={field}
            type="number"
            min={0}
            value={draft.max_coaches}
            onChange={(e) => setDraft({ ...draft, max_coaches: Math.max(0, Number(e.target.value)) })}
          />
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-sm text-neutral-700">
          <input
            type="checkbox"
            checked={draft.is_public}
            onChange={(e) => setDraft({ ...draft, is_public: e.target.checked })}
            className="h-4 w-4 accent-accent-600"
          />
          Offered to organisations
        </label>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger-700">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end">
        <Button disabled={result.isLoading} onClick={() => void submit()}>
          Save plan
        </Button>
      </div>
    </Card>
  );
}

function Plans() {
  const plans = useOwnerPlansQuery();
  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight text-heading">Plans & prices</h2>
        <p className="mt-1 text-sm text-neutral-500">
          Limits apply when organisations invite people. Keep prices the same as the matching plans in Razorpay (see
          docs/setup-razorpay.md).
        </p>
      </header>
      {plans.data?.map((plan) => (
        <PlanEditor key={`${plan.id}-${plan.price_minor}-${plan.max_coaches}`} plan={plan} />
      ))}
    </div>
  );
}

function Audit() {
  const audit = useOwnerAuditQuery();
  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight text-heading">Audit log</h2>
        <p className="mt-1 text-sm text-neutral-500">Every owner action, registration and billing change.</p>
      </header>
      <Card className="overflow-hidden">
        <ul className="divide-y divide-neutral-100">
          {audit.data?.map((entry) => (
            <li key={entry.id} className="grid gap-1 px-5 py-3 text-sm sm:grid-cols-[11rem_1fr]">
              <span className="text-neutral-500">{new Date(entry.created_at).toLocaleString()}</span>
              <span className="min-w-0">
                <span className="font-medium text-neutral-900">{entry.action}</span>{' '}
                <span className="text-neutral-500">by {entry.actor ?? 'system'}</span>
                {Object.keys(entry.detail).length > 0 && (
                  <span className="block truncate font-mono text-xs text-neutral-500">
                    {JSON.stringify(entry.detail)}
                  </span>
                )}
              </span>
            </li>
          ))}
          {audit.data?.length === 0 && (
            <li className="px-5 py-10 text-center text-sm text-neutral-500">Nothing yet.</li>
          )}
        </ul>
      </Card>
    </div>
  );
}
