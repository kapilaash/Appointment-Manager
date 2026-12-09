import { Card } from '../../components/ui/Card';
import { useTeamNumbersQuery } from '../appointments/api';
import { useWords } from '../organization/useWords';

/** Per staff member over the last 30 days: booked, attended, missed, cancelled. */
export function TeamNumbers() {
  const numbers = useTeamNumbersQuery(30);
  const w = useWords();
  const people = numbers.data?.people ?? [];
  if (!people.length) return null;

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-neutral-100 px-5 py-4 sm:px-6">
        <h3 className="font-semibold text-heading">Your {w.staffs} in the last 30 days</h3>
        <p className="text-sm text-neutral-500">
          Mark each finished {w.session} as attended or missed to keep these numbers right.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <caption className="sr-only">
            {w.Sessions} per {w.staff} in the last 30 days
          </caption>
          <thead className="bg-neutral-50 text-xs text-neutral-500">
            <tr>
              <th scope="col" className="px-5 py-2.5 text-left font-semibold">
                {w.Staff}
              </th>
              {['Booked', 'Attended', 'Didn’t come', 'Cancelled', 'Not marked yet'].map((label) => (
                <th key={label} scope="col" className="px-3 py-2.5 text-right font-semibold">
                  {label}
                </th>
              ))}
              <th scope="col" className="px-5 py-2.5 text-right font-semibold">
                Attendance
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {people.map((person) => {
              const marked = person.attended + person.no_show;
              return (
                <tr key={person.id}>
                  <th scope="row" className="px-5 py-3 text-left font-medium text-neutral-900">
                    {person.name}
                  </th>
                  {[person.booked, person.attended, person.no_show, person.cancelled, person.unmarked].map(
                    (value, index) => (
                      <td key={index} className="px-3 py-3 text-right tabular-nums text-neutral-700">
                        {value}
                      </td>
                    ),
                  )}
                  <td className="px-5 py-3 text-right tabular-nums text-neutral-900">
                    {marked ? `${Math.round((person.attended / marked) * 100)}%` : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
