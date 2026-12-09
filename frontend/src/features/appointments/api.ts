import { api } from '../../app/store/api';
import type { MatchOverride, StoredAnswer } from '../fields/api';
import type { Branding } from '../organization/branding';
import type { Terms } from '../organization/terms';
import type { PushSubscriptionBody } from '../../lib/pwa';
import type { ChangeRequestType, PendingReceipt } from '../requests/api';

/** 'requested' = a client's booking waiting for an admin; the slot is held until it expires. */
export type AppointmentStatus =
  | 'requested'
  | 'confirmed'
  | 'declined'
  | 'expired'
  | 'cancelled'
  | 'completed'
  /** The client didn't come. */
  | 'no_show';

export type Student = {
  id: string;
  name: string;
  parent_name?: string | null;
  email: string | null;
  phone?: string | null;
  /** The client said this phone number has WhatsApp. */
  whatsapp?: boolean;
  country_code: string | null;
  timezone: string;
};
export type Appointment = {
  id: string;
  instructor_id: string;
  student_id: string | null;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  /** Human code a client can quote on the phone, e.g. TCA-4F7K2M. */
  reference: string;
  /** While status is 'requested': when the held slot is released automatically. */
  hold_expires_at?: string | null;
  decline_reason?: string | null;
  cancellation_reason?: string | null;
  reschedule_reason?: string | null;
  /** The client's answers to the organisation's questions, as asked at booking time. */
  custom_answers?: StoredAnswer[];
  /** Set when an admin booked a coach who didn't match the answers. */
  match_override?: MatchOverride | null;
  instructor_timezone: string;
  meeting_provider: 'manual';
  meeting_url?: string | null;
  student: Student | null;
  instructor_name: string;
  /** A coach's cancel/reschedule request waiting for an administrator (list endpoint only). */
  pending_request?: {
    id: string;
    request_type: Extract<ChangeRequestType, 'appointment_cancel' | 'appointment_reschedule'>;
  } | null;
};
export type PublicBookingReceipt = {
  id: string;
  reference: string;
  starts_at: string;
  ends_at: string;
  status: 'requested';
  hold_expires_at: string | null;
  /** Secret for the private status link; only returned once, when the request is created. */
  status_token: string | null;
};
export type PublicBookingSettings = {
  organization: {
    name: string;
    slug: string;
    timezone: string;
    country_code: string | null;
    terms?: Partial<Terms>;
    branding?: Branding;
  };
  demo_duration_minutes: number;
  request_hold_hours: number;
  academy_contact_phone: string | null;
  email_enabled: boolean;
  push_public_key: string | null;
};
export type BookingStatus = {
  reference: string;
  organization_name: string;
  terms?: Partial<Terms> | null;
  branding?: Branding | null;
  status: AppointmentStatus;
  next_steps: string;
  starts_at: string;
  ends_at: string;
  client_timezone: string;
  client_first_name: string;
  coach_name: string;
  hold_expires_at: string | null;
  reason: string | null;
  meeting_url: string | null;
  academy_contact_phone: string | null;
  push_public_key: string | null;
  /** The client may still cancel / move it online until change_deadline. */
  can_cancel?: boolean;
  can_reschedule?: boolean;
  change_deadline?: string | null;
  change_notice_hours?: number;
};
export type AcademySettings = {
  demo_duration_minutes: number;
  slot_interval_minutes: number;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  request_hold_hours: number;
  /** Reminders before a booking, in hours (0 = off). */
  reminder_first_hours: number;
  reminder_second_hours: number;
  /** Clients may cancel or move a booking online until this many hours before it (0 = never). */
  client_change_notice_hours: number;
  /** Shown to clients on their status page; international format. */
  academy_contact_phone: string;
  /** Placeholders: {client} {date} {time} {coach} {reference} */
  whatsapp_confirm_template: string;
  whatsapp_decline_template: string;
};
type ContactFields = {
  name: string;
  parent_name?: string | undefined;
  email?: string | undefined;
  phone?: string | undefined;
  whatsapp?: boolean | undefined;
  country_code: string;
  timezone: string;
};

