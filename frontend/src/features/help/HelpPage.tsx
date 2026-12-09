import { ArrowRight, CalendarDays, Clock3, Mail, ShieldCheck, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card } from '../../components/ui/Card';
import { useMeQuery } from '../auth/api';
import { PRODUCT_NAME } from '../../lib/brand';
import { say } from '../organization/terms';
import { useWords } from '../organization/useWords';

type GuideStep = { title: string; description: string; to: string; action: string };

const notificationsStep: GuideStep = {
  title: 'Install the app and turn on notifications',
  description:
    'Install the app from the account menu (on iPhone: Share → Add to Home Screen). Then turn on notifications in My profile so your phone or computer alerts you. Everything also appears under the bell.',
  to: '/profile#notifications',
  action: 'Set up notifications',
};

const adminSteps: GuideStep[] = [
  {
    title: 'Handle [[client]] booking requests',
    description:
      '[[Clients]] who book online send a request that holds the time. Open Approvals → [[Client]] bookings, contact the [[client]] with one tap (WhatsApp, call or copy a ready message), then confirm or decline. Unanswered requests are released automatically after the hold time set in Settings.',
    to: '/requests',
    action: 'Open [[client]] bookings',
  },
  notificationsStep,
  {
    title: 'Invite your coaching team',
    description:
      'Create [[aStaff]] invitation using the email address they will use to sign in. Share the one-time link (it expires after 48 hours) by WhatsApp or email.',
    to: '/coaches',
    action: 'Manage [[staff]] accounts',
  },
  {
    title: 'Keep availability current',
    description:
      '[[Staffs]] set weekly hours in their own time zone. Date-specific exceptions handle holidays and one-off schedule changes. Changes you make here apply immediately.',
    to: '/availability',
    action: 'Review availability',
  },
  {
    title: 'Approve [[staff]] requests',
    description:
      'When [[aStaff]] changes their hours, time off, extra hours, or time zone, or asks to cancel or reschedule [[aSession]], nothing changes until you approve it. Every admin is notified; the [[staff]] is told your decision.',
    to: '/requests',
    action: 'Open approvals',
  },
  {
    title: 'Match [[aClient]] to [[aStaff]]',
    description:
      'Team availability shows every [[staff]]’s free and booked time for a day in the [[client]]’s time zone. Select a free block to start a booking with that [[staff]].',
    to: '/team',
    action: 'Open team availability',
  },
  {
    title: 'Book [[aSession]]',
    description:
      'Choose an available [[staff]] and time, then add the [[client]]’s phone number (and email if they have one). Bookings you make are confirmed straight away.',
    to: '/book',
    action: 'Create a booking',
  },
  {
    title: 'Track changes and messages',
    description:
      'Use the calendar for upcoming sessions. Appointment details show cancellation, reschedule, and email delivery history.',
    to: '/appointments',
    action: 'Open appointments',
  },
  {
    title: 'Keep your account secure',
    description:
      'Change your password or turn on two-step sign-in under Password & security. Forgot your password? Use “Forgot your password?” on the sign-in page or ask an admin for a reset link. Your username is your email address.',
    to: '/profile#security',
    action: 'Open password & security',
  },
];

const coachSteps: GuideStep[] = [
  notificationsStep,
  {
    title: 'Complete your profile',
    description:
      'Set the country and IANA time zone where you [[staff]]. Availability and appointment times follow this region’s daylight-saving rules.',
    to: '/profile',
    action: 'Edit your profile',
  },
  {
    title: 'Set your teaching hours',
    description:
      'Propose weekly hours, time off, or extra hours. An administrator approves each change before families can book it, and you are told the decision.',
    to: '/availability',
    action: 'Manage availability',
  },
  {
    title: 'Need to move or cancel [[aSession]]?',
    description:
      'Open the [[session]] and choose Request reschedule or Request cancellation. The booking stays as it is until an administrator approves, and the family is only told after approval.',
    to: '/my-requests',
    action: 'See my requests',
  },
  {
    title: 'Review your classes',
    description:
      'Open the calendar or appointments list to check [[client]] details, meeting links, and updates. You can mark an ended [[session]] as completed.',
    to: '/calendar',
    action: 'View your calendar',
  },
  {
    title: 'Choose a comfortable workspace',
    description: 'Change the appearance theme at any time. Your choice is saved in this browser for your account.',
    to: '/settings',
    action: 'Open settings',
  },
  {
    title: 'Keep your account secure',
    description:
      'Change your password or turn on two-step sign-in under Password & security. Forgot your password? Use “Forgot your password?” on the sign-in page or ask an admin for a reset link. Your username is your email address.',
    to: '/profile#security',
    action: 'Open password & security',
  },
];

