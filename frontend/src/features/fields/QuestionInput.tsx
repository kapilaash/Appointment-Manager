import { useId } from 'react';
import type { Question } from './api';

const inputClass =
  'mt-2 block w-full rounded-lg border border-neutral-300 bg-surface px-3 py-2.5 text-sm text-neutral-900 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-100 disabled:bg-neutral-50 disabled:text-neutral-500';

type Props = {
  question: Question;
  value: unknown;
  onChange: (value: unknown) => void;
  /** 'coach': matching fields describe what the coach can take (a range, a limit, several options). */
  side?: 'client' | 'coach';
  disabled?: boolean;
};

function Legend({ question }: { question: Question }) {
  return (
    <>
      {question.label}
      {!question.required && <span className="font-normal text-neutral-500"> (optional)</span>}
    </>
  );
}

function Help({ id, text }: { id: string; text: string | null }) {
  return text ? (
    <span id={id} className="mt-1 block text-xs font-normal text-neutral-500">
      {text}
    </span>
  ) : null;
}

function Choices({ question, value, onChange, disabled, many }: Props & { many: boolean }) {
  const name = useId();
  const chosen = new Set(Array.isArray(value) ? (value as string[]) : value ? [value as string] : []);
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {question.options.map((option) => {
        const checked = chosen.has(option.id);
        return (
          <label
            key={option.id}
            className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-normal transition ${checked ? 'border-accent-500 bg-accent-50 text-accent-900' : 'border-neutral-300 text-neutral-700 hover:border-accent-300'}`}
          >
            <input
              type={many ? 'checkbox' : 'radio'}
              name={name}
              disabled={disabled}
              checked={checked}
              onChange={() => {
                if (!many) return onChange(option.id);
                const next = new Set(chosen);
                if (next.has(option.id)) next.delete(option.id);
                else next.add(option.id);
                onChange(question.options.map((item) => item.id).filter((id) => next.has(id)));
              }}
              className="h-4 w-4 accent-accent-600"
            />
            {option.label}
          </label>
        );
      })}
      {!many && !question.required && chosen.size > 0 && !disabled && (
        <button
          type="button"
          onClick={() => onChange(null)}
          className="min-h-10 px-2 text-xs font-semibold text-neutral-500 underline underline-offset-2"
        >
          Clear
        </button>
      )}
    </div>
  );
}

/** One question, rendered for its type; values are sent to the server as entered. */
export function QuestionInput({ question, value, onChange, side = 'client', disabled = false }: Props) {
  const helpId = useId();
  const describedBy = question.help_text ? helpId : undefined;
  const rule = question.match_rule;
  const limits = {
    min: question.min_value ?? undefined,
    max: question.max_value ?? undefined,
  };

  if (side === 'coach' && rule === 'range') {
    const range = (value as { min?: unknown; max?: unknown } | null) ?? {};
    return (
      <fieldset className="text-sm font-medium text-neutral-700" aria-describedby={describedBy}>
        <legend>
          <Legend question={question} />
        </legend>
        <Help
          id={helpId}
          text={question.help_text ?? 'The range of clients this coach can take. Leave a side empty for no limit.'}
        />
        <div className="grid grid-cols-2 gap-3">
          {(['min', 'max'] as const).map((side) => (
            <label key={side} className="text-xs font-medium text-neutral-600">
              {side === 'min' ? 'From' : 'To'}
              <input
                type="number"
                inputMode="decimal"
                disabled={disabled}
                {...limits}
                value={(range[side] as string | number | undefined) ?? ''}
                onChange={(event) => onChange({ ...range, [side]: event.target.value })}
                className={inputClass}
              />
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  if (side === 'coach' && (rule === 'includes' || rule === 'overlaps')) {
    return (
      <fieldset className="text-sm font-medium text-neutral-700" aria-describedby={describedBy}>
        <legend>
          <Legend question={question} />
        </legend>
        <Help id={helpId} text={question.help_text ?? 'Choose everything this coach offers.'} />
        <Choices question={question} value={value} onChange={onChange} disabled={disabled} many />
      </fieldset>
    );
  }

  if (question.field_type === 'choice' || question.field_type === 'multi_choice') {
    return (
      <fieldset className="text-sm font-medium text-neutral-700" aria-describedby={describedBy}>
        <legend>
          <Legend question={question} />
        </legend>
        <Help id={helpId} text={question.help_text} />
        <Choices
          question={question}
          value={value}
          onChange={onChange}
          disabled={disabled}
          many={question.field_type === 'multi_choice'}
        />
      </fieldset>
    );
  }
  if (question.field_type === 'boolean') {
    const name = `${helpId}-yes-no`;
    return (
      <fieldset className="text-sm font-medium text-neutral-700" aria-describedby={describedBy}>
        <legend>
          <Legend question={question} />
        </legend>
        <Help id={helpId} text={question.help_text} />
        <div className="mt-2 flex gap-2">
          {[
            [true, 'Yes'],
            [false, 'No'],
          ].map(([option, label]) => (
            <label
              key={String(option)}
              className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-4 text-sm font-normal ${value === option ? 'border-accent-500 bg-accent-50 text-accent-900' : 'border-neutral-300 text-neutral-700'}`}
            >
              <input
                type="radio"
                name={name}
                disabled={disabled}
                checked={value === option}
                onChange={() => onChange(option)}
                className="h-4 w-4 accent-accent-600"
              />
              {label as string}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }

  const label =
    side === 'coach' && rule === 'at_most'
      ? `${question.label}: up to`
      : side === 'coach' && rule === 'at_least'
        ? `${question.label}: from`
        : null;
  return (
    <label className="block text-sm font-medium text-neutral-700">
      {label ?? <Legend question={question} />}
      {question.field_type === 'long_text' ? (
        <textarea
          rows={3}
          maxLength={2000}
          disabled={disabled}
          aria-describedby={describedBy}
          value={(value as string | undefined) ?? ''}
          onChange={(event) => onChange(event.target.value)}
          className={inputClass}
        />
      ) : (
        <input
          type={question.field_type === 'number' ? 'number' : question.field_type === 'date' ? 'date' : 'text'}
          inputMode={question.field_type === 'number' ? 'decimal' : undefined}
          maxLength={question.field_type === 'text' ? 200 : undefined}
          {...(question.field_type === 'number' ? limits : {})}
          disabled={disabled}
          aria-describedby={describedBy}
          value={(value as string | number | undefined) ?? ''}
          onChange={(event) => onChange(event.target.value)}
          className={inputClass}
        />
      )}
      <Help id={helpId} text={question.help_text} />
    </label>
  );
}
