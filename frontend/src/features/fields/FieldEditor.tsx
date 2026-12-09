import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Dialog } from '../../components/ui/Dialog';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import {
  useCreateFieldMutation,
  useUpdateFieldMutation,
  type CustomField,
  type FieldDraft,
  type FieldOption,
  type FieldType,
  type MatchRule,
} from './api';
import { FIELD_TYPE_LABELS, MATCH_RULE_EXAMPLES, MATCH_RULE_LABELS, rulesFor } from './fieldValues';
import { useWords } from '../organization/useWords';

const input =
  'mt-1.5 block w-full rounded-lg border border-neutral-300 bg-surface px-3 py-2 text-sm text-neutral-900 disabled:bg-neutral-50 disabled:text-neutral-500';

const EMPTY: FieldDraft = {
  label: '',
  help_text: null,
  field_type: 'text',
  match_rule: 'none',
  options: [],
  min_value: null,
  max_value: null,
  ask_coaches: false,
  ask_clients: true,
  coach_required: false,
  client_required: false,
  coach_editable: false,
  ask_on_signup: false,
};

function draftFrom(field: CustomField): FieldDraft {
  return {
    label: field.label,
    help_text: field.help_text,
    field_type: field.field_type,
    match_rule: field.match_rule,
    options: field.options,
    min_value: field.min_value,
    max_value: field.max_value,
    ask_coaches: field.ask_coaches,
    ask_clients: field.ask_clients,
    coach_required: field.coach_required,
    client_required: field.client_required,
    coach_editable: field.coach_editable,
    ask_on_signup: field.ask_on_signup,
  };
}

function Check({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2.5 text-sm text-neutral-800">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-accent-600"
      />
      <span>
        {label}
        {hint && <span className="block text-xs text-neutral-500">{hint}</span>}
      </span>
    </label>
  );
}

