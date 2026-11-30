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
} = ownerApi;
