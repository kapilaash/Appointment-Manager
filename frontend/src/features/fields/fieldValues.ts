import type { Answers, CustomField, FieldType, MatchRule, Question } from './api';

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: 'Short text',
  long_text: 'Long text',
  number: 'Number',
  date: 'Date',
  boolean: 'Yes / no',
  choice: 'One choice from a list',
  multi_choice: 'Several choices from a list',
};

export const MATCH_RULE_LABELS: Record<MatchRule, string> = {
  none: 'Information only (no matching)',
  range: 'Within the coach’s range',
  at_most: 'Up to the coach’s limit',
  at_least: 'At least the coach’s minimum',
  includes: 'Coach offers what the client picks',
  overlaps: 'Coach offers at least one of them',
};

export const MATCH_RULE_EXAMPLES: Record<MatchRule, string> = {
  none: 'Asked and shown on the booking, but doesn’t limit which coaches can be booked.',
  range: 'Coach teaches ratings 1200 to 1800; a client rated 1650 matches.',
  at_most: 'Coach takes grades up to 8; a grade 8 student matches, grade 9 doesn’t.',
  at_least: 'Coach takes ages 10 and up; a 9-year-old doesn’t match.',
  includes: 'Coach teaches Maths and Science; a student who picks Maths matches.',
  overlaps: 'Coach speaks Tamil and English; a client who speaks Hindi or Tamil matches.',
};

export function rulesFor(type: FieldType): MatchRule[] {
  if (type === 'number') return ['none', 'range', 'at_most', 'at_least'];
  if (type === 'choice' || type === 'multi_choice') return ['none', 'includes', 'overlaps'];
  return ['none'];
}

export function isAnswered(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.values(value).some(isAnswered);
  return true;
}

/** Labels of required questions without an answer. */
export function missingRequired(questions: Question[], answers: Answers): string[] {
  return questions.filter((question) => question.required && !isAnswered(answers[question.id])).map((q) => q.label);
}

/** Only answered questions, so empty inputs don't reach the server. */
export function answeredOnly(answers: Answers): Answers {
  return Object.fromEntries(Object.entries(answers).filter(([, value]) => isAnswered(value)));
}

/** A coach field shown as a question to the coach (or an admin filling it in for them). */
export function asCoachQuestion(field: CustomField): Question {
  return { ...field, options: field.options.filter((option) => !option.archived), required: field.coach_required };
}
