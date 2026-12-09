import { useMemo, useState, type FormEvent } from 'react';
import qrcode from 'qrcode-generator';
import { Check, Copy, Crown, Download, ExternalLink, MessageCircle, Users } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import { cn } from '../../lib/cn';
import { whatsappShareLink } from '../../lib/whatsapp';
import { useMeQuery } from '../auth/api';
import { BillingCard } from './BillingCard';
import { WordsCard } from './WordsCard';
import { BrandingCard } from './BrandingCard';
import { DataCard } from './DataCard';
import {
  formatPrice,
  useMyOrganizationQuery,
  useRequestSeatsMutation,
  useSeatRequestsQuery,
  useUpdateOrganizationMutation,
  useWithdrawSeatRequestMutation,
  type OrganizationDetails,
} from './api';
import { PRODUCT_NAME } from '../../lib/brand';
import { useWords } from '../organization/useWords';

/** "2 more admin seats and 5 more coach seats", leaving out zeros. */
function extraSeats(admins: number, coaches: number, lead = '', staff = 'coach') {
  const parts = [
    admins > 0 ? `${admins} more admin seat${admins === 1 ? '' : 's'}` : '',
    coaches > 0 ? `${coaches} more ${staff} seat${coaches === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  return parts.length ? `${lead}${parts.join(' and ')}` : '';
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const ratio = limit > 0 ? Math.min(1, used / limit) : 1;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium text-neutral-800">{label}</span>
        <span className={cn('tabular-nums', used >= limit ? 'text-warning-800 font-semibold' : 'text-neutral-600')}>
          {used} of {limit}
        </span>
      </div>
      <div
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-neutral-100"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={used}
      >
        <div
          className={cn('h-full rounded-full transition-all', used >= limit ? 'bg-warning-500' : 'bg-accent')}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
    </div>
  );
}

function BookingLink({ organization }: { organization: OrganizationDetails }) {
  const w = useWords();
  const { notify } = useToast();
  const qr = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(organization.booking_url);
    code.make();
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(code.createSvgTag({ cellSize: 6, margin: 2, scalable: true }))}`;
  }, [organization.booking_url]);

  return (
    <Card className="p-5 sm:p-6">
      <h3 className="font-semibold text-heading">Your booking page</h3>
      <p className="mt-1 text-sm text-neutral-500">
        Share it anywhere: WhatsApp, Instagram, your website, or print the QR code for posters.
      </p>
      <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center">
        <img
          src={qr}
          alt={`QR code for ${organization.booking_url}`}
          className="h-36 w-36 shrink-0 rounded-lg border border-neutral-200 bg-white p-1"
        />
        <div className="min-w-0 flex-1 space-y-3">
          <p className="break-all rounded-lg bg-neutral-50 px-3 py-2 font-mono text-sm text-neutral-800">
            {organization.booking_url}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() =>
                void navigator.clipboard
                  .writeText(organization.booking_url)
                  .then(() => notify('Booking link copied.'))
                  .catch(() => notify('Copying isn’t allowed here. Select the link and copy it.', 'info'))
              }
            >
              <Copy size={15} aria-hidden="true" />
              Copy link
            </Button>
            <a
              href={whatsappShareLink(`Book ${w.aSession} with ${organization.name}: ${organization.booking_url}`)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-success-200 bg-success-50 px-4 text-sm font-semibold text-success-800"
            >
              <MessageCircle size={15} aria-hidden="true" />
              Share on WhatsApp
            </a>
            <a
              href={qr}
              download={`${organization.slug}-booking-qr.svg`}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold text-neutral-700 hover:bg-neutral-100"
            >
              <Download size={15} aria-hidden="true" />
              QR code
            </a>
            <a
              href={organization.booking_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold text-accent-700 hover:bg-accent-50"
            >
              <ExternalLink size={15} aria-hidden="true" />
              Open
            </a>
          </div>
        </div>
      </div>
    </Card>
  );
}

