import type { MatchOverride, StoredAnswer } from './api';

/** The client's answers on a booking, and why a non-matching coach was booked (if so). */
export function BookingAnswers({
  answers,
  override,
}: {
  answers?: StoredAnswer[] | undefined;
  override?: MatchOverride | null | undefined;
}) {
  if (!answers?.length && !override) return null;
  return (
    <div className="mt-3 space-y-2 text-sm">
      {answers && answers.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-neutral-50 px-3 py-2">
          {answers.map((answer) => (
            <div key={answer.field_id} className="contents">
              <dt className="text-neutral-500">{answer.label}</dt>
              <dd className="text-neutral-900">{answer.display}</dd>
            </div>
          ))}
        </dl>
      )}
      {override && (
        <p className="rounded-lg bg-warning-50 px-3 py-2 text-warning-900">
          <strong>Booked outside matching</strong>
          {override.by_name ? ` by ${override.by_name}` : ''}: {override.reason}
          <span className="block text-xs">
            Didn’t match: {override.mismatches.map((item) => `${item.label} (${item.reason})`).join('; ')}
          </span>
        </p>
      )}
    </div>
  );
}
