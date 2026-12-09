import { useState, type FormEvent } from 'react';
import { MailCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { AuthLayout } from '../../components/layout/AuthLayout';
import { PasswordField } from '../../components/ui/PasswordField';
import { apiErrorDetail } from '../../lib/apiError';
import { OrganizationFields } from '../organization/OrganizationFields';
import {
  emptyOrganization,
  organizationProblem,
  toOrganizationInput,
  type OrganizationDraft,
} from '../organization/organizationDraft';
import {
  googleSignInUrl,
  usePlatformInfoQuery,
  useRegisterOrganizationMutation,
  useSendEmailCodeMutation,
  useVerifiedEmailQuery,
  useVerifyEmailCodeMutation,
} from './api';
import { GoogleButton } from './GoogleButton';
import { TermsCheckbox } from '../legal/TermsCheckbox';

const inputClass =
  'mt-2 block min-h-12 w-full rounded-xl border border-neutral-300 bg-surface px-3.5 py-3 text-base text-heading shadow-sm focus:border-accent-500 focus:outline-none focus:ring-4 focus:ring-accent-500/15';

function ticketFromHash() {
  return new URLSearchParams(window.location.hash.slice(1)).get('ticket') ?? '';
}

/** Register an organisation: prove the email address (Google or a code), then the details. */
export function RegisterPage() {
  const platform = usePlatformInfoQuery();
  const [ticket, setTicket] = useState(ticketFromHash);
  const verified = useVerifiedEmailQuery(ticket, { skip: !ticket });

  return (
    <AuthLayout
      wide={Boolean(ticket)}
      title="Register your organisation"
      subtitle={
        ticket
          ? 'Tell us about you and your organisation. We review every new organisation, usually within a day.'
          : 'Free for 1 admin and up to 10 staff. First, confirm your email address.'
      }
      footer={
        <>
          Already registered?{' '}
          <a href="/login" className="font-semibold text-accent-700 underline decoration-accent-300 underline-offset-4">
            Sign in
          </a>
        </>
      }
    >
      {!ticket ? (
        <VerifyEmail
          googleEnabled={Boolean(platform.data?.google_enabled)}
          emailEnabled={platform.data?.email_enabled !== false}
          onVerified={setTicket}
        />
      ) : verified.isError ? (
        <div role="alert" className="mt-7 rounded-xl bg-danger-50 p-4 text-sm text-danger-800">
          This verification has expired.{' '}
          <button type="button" className="font-semibold underline" onClick={() => setTicket('')}>
            Verify your email again
          </button>
        </div>
      ) : verified.data ? (
        <Details
          ticket={ticket}
          email={verified.data.email}
          suggestedName={verified.data.name}
          viaGoogle={verified.data.via === 'google'}
        />
      ) : (
        <div className="mt-7 h-40 animate-pulse rounded-xl bg-neutral-100" aria-busy="true" />
      )}
    </AuthLayout>
  );
}

function VerifyEmail({
  googleEnabled,
  emailEnabled,
  onVerified,
}: {
  googleEnabled: boolean;
  emailEnabled: boolean;
  onVerified: (ticket: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [send, sendResult] = useSendEmailCodeMutation();
  const [verify, verifyResult] = useVerifyEmailCodeMutation();
  const [error, setError] = useState('');

  async function sendCode(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      await send({ email: email.trim() }).unwrap();
      setSent(true);
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The code could not be sent. Try again in a moment.');
    }
  }

  async function checkCode(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      const result = await verify({ email: email.trim(), code: code.trim() }).unwrap();
      onVerified(result.ticket);
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'That code isn’t right or has expired.');
    }
  }

  return (
    <div className="mt-7 space-y-5">
      {googleEnabled && (
        <>
          <GoogleButton href={googleSignInUrl('register')} label="Continue with Google" />
          {emailEnabled && (
            <div className="flex items-center gap-3 text-xs text-neutral-500" aria-hidden="true">
              <span className="h-px flex-1 bg-neutral-200" />
              or use your email
              <span className="h-px flex-1 bg-neutral-200" />
            </div>
          )}
        </>
      )}
      {!emailEnabled && !googleEnabled && (
        <p role="alert" className="rounded-xl bg-warning-50 p-4 text-sm text-warning-900">
          Registration isn’t open on this server yet.
        </p>
      )}
      {emailEnabled && !sent && (
        <form onSubmit={(event) => void sendCode(event)} className="space-y-4">
          <label className="block text-sm font-semibold text-neutral-800">
            Your email address
            <input
              required
              type="email"
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={inputClass}
            />
          </label>
          <button
            type="submit"
            disabled={sendResult.isLoading}
            className="flex min-h-12 w-full items-center justify-center rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-on-accent shadow-sm hover:bg-accent-hover disabled:opacity-60"
          >
            {sendResult.isLoading ? 'Sending…' : 'Email me a code'}
          </button>
        </form>
      )}
      {emailEnabled && sent && (
        <form onSubmit={(event) => void checkCode(event)} className="space-y-4">
          <p role="status" className="flex items-start gap-3 rounded-xl bg-success-50 p-4 text-sm text-success-900">
            <MailCheck aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
            <span>
              We sent a 6-digit code to <strong>{email}</strong>. It may land in your spam folder. It expires in 10
              minutes.
            </span>
          </p>
          <label className="block text-sm font-semibold text-neutral-800">
            6-digit code
            <input
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
              className={`${inputClass} text-center font-mono text-xl tracking-[0.4em]`}
            />
          </label>
          <button
            type="submit"
            disabled={verifyResult.isLoading || code.length !== 6}
            className="flex min-h-12 w-full items-center justify-center rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-on-accent shadow-sm hover:bg-accent-hover disabled:opacity-60"
          >
            {verifyResult.isLoading ? 'Checking…' : 'Confirm email'}
          </button>
          <button
            type="button"
            className="w-full text-center text-sm font-medium text-accent-700 underline underline-offset-4"
            onClick={() => {
              setSent(false);
              setCode('');
            }}
          >
            Use a different email or send a new code
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
    </div>
  );
}

function Details({
  ticket,
  email,
  suggestedName,
  viaGoogle,
}: {
  ticket: string;
  email: string;
  suggestedName: string;
  viaGoogle: boolean;
}) {
  const navigate = useNavigate();
  const [fullName, setFullName] = useState(suggestedName);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [organization, setOrganization] = useState<OrganizationDraft>(emptyOrganization);
  const [slugAvailable, setSlugAvailable] = useState<boolean | undefined>();
  const [register, result] = useRegisterOrganizationMutation();
  const [error, setError] = useState('');
  const [accepted, setAccepted] = useState(false);

  const problem =
    fullName.trim().length === 0
      ? 'Enter your name.'
      : !viaGoogle && password.length < 12
        ? 'Choose a password of at least 12 characters.'
        : !viaGoogle && password !== confirm
          ? 'The two passwords don’t match.'
          : organizationProblem(organization, slugAvailable) ||
            (accepted ? '' : 'Please accept the terms of service and privacy policy.');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    try {
      await register({
        ticket,
        full_name: fullName.trim(),
        password: viaGoogle ? undefined : password,
        organization: toOrganizationInput(organization),
        accept_terms: accepted,
      }).unwrap();
      window.history.replaceState(null, '', '/');
      navigate('/', { replace: true });
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'Registration didn’t go through. Check the details and try again.');
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="mt-7 space-y-6" noValidate>
      <fieldset className="space-y-4">
        <legend className="text-sm font-semibold uppercase tracking-wide text-neutral-500">You</legend>
        <p className="rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
          Email <strong>{email}</strong> · confirmed{viaGoogle ? ' with Google' : ''}
        </p>
        <label className="block text-sm font-medium text-neutral-700">
          Your full name
          <input
            className={inputClass}
            value={fullName}
            maxLength={150}
            autoComplete="name"
            onChange={(event) => setFullName(event.target.value)}
          />
        </label>
        {viaGoogle ? (
          <p className="text-xs text-neutral-500">You’ll sign in with Google. You can add a password later.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <PasswordField
              label="Choose a password"
              hint="At least 12 characters. A short phrase of a few words is strong and easy to remember."
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <PasswordField
              label="Confirm password"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          </div>
        )}
      </fieldset>
      <fieldset className="space-y-4">
        <legend className="text-sm font-semibold uppercase tracking-wide text-neutral-500">Your organisation</legend>
        <OrganizationFields value={organization} onChange={setOrganization} onAvailability={setSlugAvailable} />
      </fieldset>
      <p className="text-xs leading-5 text-neutral-500">
        The Free plan includes 1 admin and 10 staff (coaches, teachers, consultants...). You can ask for more seats or
        upgrade later.
      </p>
      <TermsCheckbox checked={accepted} onChange={setAccepted} />
      {error && (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={result.isLoading}
        className="flex min-h-12 w-full items-center justify-center rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-on-accent shadow-sm hover:bg-accent-hover disabled:opacity-60"
      >
        {result.isLoading ? 'Registering…' : 'Register organisation'}
      </button>
    </form>
  );
}
