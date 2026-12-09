import { useId, useState } from 'react';
import { cn } from '../../lib/cn';
import type { Series } from './api';
import { formatNumber, pointLabel, SERIES_LABELS, type SeriesKey } from './insightsFormat';

/** A rounded-up axis maximum with friendly steps (1, 2, 5 × 10ⁿ). */
function niceMax(value: number) {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 5, 10].find((multiple) => multiple * magnitude >= value / 4) ?? 10;
  return Math.ceil(value / (step * magnitude)) * step * magnitude;
}

/**
 * One measure over time as bars (one series, so no legend: the title names it).
 * Hover or tap a bar for its exact value; "Show as table" lists every value.
 */
export function InsightsChart({ series, initial = 'bookings_made' }: { series: Series; initial?: SeriesKey }) {
  const [measure, setMeasure] = useState<SeriesKey>(initial);
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const titleId = useId();
  const points = series.points;
  const values = points.map((point) => point[measure]);
  const total = values.reduce((sum, value) => sum + value, 0);
  const top = niceMax(Math.max(0, ...values));
  const dense = points.length > 31;
  const ticks = [top, top / 2, 0];
  const labelEvery = Math.max(1, Math.ceil(points.length / 6));
  const shown = active === null ? null : points[active];

  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h3 id={titleId} className="font-semibold text-heading">
            {SERIES_LABELS[measure]} per {series.granularity}
          </h3>
          <p className="text-sm text-neutral-500">
            {formatNumber(total)} in this period
            {shown && (
              <span className="text-neutral-700">
                {' '}
                · {pointLabel(shown.start, series.granularity, true)}: <strong>{formatNumber(shown[measure])}</strong>
              </span>
            )}
          </p>
        </div>
        <div role="group" aria-label="Measure" className="flex flex-wrap gap-1.5">
          {(Object.keys(SERIES_LABELS) as SeriesKey[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={measure === key}
              onClick={() => setMeasure(key)}
              className={cn(
                'min-h-9 rounded-full px-3 text-xs font-semibold transition',
                measure === key
                  ? 'bg-accent text-on-accent'
                  : 'bg-neutral-50 text-neutral-600 ring-1 ring-inset ring-neutral-200 hover:bg-neutral-100',
              )}
            >
              {SERIES_LABELS[key]}
            </button>
          ))}
        </div>
      </div>

      {!table && (
        <div
          role="img"
          aria-labelledby={titleId}
          aria-describedby={`${titleId}-summary`}
          className="mt-5 grid grid-cols-[auto_1fr] gap-x-2"
          onMouseLeave={() => setActive(null)}
        >
          <p id={`${titleId}-summary`} className="sr-only">
            {formatNumber(total)} in total. Highest: {formatNumber(Math.max(0, ...values))}. Use “Show as table” for
            every value.
          </p>
          <div className="flex h-44 flex-col justify-between text-right text-[11px] tabular-nums text-neutral-500">
            {ticks.map((tick) => (
              <span key={tick} className="-my-1.5 leading-3">
                {formatNumber(tick)}
              </span>
            ))}
          </div>
          <div className="relative h-44">
            {ticks.map((tick) => (
              <div
                key={tick}
                aria-hidden="true"
                className={cn(
                  'absolute inset-x-0 border-t',
                  tick === 0 ? 'border-neutral-300' : 'border-dashed border-neutral-200',
                )}
                style={{ bottom: `${(tick / top) * 100}%` }}
              />
            ))}
            <div className={cn('absolute inset-0 flex items-end', dense ? 'gap-px' : 'gap-[2px]')}>
              {points.map((point, index) => {
                const value = point[measure];
                return (
                  <div
                    key={point.start}
                    className="flex h-full min-w-0 flex-1 cursor-default items-end"
                    onMouseEnter={() => setActive(index)}
                    onClick={() => setActive(index)}
                  >
                    <div
                      className={cn(
                        'w-full rounded-t-[4px] transition-colors',
                        active === index ? 'bg-accent-700' : 'bg-accent-500',
                        value === 0 && 'bg-transparent',
                      )}
                      style={{ height: value ? `max(2px, ${(value / top) * 100}%)` : 0 }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
          <span />
          <div className="relative mt-1.5 h-4 text-[11px] text-neutral-500" aria-hidden="true">
            {points.map((point, index) =>
              index % labelEvery === 0 ? (
                <span
                  key={point.start}
                  className="absolute -translate-x-1/2 whitespace-nowrap"
                  style={{ left: `${((index + 0.5) / points.length) * 100}%` }}
                >
                  {pointLabel(point.start, series.granularity)}
                </span>
              ) : null,
            )}
          </div>
        </div>
      )}

      {table && (
        <div className="mt-4 max-h-72 overflow-auto rounded-lg border border-neutral-200">
          <table className="w-full text-sm">
            <caption className="sr-only">
              {SERIES_LABELS[measure]} per {series.granularity}
            </caption>
            <thead className="sticky top-0 bg-neutral-50 text-left text-xs text-neutral-500">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">
                  {series.granularity === 'month' ? 'Month' : 'Day'}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  {SERIES_LABELS[measure]}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {[...points].reverse().map((point) => (
                <tr key={point.start}>
                  <td className="px-3 py-1.5 text-neutral-700">{pointLabel(point.start, series.granularity, true)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-neutral-900">
                    {formatNumber(point[measure])}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button
        type="button"
        onClick={() => setTable((value) => !value)}
        className="mt-3 text-xs font-semibold text-accent-700 underline underline-offset-4"
      >
        {table ? 'Show as chart' : 'Show as table'}
      </button>
    </div>
  );
}