function Details({ organization }: { organization: OrganizationDetails }) {
  const w = useWords();
  const [name, setName] = useState(organization.name);
  const [phone, setPhone] = useState(organization.contact_phone ?? '');
  const [save, result] = useUpdateOrganizationMutation();
  const { notify } = useToast();
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      await save({ name: name.trim(), contact_phone: phone.trim() }).unwrap();
      notify('Organisation details saved.');
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'Details could not be saved.');
    }
  }

  return (
    <Card className="p-5 sm:p-6">
      <h3 className="font-semibold text-heading">Details</h3>
      <form onSubmit={(event) => void submit(event)} className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium text-neutral-700">
          Organisation name
          <input
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            className="mt-2 block w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-sm"
          />
        </label>
        <label className="block text-sm font-medium text-neutral-700">
          Contact number for {w.clients}
          <input
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="+91 98765 43210"
            className="mt-2 block w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-sm"
          />
        </label>
        <dl className="grid gap-1 text-sm sm:col-span-2 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-neutral-500">Web name</dt>
            <dd className="font-mono text-neutral-800">{organization.slug}</dd>
          </div>
          <div>
            <dt className="text-xs text-neutral-500">Time zone</dt>
            <dd className="text-neutral-800">{organization.timezone}</dd>
          </div>
          <div>
            <dt className="text-xs text-neutral-500">Booking references</dt>
            <dd className="font-mono text-neutral-800">{organization.reference_prefix}-XXXXXX</dd>
          </div>
        </dl>
        {error && (
          <p role="alert" className="text-sm text-danger-700 sm:col-span-2">
            {error}
          </p>
        )}
        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" disabled={result.isLoading}>
            {result.isLoading ? 'Saving…' : 'Save details'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Seats({ organization }: { organization: OrganizationDetails }) {
  const w = useWords();
  const requests = useSeatRequestsQuery();
  const [ask, askResult] = useRequestSeatsMutation();
  const [withdraw] = useWithdrawSeatRequestMutation();
  const [admins, setAdmins] = useState(0);
  const [coaches, setCoaches] = useState(0);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const { notify } = useToast();
  const usage = organization.usage;
  const waiting = requests.data?.find((item) => item.status === 'pending');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      await ask({ extra_admins: admins, extra_coaches: coaches, note: note.trim() || undefined }).unwrap();
      notify(`Request sent to the ${PRODUCT_NAME} team.`);
      setAdmins(0);
      setCoaches(0);
      setNote('');
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The request could not be sent.');
    }
  }

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-heading">Seats</h3>
          <p className="mt-1 text-sm text-neutral-500">
            {organization.plan.name} plan
            {extraSeats(organization.extra_admins, organization.extra_coaches, ' plus ', w.staff)}. Unused invitations
            hold a seat until they expire.
          </p>
        </div>
        <Users size={20} className="shrink-0 text-neutral-400" aria-hidden="true" />
      </div>
      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        <Meter label="Admins" used={usage.admins + usage.pending_admin_invites} limit={usage.admin_limit} />
        <Meter label={w.Staffs} used={usage.coaches + usage.pending_coach_invites} limit={usage.coach_limit} />
      </div>

      {waiting ? (
        <div className="mt-5 flex flex-col gap-3 rounded-lg bg-warning-50 p-3 text-sm text-warning-900 sm:flex-row sm:items-center sm:justify-between">
          <span>Waiting for approval: {extraSeats(waiting.extra_admins, waiting.extra_coaches, '', w.staff)}.</span>
          <Button variant="secondary" onClick={() => void withdraw(waiting.id)}>
            Withdraw
          </Button>
        </div>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="mt-5 space-y-3 border-t border-neutral-100 pt-5">
          <p className="text-sm font-medium text-neutral-800">Need more seats?</p>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_2fr]">
            <label className="text-sm text-neutral-700">
              More admins
              <input
                type="number"
                min={0}
                max={50}
                value={admins}
                onChange={(event) => setAdmins(Math.max(0, Number(event.target.value)))}
                className="mt-1.5 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-sm text-neutral-700">
              More {w.staffs}
              <input
                type="number"
                min={0}
                max={500}
                value={coaches}
                onChange={(event) => setCoaches(Math.max(0, Number(event.target.value)))}
                className="mt-1.5 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-sm text-neutral-700">
              Why (optional)
              <input
                value={note}
                maxLength={1000}
                onChange={(event) => setNote(event.target.value)}
                placeholder="e.g. we’re opening a second branch"
                className="mt-1.5 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
              />
            </label>
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger-700">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" variant="secondary" disabled={askResult.isLoading || admins + coaches === 0}>
              Ask for more seats
            </Button>
          </div>
        </form>
      )}
      {(requests.data?.filter((item) => item.status !== 'pending').length ?? 0) > 0 && (
        <ul className="mt-4 space-y-1 text-xs text-neutral-500">
          {requests.data
            ?.filter((item) => item.status !== 'pending')
            .slice(0, 3)
            .map((item) => (
              <li key={item.id} className="flex items-center gap-1.5">
                {item.status === 'approved' ? (
                  <Check size={12} className="text-success-700" aria-hidden="true" />
                ) : null}
                {new Date(item.created_at).toLocaleDateString()}:{' '}
                {extraSeats(item.extra_admins, item.extra_coaches, '', w.staff)} · {item.status}
                {item.review_note ? ` (${item.review_note})` : ''}
              </li>
            ))}
        </ul>
      )}
    </Card>
  );
}

/** Admins' page for their organisation: details, booking link, seats and plan. */
export function OrganizationPage() {
  const me = useMeQuery();
  const organization = useMyOrganizationQuery();
  const data = organization.data;
  if (organization.isError) {
    return (
      <Card className="p-6">
        <p role="alert" className="text-sm text-danger-700">
          Organisation details could not be loaded.
        </p>
      </Card>
    );
  }
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-heading">{data?.name ?? 'Organisation'}</h2>
          <p className="mt-1 text-sm text-neutral-500">Your organisation on {PRODUCT_NAME}.</p>
        </div>
        {data && (
          <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-accent-50 px-3 py-1 text-sm font-semibold text-accent-800">
            <Crown size={14} aria-hidden="true" />
            {data.plan.price_minor === 0 ? `${data.plan.name} plan` : `${data.plan.name} · ${formatPrice(data.plan)}`}
          </span>
        )}
      </header>
      {!data ? (
        <div className="space-y-4" aria-busy="true">
          <div className="h-48 animate-pulse rounded-2xl bg-surface" />
          <div className="h-40 animate-pulse rounded-2xl bg-surface" />
        </div>
      ) : (
        <>
          <BookingLink organization={data} />
          {me.data?.role === 'admin' && (
            <>
              <Seats organization={data} />
              <WordsCard organization={data} />
              <BrandingCard organization={data} />
              <BillingCard organization={data} />
              <Details organization={data} />
              <DataCard />
            </>
          )}
        </>
      )}
    </div>
  );
}
