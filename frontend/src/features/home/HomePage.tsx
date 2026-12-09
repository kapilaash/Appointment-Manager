import type { ReactNode } from 'react';
import {
  ArrowRight,
  BellRing,
  CalendarCheck2,
  Crown,
  Download,
  Globe2,
  ListChecks,
  LockKeyhole,
  MessageCircle,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';
import { PRODUCT_NAME } from '../../lib/brand';
import { LegalLinks } from '../legal/TermsCheckbox';

const primary =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-accent px-5 text-sm font-semibold text-on-accent shadow-sm transition hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
const secondary =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold text-white ring-1 ring-inset ring-white/25 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

const FEATURES: { icon: typeof Users; title: string; text: string }[] = [
  {
    icon: CalendarCheck2,
    title: 'A booking page of your own',
    text: 'Share one link. Clients pick a time that’s really free; you confirm with a tap.',
  },
  {
    icon: ListChecks,
    title: 'Only the right person gets booked',
    text: 'Record each staff member’s skills — rating, subject, grade, language — and clients only see who suits them.',
  },
  {
    icon: BellRing,
    title: 'Works without email',
    text: 'Install it like an app and get notifications on phone or computer, with WhatsApp and call buttons for follow-up.',
  },
  {
    icon: Globe2,
    title: 'Every time zone, handled',
    text: 'Staff set hours in their own time zone; clients see times in theirs, including daylight saving.',
  },
  {
    icon: Users,
    title: 'Your words, your team',
    text: 'Coaches or teachers, students or patients, demo classes or consultations — the app speaks your language.',
  },
  {
    icon: ShieldCheck,
    title: 'Changes need approval',
    text: 'Staff ask to change hours or bookings; nothing moves until an admin approves, and everyone is told.',
  },
];

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li className="rounded-2xl border border-neutral-200 bg-surface p-6 shadow-card">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-accent-50 text-sm font-bold text-accent-700">
        {number}
      </span>
      <h3 className="mt-4 font-semibold text-heading">{title}</h3>
      <p className="mt-1 text-sm leading-6 text-neutral-600">{children}</p>
    </li>
  );
}

/** A small, decorative picture of the product: a booking request arriving. */
function Preview() {
  return (
    <div aria-hidden="true" className="ui-enter relative hidden lg:block">
      <div className="absolute -inset-6 rounded-[2rem] bg-accent/20 blur-3xl" />
      <div className="relative space-y-3 rounded-3xl border border-white/10 bg-white/5 p-5 backdrop-blur">
        <div className="flex items-center gap-3 rounded-2xl bg-white p-4 text-ink shadow-xl">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-50 text-accent-700">
            <BellRing size={18} />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold">New demo class request</p>
            <p className="text-xs text-neutral-500">Asha with Coach Ravi · Sat 10:00</p>
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 text-ink shadow-xl">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">Asha Kumar</p>
            <span className="rounded-full bg-warning-100 px-2 py-0.5 text-xs font-semibold text-warning-900">
              Waiting
            </span>
          </div>
          <p className="mt-1 text-xs text-neutral-500">FIDE rating 1650 · Intermediate</p>
          <div className="mt-3 flex gap-2">
            <span className="flex-1 rounded-lg bg-accent py-2 text-center text-xs font-semibold text-on-accent">
              Confirm
            </span>
            <span className="flex flex-1 items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold text-success-800 ring-1 ring-inset ring-success-200">
              <MessageCircle size={13} />
              WhatsApp
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 px-1 text-xs text-white/70">
          <CalendarCheck2 size={14} />
          Only coaches who teach rating 1650 are offered
        </div>
      </div>
    </div>
  );
}

