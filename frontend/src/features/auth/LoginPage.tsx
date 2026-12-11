import React, { useState } from 'react';
import { KeyRound, Mail, ShieldAlert, ShieldCheck } from 'lucide-react';
import { AuthLayout } from '../../components/layout/AuthLayout';
import { PasswordField } from '../../components/ui/PasswordField';
import {
  googleSignInUrl,
  isMfaChallenge,
  useLoginMutation,
  useLoginSecondStepMutation,
  usePlatformInfoQuery,
} from './api';
import { GoogleButton } from './GoogleButton';
import { formatLoginError } from './formatLoginError';
import { SavedBookingLinks } from '../appointments/SavedBookingLinks';
import { PRODUCT_NAME } from '../../lib/brand';

const inputClass =
  'block min-h-12 w-full rounded-xl border border-neutral-300 bg-surface py-3 text-base text-heading placeholder:text-neutral-500 shadow-sm transition focus:border-accent-500 focus:outline-none focus:ring-4 focus:ring-accent-500/15';
const primaryButton =
  'flex min-h-12 w-full items-center justify-center rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-on-accent shadow-sm transition hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 disabled:cursor-wait disabled:opacity-60';
const linkClass =
  'rounded font-semibold text-accent-700 underline decoration-accent-300 underline-offset-4 hover:text-accent-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600';

function ErrorBox({ message }: { message: string }) {
  return (
    <div
      role="alert"
      aria-live="polite"
      className="mt-6 flex items-start gap-3 rounded-xl border border-danger-200 bg-danger-50 p-4 text-sm text-danger-800"
    >
      <ShieldAlert aria-hidden="true" className="mt-0.5 h-5 w-5 flex-shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export const LoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [login, { isLoading, error }] = useLoginMutation();
  const [verify, verifyResult] = useLoginSecondStepMutation();
  const platform = usePlatformInfoQuery();
  // Back from Google: explain what happened (the address bar is cleaned up below).
  const [googleNotice] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get('google');
    if (outcome === 'cancelled') return 'Google sign-in was cancelled.';
    if (outcome === 'failed') return params.get('message') || 'Google sign-in didn’t work. Please try again.';
    return null;
  });
  React.useEffect(() => {
    if (googleNotice) window.history.replaceState(null, '', window.location.pathname);
  }, [googleNotice]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const result = await login({ email: email.trim(), password }).unwrap();
      if (isMfaChallenge(result)) {
        setChallenge(result.mfa_token);
        setPassword('');
      }
    } catch {
      // RTK Query keeps the error available for the inline message below.
    }
  };

  const handleCode = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!challenge) return;
    try {
      await verify({ mfa_token: challenge, code: code.trim() }).unwrap();
    } catch (failure) {
      const status = typeof failure === 'object' && failure && 'status' in failure ? failure.status : undefined;
      // An expired or exhausted attempt needs the password again.
      if (status === 401 || status === 429) setChallenge(null);
      setCode('');
    }
  };

  function startOver() {
    setChallenge(null);
    setCode('');
    setUseRecoveryCode(false);
    verifyResult.reset();
  }

  if (challenge) {
    const codeError = verifyResult.error ? formatLoginError(verifyResult.error) : null;
    return (
      <AuthLayout
        title="Two-step sign-in"
        subtitle={
          useRecoveryCode
            ? 'Enter one of the recovery codes you saved when you turned on two-step sign-in.'
            : 'Open your authenticator app and enter the 6-digit code for this account.'
        }
        footer={
          <button type="button" onClick={startOver} className={linkClass}>
            Use a different account
          </button>
        }
      >
        {codeError && <ErrorBox message={codeError} />}
        <form className="mt-7 space-y-5" onSubmit={handleCode}>
          <div>
            <label htmlFor="login-code" className="block text-sm font-semibold text-neutral-800">
              {useRecoveryCode ? 'Recovery code' : 'Authentication code'}
            </label>
            <div className="relative mt-2">
              {useRecoveryCode ? (
                <KeyRound
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500"
                />
              ) : (
                <ShieldCheck
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500"
                />
              )}
              <input
                id="login-code"
                key={useRecoveryCode ? 'recovery' : 'totp'}
                autoFocus
                required
                value={code}
                onChange={(event) => setCode(event.target.value)}
                {...(useRecoveryCode
                  ? { autoComplete: 'off', placeholder: 'xxxx-xxxx-xxxx', maxLength: 32 }
                  : {
                      autoComplete: 'one-time-code',
                      inputMode: 'numeric' as const,
                      pattern: '[0-9 ]*',
                      placeholder: '123 456',
                      maxLength: 7,
                    })}
                className={`${inputClass} pl-11 font-mono tracking-widest`}
              />
            </div>
          </div>
          <button type="submit" disabled={verifyResult.isLoading} className={primaryButton}>
            {verifyResult.isLoading ? 'Checking…' : 'Verify and sign in'}
          </button>
        </form>
        <p className="mt-5 text-center text-sm text-neutral-600">
          <button
            type="button"
            onClick={() => {
              setUseRecoveryCode(!useRecoveryCode);
              setCode('');
              verifyResult.reset();
            }}
            className={linkClass}
          >
            {useRecoveryCode ? 'Use my authenticator app instead' : 'Lost your phone? Use a recovery code'}
          </button>
        </p>
      </AuthLayout>
    );
  }

  const errorMessage = error ? formatLoginError(error) : null;
  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to manage your organisation’s bookings, team and availability."
      footer={
        <div className="space-y-2">
          <p>
            Forgot your password?{' '}
            <a href="/forgot-password" className={linkClass}>
              Reset it
            </a>
          </p>
          <p>
            New to {PRODUCT_NAME}?{' '}
            <a href="/register" className={linkClass}>
              Register your organisation
            </a>
          </p>
        </div>
      }
    >
      {(errorMessage ?? googleNotice) && <ErrorBox message={(errorMessage ?? googleNotice)!} />}
      <form className="mt-7 space-y-5" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="login-email" className="block text-sm font-semibold text-neutral-800">
            Email address
          </label>
          <div className="relative mt-2">
            <Mail
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500"
            />
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              aria-describedby="login-email-hint"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              className={`${inputClass} pl-11 pr-3`}
            />
          </div>
          <p id="login-email-hint" className="mt-1.5 text-xs text-neutral-500">
            Your username is your email address.
          </p>
        </div>
        <PasswordField
          label="Password"
          name="password"
          autoComplete="current-password"
          required
          withIcon
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <button type="submit" disabled={isLoading} className={primaryButton}>
          {isLoading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      {/* Most people here sign in with their email and password (and two-step codes need it), so
          the form comes first and Google is the alternative below it. */}
      {platform.data?.google_enabled && (
        <div className="mt-6 space-y-5">
          <div className="flex items-center gap-3 text-xs text-neutral-500" aria-hidden="true">
            <span className="h-px flex-1 bg-neutral-200" />
            or
            <span className="h-px flex-1 bg-neutral-200" />
          </div>
          <GoogleButton href={googleSignInUrl('signin')} label="Sign in with Google" />
        </div>
      )}
      <SavedBookingLinks />
    </AuthLayout>
  );
};