export const appointmentApi = api.injectEndpoints({
  endpoints: (build) => ({
    appointments: build.query<
      Appointment[],
      { status?: string; instructor_id?: string; start?: string; end?: string } | void
    >({
      query: (params) => (params ? { url: '/appointments', params } : '/appointments'),
      providesTags: ['Appointment'],
    }),
    searchAppointments: build.query<
      { items: Appointment[]; estimated_total_hits: number },
      { query: string; status?: string }
    >({
      query: (body) => ({ url: '/appointments/search', method: 'POST', body }),
      providesTags: ['Appointment'],
    }),
    availableSlots: build.query<
      { timezone: string; slots: string[] },
      { instructorId: string; start: string; end: string; duration?: number; excludeAppointmentId?: string }
    >({
      query: ({ instructorId, start, end, duration, excludeAppointmentId }) => ({
        url: `/instructors/${instructorId}/available-slots`,
        params: {
          start_date: start,
          end_date: end,
          duration_minutes: duration,
          exclude_appointment_id: excludeAppointmentId,
        },
      }),
      providesTags: (_result, _error, arg) => [{ type: 'Availability', id: arg.instructorId }],
    }),
    publicAvailableSlots: build.query<
      { timezone: string; slots: string[] },
      { instructorId: string; start: string; end: string; duration?: number; organization?: string | undefined }
    >({
      query: ({ instructorId, start, end, duration, organization }) => ({
        url: `/public/instructors/${instructorId}/available-slots`,
        params: {
          start_date: start,
          end_date: end,
          duration_minutes: duration,
          ...(organization ? { organization } : {}),
        },
      }),
      providesTags: (_result, _error, arg) => [{ type: 'Availability', id: arg.instructorId }],
    }),
    publicBookingSettings: build.query<PublicBookingSettings, string | undefined>({
      query: (organization) => ({ url: '/public/booking-settings', params: organization ? { organization } : {} }),
    }),
    bookingStatus: build.query<BookingStatus, string>({
      query: (token) => ({ url: '/public/bookings/status', headers: { 'X-Booking-Token': token } }),
      providesTags: ['Appointment'],
    }),
    clientCancelBooking: build.mutation<{ status: string }, { token: string; reason?: string }>({
      query: ({ token, reason }) => ({
        url: '/public/bookings/cancel',
        method: 'POST',
        body: { reason: reason || null },
        headers: { 'X-Booking-Token': token },
      }),
      invalidatesTags: ['Appointment'],
    }),
    clientRescheduleSlots: build.query<
      { timezone: string; slots: string[] },
      { token: string; start: string; end: string }
    >({
      query: ({ token, start, end }) => ({
        url: '/public/bookings/available-slots',
        params: { start_date: start, end_date: end },
        headers: { 'X-Booking-Token': token },
      }),
    }),
    clientRescheduleBooking: build.mutation<{ status: string }, { token: string; starts_at: string }>({
      query: ({ token, starts_at }) => ({
        url: '/public/bookings/reschedule',
        method: 'POST',
        body: { starts_at },
        headers: { 'X-Booking-Token': token },
      }),
      invalidatesTags: ['Appointment'],
    }),
    followBookingOnDevice: build.mutation<void, { token: string; subscription: PushSubscriptionBody }>({
      query: ({ token, subscription }) => ({
        url: '/public/bookings/push-subscriptions',
        method: 'POST',
        body: subscription,
        headers: { 'X-Booking-Token': token },
      }),
    }),
    eraseMyDetails: build.mutation<{ status: string }, string>({
      query: (token) => ({
        url: '/public/bookings/erase',
        method: 'POST',
        headers: { 'X-Booking-Token': token },
      }),
    }),
    confirmBookingRequest: build.mutation<Appointment, string>({
      query: (id) => ({ url: `/appointments/${id}/confirm`, method: 'POST' }),
      invalidatesTags: ['Appointment', 'Availability', 'Dashboard', 'ChangeRequests'],
    }),
    declineBookingRequest: build.mutation<Appointment, { id: string; reason?: string }>({
      query: ({ id, reason }) => ({
        url: `/appointments/${id}/decline`,
        method: 'POST',
        body: { reason: reason || null },
      }),
      invalidatesTags: ['Appointment', 'Availability', 'Dashboard', 'ChangeRequests'],
    }),
    appointment: build.query<Appointment, string>({
      query: (id) => `/appointments/${id}`,
      providesTags: (_result, _error, id) => [{ type: 'Appointment', id }],
    }),
    createAppointment: build.mutation<
      Appointment,
      {
        instructor_id: string;
        starts_at: string;
        duration_minutes: number;
        student: ContactFields;
        notes?: string | undefined;
        meeting_url?: string | null | undefined;
        answers?: Record<string, unknown>;
        /** Why a coach who doesn't match the answers is booked anyway. */
        override_reason?: string | null;
        idempotencyKey: string;
      }
    >({
      query: ({ idempotencyKey, ...body }) => ({
        url: '/appointments',
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
      invalidatesTags: ['Appointment', 'Availability', 'Dashboard'],
    }),
    createPublicAppointment: build.mutation<
      PublicBookingReceipt,
      {
        instructor_id: string;
        starts_at: string;
        duration_minutes: number;
        student: ContactFields;
        notes?: string | undefined;
        website: string;
        privacy_consent: boolean;
        answers?: Record<string, unknown>;
        idempotencyKey: string;
        organization?: string | undefined;
      }
    >({
      query: ({ idempotencyKey, organization, ...body }) => ({
        url: '/public/appointments',
        method: 'POST',
        params: organization ? { organization } : {},
        body,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
      invalidatesTags: ['Appointment', 'Availability', 'Dashboard'],
    }),
    cancelAppointment: build.mutation<{ status: string } | PendingReceipt, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/appointments/${id}/cancel`, method: 'POST', body: { reason } }),
      invalidatesTags: ['Appointment', 'Availability', 'Dashboard', 'ChangeRequests'],
    }),
    rescheduleAppointment: build.mutation<
      Appointment | PendingReceipt,
      { id: string; starts_at: string; reason: string }
    >({
      query: ({ id, ...body }) => ({ url: `/appointments/${id}/reschedule`, method: 'POST', body }),
      invalidatesTags: ['Appointment', 'Availability', 'Dashboard', 'ChangeRequests'],
    }),
    markAttendance: build.mutation<{ status: string }, { id: string; attended: boolean }>({
      query: ({ id, attended }) => ({ url: `/appointments/${id}/attendance`, method: 'POST', body: { attended } }),
      invalidatesTags: ['Appointment', 'Dashboard'],
    }),
    teamNumbers: build.query<
      {
        days: number;
        people: {
          id: string;
          name: string;
          booked: number;
          attended: number;
          no_show: number;
          cancelled: number;
          unmarked: number;
        }[];
      },
      number
    >({
      query: (days) => ({ url: '/team-numbers', params: { days } }),
      providesTags: ['Appointment', 'Dashboard'],
    }),
    completeAppointment: build.mutation<{ status: string }, string>({
      query: (id) => ({ url: `/appointments/${id}/complete`, method: 'POST' }),
      invalidatesTags: ['Appointment', 'Dashboard'],
    }),
    appointmentNotifications: build.query<
      {
        event_type: string;
        recipient: string;
        delivery_status: string;
        attempt_count: number;
        last_error?: string | null;
      }[],
      string
    >({
      query: (id) => `/appointments/${id}/notifications`,
    }),
    dashboard: build.query<
      {
        total_instructors: number;
        upcoming_appointments: number;
        today_appointments: number;
        cancelled_appointments: number;
      },
      void
    >({
      // "Today" is counted in the viewer's own time zone, not UTC.
      query: () => ({
        url: '/dashboard/summary',
        params: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      }),
      providesTags: ['Dashboard'],
    }),
    settings: build.query<AcademySettings, void>({
      query: () => '/settings',
      providesTags: ['Settings'],
    }),
    saveSettings: build.mutation<AcademySettings, Partial<AcademySettings>>({
      query: (body) => ({ url: '/settings', method: 'PUT', body }),
      invalidatesTags: ['Dashboard', 'Availability', 'Settings'],
    }),
  }),
});

export const {
  useAppointmentsQuery,
  useSearchAppointmentsQuery,
  useAppointmentQuery,
  useAvailableSlotsQuery,
  useCreateAppointmentMutation,
  usePublicAvailableSlotsQuery,
  useCreatePublicAppointmentMutation,
  usePublicBookingSettingsQuery,
  useBookingStatusQuery,
  useFollowBookingOnDeviceMutation,
  useEraseMyDetailsMutation,
  useMarkAttendanceMutation,
  useTeamNumbersQuery,
  useClientCancelBookingMutation,
  useClientRescheduleSlotsQuery,
  useClientRescheduleBookingMutation,
  useConfirmBookingRequestMutation,
  useDeclineBookingRequestMutation,
  useCancelAppointmentMutation,
  useRescheduleAppointmentMutation,
  useCompleteAppointmentMutation,
  useDashboardQuery,
  useSettingsQuery,
  useSaveSettingsMutation,
  useAppointmentNotificationsQuery,
} = appointmentApi;
