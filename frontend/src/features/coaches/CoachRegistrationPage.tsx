import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { getCountryCode } from '@vvo/tzdb';
import { useNavigate } from 'react-router-dom';
import { useRegisterCoachMutation, useValidateCoachInvitationMutation } from './coachApi';
import { TimeZoneSelect } from '../../components/ui/TimeZoneSelect';
import { apiErrorDetail } from '../../lib/apiError';
import { PENDING_INVITATION_KEY } from '../../lib/invitations';
import { googleSignInUrl, useAcceptInvitationMutation, useMeQuery, usePlatformInfoQuery } from '../auth/api';
import { GoogleButton } from '../auth/GoogleButton';
import type { Answers } from '../fields/api';
import { wordsFrom } from '../organization/terms';
import { answeredOnly } from '../fields/fieldValues';
import { QuestionInput } from '../fields/QuestionInput';
import { PRODUCT_NAME } from '../../lib/brand';

export function CoachRegistrationPage() {
  const token = useMemo(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '', []);
  const [validateInvitation, invite] = useValidateCoachInvitationMutation();
  const [register, result] = useRegisterCoachMutation();
  const [fullName, setFullName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || '');
  const [countryCode, setCountryCode] = useState(
    getCountryCode(Intl.DateTimeFormat().resolvedOptions().timeZone || '') ?? '',
  );
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [validationError, setValidationError] = useState('');
  const navigate = useNavigate();
  const me = useMeQuery();
  const platform = usePlatformInfoQuery();
  const [accept, acceptResult] = useAcceptInvitationMutation();
  const signedInAs = me.data?.email;
  const [skills, setSkills] = useState<Answers>({});
  const skillQuestions = invite.data?.signup_fields ?? [];
  const w = wordsFrom(invite.data?.terms);
  const skillsForm =
    skillQuestions.length > 0 ? (
      <fieldset className="space-y-4 rounded-xl border border-neutral-200 p-4 text-left">
        <legend className="px-1 text-sm font-semibold text-neutral-800">Your skills</legend>
        <p className="text-xs text-neutral-500">
          {invite.data?.organization_name} uses these to offer you the right {w.clients}. You can change them later in
          your profile.
        </p>
        {skillQuestions.map((question) => (
          <QuestionInput
            key={question.id}
            question={question}
            side="coach"
            value={skills[question.id]}
            onChange={(value) => setSkills((current) => ({ ...current, [question.id]: value }))}
          />
        ))}
      </fieldset>
    ) : null;
  const skillValues = skillQuestions.length ? answeredOnly(skills) : undefined;

  async function acceptAsExistingAccount() {
    setValidationError('');
    try {
      await accept({ token, ...(skillValues ? { custom_values: skillValues } : {}) }).unwrap();
      sessionStorage.removeItem(PENDING_INVITATION_KEY);
      navigate('/', { replace: true });
    } catch (failure) {
      setValidationError(apiErrorDetail(failure) ?? 'The invitation could not be accepted.');
    }
  }

  function signInToAccept() {
    sessionStorage.setItem(PENDING_INVITATION_KEY, token);
    navigate('/login');
  }

  useEffect(() => {
    if (!token) return; // shown below without an extra render
    void validateInvitation({ token })
      .unwrap()
      .catch(() => {
        setValidationError(
          'This invitation is invalid, expired, or already used. Ask your organisation’s admin for a new link.',
        );
      });
  }, [token, validateInvitation]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setValidationError('');
    if (password !== confirmPassword) {
      setValidationError('Passwords do not match.');
      return;
    }
    try {
      await register({
        token,
        full_name: fullName,
        display_name: displayName || fullName,
        country_code: countryCode,
        timezone,
        password,
        ...(skillValues ? { custom_values: skillValues } : {}),
      }).unwrap();
      window.history.replaceState({}, document.title, '/');
      // Registering signs the person in; go straight to their organisation.
      navigate('/', { replace: true });
    } catch (failure) {
      setValidationError(
        apiErrorDetail(failure) ?? 'Registration failed. The invitation may have expired or been used.',
      );
    }
  }

  const error =
    validationError ||
    (!token ? 'This invitation link is missing its token. Ask your organisation’s admin for a new link.' : '') ||
    (invite.isError ? 'This invitation is invalid or expired.' : '');
  return (
    <main className="grid min-h-screen place-items-center bg-neutral-50 px-4 py-10">
      <section className="w-full max-w-lg rounded-2xl border border-neutral-200 bg-surface p-7 shadow-sm sm:p-9">
        <p className="text-sm font-semibold text-accent-700">{PRODUCT_NAME}</p>
        <h1 className="mt-2 text-2xl font-semibold text-heading">
          {invite.data ? `Join ${invite.data.organization_name}` : 'Accept your invitation'}
        </h1>
        {invite.data && !result.isSuccess && (
          <p className="mt-2 text-sm text-neutral-600">
            Invitation for <strong>{invite.data.email}</strong> as{' '}
            {invite.data.role === 'admin' ? 'an admin' : w.aStaff}
          </p>
        )}
        {invite.data?.account_exists && (
          <div className="mt-6 space-y-3 rounded-xl bg-accent-50 p-4 text-sm text-accent-900">
            <p>You already have a {PRODUCT_NAME} account with this email.</p>
            {signedInAs === invite.data.email && skillsForm}
            {signedInAs === invite.data.email ? (
              <button
                type="button"
                disabled={acceptResult.isLoading}
                onClick={() => void acceptAsExistingAccount()}
                className="w-full rounded-lg bg-accent px-4 py-2.5 font-semibold text-on-accent disabled:opacity-60"
              >
                {acceptResult.isLoading ? 'Joining…' : `Join ${invite.data.organization_name}`}
              </button>
            ) : (
              <button
                type="button"
                onClick={signInToAccept}
                className="w-full rounded-lg bg-accent px-4 py-2.5 font-semibold text-on-accent"
              >
                Sign in to accept
              </button>
            )}
          </div>
        )}
        {invite.isLoading && <p className="mt-5 text-sm text-neutral-500">Checking your invitation…</p>}
        {result.isSuccess ? (
          <div className="mt-6 rounded-xl bg-success-50 p-4 text-sm text-success-800" role="status">
            Your account is ready.{' '}
            <a className="font-semibold underline" href="/login">
              Sign in
            </a>{' '}
            with your email and new password.
          </div>
        ) : invite.data && !invite.data.account_exists ? (
          <form className="mt-6 space-y-4" onSubmit={submit}>
            {platform.data?.google_enabled && (
              <div className="space-y-4">
                <GoogleButton href={googleSignInUrl('invite', token)} label="Join with Google" />
                <p className="text-center text-xs text-neutral-500">or create a password below</p>
              </div>
            )}
            <label className="block text-sm font-medium text-neutral-700">
              Full name
              <input
                required
                maxLength={150}
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2.5"
              />
            </label>
            <label className="block text-sm font-medium text-neutral-700">
              Name shown to {w.clients}
              <input
                maxLength={150}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={fullName || 'Your name'}
                className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2.5"
              />
            </label>
            <TimeZoneSelect
              required
              countryCode={countryCode}
              timezone={timezone}
              onCountryCodeChange={setCountryCode}
              onTimezoneChange={setTimezone}
              countryLabel="Country where you live"
              timezoneLabel="Your time zone"
            />
            {skillsForm}
            <label className="block text-sm font-medium text-neutral-700">
              Create password
              <input
                required
                minLength={12}
                maxLength={128}
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2.5"
              />
              <span className="mt-1 block text-xs text-neutral-500">
                Use at least 12 characters. Only you can know this password.
              </span>
            </label>
            <label className="block text-sm font-medium text-neutral-700">
              Confirm password
              <input
                required
                minLength={12}
                maxLength={128}
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2.5"
              />
            </label>
            {error && (
              <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
                {error}
              </p>
            )}
            <button
              disabled={result.isLoading || !password || password !== confirmPassword}
              className="w-full rounded-lg bg-accent px-4 py-3 text-sm font-semibold text-on-accent disabled:opacity-50"
            >
              {result.isLoading ? 'Creating account…' : 'Create account'}
            </button>
          </form>
        ) : error ? (
          <p role="alert" className="mt-5 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
            {error}
          </p>
        ) : null}
      </section>
    </main>
  );
}