/** What signed-out visitors see at "/": what the product does, and the way in. */
export function HomePage() {
  return (
    <div className="min-h-screen bg-neutral-50">
      <header className="relative overflow-hidden bg-ink text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-[#312e81]/60 via-ink to-ink"
        />
        <nav aria-label="Main" className="relative mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-5">
          <a href="/" className="flex items-center gap-2.5 font-semibold">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-white text-accent-700">
              <Crown size={18} aria-hidden="true" />
            </span>
            {PRODUCT_NAME}
          </a>
          <div className="flex items-center gap-2">
            <a href="/login" className="rounded-lg px-3 py-2 text-sm font-semibold text-white/90 hover:bg-white/10">
              Sign in
            </a>
            <a
              href="/register"
              className="hidden rounded-lg bg-white px-3 py-2 text-sm font-semibold text-ink hover:bg-white/90 sm:inline-block"
            >
              Get started free
            </a>
          </div>
        </nav>
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-10 sm:pt-16 lg:grid-cols-[1.25fr_1fr]">
          <div>
            <p className="ui-enter text-sm font-semibold uppercase tracking-[0.18em] text-accent-200">
              For academies, tutors, clinics and small teams
            </p>
            <h1 className="ui-enter mt-4 max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">
              Bookings that match each client with the right person.
            </h1>
            <p className="ui-enter mt-5 max-w-2xl text-lg leading-8 text-white/80">
              {PRODUCT_NAME} gives your organisation a booking page, a shared calendar and approvals for your team, and
              keeps everyone informed even without email.
            </p>
            <div className="ui-enter mt-8 flex flex-col gap-3 sm:flex-row">
              <a href="/register" className={primary}>
                Register your organisation
                <ArrowRight size={16} aria-hidden="true" />
              </a>
              <a href="/login" className={secondary}>
                Sign in
              </a>
            </div>
            <p className="mt-4 text-sm text-white/60">Free for 1 admin and up to 10 staff. No card needed.</p>
          </div>
          <Preview />
        </div>
      </header>

      <main>
        <section aria-labelledby="features" className="mx-auto max-w-6xl px-5 py-16">
          <h2 id="features" className="text-2xl font-semibold tracking-tight text-heading sm:text-3xl">
            Everything a busy front desk needs
          </h2>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="rounded-2xl border border-neutral-200 bg-surface p-6 shadow-card">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-50 text-accent-700">
                  <Icon size={19} aria-hidden="true" />
                </span>
                <h3 className="mt-4 font-semibold text-heading">{title}</h3>
                <p className="mt-1 text-sm leading-6 text-neutral-600">{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="how" className="border-y border-neutral-200 bg-surface/60">
          <div className="mx-auto max-w-6xl px-5 py-16">
            <h2 id="how" className="text-2xl font-semibold tracking-tight text-heading sm:text-3xl">
              Up and running in an afternoon
            </h2>
            <ol className="mt-8 grid gap-4 md:grid-cols-3">
              <Step number={1} title="Register">
                Tell us about your organisation and confirm your email. We review each new organisation, usually within
                a day.
              </Step>
              <Step number={2} title="Invite your team">
                Send each staff member a one-time link by WhatsApp or email. They set their hours and skills.
              </Step>
              <Step number={3} title="Share your booking page">
                Put the link or QR code on WhatsApp, Instagram or your door. Requests arrive as notifications.
              </Step>
            </ol>
          </div>
        </section>

        <section aria-labelledby="trust" className="mx-auto max-w-6xl px-5 py-16">
          <h2 id="trust" className="text-2xl font-semibold tracking-tight text-heading sm:text-3xl">
            Careful with people’s data
          </h2>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              {
                icon: LockKeyhole,
                title: 'Kept separate and secure',
                text: 'Each organisation’s data is walled off inside the database itself. Two-step sign-in for every account.',
              },
              {
                icon: Download,
                title: 'Yours to take',
                text: 'Download everything your organisation has stored, any time, as spreadsheets.',
              },
              {
                icon: MessageCircle,
                title: 'Respectful of clients',
                text: 'Clients agree before booking, and can delete their own details from their booking link.',
              },
            ].map(({ icon: Icon, title, text }) => (
              <div key={title} className="flex gap-4 rounded-2xl border border-neutral-200 bg-surface p-6 shadow-card">
                <Icon size={22} className="mt-0.5 shrink-0 text-accent-600" aria-hidden="true" />
                <div>
                  <h3 className="font-semibold text-heading">{title}</h3>
                  <p className="mt-1 text-sm leading-6 text-neutral-600">{text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 pb-16">
          <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-ink px-6 py-10 text-white sm:flex-row sm:items-center sm:px-10">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight">Ready to take bookings?</h2>
              <p className="mt-2 flex items-center gap-2 text-white/75">
                <Smartphone size={16} aria-hidden="true" />
                Works on any phone or computer. Nothing to install unless you want to.
              </p>
            </div>
            <a href="/register" className={primary}>
              Get started free
              <ArrowRight size={16} aria-hidden="true" />
            </a>
          </div>
        </section>
      </main>

      <footer className="border-t border-neutral-200 py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-5 text-xs text-neutral-500 sm:flex-row">
          <span>
            © {new Date().getFullYear()} {PRODUCT_NAME}
          </span>
          <LegalLinks />
        </div>
      </footer>
    </div>
  );
}
