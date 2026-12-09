import { api } from '../../app/store/api';
import type { OrganizationStatus } from '../auth/api';
import type { OrganizationDetails, Plan, SeatRequest } from '../organization/api';

export type OwnerAdmin = { id: string; full_name: string; email: string; active: boolean; mfa_enabled?: boolean };
export type OwnerOrganizationRow = {
  id: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  country_code: string | null;
  plan: string;
  plan_code: string;
  created_at: string;
  counts: { admins: number; coaches: number; bookings: number };
  admins: OwnerAdmin[];
};
export type OwnerOrganizationDetail = OrganizationDetails & {
  admins: OwnerAdmin[];
  counts: { admins: number; coaches: number; bookings: number };
  review_note: string | null;
  reviewed_at: string | null;
};
export type OwnerSeatRequest = SeatRequest & {
  organization: { id: string; name: string; slug: string; plan: string; extra_admins: number; extra_coaches: number };
};
export type AuditEntry = {
  id: string;
  action: string;
  actor: string | null;
  organization_id: string | null;
  detail: Record<string, unknown>;
  created_at: string;
};
export type Overview = {
  organizations: Record<OrganizationStatus, number>;
  pending_seat_requests: number;
  premium_organizations: number;
  people: number;
  bookings: number;
};

export const METRICS = [
  'booking.created',
  'booking.requested',
  'booking.confirmed',
  'booking.declined',
  'booking.expired',
  'booking.cancelled',
  'booking.rescheduled',
  'email.sent',
  'email.failed',
  'push.sent',
  'push.failed',
] as const;
export type Metric = (typeof METRICS)[number];
export type MetricValues = { current: number; previous: number; all_time: number };
export type SeriesPoint = {
  start: string;
  bookings_made: number;
  cancelled: number;
  rescheduled: number;
  emails_sent: number;
};
export type Series = { granularity: 'day' | 'month'; points: SeriesPoint[] };
export type PeopleCounts = {
  admins: number;
  coaches: number;
  clients: number;
  bookings: number;
  last_booking_at: string | null;
};
export type PlatformInsights = {
  period: { days: number; start: string; end: string; timezone: string };
  counting_since: string | null;
  organizations: Record<OrganizationStatus, number>;
  people: { accounts: number; admins: number; coaches: number; clients: number };
  bookings_now: { total: number; waiting_for_approval: number; upcoming: number };
  email: { today: number; daily_limit: number };
  metrics: Record<Metric, MetricValues>;
  series: Series;
};
export type OrganizationInsightRow = PeopleCounts & {
  id: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  plan: string;
  created_at: string;
  period: Record<Metric, number>;
};
export type OrganizationInsights = PeopleCounts & {
  id: string;
  name: string;
  period: { days: number; start: string; end: string };
  metrics: Record<Metric, MetricValues>;
  series: Series;
};
export const insightsCsvUrl = (days: number) =>
  `${import.meta.env.VITE_API_URL || '/api/v1'}/platform/insights/organizations.csv?days=${days}`;

const tags = ['Owner'] as const;

export const ownerApi = api.injectEndpoints({
  endpoints: (build) => ({
    ownerOverview: build.query<Overview, void>({ query: () => '/platform/overview', providesTags: [...tags] }),
    ownerOrganizations: build.query<OwnerOrganizationRow[], { status?: string; q?: string }>({
      query: (params) => ({ url: '/platform/organizations', params }),
      providesTags: [...tags],
    }),
    ownerOrganization: build.query<OwnerOrganizationDetail, string>({
      query: (id) => `/platform/organizations/${id}`,
      providesTags: [...tags],
    }),
    ownerAction: build.mutation<
      OwnerOrganizationDetail,
      { id: string; action: 'approve' | 'decline' | 'suspend' | 'reactivate'; note?: string }
    >({
      query: ({ id, action, note }) => ({
        url: `/platform/organizations/${id}/${action}`,
        method: 'POST',
        body: { note: note || null },
      }),
      invalidatesTags: [...tags],
    }),
    ownerChangePlan: build.mutation<
      OwnerOrganizationDetail,
      { id: string; plan_code: string; extra_admins?: number; extra_coaches?: number; note?: string }
    >({
      query: ({ id, ...body }) => ({ url: `/platform/organizations/${id}/plan`, method: 'POST', body }),
      invalidatesTags: [...tags],
    }),
    ownerDeleteOrganization: build.mutation<void, { id: string; confirm_slug: string }>({
      query: ({ id, confirm_slug }) => ({
        url: `/platform/organizations/${id}`,
        method: 'DELETE',
        body: { confirm_slug },
      }),
      invalidatesTags: [...tags],
    }),
    ownerSeatRequests: build.query<OwnerSeatRequest[], { status?: string }>({
      query: (params) => ({ url: '/platform/seat-requests', params }),
      providesTags: [...tags],
    }),
    ownerDecideSeats: build.mutation<SeatRequest, { id: string; decision: 'approve' | 'decline'; note?: string }>({
      query: ({ id, decision, note }) => ({
        url: `/platform/seat-requests/${id}/${decision}`,
        method: 'POST',
        body: { note: note || null },
      }),
      invalidatesTags: [...tags],
    }),
    ownerPlans: build.query<Plan[], void>({ query: () => '/platform/plans', providesTags: [...tags] }),
    ownerUpdatePlan: build.mutation<
      Plan,
      {
        id: string;
        name: string;
        price_minor: number;
        max_admins: number;
        max_coaches: number;
        is_public: boolean;
        razorpay_plan_id: string | null;
      }
    >({
      query: ({ id, ...body }) => ({ url: `/platform/plans/${id}`, method: 'PUT', body }),
      invalidatesTags: [...tags],
    }),
    ownerInsights: build.query<PlatformInsights, number>({
      query: (days) => ({ url: '/platform/insights', params: { days } }),
      providesTags: [...tags],
    }),
    ownerInsightRows: build.query<OrganizationInsightRow[], number>({
      query: (days) => ({ url: '/platform/insights/organizations', params: { days } }),
      providesTags: [...tags],
    }),
    ownerOrganizationInsights: build.query<OrganizationInsights, { id: string; days: number }>({
      query: ({ id, days }) => ({ url: `/platform/insights/organizations/${id}`, params: { days } }),
      providesTags: [...tags],
    }),
    ownerAudit: build.query<AuditEntry[], { organization_id?: string } | void>({
      query: (params) => ({ url: '/platform/audit', params: params ?? {} }),
      providesTags: [...tags],
    }),
  }),
});

export const {
  useOwnerOverviewQuery,
  useOwnerOrganizationsQuery,
  useOwnerOrganizationQuery,
  useOwnerActionMutation,
  useOwnerChangePlanMutation,
  useOwnerDeleteOrganizationMutation,
  useOwnerSeatRequestsQuery,
  useOwnerDecideSeatsMutation,
  useOwnerPlansQuery,
  useOwnerUpdatePlanMutation,
  useOwnerAuditQuery,
  useOwnerInsightsQuery,
  useOwnerInsightRowsQuery,
  useOwnerOrganizationInsightsQuery,
} = ownerApi;
