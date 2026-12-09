import type { Terms } from '../organization/terms';
import { api } from '../../app/store/api';
import type { ThemePreference } from '../appearance/ThemeContext';

export type OrganizationStatus = 'pending' | 'active' | 'suspended' | 'declined';
/** One organisation the person belongs to, with their role there. */
export type OrganizationSummary = {
  id: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  role: 'admin' | 'coach';
  /** The organisation's own words for staff, clients and bookings. */
  terms?: Partial<Terms>;
};

export type User = {
  id: string;
  email: string;
  full_name?: string;
  /** Role in the active organisation; null when there is no active (approved) organisation. */
  role: 'admin' | 'instructor' | null;
  instructor_profile?: { timezone: string; country_code: string | null } | null;
  /** Appearance saved on the account; null until the user picks one. */
  theme_preference?: ThemePreference | null;
  mfa_enabled?: boolean;
  /** The separate account that runs the platform (owner console). */
  is_platform_owner?: boolean;
  has_password?: boolean;
  google_linked?: boolean;
  /** The organisation this session works in (may be waiting for approval) and all others. */
  organization?: OrganizationSummary | null;
  organizations?: OrganizationSummary[];
};

export type PlatformInfo = {
  product_name: string;
  email_enabled: boolean;
  google_enabled: boolean;
  registration_open: boolean;
  /** Who runs the service, for the Terms and Privacy pages. */
  legal?: { name: string | null; contact_email: string | null; address: string | null; terms_version: string };
};

export type OrganizationDetailsInput = {
  name: string;
  slug: string;
  country_code: string;
  timezone: string;
  contact_phone?: string | undefined;
};

/** Start (or link) Google sign-in: a full-page redirect to Google and back. */
export function googleSignInUrl(intent: 'signin' | 'register' | 'invite', invitation?: string) {
  const params = new URLSearchParams({ intent });
  if (invitation) params.set('invitation', invitation);
  return `/api/v1/auth/google/start?${params.toString()}`;
}

/** Returned by /auth/login when the password was right but a second step is needed. */
export type MfaChallenge = { mfa_required: true; mfa_token: string };

export function isMfaChallenge(value: unknown): value is MfaChallenge {
  return typeof value === 'object' && value !== null && (value as { mfa_required?: unknown }).mfa_required === true;
}

export type SecurityOverview = {
  mfa_enabled: boolean;
  mfa_enabled_at: string | null;
  recovery_codes_remaining: number;
  password_changed_at: string | null;
};

