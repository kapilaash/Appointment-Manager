import {
  cloneElement,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactElement,
} from 'react';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { addDays, format } from 'date-fns';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ExternalLink,
  UserRound,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getCountryCode } from '@vvo/tzdb';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { TimeZoneSelect } from '../../components/ui/TimeZoneSelect';
import { apiErrorDetail } from '../../lib/apiError';
import { normalisedPhone } from '../../lib/phone';
import { rememberBooking } from '../../lib/savedBookings';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import {
  useBookingFormQuery,
  useCustomFieldsQuery,
  usePublicMatchingQuery,
  useStaffMatchingQuery,
  type Answers,
  type Question,
} from '../fields/api';
import { answeredOnly, missingRequired } from '../fields/fieldValues';
import { QuestionInput } from '../fields/QuestionInput';
import { useInstructorsQuery, usePublicBookingInstructorsQuery } from '../instructors/api';
import {
  useAvailableSlotsQuery,
  useCreateAppointmentMutation,
  useCreatePublicAppointmentMutation,
  usePublicAvailableSlotsQuery,
  usePublicBookingSettingsQuery,
  useSettingsQuery,
  type Appointment,
  type PublicBookingReceipt,
} from './api';
import { RequestSent } from './RequestSent';
import { wordsFrom } from '../organization/terms';
import { useWords } from '../organization/useWords';

const baseSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(160),
  parent_name: z.string().max(160).optional(),
  email: z.union([z.literal(''), z.email({ error: 'Enter a valid email address' })]).optional(),
  phone: z.string().max(40).optional(),
  whatsapp: z.boolean(),
  country_code: z.string().regex(/^[A-Z]{2}$/, 'Choose your country'),
  timezone: z.string().min(1, 'Choose a time zone'),
  notes: z.string().max(4000).optional(),
  website: z.string().max(200).optional(),
  privacy_consent: z.boolean().optional(),
  meeting_url: z
    .union([
      z.literal(''),
      z
        .url({ error: 'Enter a valid HTTPS meeting link' })
        .refine((value) => value.startsWith('https://'), 'Meeting links must use HTTPS'),
    ])
    .optional(),
});
type Values = z.infer<typeof baseSchema>;

const phoneHint = 'Enter a phone number we can reach, e.g. +91 98765 43210';

/** Clients are confirmed by WhatsApp or phone, so they must give a phone number; staff need any contact. */
function schemaFor(publicMode: boolean) {
  return baseSchema.superRefine((values, context) => {
    const phone = values.phone?.trim() ?? '';
    if (phone && !normalisedPhone(phone, values.country_code)) {
      context.addIssue({ code: 'custom', path: ['phone'], message: "This phone number doesn't look right" });
    }
    if (publicMode && !phone) context.addIssue({ code: 'custom', path: ['phone'], message: phoneHint });
    if (publicMode && !values.privacy_consent) {
      context.addIssue({
        code: 'custom',
        path: ['privacy_consent'],
        message: 'Please agree to the privacy policy to send your request.',
      });
    }
    if (!publicMode && !phone && !values.email) {
      context.addIssue({ code: 'custom', path: ['phone'], message: 'Add a phone number or an email address' });
    }
  });
}
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';

