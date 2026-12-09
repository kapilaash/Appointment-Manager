import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PRODUCT_NAME } from '../../lib/brand';
import { usePlatformInfoQuery } from '../auth/api';

type Kind = 'privacy' | 'terms';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-heading">{title}</h2>
      <div className="space-y-2 text-[15px] leading-7 text-neutral-700">{children}</div>
    </section>
  );
}

function List({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

/** Privacy policy (/privacy) and terms of service (/terms). Public, no sign-in needed. */
export function LegalPage({ kind }: { kind: Kind }) {
  const platform = usePlatformInfoQuery();
  const legal = platform.data?.legal;
  const operator = legal?.name || `the team behind ${PRODUCT_NAME}`;
  const contact = legal?.contact_email ? (
    <a className="font-semibold text-accent-700 underline underline-offset-2" href={`mailto:${legal.contact_email}`}>
      {legal.contact_email}
    </a>
  ) : (
    'the contact address shown on this page'
  );
  const version = legal?.terms_version ?? '';
  const title = kind === 'privacy' ? 'Privacy policy' : 'Terms of service';

  return (
    <main className="min-h-screen bg-neutral-50 px-4 py-10 sm:px-6">
      <article className="mx-auto max-w-3xl space-y-8 rounded-2xl border border-neutral-200 bg-surface p-6 shadow-sm sm:p-10">
        <header className="space-y-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent-700 hover:underline"
          >
            <ArrowLeft size={15} aria-hidden="true" />
            {PRODUCT_NAME}
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight text-heading">{title}</h1>
          {version && <p className="text-sm text-neutral-500">Version {version}</p>}
          <nav aria-label="Legal pages" className="flex gap-4 text-sm">
            <Link
              to="/privacy"
              aria-current={kind === 'privacy' ? 'page' : undefined}
              className="font-semibold text-accent-700 underline-offset-4 hover:underline"
            >
              Privacy policy
            </Link>
            <Link
              to="/terms"
              aria-current={kind === 'terms' ? 'page' : undefined}
              className="font-semibold text-accent-700 underline-offset-4 hover:underline"
            >
              Terms of service
            </Link>
          </nav>
        </header>

        {kind === 'privacy' ? (
          <>
            <Section title="Who we are">
              <p>
                {PRODUCT_NAME} is a booking service run by {operator}. Academies, tutors, clinics and other
                organisations use it to let people book time with their staff.
              </p>
            </Section>
            <Section title="Who is responsible for your data">
              <p>
                <strong>If you book with an organisation</strong>, that organisation decides what it asks and why. Under
                India’s Digital Personal Data Protection Act, 2023 it is the <em>Data Fiduciary</em>; we process your
                details on its behalf. Questions about a booking are best sent to the organisation itself.
              </p>
              <p>
                <strong>If you have an account</strong> (admins and staff), we are responsible for your account data.
              </p>
            </Section>
            <Section title="What we collect">
              <List
                items={[
                  'Accounts: name, email address, your password (stored only as a secure one-way hash), two-step sign-in settings, and a Google account identifier if you sign in with Google.',
                  'Organisations: name, web name, contact number, country, time zone, plan and payment status. Card and UPI details are entered with Razorpay and never reach us.',
                  'Bookings: the name of the person booking (and a parent or guardian), phone number, email address if given, time zone, answers to the organisation’s questions, and notes.',
                  'Technical: cookies needed to keep you signed in securely, your theme choice on your device, push-notification addresses if you turn notifications on, and server logs kept for security and troubleshooting.',
                ]}
              />
              <p>We don’t use advertising or tracking cookies, and we never sell personal data.</p>
            </Section>
            <Section title="Why we use it">
              <List
                items={[
                  'To make and manage bookings, and to send confirmations, reminders and updates (in the app, by push notification, by email if switched on, or by the organisation over WhatsApp or phone).',
                  'To keep accounts and data secure and to prevent misuse.',
                  'To bill organisations that choose a paid plan.',
                  'To meet legal obligations.',
                ]}
              />
            </Section>
            <Section title="Who else handles it">
              <p>Only what each service needs to do its job:</p>
              <List
                items={[
                  'Our hosting provider, which stores the data on our behalf.',
                  'An email delivery service, when email is switched on.',
                  'Razorpay, for organisations that pay for a plan.',
                  'Google, only if you choose to sign in with Google.',
                  'Browser push services (for example Google, Apple, Mozilla), which deliver notifications you turned on.',
                  'An error-reporting service, when switched on, which receives technical details if something goes wrong.',
                ]}
              />
            </Section>
            <Section title="Children">
              <p>
                Bookings for anyone under 18 must be made by a parent or legal guardian, who agrees to this policy on
                the child’s behalf. We don’t use children’s data for tracking, profiling or advertising.
              </p>
            </Section>
            <Section title="How long we keep it">
              <List
                items={[
                  'Accounts and organisation data: while the organisation uses the service.',
                  'Private booking-status links stop working 30 days after the booking; in-app notifications are removed after 90 days.',
                  'Organisations can delete a client’s details at any time, and clients can delete their own from their booking-status page.',
                  'When an organisation is deleted, its data is deleted. Backups are replaced on a rolling basis.',
                ]}
              />
            </Section>
            <Section title="Your rights">
              <p>You can ask to see, correct or delete your personal data, and you can withdraw consent.</p>
              <List
                items={[
                  <>
                    <strong>If you booked:</strong> contact the organisation, or delete your details yourself with
                    “Delete my details” on your booking-status page.
                  </>,
                  <>
                    <strong>If you have an account:</strong> write to {contact}.
                  </>,
                ]}
              />
              <p>
                If you’re not satisfied with our answer, you can complain to the Data Protection Board of India (or your
                local data protection authority).
              </p>
            </Section>
            <Section title="How we protect it">
              <p>
                All connections are encrypted (HTTPS). Passwords are hashed, two-step sign-in is available, each
                organisation’s data is kept separate inside the database itself, and data is backed up regularly.
              </p>
            </Section>
            <Section title="Contact and complaints">
              <p>
                Privacy questions and grievances: {contact}
                {legal?.address ? `, ${legal.address}` : ''}. We aim to reply within 7 days.
              </p>
            </Section>
            <Section title="Changes">
              <p>
                If this policy changes, we’ll update the version date above and tell organisations about important
                changes in the app.
              </p>
            </Section>
          </>
        ) : (
          <>
            <Section title="The service">
              <p>
                {PRODUCT_NAME} (“the service”) is run by {operator}. It lets organisations take and manage bookings. By
                registering an organisation or using an account, you agree to these terms.
              </p>
            </Section>
            <Section title="Who can use it">
              <List
                items={[
                  'Organisations we approve. We may decline or remove an organisation at our discretion.',
                  'Account holders must be at least 18 and give accurate details.',
                  'You’re responsible for keeping your password safe; turn on two-step sign-in for extra protection.',
                ]}
              />
            </Section>
            <Section title="Your responsibilities as an organisation">
              <List
                items={[
                  'You decide what you ask the people who book with you, and you are responsible for having a lawful reason and their consent (you are the Data Fiduciary under India’s DPDP Act).',
                  'Ask only for what you need. Don’t collect sensitive information such as health details, ID numbers, religion or caste unless the law allows it and you truly need it.',
                  'Answer the people who book with you when they ask to see, correct or delete their data.',
                  'Keep downloaded exports secure and delete them when no longer needed.',
                ]}
              />
            </Section>
            <Section title="Acceptable use">
              <p>Don’t use the service to:</p>
              <List
                items={[
                  'send spam or unwanted messages;',
                  'store or share unlawful, harmful or misleading content;',
                  'try to access other organisations’ data, break security, or overload the service.',
                ]}
              />
            </Section>
            <Section title="Plans and payments">
              <List
                items={[
                  'The Free plan has the limits shown in the app. Extra seats may be granted on request.',
                  'Paid plans are billed in advance through Razorpay and renew until cancelled. Cancelling stops the next renewal; the plan stays active until the end of the paid period.',
                  'We’ll give notice before changing prices for existing subscriptions. Payments for partial periods aren’t refunded unless the law requires it.',
                ]}
              />
            </Section>
            <Section title="Your data">
              <p>
                Your organisation’s data belongs to you. You can export it at any time from Organisation & plan, and we
                handle it as described in the Privacy policy.
              </p>
            </Section>
            <Section title="Availability">
              <p>
                We work to keep the service running and your data safe, but we can’t promise it will always be available
                or error-free. We may pause it briefly for maintenance.
              </p>
            </Section>
            <Section title="Suspension and leaving">
              <p>
                We may suspend an organisation that breaks these terms or puts others at risk, and will tell you why.
                You can stop using the service at any time and ask us to delete your organisation.
              </p>
            </Section>
            <Section title="Liability">
              <p>
                To the extent the law allows, we aren’t liable for indirect losses (such as lost profits), and our total
                liability is limited to the fees you paid us in the 12 months before the claim.
              </p>
            </Section>
            <Section title="Law">
              <p>These terms are governed by the laws of India.</p>
            </Section>
            <Section title="Changes and contact">
              <p>
                We’ll update the version date above when these terms change and tell organisations about important
                changes. Questions: {contact}.
              </p>
            </Section>
          </>
        )}
      </article>
    </main>
  );
}