function GuideCard({ step, index }: { step: GuideStep; index: number }) {
  const w = useWords();
  return (
    <li className="flex gap-3">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-50 text-sm font-semibold text-accent-700">
        {index + 1}
      </span>
      <div className="min-w-0 flex-1">
        <h4 className="font-medium text-neutral-900">{say(step.title, w)}</h4>
        <p className="mt-1 text-sm leading-6 text-neutral-600">{say(step.description, w)}</p>
        <Link
          to={step.to}
          className="mt-2 inline-flex min-h-11 items-center gap-1 rounded-lg text-sm font-semibold text-accent-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
        >
          {say(step.action, w)}
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </li>
  );
}

export function HelpPage() {
  const w = useWords();
  const { data: user } = useMeQuery();
  const isAdmin = user?.role === 'admin';
  const steps = isAdmin ? adminSteps : coachSteps;
  const GuideIcon = isAdmin ? Users : CalendarDays;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header>
        <p className="text-sm font-medium text-accent-700">Help center</p>
        <h2 className="mt-1 text-2xl font-semibold tracking-tight text-heading">A clear path through your workspace</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-neutral-600">
          Quick guides for the everyday tasks in {PRODUCT_NAME}. Your guide is tailored to your{' '}
          {isAdmin ? 'administrator' : w.staff} role.
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-[1.2fr_.8fr]">
        <Card className="p-5 sm:p-6">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-50 text-accent-700">
              <GuideIcon size={19} aria-hidden="true" />
            </span>
            <div>
              <h3 className="font-semibold text-neutral-900">{isAdmin ? 'Administrator guide' : `${w.Staff} guide`}</h3>
              <p className="mt-0.5 text-sm text-neutral-500">Four steps to keep things running smoothly</p>
            </div>
          </div>
          <ol className="mt-6 space-y-5">
            {steps.map((step, index) => (
              <GuideCard key={say(step.title, w)} step={step} index={index} />
            ))}
          </ol>
        </Card>

        <div className="space-y-5">
          <Card className="p-5 sm:p-6">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-success-50 text-success-700">
                <Clock3 size={19} aria-hidden="true" />
              </span>
              <h3 className="font-semibold text-neutral-900">Time zone tips</h3>
            </div>
            <ul className="mt-4 space-y-3 text-sm leading-6 text-neutral-600">
              <li>
                Availability is stored in the {w.staff}’s selected IANA region, including daylight-saving changes.
              </li>
              <li>
                Booking times are shown in the {w.staff}’s time zone. Check that region before confirming {w.aSession}.
              </li>
              <li>Use a date-specific exception for a single holiday instead of changing the weekly schedule.</li>
            </ul>
          </Card>
          <Card className="p-5 sm:p-6">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-warning-50 text-warning-700">
                <Mail size={19} aria-hidden="true" />
              </span>
              <h3 className="font-semibold text-neutral-900">Email and delivery</h3>
            </div>
            <p className="mt-3 text-sm leading-6 text-neutral-600">
              Local development mail appears in Mailpit. Live messages are sent through the production mail account.
              Appointment details include a delivery status and attempt count.
            </p>
            {isAdmin && (
              <Link
                to="/settings"
                className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-accent-700 underline-offset-4 hover:underline"
              >
                Notification setup
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            )}
          </Card>
        </div>
      </div>

      <Card className="border-accent-200 bg-accent-50/60 p-5 sm:p-6">
        <div className="flex gap-3">
          <ShieldCheck className="mt-0.5 shrink-0 text-accent-700" size={20} aria-hidden="true" />
          <div>
            <h3 className="font-semibold text-neutral-900">Protect family information</h3>
            <p className="mt-1 text-sm leading-6 text-neutral-700">
              Use the booking contact address for a parent or guardian when appropriate. Keep {w.staff} notes limited to
              details needed for the class, and avoid putting sensitive information in email or meeting links.
            </p>
            <p className="mt-2 text-sm text-neutral-600">
              For account access, invitations, or a reset link, contact your organisation’s administrator.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}
