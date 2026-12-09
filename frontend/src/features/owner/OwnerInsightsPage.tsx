import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, ChevronsUpDown, Download, Minus, Search } from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Card } from '../../components/ui/Card';
import { cn } from '../../lib/cn';
import {
  insightsCsvUrl,
  useOwnerInsightRowsQuery,
  useOwnerInsightsQuery,
  useOwnerOrganizationInsightsQuery,
  type Metric,
  type MetricValues,
  type OrganizationInsightRow,
} from './api';
import { InsightsChart } from './InsightsChart';
import { formatNumber } from './insightsFormat';
import { PRODUCT_NAME } from '../../lib/brand';

const PERIODS = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '12 months' },
] as const;

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-warning-100 text-warning-900',
  active: 'bg-success-100 text-success-800',
  suspended: 'bg-danger-50 text-danger-800',
  declined: 'bg-neutral-100 text-neutral-700',
};

function usePeriod() {
  const [params, setParams] = useSearchParams();
  const asked = Number(params.get('days'));
  const days = PERIODS.some((period) => period.days === asked) ? asked : 30;
  return [days, (value: number) => setParams({ days: String(value) }, { replace: true })] as const;
}

/** /owner/insights (whole platform) and /owner/insights/<organisation id>. */
export function OwnerInsightsPage() {
  const { pathname } = useLocation();
  const id = pathname.split('/')[3];
  return id ? <OrganizationInsightsView id={id} /> : <PlatformInsightsView />;
}

