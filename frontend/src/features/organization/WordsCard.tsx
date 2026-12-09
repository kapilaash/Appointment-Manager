import { useState } from 'react';
import { Languages } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import { useUpdateOrganizationMutation, type OrganizationDetails } from './api';
import { DEFAULT_TERMS, wordsFrom, type Terms } from './terms';

type Kind = 'staff' | 'client' | 'session';

const SUGGESTIONS: Record<Kind, [string, string][]> = {
  staff: [
    ['Coach', 'Coaches'],
    ['Teacher', 'Teachers'],
    ['Tutor', 'Tutors'],
    ['Trainer', 'Trainers'],
    ['Instructor', 'Instructors'],
    ['Consultant', 'Consultants'],
    ['Doctor', 'Doctors'],
    ['Therapist', 'Therapists'],
    ['Employee', 'Employees'],
    ['Staff member', 'Staff members'],
  ],
  client: [
    ['Student', 'Students'],
    ['Client', 'Clients'],
    ['Customer', 'Customers'],
    ['Patient', 'Patients'],
    ['Member', 'Members'],
    ['Participant', 'Participants'],
  ],
  session: [
    ['Appointment', 'Appointments'],
    ['Demo class', 'Demo classes'],
    ['Class', 'Classes'],
    ['Lesson', 'Lessons'],
    ['Session', 'Sessions'],
    ['Meeting', 'Meetings'],
    ['Consultation', 'Consultations'],
  ],
};

const QUESTIONS: Record<Kind, { title: string; hint: string }> = {
  staff: { title: 'People who take bookings', hint: 'Shown to your team and to clients.' },
  client: { title: 'People who book', hint: 'Used on your booking page and in messages.' },
  session: { title: 'A booking', hint: 'What clients book with you.' },
};

/** An English plural good enough as a starting point; admins can correct it. */
function pluralOf(word: string) {
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  return `${word}s`;
}

const input = 'mt-1 block w-full rounded-lg border border-neutral-300 bg-surface px-3 py-2 text-sm text-neutral-900';

/** Admins choose the words their organisation uses (Coach or Teacher, Student or Client...). */
export function WordsCard({ organization }: { organization: OrganizationDetails }) {
  const saved: Terms = { ...DEFAULT_TERMS, ...(organization.terms ?? {}) };
  const [draft, setDraft] = useState<Terms>(saved);
  const [save, result] = useUpdateOrganizationMutation();
  const [error, setError] = useState('');
  const { notify } = useToast();
  const changed = (Object.keys(saved) as (keyof Terms)[]).some((key) => saved[key] !== draft[key].trim());
  const preview = wordsFrom(draft);

  function choose(kind: Kind, singular: string, plural: string) {
    setDraft((current) => ({ ...current, [kind]: singular, [`${kind}_plural`]: plural }));
  }

  async function submit() {
    setError('');
    try {
      await save({
        staff_term: draft.staff.trim(),
        staff_term_plural: draft.staff_plural.trim(),
        client_term: draft.client.trim(),
        client_term_plural: draft.client_plural.trim(),
        session_term: draft.session.trim(),
        session_term_plural: draft.session_plural.trim(),
      }).unwrap();
      notify('Your words are saved. Screens and messages use them from now on.');
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The words couldn’t be saved.');
    }
  }

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-heading">Your words</h3>
          <p className="mt-1 text-sm text-neutral-500">
            Call people and bookings what your organisation calls them. Every screen, booking page and message uses
            these.
          </p>
        </div>
        <Languages size={20} className="shrink-0 text-neutral-400" aria-hidden="true" />
      </div>
      <div className="mt-5 space-y-6">
        {(Object.keys(QUESTIONS) as Kind[]).map((kind) => (
          <fieldset key={kind}>
            <legend className="text-sm font-semibold text-neutral-800">{QUESTIONS[kind].title}</legend>
            <p className="text-xs text-neutral-500">{QUESTIONS[kind].hint}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {SUGGESTIONS[kind].map(([singular, plural]) => {
                const active = draft[kind] === singular;
                return (
                  <button
                    key={singular}
                    type="button"
                    aria-pressed={active}
                    onClick={() => choose(kind, singular, plural)}
                    className={`min-h-9 rounded-full px-3 text-sm font-medium transition ${active ? 'bg-accent text-on-accent' : 'bg-neutral-50 text-neutral-700 ring-1 ring-inset ring-neutral-200 hover:bg-neutral-100'}`}
                  >
                    {singular}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium text-neutral-600">
                One
                <input
                  value={draft[kind]}
                  maxLength={40}
                  onChange={(event) => {
                    const value = event.target.value;
                    setDraft((current) => ({
                      ...current,
                      [kind]: value,
                      // Keep the plural in step until someone edits it themselves.
                      [`${kind}_plural`]:
                        current[`${kind}_plural`] === pluralOf(current[kind])
                          ? pluralOf(value)
                          : current[`${kind}_plural`],
                    }));
                  }}
                  className={input}
                />
              </label>
              <label className="text-xs font-medium text-neutral-600">
                More than one
                <input
                  value={draft[`${kind}_plural`]}
                  maxLength={40}
                  onChange={(event) => setDraft((current) => ({ ...current, [`${kind}_plural`]: event.target.value }))}
                  className={input}
                />
              </label>
            </div>
          </fieldset>
        ))}
        <p className="rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
          Example: “Book {preview.aSession} with one of our {preview.staffs}. We’ll confirm it with the {preview.client}{' '}
          or their family.”
        </p>
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end">
        <Button disabled={!changed || result.isLoading} onClick={() => void submit()}>
          {result.isLoading ? 'Saving…' : 'Save words'}
        </Button>
      </div>
    </Card>
  );
}
