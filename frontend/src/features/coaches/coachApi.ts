import { baseApi } from '@/app/store/baseApi';
import type { Answers, Question } from '../fields/api';
import type { Terms } from '../organization/terms';

export interface Coach {
  id: string;
  email: string;
  email_valid: boolean;
  full_name: string;
  role: 'instructor' | 'admin';
  /** Role in this organisation. */
  member_role: 'admin' | 'coach';
  is_active: boolean;
  /** The signed-in admin themselves. */
  is_you?: boolean;
  display_name: string;
  timezone: string;
  country_code: string | null;
  /** Coach profile in this organisation (skills, availability); null for admins. */
  instructor_id?: string | null;
}

export interface OneTimeLink {
  email: string;
  role?: 'admin' | 'coach';
  /** The invited person already has an account: they sign in and accept. */
  account_exists?: boolean;
  expires_at: string;
  email_sent: boolean;
  registration_url?: string;
  reset_url?: string;
}

export interface InvitationInfo {
  email: string;
  expires_at: string;
  organization_name: string;
  role: 'admin' | 'coach';
  account_exists: boolean;
  /** Skill questions the organisation asks new coaches. */
  signup_fields?: Question[];
  terms?: Partial<Terms>;
}

export interface CoachRegistration {
  token: string;
  full_name: string;
  display_name: string;
  country_code: string;
  timezone: string;
  password: string;
  custom_values?: Answers;
}

export const coachApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    listCoaches: builder.query<Coach[], void>({
      query: () => '/admin/coaches',
      providesTags: ['Coaches'],
    }),
    inviteCoach: builder.mutation<OneTimeLink, { email: string; role: 'admin' | 'coach' }>({
      query: (body) => ({ url: '/admin/coaches/invitations', method: 'POST', body }),
      invalidatesTags: ['Coaches', 'Organization'],
    }),
    setCoachActive: builder.mutation<Coach, { id: string; active: boolean }>({
      query: ({ id, active }) => ({ url: `/admin/coaches/${id}/active`, method: 'PATCH', body: { active } }),
      invalidatesTags: ['Coaches', 'Instructor', 'Instructors', 'Availability', 'Appointments'],
    }),
    issueCoachPasswordReset: builder.mutation<OneTimeLink, string>({
      query: (id) => ({ url: `/admin/coaches/${id}/password-reset`, method: 'POST' }),
    }),
    validateCoachInvitation: builder.mutation<InvitationInfo, { token: string }>({
      query: (body) => ({ url: '/auth/coach-invitation/validate', method: 'POST', body }),
    }),
    registerCoach: builder.mutation<unknown, CoachRegistration>({
      query: (body) => ({ url: '/auth/coach-register', method: 'POST', body }),
    }),
  }),
});

export const {
  useListCoachesQuery,
  useInviteCoachMutation,
  useSetCoachActiveMutation,
  useIssueCoachPasswordResetMutation,
  useValidateCoachInvitationMutation,
  useRegisterCoachMutation,
} = coachApi;