function PeriodPicker({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  return (
    <div role="group" aria-label="Period" className="flex shrink-0 flex-wrap gap-1.5">
      {PERIODS.map((period) => (
        <button
          key={period.days}
          type="button"
          aria-pressed={days === period.days}
          onClick={() => onChange(period.days)}
          className={cn(
            'min-h-10 whitespace-nowrap rounded-full px-4 text-sm font-semibold transition',
            days === period.days
              ? 'bg-accent text-on-accent shadow-sm'
              : 'bg-surface text-neutral-600 ring-1 ring-inset ring-neutral-200 hover:bg-neutral-50',
          )}
        >
          {period.label}
        </button>
      ))}
    </div>
  );
}

const sum = (metrics: Record<Metric, MetricValues>, names: Metric[], key: keyof MetricValues) =>
  names.reduce((total, name) => total + metrics[name][key], 0);

function Change({ current, previous }: { current: number; previous: number }) {
  if (current === previous) {
    return (
      <span className="inline-flex items-center gap-1">
        <Minus size={12} aria-hidden="true" />
        Same as the previous period
      </span>
    );
  }
  const up = current > previous;
  const Icon = up ? ArrowUp : ArrowDown;
  const text =
    previous === 0
      ? `${formatNumber(current - previous)} more than the previous period (none then)`
      : `${Math.round((Math.abs(current - previous) / previous) * 100)}% ${up ? 'more' : 'fewer'} than the previous period`;
  return (
    <span className="inline-flex items-center gap-1">
      <Icon size={12} aria-hidden="true" />
      {text}
    </span>
  );
}

function MetricTile({
  label,
  metrics,
  names,
  detail,
}: {
  label: string;
  metrics: Record<Metric, MetricValues>;
  names: Metric[];
  detail?: ReactNode;
}) {
  const current = sum(metrics, names, 'current');
  return (
    <Card className="p-5">
      <p className="text-sm text-neutral-500">{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-heading">{formatNumber(current)}</p>
      <p className="mt-2 text-xs text-neutral-600">
        <Change current={current} previous={sum(metrics, names, 'previous')} />
      </p>
      {detail && <p className="mt-1 text-xs text-neutral-600">{detail}</p>}
      <p className="mt-1 text-xs text-neutral-500">All time: {formatNumber(sum(metrics, names, 'all_time'))}</p>
    </Card>
  );
}

function ActivityTiles({ metrics, email }: { metrics: Record<Metric, MetricValues>; email?: ReactNode }) {
  const made = sum(metrics, ['booking.created', 'booking.requested'], 'current');
  const cancelled = metrics['booking.cancelled'].current;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <MetricTile
        label="Bookings made"
        metrics={metrics}
        names={['booking.created', 'booking.requested']}
        detail={`${formatNumber(metrics['booking.requested'].current)} client requests · ${formatNumber(metrics['booking.created'].current)} by staff`}
      />
      <MetricTile
        label="Client requests confirmed"
        metrics={metrics}
        names={['booking.confirmed']}
        detail={`${formatNumber(metrics['booking.declined'].current)} declined · ${formatNumber(metrics['booking.expired'].current)} expired unanswered`}
      />
      <MetricTile
        label="Cancelled"
        metrics={metrics}
        names={['booking.cancelled']}
        detail={made ? `${Math.round((cancelled / made) * 100)}% of bookings made in this period` : undefined}
      />
      <MetricTile label="Rescheduled" metrics={metrics} names={['booking.rescheduled']} />
      <MetricTile
        label="Emails sent"
        metrics={metrics}
        names={['email.sent']}
        detail={
          <>
            {formatNumber(metrics['email.failed'].current)} failed{email}
          </>
        }
      />
      <MetricTile
        label="Push notifications sent"
        metrics={metrics}
        names={['push.sent']}
        detail={`${formatNumber(metrics['push.failed'].current)} didn’t reach the device`}
      />
    </div>
  );
}

function SmallStat({ label, value, to }: { label: string; value: number | undefined; to?: string }) {
  const body = (
    <>
      <p className="text-xs text-neutral-500">{label}</p>
      <p className="text-xl font-semibold tabular-nums text-heading">
        {value === undefined ? '—' : formatNumber(value)}
      </p>
    </>
  );
  return to ? (
    <Link to={to} className="rounded-xl px-4 py-3 transition hover:bg-neutral-50">
      {body}
    </Link>
  ) : (
    <div className="px-4 py-3">{body}</div>
  );
}

function PlatformInsightsView() {
  const [days, setDays] = usePeriod();
  const insights = useOwnerInsightsQuery(days);
  const data = insights.data;
  const nearLimit = data && data.email.daily_limit > 0 && data.email.today >= data.email.daily_limit * 0.8;

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-heading">Insights</h2>
          <p className="mt-1 text-sm text-neutral-500">
            How {PRODUCT_NAME} is used, across every organisation. Counts only: no client details.
          </p>
        </div>
        <PeriodPicker days={days} onChange={setDays} />
      </header>

      {insights.isError && (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          Insights couldn’t be loaded. Refresh to try again.
        </p>
      )}
      {!data ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="h-40 animate-pulse rounded-2xl bg-surface" />
          ))}
        </div>
      ) : (
        <>
          <Card className="grid grid-cols-2 divide-neutral-100 p-1 sm:grid-cols-4 lg:grid-cols-7">
            <SmallStat
              label="Active organisations"
              value={data.organizations.active}
              to="/owner/organizations?status=active"
            />
            <SmallStat
              label="Waiting for you"
              value={data.organizations.pending}
              to="/owner/organizations?status=pending"
            />
            <SmallStat label="Admins" value={data.people.admins} />
            <SmallStat label="Coaches" value={data.people.coaches} />
            <SmallStat label="Clients" value={data.people.clients} />
            <SmallStat label="Upcoming classes" value={data.bookings_now.upcoming} />
            <SmallStat label="Requests waiting" value={data.bookings_now.waiting_for_approval} />
          </Card>

          <ActivityTiles
            metrics={data.metrics}
            email={
              <>
                {' '}
                · today {formatNumber(data.email.today)}
                {data.email.daily_limit > 0 && ` of about ${formatNumber(data.email.daily_limit)} allowed`}
              </>
            }
          />
          {nearLimit && (
            <p role="status" className="rounded-lg bg-warning-50 p-3 text-sm text-warning-900">
              Today’s emails are close to the sender’s daily limit. Further emails may be delayed or refused until
              tomorrow. A professional email service removes this limit (see docs/setup-email.md).
            </p>
          )}

          <Card className="p-5 sm:p-6">
            <InsightsChart series={data.series} />
          </Card>

          <OrganizationTable days={days} />

          <p className="text-xs leading-5 text-neutral-500">
            Days follow {data.period.timezone} time.{' '}
            {data.counting_since &&
              `Counting since ${new Date(data.counting_since).toLocaleDateString(undefined, { dateStyle: 'medium' })}. `}
            Numbers from before Insights existed were estimated from booking records; cancellations and reschedules from
            then are dated by each booking’s last change. People who belong to several organisations are counted in
            each.
          </p>
        </>
      )}
    </div>
  );
}

type SortKey =
  'name' | 'admins' | 'coaches' | 'clients' | 'made' | 'cancelled' | 'rescheduled' | 'emails' | 'last_booking_at';

const COLUMNS: { key: SortKey; label: string; value: (row: OrganizationInsightRow) => number | string }[] = [
  { key: 'name', label: 'Organisation', value: (row) => row.name.toLowerCase() },
  { key: 'admins', label: 'Admins', value: (row) => row.admins },
  { key: 'coaches', label: 'Coaches', value: (row) => row.coaches },
  { key: 'clients', label: 'Clients', value: (row) => row.clients },
  {
    key: 'made',
    label: 'Bookings made',
    value: (row) => row.period['booking.created'] + row.period['booking.requested'],
  },
  { key: 'cancelled', label: 'Cancelled', value: (row) => row.period['booking.cancelled'] },
  { key: 'rescheduled', label: 'Rescheduled', value: (row) => row.period['booking.rescheduled'] },
  { key: 'emails', label: 'Emails', value: (row) => row.period['email.sent'] },
  { key: 'last_booking_at', label: 'Last booking', value: (row) => row.last_booking_at ?? '' },
];