export const authApi = api.injectEndpoints({
  endpoints: (build) => ({
    me: build.query<User, void>({ query: () => '/auth/me', providesTags: ['Dashboard'] }),
    platformInfo: build.query<PlatformInfo, void>({ query: () => '/public/platform' }),
    switchOrganization: build.mutation<User, string>({
      query: (organization_id) => ({ url: '/auth/me/organization', method: 'POST', body: { organization_id } }),
      // Everything on screen belongs to the previous organisation: start fresh.
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        await queryFulfilled;
        dispatch(authApi.util.resetApiState());
      },
    }),
    sendEmailCode: build.mutation<{ message: string }, { email: string }>({
      query: (body) => ({ url: '/auth/email-codes', method: 'POST', body }),
    }),
    verifyEmailCode: build.mutation<{ ticket: string; email: string }, { email: string; code: string }>({
      query: (body) => ({ url: '/auth/email-codes/verify', method: 'POST', body }),
    }),
    verifiedEmail: build.query<{ email: string; name: string; via: 'email' | 'google' }, string>({
      query: (ticket) => ({ url: '/auth/verified-email', params: { ticket } }),
    }),
    slugCheck: build.query<
      { slug: string; available: boolean; problem: string | null; suggestion: string },
      { slug?: string; name?: string }
    >({
      query: (params) => ({ url: '/public/organizations/slug-check', params }),
    }),
    registerOrganization: build.mutation<
      User,
      {
        ticket: string;
        full_name: string;
        password?: string | undefined;
        organization: OrganizationDetailsInput;
        accept_terms: boolean;
      }
    >({
      query: (body) => ({ url: '/organizations/register', method: 'POST', body }),
      invalidatesTags: ['Dashboard'],
    }),
    createOrganization: build.mutation<User, { organization: OrganizationDetailsInput; accept_terms: boolean }>({
      query: (body) => ({ url: '/organizations', method: 'POST', body }),
      invalidatesTags: ['Dashboard'],
    }),
    acceptInvitation: build.mutation<User, { token: string; custom_values?: Record<string, unknown> }>({
      query: (body) => ({ url: '/auth/invitations/accept', method: 'POST', body }),
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        await queryFulfilled;
        dispatch(authApi.util.resetApiState());
      },
    }),
    login: build.mutation<User | MfaChallenge, { email: string; password: string }>({
      query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      // Only a completed sign-in creates a session worth reloading the account for.
      invalidatesTags: (result) => (result && !isMfaChallenge(result) ? ['Dashboard'] : []),
    }),
    loginSecondStep: build.mutation<User, { mfa_token: string; code: string }>({
      query: (body) => ({ url: '/auth/login/mfa', method: 'POST', body }),
      invalidatesTags: ['Dashboard'],
    }),
    requestPasswordReset: build.mutation<{ message: string }, { email: string }>({
      query: (body) => ({ url: '/auth/password-reset-request', method: 'POST', body }),
    }),
    resetPassword: build.mutation<void, { token: string; password: string }>({
      query: (body) => ({ url: '/auth/password-reset', method: 'POST', body }),
    }),
    securityOverview: build.query<SecurityOverview, void>({
      query: () => '/auth/me/security',
      providesTags: ['Security'],
    }),
    changePassword: build.mutation<void, { current_password: string; new_password: string }>({
      query: (body) => ({ url: '/auth/me/password', method: 'POST', body }),
      invalidatesTags: ['Security'],
    }),
    startMfaSetup: build.mutation<{ secret: string; otpauth_uri: string }, void>({
      query: () => ({ url: '/auth/me/mfa/setup', method: 'POST' }),
    }),
    enableMfa: build.mutation<{ recovery_codes: string[] }, { code: string }>({
      query: (body) => ({ url: '/auth/me/mfa/enable', method: 'POST', body }),
      invalidatesTags: ['Security'],
    }),
    disableMfa: build.mutation<void, { password: string; code: string }>({
      query: (body) => ({ url: '/auth/me/mfa/disable', method: 'POST', body }),
      invalidatesTags: ['Security'],
    }),
    regenerateRecoveryCodes: build.mutation<{ recovery_codes: string[] }, { password: string }>({
      query: (body) => ({ url: '/auth/me/mfa/recovery-codes', method: 'POST', body }),
      invalidatesTags: ['Security'],
    }),
    saveThemePreference: build.mutation<User, { theme: ThemePreference }>({
      query: (body) => ({ url: '/auth/me/preferences', method: 'PUT', body }),
      // Update the cached account in place; refetching /me would re-render the whole workspace.
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        try {
          const { data } = await queryFulfilled;
          dispatch(
            authApi.util.updateQueryData('me', undefined, (draft) => {
              draft.theme_preference = data.theme_preference ?? null;
            }),
          );
        } catch {
          // Keep the local choice; it is saved to the account next time.
        }
      },
    }),
    logout: build.mutation<void, void>({
      query: () => ({ url: '/auth/logout', method: 'POST' }),
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        try {
          await queryFulfilled;
        } finally {
          dispatch(authApi.util.resetApiState());
        }
      },
    }),
  }),
});

export const {
  useMeQuery,
  usePlatformInfoQuery,
  useSwitchOrganizationMutation,
  useSendEmailCodeMutation,
  useVerifyEmailCodeMutation,
  useVerifiedEmailQuery,
  useSlugCheckQuery,
  useRegisterOrganizationMutation,
  useCreateOrganizationMutation,
  useAcceptInvitationMutation,
  useLoginMutation,
  useLoginSecondStepMutation,
  useLogoutMutation,
  useSaveThemePreferenceMutation,
  useRequestPasswordResetMutation,
  useResetPasswordMutation,
  useSecurityOverviewQuery,
  useChangePasswordMutation,
  useStartMfaSetupMutation,
  useEnableMfaMutation,
  useDisableMfaMutation,
  useRegenerateRecoveryCodesMutation,
} = authApi;
