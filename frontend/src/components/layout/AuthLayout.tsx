import type { ReactNode } from 'react';
import { Crown } from 'lucide-react';
import { PRODUCT_NAME } from '../../lib/brand';
import { LegalLinks } from '../../features/legal/TermsCheckbox';

/** Shared frame for sign-in, registration, forgot-password and reset-password screens. */
export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
  wide = false,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Longer forms (registration) get more room. */
  wide?: boolean;
}) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-ink px-4 py-8 sm:px-6 sm:py-12">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-[#312e81]/55 via-ink to-ink"
      />
      <section
        aria-labelledby="auth-heading"
        className={`ui-enter relative w-full ${wide ? 'max-w-2xl' : 'max-w-md'} rounded-3xl border border-white/10 bg-surface p-6 shadow-2xl shadow-black/25 sm:p-9`}
      >
        <header className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-50 text-accent-700 ring-1 ring-accent-100">
            <Crown aria-hidden="true" className="h-7 w-7" />
          </div>
          <p className="mt-5 text-xs font-semibold uppercase tracking-[0.18em] text-accent-700">{PRODUCT_NAME}</p>
          <h1 id="auth-heading" className="mt-2 text-3xl font-bold tracking-tight text-heading">
            {title}
          </h1>
          {subtitle && <p className="mt-2 text-sm leading-6 text-neutral-600">{subtitle}</p>}
        </header>
        {children}
        {footer && <div className="mt-6 text-center text-sm text-neutral-600">{footer}</div>}
        <LegalLinks className="mt-6" />
      </section>
    </main>
  );
}
