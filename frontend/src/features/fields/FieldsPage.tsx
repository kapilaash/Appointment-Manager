import { useState } from 'react';
import { Archive, ArrowDown, ArrowUp, LayoutTemplate, Pencil, Plus, RotateCcw } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import { useInstructorsQuery } from '../instructors/api';
import {
  useApplyTemplateMutation,
  useArchiveFieldMutation,
  useCustomFieldsQuery,
  useFieldTemplatesQuery,
  useReorderFieldsMutation,
  type Answers,
  type CustomField,
} from './api';
import { FieldEditor } from './FieldEditor';
import { FIELD_TYPE_LABELS, MATCH_RULE_LABELS } from './fieldValues';
import { QuestionInput } from './QuestionInput';

function Badge({ children, tone = 'neutral' }: { children: string; tone?: 'neutral' | 'accent' }) {
  return (
    <span
      className={
        tone === 'accent'
          ? 'rounded-full bg-accent-50 px-2 py-0.5 text-xs font-semibold text-accent-800'
          : 'rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700'
      }
    >
      {children}
    </span>
  );
}

/** Admins define the questions clients answer and the skills coaches record; matching links them. */
export function FieldsPage() {
  const [showArchived, setShowArchived] = useState(false);
  const fields = useCustomFieldsQuery({ includeArchived: true });
  const coaches = useInstructorsQuery();
  const [editing, setEditing] = useState<CustomField | 'new' | null>(null);
  const [choosingTemplate, setChoosingTemplate] = useState(false);
  const [archive] = useArchiveFieldMutation();
  const [reorder] = useReorderFieldsMutation();
  const [preview, setPreview] = useState<Answers>({});
  const [error, setError] = useState('');
  const { notify } = useToast();
  const all = fields.data ?? [];
  const active = all.filter((field) => !field.archived);
  const archived = all.filter((field) => field.archived);
  const activeCoaches = coaches.data?.filter((coach) => coach.is_active).length ?? 0;

  async function run(action: Promise<unknown>, success: string) {
    setError('');
    try {
      await action;
      notify(success);
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'That didn’t work. Refresh and try again.');
    }
  }

  function move(index: number, by: number) {
    const ids = active.map((field) => field.id);
    const [moved] = ids.splice(index, 1);
    if (!moved) return;
    ids.splice(index + by, 0, moved);
    void run(reorder(ids).unwrap(), 'Order saved.');
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-heading">Fields & matching</h2>
          <p className="mt-1 max-w-2xl text-sm text-neutral-500">
            Questions clients answer when they book, and skills each coach has. Matching fields make sure only suitable
            coaches can be booked.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="secondary" onClick={() => setChoosingTemplate(true)}>
            <LayoutTemplate size={16} aria-hidden="true" />
            Templates
          </Button>
          <Button onClick={() => setEditing('new')}>
            <Plus size={16} aria-hidden="true" />
            Add field
          </Button>
        </div>
      </header>
      {error && (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <div className="space-y-3">
          {fields.isLoading && <div className="h-40 animate-pulse rounded-2xl bg-surface" />}
          {fields.data && active.length === 0 && (
            <Card className="p-8 text-center">
              <h3 className="font-semibold text-heading">No fields yet</h3>
              <p className="mx-auto mt-1 max-w-md text-sm text-neutral-500">
                Start from a template for your kind of organisation, or add your own fields.
              </p>
              <Button className="mt-4" onClick={() => setChoosingTemplate(true)}>
                <LayoutTemplate size={16} aria-hidden="true" />
                Choose a template
              </Button>
            </Card>
          )}
          {active.map((field, index) => (
            <Card key={field.id} className="p-4 sm:p-5">
              <article aria-label={`Field ${field.label}`} className="flex gap-3">
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    aria-label={`Move ${field.label} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                    className="grid h-8 w-8 place-items-center rounded-lg text-neutral-500 hover:bg-neutral-100 disabled:opacity-30"
                  >
                    <ArrowUp size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${field.label} down`}
                    disabled={index === active.length - 1}
                    onClick={() => move(index, 1)}
                    className="grid h-8 w-8 place-items-center rounded-lg text-neutral-500 hover:bg-neutral-100 disabled:opacity-30"
                  >
                    <ArrowDown size={15} aria-hidden="true" />
                  </button>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="font-semibold text-heading">{field.label}</h3>
                      <p className="text-sm text-neutral-500">
                        {FIELD_TYPE_LABELS[field.field_type]}
                        {field.options.length > 0 &&
                          `: ${field.options
                            .filter((option) => !option.archived)
                            .map((option) => option.label)
                            .join(', ')}`}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button variant="ghost" onClick={() => setEditing(field)} aria-label={`Edit ${field.label}`}>
                        <Pencil size={15} aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        aria-label={`Archive ${field.label}`}
                        onClick={() => void run(archive({ id: field.id }).unwrap(), `${field.label} archived.`)}
                      >
                        <Archive size={15} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {field.match_rule !== 'none' && (
                      <Badge tone="accent">{`Matching: ${MATCH_RULE_LABELS[field.match_rule].toLowerCase()}`}</Badge>
                    )}
                    {field.ask_clients && (
                      <Badge>{field.client_required ? 'Clients · required' : 'Clients · optional'}</Badge>
                    )}
                    {field.ask_coaches && (
                      <Badge>{field.coach_editable ? 'Coaches fill in' : 'Admins fill in for coaches'}</Badge>
                    )}
                    {field.ask_on_signup && <Badge>Asked when joining</Badge>}
                  </div>
                  {field.ask_coaches && activeCoaches > 0 && (
                    <p className="mt-2 text-xs text-neutral-500">
                      Filled in for {Math.min(field.coaches_filled ?? 0, activeCoaches)} of {activeCoaches} coaches
                      {field.match_rule !== 'none' &&
                        (field.coaches_filled ?? 0) < activeCoaches &&
                        '. Coaches without it match every client until it’s filled in.'}
                    </p>
                  )}
                </div>
              </article>
            </Card>
          ))}
          {archived.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setShowArchived((value) => !value)}
                className="text-sm font-semibold text-accent-700 underline underline-offset-4"
                aria-expanded={showArchived}
              >
                {showArchived ? 'Hide archived fields' : `Show archived fields (${archived.length})`}
              </button>
              {showArchived && (
                <ul className="mt-3 divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-surface">
                  {archived.map((field) => (
                    <li key={field.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                      <span className="text-neutral-700">
                        {field.label} <span className="text-neutral-500">· answers kept</span>
                      </span>
                      <Button
                        variant="secondary"
                        onClick={() =>
                          void run(archive({ id: field.id, restore: true }).unwrap(), `${field.label} restored.`)
                        }
                      >
                        <RotateCcw size={14} aria-hidden="true" />
                        Restore
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <Card className="h-fit p-5 sm:p-6">
          <h3 className="font-semibold text-heading">What clients see</h3>
          <p className="mt-1 text-sm text-neutral-500">A preview of the questions on your booking page.</p>
          <div className="mt-5 space-y-5">
            {active.filter((field) => field.ask_clients).length === 0 ? (
              <p className="rounded-lg bg-neutral-50 p-4 text-sm text-neutral-500">
                Clients aren’t asked anything extra yet.
              </p>
            ) : (
              active
                .filter((field) => field.ask_clients)
                .map((field) => (
                  <QuestionInput
                    key={field.id}
                    question={{ ...field, required: field.client_required }}
                    value={preview[field.id]}
                    onChange={(value) => setPreview((current) => ({ ...current, [field.id]: value }))}
                  />
                ))
            )}
          </div>
        </Card>
      </div>

      {editing && (
        <FieldEditor
          key={editing === 'new' ? 'new' : editing.id}
          field={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {choosingTemplate && <TemplatePicker onClose={() => setChoosingTemplate(false)} />}
    </div>
  );
}

function TemplatePicker({ onClose }: { onClose: () => void }) {
  const templates = useFieldTemplatesQuery();
  const [apply, result] = useApplyTemplateMutation();
  const [chosen, setChosen] = useState('');
  const [error, setError] = useState('');
  const { notify } = useToast();

  return (
    <Dialog
      open
      title="Start from a template"
      description="Adds the template’s fields you don’t have yet. You can change or archive any of them afterwards."
      confirmLabel="Add these fields"
      busy={result.isLoading}
      confirmDisabled={!chosen}
      onClose={onClose}
      onConfirm={() =>
        void apply(chosen)
          .unwrap()
          .then(() => {
            notify('Template fields added. Now set each coach’s skills on the Team page.');
            onClose();
          })
          .catch((failure: unknown) => setError(apiErrorDetail(failure) ?? 'The template couldn’t be added.'))
      }
    >
      <fieldset className="space-y-2">
        <legend className="sr-only">Templates</legend>
        {templates.data?.map((template) => (
          <label
            key={template.code}
            className={`flex cursor-pointer gap-3 rounded-xl border p-3 text-sm ${chosen === template.code ? 'border-accent-500 bg-accent-50' : 'border-neutral-200 hover:border-accent-300'}`}
          >
            <input
              type="radio"
              name="template"
              checked={chosen === template.code}
              onChange={() => setChosen(template.code)}
              className="mt-1 h-4 w-4 accent-accent-600"
            />
            <span>
              <span className="block font-semibold text-heading">{template.name}</span>
              <span className="block text-neutral-600">{template.description}</span>
              <span className="mt-1 block text-xs text-neutral-500">{template.fields.join(' · ')}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger-700">
          {error}
        </p>
      )}
    </Dialog>
  );
}
