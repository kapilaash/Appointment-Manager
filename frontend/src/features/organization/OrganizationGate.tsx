import { useState, type FormEvent, type ReactNode } from 'react';
import { Building2, Hourglass, LogOut, ShieldOff, XCircle } from 'lucide-react';
import { AuthLayout } from '../../components/layout/AuthLayout';
import { Button } from '../../components/ui/Button';
import { apiErrorDetail } from '../../lib/apiError';
import {
  useCreateOrganizationMutation,
  useSwitchOrganizationMutation,
  type OrganizationSummary,
  type User,
} from '../auth/api';
import { OrganizationFields } from './OrganizationFields';
import {
  emptyOrganization,
  organizationProblem,
  toOrganizationInput,
  type OrganizationDraft,
} from './organizationDraft';
import { PRODUCT_NAME } from '../../lib/brand';
import { TermsCheckbox } from '../legal/TermsCheckbox';

const VIEW: Record<
  Exclude<OrganizationSummary['status'], 'active'>,
  { title: string; icon: typeof Hourglass; tone: string; text: (name: string) => string }
> = {
  pending: {
    title: 'Waiting for approval',
    icon: Hourglass,
    tone: 'bg-warning-100 text-warning-900',
    text: (name) =>
      `Thanks for registering ${name}! The ${PRODUCT_NAME} team reviews every new organisation, usually within a day. You’ll get a notification as soon as it’s approved.`,
  },
  declined: {
    title: 'Registration not approved',
    icon: XCircle,
    tone: 'bg-neutral-100 text-neutral-700',
    text: (name) => `${name} wasn’t approved. If you think this is a mistake, contact the ${PRODUCT_NAME} team.`,
  },
  suspended: {
    title: 'Organisation suspended',
    icon: ShieldOff,
    tone: 'bg-danger-50 text-danger-800',
    text: (name) =>
      `${name} has been suspended, so its workspace and booking page are closed. Its data is kept safely. Contact the ${PRODUCT_NAME} team to reactivate it.`,
  },
};

function OtherOrganizations({ user }: { user: User }) {
  const [switchTo, result] = useSwitchOrganizationMutation();
  const others = (user.organizations ?? []).filter((item) => item.id !== user.organization?.id);
  if (others.length === 0) return null;
  return (
    <div className="mt-6 border-t border-neutral-100 pt-5 text-left">
      <p className="text-sm font-semibold text-neutral-800">Your other organisations</p>
      <ul className="mt-2 space-y-2">
        {others.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              disabled={result.isLoading}
              onClick={() => void switchTo(item.id)}
              className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-neutral-200 px-3 text-left text-sm font-medium text-neutral-800 hover:bg-neutral-50"
            >
              <Building2 size={16} className="text-neutral-500" aria-hidden="true" />
              <span className="flex-1">{item.name}</span>
              <span className="text-xs capitalize text-neutral-500">
                {item.status === 'active' ? item.role : item.status}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Frame({ children, onSignOut }: { children: ReactNode; onSignOut: () => void }) {
  return (
    <AuthLayout
      title={PRODUCT_NAME}
      footer={
        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center gap-2 font-semibold text-neutral-600"
        >
          <LogOut size={15} aria-hidden="true" />
          Sign out
        </button>
      }
    >
      {children}
    </AuthLayout>
  );
}

/** Shown instead of the workspace when the person's organisation isn't active (or they have none). */
export function OrganizationGate({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const organization = user.organization;
  if (!organization) {
    return (
      <Frame onSignOut={onSignOut}>
        <NoOrganization user={user} />
      </Frame>
    );
  }
  const view = VIEW[organization.status as keyof typeof VIEW];
  return (
    <Frame onSignOut={onSignOut}>
      <div className="mt-6 text-center">
        <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold ${view.tone}`}>
          <view.icon size={15} aria-hidden="true" />
          {view.title}
        </span>
        <h2 className="mt-4 text-xl font-semibold text-heading">{organization.name}</h2>
        <p className="mt-2 text-sm leading-6 text-neutral-600" role="status">
          {view.text(organization.name)}
        </p>
        <OtherOrganizations user={user} />
      </div>
    </Frame>
  );
}

function NoOrganization({ user }: { user: User }) {
  const [creating, setCreating] = useState(false);
  const [organization, setOrganization] = useState<OrganizationDraft>(emptyOrganization);
  const [slugAvailable, setSlugAvailable] = useState<boolean | undefined>();
  const [create, result] = useCreateOrganizationMutation();
  const [error, setError] = useState('');
  const [accepted, setAccepted] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem =
      organizationProblem(organization, slugAvailable) ||
      (accepted ? '' : 'Please accept the terms of service and privacy policy.');
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    try {
      await create({ organization: toOrganizationInput(organization), accept_terms: accepted }).unwrap();
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The organisation couldn’t be registered. Try again.');
    }
  }

  if (!creating) {
    return (
      <div className="mt-6 text-center">
        <h2 className="text-xl font-semibold text-heading">You’re not in an organisation yet</h2>
        <p className="mt-2 text-sm leading-6 text-neutral-600">
          Signed in as {user.email}. If your academy invited you, open the invitation link from them. Or register your
          own organisation.
        </p>
        <Button className="mt-5" onClick={() => setCreating(true)}>
          <Building2 size={16} aria-hidden="true" />
          Register an organisation
        </Button>
        <OtherOrganizations user={user} />
      </div>
    );
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-5" noValidate>
      <OrganizationFields value={organization} onChange={setOrganization} onAvailability={setSlugAvailable} />
      <TermsCheckbox checked={accepted} onChange={setAccepted} />
      {error && (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={() => setCreating(false)}>
          Back
        </Button>
        <Button type="submit" disabled={result.isLoading}>
          {result.isLoading ? 'Registering…' : 'Register organisation'}
        </Button>
      </div>
    </form>
  );
}