function OrganizationTable({ days }: { days: number }) {
  const rows = useOwnerInsightRowsQuery(days);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({ key: 'made', descending: true });

  const visible = useMemo(() => {
    const column = COLUMNS.find((item) => item.key === sort.key) ?? COLUMNS[0]!;
    const needle = query.trim().toLowerCase();
    return [...(rows.data ?? [])]
      .filter((row) => !needle || row.name.toLowerCase().includes(needle) || row.slug.includes(needle))
      .sort((a, b) => {
        const left = column.value(a);
        const right = column.value(b);
        const order = left < right ? -1 : left > right ? 1 : 0;
        return sort.descending ? -order : order;
      });
  }, [rows.data, query, sort]);

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-neutral-100 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="font-semibold text-heading">Organisations</h3>
          <p className="text-sm text-neutral-500">People now; bookings and emails in the chosen period.</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="relative block sm:w-60">
            <span className="sr-only">Search organisations</span>
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500"
              aria-hidden="true"
            />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
              className="w-full rounded-lg border border-neutral-300 bg-surface py-2 pl-9 pr-3 text-sm"
            />
          </label>
          <a
            href={insightsCsvUrl(days)}
            download
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-surface px-3 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
          >
            <Download size={15} aria-hidden="true" />
            Download CSV
          </a>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[60rem] text-sm">
          <caption className="sr-only">Organisations with their people and activity, sortable by column</caption>
          <thead className="bg-neutral-50 text-xs text-neutral-500">
            <tr>
              {COLUMNS.map((column) => {
                const active = sort.key === column.key;
                const SortIcon = !active ? ChevronsUpDown : sort.descending ? ArrowDown : ArrowUp;
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : 'none'}
                    className={cn('px-3 py-2.5 font-semibold', column.key === 'name' ? 'text-left' : 'text-right')}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSort({
                          key: column.key,
                          descending: active ? !sort.descending : column.key !== 'name',
                        })
                      }
                      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-neutral-800"
                    >
                      {column.label}
                      <SortIcon size={12} aria-hidden="true" />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {visible.map((row) => (
              <tr key={row.id} className="hover:bg-neutral-50/60">
                <th scope="row" className="min-w-[15rem] px-4 py-3 text-left font-normal">
                  <Link
                    to={`/owner/insights/${row.id}?days=${days}`}
                    className="font-semibold text-heading underline-offset-4 hover:underline"
                  >
                    {row.name}
                  </Link>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-500">
                    <span className="whitespace-nowrap font-mono">/{row.slug}</span>
                    <span className={cn('rounded-full px-2 py-0.5 font-semibold capitalize', STATUS_STYLE[row.status])}>
                      {row.status}
                    </span>
                    <span>{row.plan}</span>
                  </span>
                </th>
                {COLUMNS.slice(1, -1).map((column) => (
                  <td key={column.key} className="px-3 py-3 text-right tabular-nums text-neutral-800">
                    {formatNumber(column.value(row) as number)}
                  </td>
                ))}
                <td className="whitespace-nowrap px-3 py-3 text-right text-neutral-600">
                  {row.last_booking_at ? new Date(row.last_booking_at).toLocaleDateString() : 'Never'}
                </td>
              </tr>
            ))}
            {rows.data && visible.length === 0 && (
              <tr>
                <td colSpan={COLUMNS.length} className="px-4 py-10 text-center text-neutral-500">
                  No organisations match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function OrganizationInsightsView({ id }: { id: string }) {
  const [days, setDays] = usePeriod();
  const insights = useOwnerOrganizationInsightsQuery({ id, days });
  const data = insights.data;

  return (
    <div className="space-y-6">
      <Link
        to={`/owner/insights?days=${days}`}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent-700 hover:underline"
      >
        <ArrowLeft size={15} aria-hidden="true" />
        All organisations
      </Link>
      <header className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-heading">{data?.name ?? 'Organisation'}</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Counts only.{' '}
            <Link
              to={`/owner/organizations?status=&id=${id}`}
              className="font-semibold text-accent-700 underline underline-offset-2"
            >
              Manage plan, seats and status
            </Link>
          </p>
        </div>
        <PeriodPicker days={days} onChange={setDays} />
      </header>
      {insights.isError && (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          This organisation couldn’t be loaded. It may have been deleted.
        </p>
      )}
      {data && (
        <>
          <Card className="grid grid-cols-2 p-1 sm:grid-cols-5">
            <SmallStat label="Admins" value={data.admins} />
            <SmallStat label="Coaches" value={data.coaches} />
            <SmallStat label="Clients" value={data.clients} />
            <SmallStat label="Bookings (all time)" value={data.bookings} />
            <div className="px-4 py-3">
              <p className="text-xs text-neutral-500">Last booking</p>
              <p className="text-xl font-semibold text-heading">
                {data.last_booking_at ? new Date(data.last_booking_at).toLocaleDateString() : 'Never'}
              </p>
            </div>
          </Card>
          <ActivityTiles metrics={data.metrics} />
          <Card className="p-5 sm:p-6">
            <InsightsChart series={data.series} />
          </Card>
        </>
      )}
    </div>
  );
}
