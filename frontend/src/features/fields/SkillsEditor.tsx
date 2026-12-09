import { useState } from 'react';
import { Lock } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import { useCoachSkillsQuery, useSaveCoachSkillsMutation, type Answers, type Skills } from './api';
import { asCoachQuestion } from './fieldValues';
import { QuestionInput } from './QuestionInput';
import { useWords } from '../organization/useWords';

/** A coach's skills: admins edit every field; coaches edit the ones the admin allows. */
export function SkillsEditor({ coachId, self = false }: { coachId: string; self?: boolean }) {
  const w = useWords();
  const skills = useCoachSkillsQuery(coachId);
  if (skills.isLoading) return <div className="h-32 animate-pulse rounded-xl bg-neutral-100" aria-busy="true" />;
  if (skills.isError || !skills.data)
    return (
      <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
        Skills couldn’t be loaded.
      </p>
    );
  if (skills.data.fields.length === 0)
    return (
      <p className="rounded-lg bg-neutral-50 p-4 text-sm text-neutral-600">
        {self
          ? 'Your organisation hasn’t set up any skills yet.'
          : `No ${w.staff} fields yet. Add them under Fields & matching.`}
      </p>
    );
  // Re-mount the form when saved data changes, so it starts from what the server has.
  return <SkillsForm key={JSON.stringify(skills.data.values)} skills={skills.data} self={self} />;
}

function SkillsForm({ skills, self }: { skills: Skills; self: boolean }) {
  const [values, setValues] = useState<Answers>(skills.values);
  const [save, result] = useSaveCoachSkillsMutation();
  const [error, setError] = useState('');
  const { notify } = useToast();
  const editable = new Set(skills.editable);

  async function submit() {
    setError('');
    try {
      await save({
        coachId: skills.coach_id,
        values: Object.fromEntries(Object.entries(values).filter(([id]) => editable.has(id))),
      }).unwrap();
      notify(self ? 'Your skills are saved.' : 'Skills saved.');
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'Skills couldn’t be saved.');
    }
  }

  return (
    <div className="space-y-5">
      {skills.fields.map((field) =>
        editable.has(field.id) ? (
          <QuestionInput
            key={field.id}
            question={asCoachQuestion(field)}
            side="coach"
            value={values[field.id]}
            onChange={(value) => setValues((current) => ({ ...current, [field.id]: value }))}
          />
        ) : (
          <div key={field.id} className="text-sm">
            <p className="flex items-center gap-1.5 font-medium text-neutral-700">
              {field.label}
              <Lock size={12} className="text-neutral-400" aria-label="Set by an admin" />
            </p>
            <p className="mt-1 text-neutral-900">{skills.display[field.id] || 'Not set yet'}</p>
          </div>
        ),
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
      {editable.size > 0 && (
        <div className="flex justify-end">
          <Button disabled={result.isLoading} onClick={() => void submit()}>
            {result.isLoading ? 'Saving…' : 'Save skills'}
          </Button>
        </div>
      )}
      {self && editable.size < skills.fields.length && (
        <p className="text-xs text-neutral-500">Fields with a lock are set by your admin.</p>
      )}
    </div>
  );
}