export function BookingPage({
  publicMode = false,
  organizationSlug,
}: { publicMode?: boolean; organizationSlug?: string | undefined } = {}) {
  const navigate = useNavigate();
  const instructors = useInstructorsQuery(undefined, { skip: publicMode });
  const publicInstructors = usePublicBookingInstructorsQuery(organizationSlug, { skip: !publicMode });
  // The organisation's own questions (e.g. rating, subject); matching ones narrow the coaches.
  const bookingForm = useBookingFormQuery(organizationSlug, { skip: !publicMode });
  const staffFields = useCustomFieldsQuery(undefined, { skip: publicMode });
  const questions: Question[] = useMemo(
    () =>
      publicMode
        ? (bookingForm.data?.fields ?? [])
        : (staffFields.data ?? [])
            .filter((field) => field.ask_clients && !field.archived)
            .map((field) => ({
              ...field,
              options: field.options.filter((option) => !option.archived),
              required: field.client_required,
            })),
    [publicMode, bookingForm.data, staffFields.data],
  );
  const [answers, setAnswers] = useState<Answers>({});
  const answersKey = useDebouncedValue(JSON.stringify(answeredOnly(answers)));
  const settledAnswers = useMemo(() => JSON.parse(answersKey) as Answers, [answersKey]);
  const hasMatching = questions.some((question) => question.match_rule !== 'none');
  const publicMatches = usePublicMatchingQuery(
    { organization: organizationSlug, answers: settledAnswers },
    { skip: !publicMode || !hasMatching },
  );
  const staffMatches = useStaffMatchingQuery(settledAnswers, { skip: publicMode || !hasMatching });
  const matchFor = new Map((staffMatches.data?.coaches ?? []).map((coach) => [coach.id, coach]));
  const [overrideReason, setOverrideReason] = useState('');
  const [questionError, setQuestionError] = useState('');
  const availableInstructors = publicMode
    ? ((hasMatching ? publicMatches.data : publicInstructors.data) ?? [])
    : (instructors.data?.filter((item) => item.is_available_for_booking) ?? []);
  // Links from Team availability pre-select the coach and the coach-local date.
  const [searchParams] = useSearchParams();
  const [instructorId, setInstructorId] = useState(() => searchParams.get('coach') ?? '');
  const [day, setDay] = useState(() => {
    const requested = searchParams.get('date');
    return requested && /^\d{4}-\d{2}-\d{2}$/.test(requested)
      ? requested
      : format(addDays(new Date(), 1), 'yyyy-MM-dd');
  });
  const [slot, setSlot] = useState('');
  const settings = useSettingsQuery(undefined, { skip: publicMode });
  const publicSettings = usePublicBookingSettingsQuery(organizationSlug, { skip: !publicMode });
  const staffWords = useWords();
  // The organisation's own words (Coach / Student / Demo class, or Doctor / Patient / ...).
  const w = publicMode ? wordsFrom(publicSettings.data?.organization.terms) : staffWords;
  const organizationName = publicSettings.data?.organization.name ?? 'the organisation';
  const stepLabels = [`${w.Staff} & time`, `${w.Client} details`, 'Review'];
  // The academy default applies until the admin picks another length.
  const [chosenDuration, setChosenDuration] = useState<number | null>(null);
  const duration =
    chosenDuration ??
    (publicMode ? publicSettings.data?.demo_duration_minutes : settings.data?.demo_duration_minutes) ??
    60;
  const idempotencyKey = useRef<string>(crypto.randomUUID());
  const [step, setStep] = useState(1);
  const [created, setCreated] = useState<Appointment | PublicBookingReceipt | null>(null);
  const [create, result] = useCreateAppointmentMutation();
  const [createPublic, publicResult] = useCreatePublicAppointmentMutation();
  const instructor = availableInstructors.find((item) => item.id === instructorId);
  // A coach who no longer suits the answers drops out of the list (clients) and is unselected.
  const coachId = instructor ? instructorId : '';
  const mismatch = !publicMode && coachId ? matchFor.get(coachId) : undefined;
  const needsOverride = Boolean(mismatch && !mismatch.matches);
  const slotArgs = { instructorId: coachId, start: day, end: day, duration, organization: organizationSlug };
  const privateSlotQuery = useAvailableSlotsQuery(slotArgs, {
    skip: publicMode || !coachId || step !== 1,
    pollingInterval: 15_000,
    skipPollingIfUnfocused: true,
    refetchOnFocus: true,
  });
  const publicSlotQuery = usePublicAvailableSlotsQuery(slotArgs, {
    skip: !publicMode || !coachId || step !== 1,
    pollingInterval: 15_000,
    skipPollingIfUnfocused: true,
    refetchOnFocus: true,
  });
  const slotQuery = publicMode ? publicSlotQuery : privateSlotQuery;
  const bookingBusy = publicMode ? publicResult.isLoading : result.isLoading;
  const bookingFailed = publicMode ? publicResult.isError : result.isError;
  const [schema] = useState(() => schemaFor(publicMode));
  const emailEnabled = !publicMode || publicSettings.data?.email_enabled !== false;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      whatsapp: true,
      country_code: getCountryCode(browserZone) ?? '',
      timezone: browserZone,
      name: '',
      parent_name: '',
      email: '',
      phone: '',
      notes: '',
      website: '',
      privacy_consent: false,
      meeting_url: '',
    },
  });
  // useWatch subscribes only these fields, which keeps re-renders targeted (and compiler-friendly).
  const [watchedCountry, watchedTimezone, watchedMeetingUrl] = useWatch({
    control: form.control,
    name: ['country_code', 'timezone', 'meeting_url'],
  });
  const dates = useMemo(() => Array.from({ length: 14 }, (_unused, index) => addDays(new Date(), index + 1)), []);

  async function confirm(values: Values) {
    if (!coachId || !slot) return;
    const given = answeredOnly(answers);
    const { notes, meeting_url, website, email, phone, ...rest } = values;
    // Consent is sent separately, not as part of the client's details.
    delete rest.privacy_consent;
    const student = {
      ...rest,
      ...(email ? { email } : {}),
      ...(phone?.trim() ? { phone: normalisedPhone(phone, rest.country_code) ?? phone } : {}),
    };
    try {
      const appointment = publicMode
        ? await createPublic({
            instructor_id: instructorId,
            starts_at: slot,
            duration_minutes: duration,
            student,
            notes,
            website: website ?? '',
            privacy_consent: true,
            answers: given,
            idempotencyKey: idempotencyKey.current,
            organization: organizationSlug,
          }).unwrap()
        : await create({
            instructor_id: instructorId,
            starts_at: slot,
            duration_minutes: duration,
            student,
            notes,
            meeting_url: meeting_url?.trim() || null,
            answers: given,
            override_reason: needsOverride ? overrideReason.trim() : null,
            idempotencyKey: idempotencyKey.current,
          }).unwrap();
      setCreated(appointment);
      if (publicMode && 'status_token' in appointment && appointment.status_token) {
        rememberBooking({
          reference: appointment.reference,
          token: appointment.status_token,
          starts_at: appointment.starts_at,
        });
      }
      idempotencyKey.current = crypto.randomUUID();
      setStep(4);
    } catch {
      /* Inline error is shown in the review step. */
    }
  }

  function startAnotherBooking() {
    setCreated(null);
    setStep(1);
    setInstructorId('');
    setSlot('');
    setAnswers({});
    setOverrideReason('');
    form.reset();
  }

  function continueToDetails() {
    const missing = publicMode ? missingRequired(questions, answers) : [];
    if (missing.length) {
      setQuestionError(`Please answer: ${missing.join(', ')}.`);
      return;
    }
    setQuestionError('');
    setStep(2);
  }

  const date = new Date(`${day}T12:00:00`);
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-sm font-medium text-accent-700">{publicMode ? 'Client booking' : 'New appointment'}</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-heading">Book {w.aSession}</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Choose {w.aStaff} and a time, then add the {w.client}’s details.
          </p>
        </div>
        {step < 4 && (
          <Button
            type="button"
            variant="secondary"
            className="w-full shrink-0 sm:w-auto"
            onClick={() => {
              if (step > 1) setStep((current) => current - 1);
              else if (publicMode) navigate(-1);
              else navigate('/appointments');
            }}
          >
            <ChevronLeft size={18} />
            Back
          </Button>
        )}
      </div>
      {publicMode && publicInstructors.isError && (
        <div
          role="alert"
          className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger-200 bg-danger-50 p-4 text-sm text-danger-800"
        >
          <p>Availability could not be loaded. Please try again.</p>
          <Button variant="secondary" onClick={() => void publicInstructors.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {step < 4 && (
        <>
          <div
            role="group"
            aria-label={`Step ${step} of 3: ${stepLabels[step - 1]}`}
            className="mb-3 rounded-lg bg-accent-50 px-3 py-2 text-sm font-medium text-accent-800 sm:hidden"
          >
            Step {step} of 3 <span aria-hidden="true">·</span> {stepLabels[step - 1]}
          </div>
          <div role="group" aria-label="Booking progress" className="mb-7 hidden items-center gap-3 sm:flex">
            {stepLabels.map((label, index) => (
              <div key={label} className="flex flex-1 items-center gap-2">
                <span
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-semibold ${step >= index + 1 ? 'bg-accent text-on-accent' : 'bg-neutral-200 text-neutral-600'}`}
                >
                  {step > index + 1 ? <Check size={14} /> : index + 1}
                </span>
                <span className={`text-xs font-medium ${step === index + 1 ? 'text-neutral-900' : 'text-neutral-500'}`}>
                  {label}
                </span>
                {index < 2 && <span className="h-px flex-1 bg-neutral-200" />}
              </div>
            ))}
          </div>
        </>
      )}
      {step === 1 && (
        <div className="grid gap-5 lg:grid-cols-[.9fr_1.1fr]">
          <Card className="p-5 sm:p-6">
            {questions.length > 0 && (
              <section aria-labelledby="booking-questions" className="mb-7 border-b border-neutral-100 pb-7">
                <h3 id="booking-questions" className="font-semibold text-neutral-900">
                  About the {w.client}
                </h3>
                <p className="mt-1 text-sm text-neutral-500">
                  {hasMatching
                    ? publicMode
                      ? `Your answers show the ${w.staffs} who suit you.`
                      : `${w.Staffs} are checked against these answers.`
                    : `This helps the ${w.staff} prepare.`}
                </p>
                <div className="mt-4 space-y-4">
                  {questions.map((question) => (
                    <QuestionInput
                      key={question.id}
                      question={question}
                      value={answers[question.id]}
                      onChange={(value) => {
                        setAnswers((current) => ({ ...current, [question.id]: value }));
                        setQuestionError('');
                      }}
                    />
                  ))}
                </div>
              </section>
            )}
            <h3 className="font-semibold text-neutral-900">1. Choose {w.aStaff}</h3>
            <label className="mt-5 block text-sm font-medium text-neutral-700">
              Available {w.staffs}
              <select
                value={coachId}
                onChange={(event) => {
                  setInstructorId(event.target.value);
                  setSlot('');
                  setOverrideReason('');
                  const selected = availableInstructors.find((item) => item.id === event.target.value);
                  form.setValue(
                    'meeting_url',
                    !publicMode && selected && 'meeting_url' in selected && typeof selected.meeting_url === 'string'
                      ? selected.meeting_url
                      : '',
                    { shouldValidate: true },
                  );
                }}
                className="mt-2 w-full rounded-lg border border-neutral-300 bg-surface px-3 py-3 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-100"
              >
                <option value="">Select {w.aStaff}</option>
                {availableInstructors.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.display_name}
                    {matchFor.get(item.id)?.matches === false ? ' (doesn’t match the answers)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {publicMode && hasMatching && publicMatches.data?.length === 0 && (
              <p role="status" className="mt-3 rounded-lg bg-warning-50 p-3 text-sm text-warning-900">
                Nobody is available for these answers yet. Contact {organizationName}
                {publicSettings.data?.academy_contact_phone
                  ? ` on ${publicSettings.data.academy_contact_phone}`
                  : ''}{' '}
                and they’ll help.
              </p>
            )}
            {mismatch && mismatch.matches && mismatch.unfilled.length > 0 && (
              <p className="mt-3 text-xs text-neutral-500">
                {mismatch.display_name} hasn’t filled in {mismatch.unfilled.join(', ')} yet, so it wasn’t checked.
              </p>
            )}
            {needsOverride && mismatch && (
              <div role="alert" className="mt-4 rounded-xl border border-warning-200 bg-warning-50 p-4 text-sm">
                <p className="flex items-center gap-2 font-semibold text-warning-900">
                  <AlertTriangle size={16} aria-hidden="true" />
                  {mismatch.display_name} doesn’t match these answers
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-warning-900">
                  {mismatch.mismatches.map((item) => (
                    <li key={item.field_id}>
                      {item.label}: {item.reason}
                    </li>
                  ))}
                </ul>
                <label className="mt-3 block font-medium text-neutral-800">
                  Reason to book anyway
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={overrideReason}
                    onChange={(event) => setOverrideReason(event.target.value)}
                    placeholder={`e.g. The ${w.staff} already knows this ${w.client}`}
                    className="mt-1.5 block w-full rounded-lg border border-neutral-300 bg-surface px-3 py-2 text-sm"
                  />
                </label>
                <p className="mt-1 text-xs text-neutral-600">The reason is saved with the booking.</p>
              </div>
            )}
            <label className="mt-4 block text-sm font-medium text-neutral-700">
              Duration
              <select
                value={duration}
                onChange={(event) => {
                  setChosenDuration(Number(event.target.value));
                  setSlot('');
                }}
                className="mt-2 w-full rounded-lg border border-neutral-300 bg-surface px-3 py-3"
              >
                {[...new Set([30, 45, 60, 90, 120, settings.data?.demo_duration_minutes ?? 60])]
                  .sort((a, b) => a - b)
                  .map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {minutes} minutes{settings.data?.demo_duration_minutes === minutes ? ' · academy default' : ''}
                    </option>
                  ))}
              </select>
            </label>
            {instructor && (
              <>
                <div className="mt-4 rounded-xl bg-neutral-50 p-4">
                  <p className="font-medium text-neutral-800">{instructor.display_name}</p>
                  <p className="mt-1 text-xs text-neutral-500">Times shown in {instructor.timezone}</p>
                </div>
                {!publicMode && (
                  <div className="mt-4">
                    <Field
                      label={`Meeting link for this ${w.session} (optional)`}
                      error={form.formState.errors.meeting_url?.message}
                    >
                      <input
                        {...form.register('meeting_url')}
                        type="url"
                        autoComplete="url"
                        placeholder="https://meet.google.com/..."
                      />
                    </Field>
                    <p className="mt-1 text-xs text-neutral-500">
                      {'meeting_url' in instructor && instructor.meeting_url
                        ? `Pre-filled from this ${w.staff}. Change it for this ${w.session} or clear it to leave it out.`
                        : `No default link is set for this ${w.staff}. Add one for this ${w.session}, or leave it blank.`}
                    </p>
                  </div>
                )}
              </>
            )}
            <h3 className="mt-7 font-semibold text-neutral-900">2. Choose a date</h3>
            <div className="mt-3 grid grid-cols-4 gap-2">
              {dates.map((item) => {
                const key = format(item, 'yyyy-MM-dd');
                const active = key === day;
                return (
                  <button
                    key={key}
                    onClick={() => {
                      setDay(key);
                      setSlot('');
                    }}
                    className={`rounded-xl border px-2 py-3 text-center transition ${active ? 'border-accent-600 bg-accent-50 text-accent-800 ring-1 ring-accent-600' : 'border-neutral-200 text-neutral-700 hover:border-accent-300'}`}
                  >
                    <span className="block text-[11px] text-neutral-500">{format(item, 'EEE')}</span>
                    <span className="mt-1 block text-lg font-semibold">{format(item, 'd')}</span>
                    <span className="text-[11px] text-neutral-500">{format(item, 'MMM')}</span>
                  </button>
                );
              })}
            </div>
          </Card>
          <Card className="p-5 sm:p-6">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-semibold text-neutral-900">3. Pick a time</h3>
                <p className="mt-1 text-sm text-neutral-500">
                  {format(date, 'EEEE, MMMM d')} · {duration} minutes
                </p>
                <p className="mt-1 text-xs text-neutral-500">
                  Availability refreshes every 15 seconds while this page is open.
                </p>
              </div>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-50 text-accent-700">
                <Clock3 size={19} />
              </span>
            </div>
            {!coachId ? (
              <EmptySlots>{`Select ${w.aStaff} to see available times.`}</EmptySlots>
            ) : slotQuery.isFetching ? (
              <div aria-label="Loading available times" className="mt-7 grid grid-cols-3 gap-2">
                {Array.from({ length: 9 }, (_, i) => (
                  <div key={i} className="h-11 animate-pulse rounded-lg bg-neutral-100" />
                ))}
              </div>
            ) : slotQuery.isError ? (
              <div role="alert" className="mt-7 rounded-lg bg-danger-50 p-4 text-sm text-danger-700">
                <p>Could not load available times.</p>
                <Button variant="secondary" className="mt-3" onClick={() => void slotQuery.refetch()}>
                  Retry
                </Button>
              </div>
            ) : slotQuery.currentData?.slots.length ? (
              <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {slotQuery.currentData.slots.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setSlot(value)}
                    className={`min-h-11 rounded-lg border px-3 py-3 text-sm font-semibold ${slot === value ? 'border-accent-600 bg-accent text-on-accent' : 'border-neutral-200 text-accent-700 hover:border-accent-400 hover:bg-accent-50'}`}
                  >
                    {new Date(value).toLocaleTimeString([], {
                      hour: 'numeric',
                      minute: '2-digit',
                      timeZone: instructor?.timezone,
                    })}
                  </button>
                ))}
              </div>
            ) : (
              <EmptySlots>No times available this day. Choose another date or instructor.</EmptySlots>
            )}
            {questionError && (
              <p role="alert" className="mt-6 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
                {questionError}
              </p>
            )}
            <div className="mt-8 flex justify-end">
              <Button
                className="w-full sm:w-auto"
                disabled={!slot || (needsOverride && overrideReason.trim().length < 3)}
                onClick={continueToDetails}
              >
                Continue <ChevronRight size={16} />
              </Button>
            </div>
          </Card>
        </div>
      )}
      {step === 2 && (
        <Card className="mx-auto max-w-2xl p-5 sm:p-8">
          <div className="flex items-center gap-3 rounded-xl bg-accent-50 p-4">
            <UserRound className="text-accent-700" />
            <div>
              <p className="font-medium text-accent-950">{instructor?.display_name}</p>
              <p className="text-sm text-accent-800">
                {new Date(slot).toLocaleString([], {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: instructor?.timezone,
                })}{' '}
                · {instructor?.timezone}
              </p>
            </div>
          </div>
          <h3 className="mt-7 text-lg font-semibold text-neutral-900">{w.Client} details</h3>
          <form
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void form.handleSubmit(() => setStep(3))();
            }}
            className="mt-5 grid gap-4 sm:grid-cols-2"
          >
            {publicMode && (
              <div className="absolute -left-[10000px] h-px w-px overflow-hidden" aria-hidden="true">
                <label>
                  Leave this field blank
                  <input {...form.register('website')} autoComplete="off" tabIndex={-1} />
                </label>
              </div>
            )}
            <Field label={`${w.Client} name`} error={form.formState.errors.name?.message}>
              <input {...form.register('name')} autoComplete="name" />
            </Field>
            <Field label="Parent / guardian name (optional)" error={form.formState.errors.parent_name?.message}>
              <input {...form.register('parent_name')} />
            </Field>
            <div className="space-y-2">
              <Field
                label={publicMode ? 'Phone number' : 'Phone'}
                error={form.formState.errors.phone?.message}
                hint={publicMode ? `${organizationName} will confirm your ${w.session} on this number.` : undefined}
              >
                <input {...form.register('phone')} type="tel" autoComplete="tel" inputMode="tel" />
              </Field>
              <label className="flex min-h-10 items-center gap-2 text-sm text-neutral-700">
                <input
                  type="checkbox"
                  {...form.register('whatsapp')}
                  className="h-4 w-4 rounded border-neutral-300 accent-accent-600"
                />
                This number has WhatsApp
              </label>
            </div>
            {emailEnabled && (
              <Field
                label={publicMode ? 'Email (optional)' : 'Email'}
                error={form.formState.errors.email?.message}
                hint={publicMode ? 'Only used to send you booking updates.' : undefined}
              >
                <input {...form.register('email')} type="email" autoComplete="email" />
              </Field>
            )}
            <div className="sm:col-span-2">
              <TimeZoneSelect
                required
                countryCode={watchedCountry}
                timezone={watchedTimezone}
                onCountryCodeChange={(value) => {
                  form.setValue('country_code', value, { shouldValidate: true });
                  form.setValue('timezone', '', { shouldValidate: true });
                }}
                onTimezoneChange={(value) => form.setValue('timezone', value, { shouldValidate: true })}
                countryLabel={`${w.Client}'s country`}
                timezoneLabel={`${w.Client} time zone`}
              />
              {(form.formState.errors.country_code?.message || form.formState.errors.timezone?.message) && (
                <p role="alert" className="mt-1 text-xs text-danger-600">
                  {form.formState.errors.country_code?.message || form.formState.errors.timezone?.message}
                </p>
              )}
            </div>
            <Field label={`Notes for the ${w.staff} (optional)`} error={form.formState.errors.notes?.message}>
              <input {...form.register('notes')} />
            </Field>
            <div className="rounded-lg bg-neutral-50 p-3 text-sm text-neutral-600">
              {watchedMeetingUrl
                ? 'The meeting link will appear in the booking details and email notifications.'
                : 'No meeting link is attached. Meeting details can be arranged separately.'}
            </div>
            {publicMode && (
              <div className="sm:col-span-2">
                <label className="flex items-start gap-2.5 text-sm leading-6 text-neutral-700">
                  <input
                    type="checkbox"
                    {...form.register('privacy_consent')}
                    aria-invalid={form.formState.errors.privacy_consent ? true : undefined}
                    className="mt-1 h-4 w-4 shrink-0 accent-accent-600"
                  />
                  <span>
                    I agree that {organizationName} may use these details to arrange this {w.session}, as described in
                    the{' '}
                    <a
                      href="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-accent-700 underline underline-offset-2"
                    >
                      privacy policy
                    </a>
                    . If the {w.client} is under 18, I am their parent or guardian.
                  </span>
                </label>
                {form.formState.errors.privacy_consent?.message && (
                  <p role="alert" className="mt-1 text-xs text-danger-600">
                    {form.formState.errors.privacy_consent.message}
                  </p>
                )}
              </div>
            )}
            <div className="flex justify-end border-t border-neutral-100 pt-4 sm:col-span-2">
              <Button type="submit" className="w-full sm:w-auto">
                Review booking <ChevronRight size={16} />
              </Button>
            </div>
          </form>
        </Card>
      )}
      {step === 3 && (
        <Card className="mx-auto max-w-2xl p-5 sm:p-8">
          <h3 className="text-lg font-semibold text-neutral-900">Review your {w.session}</h3>
          <p className="mt-1 text-sm text-neutral-500">Check the details before confirming.</p>
          <div className="mt-5 divide-y divide-neutral-100 rounded-xl border border-neutral-200">
            {[
              [w.Client, form.getValues('name')],
              [
                'Contact',
                [
                  form.getValues('phone')?.trim()
                    ? `${normalisedPhone(form.getValues('phone') ?? '', form.getValues('country_code')) ?? form.getValues('phone')}${form.getValues('whatsapp') ? ' (WhatsApp)' : ''}`
                    : '',
                  form.getValues('email') ?? '',
                ]
                  .filter(Boolean)
                  .join(' · '),
              ],
              [w.Staff, instructor?.display_name ?? ''],
              [
                'Date and time',
                new Date(slot).toLocaleString([], {
                  dateStyle: 'full',
                  timeStyle: 'short',
                  timeZone: instructor?.timezone,
                }),
              ],
              ['Time zone', instructor?.timezone ?? ''],
              ...(form.getValues('timezone') && form.getValues('timezone') !== instructor?.timezone
                ? [
                    [
                      `${w.Client}'s local time`,
                      new Date(slot).toLocaleString([], {
                        dateStyle: 'full',
                        timeStyle: 'short',
                        timeZone: form.getValues('timezone'),
                      }) + ` (${form.getValues('timezone')})`,
                    ],
                  ]
                : []),
              ...(!publicMode ? [['Meeting link', form.getValues('meeting_url') || 'Not set']] : []),
              ...questions
                .filter((question) => answeredOnly(answers)[question.id] !== undefined)
                .map((question) => [question.label, describeAnswer(question, answers[question.id])]),
              ...(needsOverride ? [['Booked anyway because', overrideReason.trim()]] : []),
            ].map(([label, value]) => (
              <div key={label} className="grid grid-cols-[100px_1fr] gap-3 px-4 py-3 text-sm sm:grid-cols-[120px_1fr]">
                <span className="text-neutral-500">{label}</span>
                <span className="break-words font-medium text-neutral-900">
                  {label === 'Meeting link' && value !== 'Not set' ? (
                    <a
                      href={value}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline decoration-accent-300 underline-offset-2 hover:text-accent-700"
                    >
                      {value}
                    </a>
                  ) : (
                    value
                  )}
                </span>
              </div>
            ))}
          </div>
          {publicMode && (
            <p className="mt-4 rounded-lg bg-accent-50 p-3 text-sm leading-6 text-accent-900">
              This sends a request. {organizationName} confirms it by WhatsApp or phone, usually within{' '}
              {publicSettings.data?.request_hold_hours ?? 24} hours. Your time is held for you until then.
            </p>
          )}
          {bookingFailed && (
            <p role="alert" className="mt-4 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
              {apiErrorDetail(publicMode ? publicResult.error : result.error) ??
                'This slot may have just been booked. Review availability and try again.'}
            </p>
          )}
          <div className="mt-6 flex justify-end border-t border-neutral-100 pt-4">
            <Button className="w-full sm:w-auto" disabled={bookingBusy} onClick={() => void confirm(form.getValues())}>
              {bookingBusy
                ? publicMode
                  ? 'Sending…'
                  : 'Booking…'
                : publicMode
                  ? 'Send booking request'
                  : `Confirm ${w.session}`}
            </Button>
          </div>
        </Card>
      )}
      {step === 4 && created && 'status_token' in created && (
        <RequestSent
          receipt={created}
          coachName={instructor?.display_name ?? `your ${w.staff}`}
          organizationName={organizationName}
          words={w}
          clientTimezone={form.getValues('timezone') || browserZone}
          contactPhone={publicSettings.data?.academy_contact_phone ?? null}
          publicKey={publicSettings.data?.push_public_key ?? null}
          onBookAnother={startAnotherBooking}
        />
      )}
      {step === 4 && created && !('status_token' in created) && (
        <Card className="mx-auto max-w-xl p-8 text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-success-100 text-success-700">
            <Check size={25} />
          </span>
          <h3 className="mt-5 text-xl font-semibold text-neutral-900">{w.Session} booked</h3>
          <p className="mt-2 text-sm leading-6 text-neutral-500">
            Notifications are on their way to the {w.staff} and the {w.client}.{' '}
            {created.meeting_url
              ? 'The meeting link is included in the booking details and notifications.'
              : 'Meeting details can be arranged separately.'}{' '}
            Reference: <span className="font-mono text-neutral-700">{created.reference}</span>
          </p>
          {created.meeting_url && (
            <a
              href={created.meeting_url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accent-50 px-4 text-sm font-semibold text-accent-800 hover:bg-accent-100"
            >
              <ExternalLink size={16} />
              Open meeting link
            </a>
          )}
          <Button
            variant="secondary"
            className="mt-6 w-full sm:w-auto"
            onClick={() => (publicMode ? startAnotherBooking() : navigate('/calendar'))}
          >
            {publicMode ? `Book another ${w.session}` : 'View calendar'}
          </Button>
        </Card>
      )}
    </div>
  );
}

function describeAnswer(question: Question, value: unknown): string {
  const labels = new Map(question.options.map((option) => [option.id, option.label]));
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map((item) => labels.get(String(item)) ?? String(item)).join(', ');
  return labels.get(String(value)) ?? String(value);
}

function EmptySlots({ children }: { children: string }) {
  return (
    <div className="mt-9 rounded-xl border border-dashed border-neutral-300 py-12 text-center text-sm text-neutral-500">
      <CalendarDays className="mx-auto mb-3" size={20} />
      {children}
    </div>
  );
}
function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  children: ReactElement<InputHTMLAttributes<HTMLInputElement>>;
}) {
  return (
    <label className="block text-sm font-medium text-neutral-700">
      {label}
      {cloneElement(children, {
        className: `mt-2 w-full rounded-lg border ${error ? 'border-danger-400' : 'border-neutral-300'} bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-100`,
        'aria-invalid': error ? true : undefined,
      })}
      {hint && !error && <span className="mt-1 block text-xs font-normal text-neutral-500">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-danger-600">{error}</span>}
    </label>
  );
}
