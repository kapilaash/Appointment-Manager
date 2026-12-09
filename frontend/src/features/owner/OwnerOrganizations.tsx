import { useState } from 'react';
import { Check, Search, ShieldOff, Trash2, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import { cn } from '../../lib/cn';
import {
  useOwnerActionMutation,
  useOwnerPlansQuery,
  useOwnerChangePlanMutation,
  useOwnerDeleteOrganizationMutation,
  useOwnerOrganizationQuery,
  useOwnerOrganizationsQuery,
  type OwnerOrganizationRow,
} from './api';

const STATUS_TABS = [
  { id: 'pending', label: 'Waiting' },
  { id: 'active', label: 'Active' },
  { id: 'suspended', label: 'Suspended' },
  { id: 'declined', label: 'Declined' },
  { id: '', label: 'All' },
] as const;

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-warning-100 text-warning-900',
  active: 'bg-success-100 text-success-800',
  suspended: 'bg-danger-50 text-danger-800',
  declined: 'bg-neutral-100 text-neutral-700',
};

type Pending = { kind: 'decline' | 'suspend'; id: string; name: string } | null;

export function OwnerOrganizations() {
  const [searchParams, setSearchParams] = useSearchParams();
  const status = searchParams.get('status') ?? 'pending';
  const selected = searchParams.get('id');
  const [query, setQuery] = useState('');
  const list = useOwnerOrganizationsQuery({
    ...(status ? { status } : {}),
    ...(query.trim() ? { q: query.trim() } : {}),
  });
  const [act, actResult] = useOwnerActionMutation();
  const [noteFor, setNoteFor] = useState<Pending>(null);
  const [note, setNote] = useState('');
  const { notify } = useToast();
  const [error, setError] = useState('');

  async function run(
    row: { id: string; name: string },
    action: 'approve' | 'reactivate' | 'decline' | 'suspend',
    text?: string,
  ) {
    setError('');
    try {
      await act({ id: row.id, action, ...(text ? { note: text } : {}) }).unwrap();
      notify(
        {
          approve: `${row.name} approved. Its admins have been told.`,
          reactivate: `${row.name} is active again.`,
          decline: `${row.name} declined.`,
          suspend: `${row.name} suspended and signed out.`,
        }[action],
      );
      setNoteFor(null);
      setNote('');
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'That didn’t work. Refresh and try again.');
    }
  }

  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight text-heading">Organisations</h2>
        <p className="mt-1 text-sm text-neutral-500">
          Approve new organisations, manage plans and seats, and suspend or delete when needed.
        </p>
      </header>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="tablist" aria-label="Filter organisations" className="flex flex-wrap gap-2">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id || 'all'}
              type="button"
              role="tab"
              aria-selected={status === tab.id}
              onClick={() => setSearchParams(tab.id ? { status: tab.id } : { status: '' })}
              className={cn(
                'min-h-10 rounded-full px-4 text-sm font-semibold transition',
                status === tab.id
                  ? 'bg-accent text-on-accent shadow-sm'
                  : 'bg-surface text-neutral-600 ring-1 ring-inset ring-neutral-200 hover:bg-neutral-50',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <label className="relative block sm:w-72">
          <span className="sr-only">Search organisations</span>
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500"
            aria-hidden="true"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name or web name"
            className="w-full rounded-lg border border-neutral-300 bg-surface py-2.5 pl-9 pr-3 text-sm"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
      {list.isLoading ? (
        <div className="h-40 animate-pulse rounded-2xl bg-surface" />
      ) : (list.data?.length ?? 0) === 0 ? (
        <Card className="p-10 text-center text-sm text-neutral-500">
          {status === 'pending' ? 'No organisations waiting for approval.' : 'No organisations in this view.'}
        </Card>
      ) : (
        <div className="space-y-3">
          {list.data?.map((row) => (
            <OrganizationRow
              key={row.id}
              row={row}
              busy={actResult.isLoading}
              open={selected === row.id}
              onToggle={() => setSearchParams({ status, ...(selected === row.id ? {} : { id: row.id }) })}
              onApprove={() => void run(row, 'approve')}
              onReactivate={() => void run(row, 'reactivate')}
              onDecline={() => {
                setNote('');
                setNoteFor({ kind: 'decline', id: row.id, name: row.name });
              }}
              onSuspend={() => {
                setNote('');
                setNoteFor({ kind: 'suspend', id: row.id, name: row.name });
              }}
            />
          ))}
        </div>
      )}
      <Dialog
        open={Boolean(noteFor)}
        title={noteFor?.kind === 'suspend' ? `Suspend ${noteFor.name}?` : `Decline ${noteFor?.name ?? ''}?`}
        description={
          noteFor?.kind === 'suspend'
            ? 'Its members are signed out and its booking page closes. Data is kept; you can reactivate it later.'
            : 'The person who registered it sees your reason.'
        }
        confirmLabel={noteFor?.kind === 'suspend' ? 'Suspend' : 'Decline'}
        destructive
        busy={actResult.isLoading}
        confirmDisabled={note.trim().length < 3}
        onClose={() => setNoteFor(null)}
        onConfirm={() => noteFor && void run(noteFor, noteFor.kind, note.trim())}
      >
        <label className="block text-sm font-medium text-neutral-700">
          Reason (shown to the organisation)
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

function OrganizationRow({
  row,
  busy,
  open,
  onToggle,
  onApprove,
  onReactivate,
  onDecline,
  onSuspend,
}: {
  row: OwnerOrganizationRow;
  busy: boolean;
  open: boolean;
  onToggle: () => void;
  onApprove: () => void;
  onReactivate: () => void;
  onDecline: () => void;
  onSuspend: () => void;
}) {
  const founder = row.admins[0];
  return (
    <Card className="p-5">
      <article aria-label={`Organisation ${row.name}`} className="space-y-3">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <h3 className="font-semibold text-heading">{row.name}</h3>
            <p className="text-sm text-neutral-500">
              <span className="font-mono">/{row.slug}</span> · {row.country_code ?? '—'} · {row.plan} · registered{' '}
              {new Date(row.created_at).toLocaleDateString()}
            </p>
            {founder && (
              <p className="mt-1 text-sm text-neutral-700">
                Admin: {founder.full_name} · {founder.email}
              </p>
            )}
            <p className="mt-1 text-xs text-neutral-500">
              {row.counts.admins} admins · {row.counts.coaches} coaches · {row.counts.bookings} bookings
            </p>
          </div>
          <span
            className={cn(
              'self-start rounded-full px-2.5 py-1 text-xs font-semibold capitalize',
              STATUS_STYLE[row.status],
            )}
          >
            {row.status}
          </span>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-neutral-100 pt-3">
          <Button variant="ghost" onClick={onToggle} aria-expanded={open}>
            {open ? 'Hide details' : 'Details'}
          </Button>
          {row.status === 'pending' && (
            <>
              <Button variant="secondary" disabled={busy} onClick={onDecline}>
                <X size={15} aria-hidden="true" />
                Decline
              </Button>
              <Button disabled={busy} onClick={onApprove}>
                <Check size={15} aria-hidden="true" />
                Approve
              </Button>
            </>
          )}
          {row.status === 'active' && (
            <Button variant="secondary" disabled={busy} onClick={onSuspend}>
              <ShieldOff size={15} aria-hidden="true" />
              Suspend
            </Button>
          )}
          {(row.status === 'suspended' || row.status === 'declined') && (
            <Button variant="secondary" disabled={busy} onClick={onReactivate}>
              Reactivate
            </Button>
          )}
        </div>
        {open && <OrganizationDetail id={row.id} />}
      </article>
    </Card>
  );
}

function OrganizationDetail({ id }: { id: string }) {
  const detail = useOwnerOrganizationQuery(id);
  const plans = useOwnerPlansQuery();
  const [changePlan, planResult] = useOwnerChangePlanMutation();
  const [remove, removeResult] = useOwnerDeleteOrganizationMutation();
  const { notify } = useToast();
  const [planCode, setPlanCode] = useState('');
  const [extraAdmins, setExtraAdmins] = useState<number | null>(null);
  const [extraCoaches, setExtraCoaches] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const data = detail.data;
  if (!data) return <div className="h-32 animate-pulse rounded-xl bg-neutral-100" />;

  async function savePlan() {
    if (!data) return;
    setError('');
    try {
      await changePlan({
        id,
        plan_code: planCode || data.plan.code,
        extra_admins: extraAdmins ?? data.extra_admins,
        extra_coaches: extraCoaches ?? data.extra_coaches,
      }).unwrap();
      notify('Plan and seats saved. The organisation has been told.');
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The plan could not be changed.');
    }
  }

  return (
    <div className="space-y-4 rounded-xl bg-neutral-50 p-4 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Admins</p>
          <ul className="mt-1 space-y-1">
            {data.admins.map((admin) => (
              <li key={admin.id} className="text-neutral-800">
                {admin.full_name} · {admin.email}
                {!admin.active ? ' (inactive)' : ''}
                {admin.mfa_enabled ? ' · 2-step on' : ''}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Contact & booking</p>
          <p className="mt-1 text-neutral-800">{data.contact_phone ?? 'No contact number'}</p>
          <a
            href={data.booking_url}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-accent-700 underline"
          >
            {data.booking_url}
          </a>
          {data.review_note && <p className="mt-1 text-neutral-600">Note: {data.review_note}</p>}
        </div>
      </div>
      <div className="grid gap-3 border-t border-neutral-200 pt-4 sm:grid-cols-4 sm:items-end">
        <label className="text-neutral-700">
          Plan
          <select
            value={planCode || data.plan.code}
            onChange={(event) => setPlanCode(event.target.value)}
            className="mt-1.5 block w-full rounded-lg border border-neutral-300 bg-surface px-3 py-2"
          >
            {plans.data?.map((plan) => (
              <option key={plan.id} value={plan.code}>
                {plan.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-neutral-700">
          Extra admin seats
          <input
            type="number"
            min={0}
            value={extraAdmins ?? data.extra_admins}
            onChange={(event) => setExtraAdmins(Math.max(0, Number(event.target.value)))}
            className="mt-1.5 block w-full rounded-lg border border-neutral-300 px-3 py-2"
          />
        </label>
        <label className="text-neutral-700">
          Extra staff seats
          <input
            type="number"
            min={0}
            value={extraCoaches ?? data.extra_coaches}
            onChange={(event) => setExtraCoaches(Math.max(0, Number(event.target.value)))}
            className="mt-1.5 block w-full rounded-lg border border-neutral-300 px-3 py-2"
          />
        </label>
        <Button disabled={planResult.isLoading} onClick={() => void savePlan()}>
          Save plan & seats
        </Button>
      </div>
      <p className="text-xs text-neutral-500">
        In use: {data.usage.admins}/{data.usage.admin_limit} admins, {data.usage.coaches}/{data.usage.coach_limit}{' '}
        staff.
      </p>
      {(data.status === 'suspended' || data.status === 'declined') && (
        <div className="border-t border-neutral-200 pt-4">
          <Button variant="danger" onClick={() => setConfirmDelete(true)}>
            <Trash2 size={15} aria-hidden="true" />
            Delete permanently
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger-700">
          {error}
        </p>
      )}
      <Dialog
        open={confirmDelete}
        title={`Delete ${data.name} permanently?`}
        description="Every staff member, client, booking and setting of this organisation is deleted. This can’t be undone. Download anything you need first."
        confirmLabel="Delete forever"
        destructive
        busy={removeResult.isLoading}
        confirmDisabled={typed.trim() !== data.slug}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          void remove({ id, confirm_slug: typed.trim() })
            .unwrap()
            .then(() => notify(`${data.name} deleted.`))
            .catch((failure: unknown) => setError(apiErrorDetail(failure) ?? 'It could not be deleted.'))
        }
      >
        <label className="block text-sm font-medium text-neutral-700">
          Type <span className="font-mono">{data.slug}</span> to confirm
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            className="mt-2 block w-full rounded-lg border border-neutral-300 px-3 py-2.5 font-mono text-sm"
          />
        </label>
      </Dialog>
    </div>
  );
}
