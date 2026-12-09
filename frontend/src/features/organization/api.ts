import type { Branding } from './branding';
import type { Terms } from './terms';
import { api } from '../../app/store/api';
import type { OrganizationStatus } from '../auth/api';

export type Plan = {
  id: string;
  code: string;
  name: string;
  /** Smallest currency unit, e.g. paise for INR. */
  price_minor: number;
  currency: string;
  billing_interval: 'month' | 'year';
  max_admins: number;
  max_coaches: number;
  is_public: boolean;
  /** Can be paid online with Razorpay. */
  online_payment: boolean;
  razorpay_plan_id?: string | null;
};
export type SeatUsage = {
  admins: number;
  coaches: number;
  admin_limit: number;
  coach_limit: number;
  pending_admin_invites: number;
  pending_coach_invites: number;
  admins_left: number;
  coaches_left: number;
};
export type OrganizationDetails = {
  id: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  country_code: string | null;
  timezone: string;
  contact_phone: string | null;
  reference_prefix: string;
  booking_url: string;
  plan: Plan;
  extra_admins: number;
  extra_coaches: number;
  usage: SeatUsage;
  subscription_status: string | null;
  current_period_end: string | null;
  created_at: string;
  terms?: Partial<Terms>;
  branding?: Branding;
};
export type SeatRequest = {
  id: string;
  extra_admins: number;
  extra_coaches: number;
  note: string | null;
  status: 'pending' | 'approved' | 'declined' | 'withdrawn';
  review_note: string | null;
  created_at: string;
  reviewed_at: string | null;
};
export type Billing = {
  online_payment: boolean;
  plan: Plan;
  plans: Plan[];
  subscription_status: string | null;
  current_period_end: string | null;
};
export type CheckoutStart = {
  key_id: string;
  subscription_id: string;
  organization_name: string;
  plan_name: string;
  prefill: { name: string; email: string };
};

export function formatPrice(plan: Pick<Plan, 'price_minor' | 'currency' | 'billing_interval'>) {
  if (plan.price_minor === 0) return 'Free';
  const amount = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: plan.currency,
    maximumFractionDigits: plan.price_minor % 100 === 0 ? 0 : 2,
  }).format(plan.price_minor / 100);
  return `${amount} / ${plan.billing_interval}`;
}

export const organizationApi = api.injectEndpoints({
  endpoints: (build) => ({
    myOrganization: build.query<OrganizationDetails, void>({
      query: () => '/organization',
      providesTags: ['Organization'],
    }),
    updateOrganization: build.mutation<
      OrganizationDetails,
      Partial<Pick<OrganizationDetails, 'name' | 'contact_phone' | 'timezone' | 'country_code'>> & {
        staff_term?: string;
        staff_term_plural?: string;
        client_term?: string;
        client_term_plural?: string;
        session_term?: string;
        session_term_plural?: string;
      }
    >({
      query: (body) => ({ url: '/organization', method: 'PATCH', body }),
      // The words also live on the signed-in person's organisation summary.
      invalidatesTags: ['Organization', 'Dashboard', 'Auth'],
    }),
    updateBranding: build.mutation<Branding, { brand_color: string | null }>({
      query: (body) => ({ url: '/organization/branding', method: 'PUT', body }),
      invalidatesTags: ['Organization'],
    }),
    uploadLogo: build.mutation<Branding, { data_url: string }>({
      query: (body) => ({ url: '/organization/logo', method: 'PUT', body }),
      invalidatesTags: ['Organization'],
    }),
    removeLogo: build.mutation<Branding, void>({
      query: () => ({ url: '/organization/logo', method: 'DELETE' }),
      invalidatesTags: ['Organization'],
    }),
    gettingStarted: build.query<
      {
        staff_added: boolean;
        hours_set: boolean;
        words_chosen: boolean;
        fields_set_up: boolean;
        notifications_on: boolean;
        first_booking: boolean;
      },
      void
    >({
      query: () => '/organization/getting-started',
      providesTags: ['Organization', 'Coaches', 'Availability', 'CustomFields', 'PushDevices', 'Appointments'],
    }),
    seatRequests: build.query<SeatRequest[], void>({
      query: () => '/organization/seat-requests',
      providesTags: ['Organization'],
    }),
    requestSeats: build.mutation<
      SeatRequest,
      { extra_admins: number; extra_coaches: number; note?: string | undefined }
    >({
      query: (body) => ({ url: '/organization/seat-requests', method: 'POST', body }),
      invalidatesTags: ['Organization'],
    }),
    withdrawSeatRequest: build.mutation<SeatRequest, string>({
      query: (id) => ({ url: `/organization/seat-requests/${id}/withdraw`, method: 'POST' }),
      invalidatesTags: ['Organization'],
    }),
    billing: build.query<Billing, void>({ query: () => '/organization/billing', providesTags: ['Organization'] }),
    startSubscription: build.mutation<CheckoutStart, { plan_code: string }>({
      query: (body) => ({ url: '/organization/billing/subscribe', method: 'POST', body }),
    }),
    verifyPayment: build.mutation<
      { status: string; plan: string | null },
      { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string }
    >({
      query: (body) => ({ url: '/organization/billing/verify', method: 'POST', body }),
      invalidatesTags: ['Organization'],
    }),
    cancelSubscription: build.mutation<{ status: string; current_period_end: string | null }, void>({
      query: () => ({ url: '/organization/billing/cancel', method: 'POST' }),
      invalidatesTags: ['Organization'],
    }),
    requestUpgrade: build.mutation<{ message: string }, { plan_code: string; note?: string | undefined }>({
      query: (body) => ({ url: '/organization/billing/upgrade-request', method: 'POST', body }),
    }),
  }),
});

export const {
  useMyOrganizationQuery,
  useUpdateOrganizationMutation,
  useGettingStartedQuery,
  useUpdateBrandingMutation,
  useUploadLogoMutation,
  useRemoveLogoMutation,
  useSeatRequestsQuery,
  useRequestSeatsMutation,
  useWithdrawSeatRequestMutation,
  useBillingQuery,
  useStartSubscriptionMutation,
  useVerifyPaymentMutation,
  useCancelSubscriptionMutation,
  useRequestUpgradeMutation,
} = organizationApi;