/** Add a field, or edit one (its type and matching rule are fixed once created). */
export function FieldEditor({ field, onClose }: { field: CustomField | null; onClose: () => void }) {
  const w = useWords();
  const editing = Boolean(field);
  const [draft, setDraft] = useState<FieldDraft>(field ? draftFrom(field) : EMPTY);
  const [create, createResult] = useCreateFieldMutation();
  const [update, updateResult] = useUpdateFieldMutation();
  const [error, setError] = useState('');
  const { notify } = useToast();
  const set = (changes: Partial<FieldDraft>) => setDraft((current) => ({ ...current, ...changes }));
  const choices = draft.field_type === 'choice' || draft.field_type === 'multi_choice';
  const matching = draft.match_rule !== 'none';
  const askCoaches = matching || draft.ask_coaches;
  const askClients = matching || draft.ask_clients;
  const liveOptions = draft.options.filter((option) => !option.archived);

  async function save() {
    setError('');
    const body: FieldDraft = {
      ...draft,
      label: draft.label.trim(),
      help_text: draft.help_text?.trim() || null,
      // New options have no id yet; the server gives each one a permanent id.
      options: draft.options
        .filter((option) => option.id || option.label.trim())
        .map((option) => (option.id ? option : ({ label: option.label } as FieldOption))),
      ask_coaches: askCoaches,
      ask_clients: askClients,
    };
    try {
      if (field) {
        const changes: Partial<FieldDraft> = { ...body };
        delete changes.field_type;
        delete changes.match_rule;
        await update({ id: field.id, ...changes }).unwrap();
      } else {
        await create(body).unwrap();
      }
      notify(`${body.label} saved.`);
      onClose();
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The field couldn’t be saved.');
    }
  }

  return (
    <Dialog
      open
      title={editing ? `Edit “${field?.label}”` : 'Add a field'}
      description={`Ask ${w.clients} a question when they book, record a skill for each ${w.staff}, or both. Matching fields decide which ${w.staffs} ${w.aClient} can book.`}
      confirmLabel="Save field"
      busy={createResult.isLoading || updateResult.isLoading}
      confirmDisabled={!draft.label.trim() || (choices && liveOptions.length === 0)}
      onClose={onClose}
      onConfirm={() => void save()}
    >
      <div className="space-y-4">
        <label className="block text-sm font-medium text-neutral-700">
          Name
          <input
            autoFocus
            maxLength={80}
            value={draft.label}
            placeholder="e.g. FIDE rating, Subject, Grade"
            onChange={(event) => set({ label: event.target.value })}
            className={input}
          />
        </label>
        <label className="block text-sm font-medium text-neutral-700">
          Help text <span className="font-normal text-neutral-500">(optional)</span>
          <input
            maxLength={300}
            value={draft.help_text ?? ''}
            placeholder="Shown under the question"
            onChange={(event) => set({ help_text: event.target.value })}
            className={input}
          />
        </label>
        <div className="grid gap-4">
          <label className="block text-sm font-medium text-neutral-700">
            Type of answer
            <select
              value={draft.field_type}
              disabled={editing}
              onChange={(event) => {
                const type = event.target.value as FieldType;
                set({
                  field_type: type,
                  match_rule: 'none',
                  options:
                    type === 'choice' || type === 'multi_choice'
                      ? draft.options.length
                        ? draft.options
                        : [{ id: '', label: '' }]
                      : [],
                });
              }}
              className={input}
            >
              {(Object.keys(FIELD_TYPE_LABELS) as FieldType[]).map((type) => (
                <option key={type} value={type}>
                  {FIELD_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium text-neutral-700">
            Matching
            <select
              value={draft.match_rule}
              disabled={editing || rulesFor(draft.field_type).length === 1}
              onChange={(event) => set({ match_rule: event.target.value as MatchRule })}
              className={input}
            >
              {rulesFor(draft.field_type).map((rule) => (
                <option key={rule} value={rule}>
                  {MATCH_RULE_LABELS[rule]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="rounded-lg bg-neutral-50 px-3 py-2 text-xs leading-5 text-neutral-600">
          {MATCH_RULE_EXAMPLES[draft.match_rule]}
          {editing && ' The type and matching can’t change once a field exists; add a new field instead.'}
        </p>

        {choices && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-neutral-700">Options</legend>
            {draft.options.map((option, index) =>
              option.archived ? null : (
                <div
                  key={option.id || `new-${index}`}
                  className="ui-enter group/option flex gap-2 rounded-lg transition has-[button:focus-visible]:bg-danger-50 has-[button:hover]:bg-danger-50"
                >
                  <input
                    aria-label={`Option ${index + 1}`}
                    maxLength={80}
                    value={option.label}
                    onChange={(event) =>
                      set({
                        options: draft.options.map((item, position) =>
                          position === index ? { ...item, label: event.target.value } : item,
                        ),
                      })
                    }
                    className={`${input} mt-0 transition group-has-[button:focus-visible]/option:border-danger-400 group-has-[button:hover]/option:border-danger-400 group-has-[button:focus-visible]/option:text-danger-700 group-has-[button:hover]/option:text-danger-700 group-has-[button:hover]/option:line-through`}
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${option.label || 'option'}`}
                    onClick={() =>
                      set({
                        // Saved options are archived (old answers keep their label); new ones just go.
                        options: option.id
                          ? draft.options.map((item, position) =>
                              position === index ? { ...item, archived: true } : item,
                            )
                          : draft.options.filter((_item, position) => position !== index),
                      })
                    }
                    title="Remove this option"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-neutral-500 transition hover:bg-danger-600 hover:text-white focus-visible:bg-danger-600 focus-visible:text-white"
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
              ),
            )}
            <button
              type="button"
              onClick={() => set({ options: [...draft.options, { id: '', label: '' }] })}
              className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-accent-700"
            >
              <Plus size={15} aria-hidden="true" />
              Add option
            </button>
          </fieldset>
        )}

        {draft.field_type === 'number' && (
          <div className="grid grid-cols-2 gap-4">
            {(['min_value', 'max_value'] as const).map((key) => (
              <label key={key} className="block text-sm font-medium text-neutral-700">
                {key === 'min_value' ? 'Lowest allowed' : 'Highest allowed'}{' '}
                <span className="font-normal text-neutral-500">(optional)</span>
                <input
                  type="number"
                  inputMode="decimal"
                  value={draft[key] ?? ''}
                  onChange={(event) => set({ [key]: event.target.value === '' ? null : Number(event.target.value) })}
                  className={input}
                />
              </label>
            ))}
          </div>
        )}

        <fieldset className="space-y-2.5 rounded-xl border border-neutral-200 p-4">
          <legend className="px-1 text-sm font-medium text-neutral-700">Who answers</legend>
          <Check
            label={`${w.Clients}, when they book`}
            checked={askClients}
            disabled={matching}
            onChange={(value) => set({ ask_clients: value })}
          />
          {askClients && (
            <div className="pl-7">
              <Check
                label={`${w.Clients} must answer`}
                checked={draft.client_required}
                onChange={(value) => set({ client_required: value })}
              />
            </div>
          )}
          <Check
            label={`${w.Staffs} (their skills)`}
            checked={askCoaches}
            disabled={matching}
            onChange={(value) => set({ ask_coaches: value })}
          />
          {askCoaches && (
            <div className="space-y-2.5 pl-7">
              <Check
                label={`${w.Staffs} can fill this in themselves`}
                hint={`Off: only admins set it, e.g. the range ${w.aStaff} may take.`}
                checked={draft.coach_editable}
                onChange={(value) => set({ coach_editable: value, ask_on_signup: value && draft.ask_on_signup })}
              />
              {draft.coach_editable && (
                <Check
                  label={`Ask new ${w.staffs} when they join`}
                  checked={draft.ask_on_signup}
                  onChange={(value) => set({ ask_on_signup: value })}
                />
              )}
              <Check
                label={`${w.Staffs} must have this filled in`}
                checked={draft.coach_required}
                onChange={(value) => set({ coach_required: value })}
              />
            </div>
          )}
          {matching && (
            <p className="text-xs text-neutral-500">Matching compares the two answers, so both are asked.</p>
          )}
        </fieldset>
        <p className="text-xs leading-5 text-neutral-500">
          Don’t ask for sensitive information such as health details, ID numbers, religion or caste. Answers are seen by
          your admins and the booked coach.
        </p>
        {error && (
          <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
