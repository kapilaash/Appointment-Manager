import type { Page, Route } from '@playwright/test';

/**
 * Deterministic API responses for screenshot and accessibility checks: the pages render the
 * same data, at the same frozen time, on every machine.
 */
export const FROZEN_NOW = new Date('2026-03-10T09:30:00Z');

// Thirumal Chess Academy's own words (see Organisation & plan → Your words).
const thirumalTerms = {
  staff: 'Coach',
  staff_plural: 'Coaches',
  client: 'Student',
  client_plural: 'Students',
  session: 'Demo class',
  session_plural: 'Demo classes',
};

const admin = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'admin@example.com',
  full_name: 'Priya Raman',
  role: 'admin',
  is_active: true,
  theme_preference: null,
  mfa_enabled: false,
  instructor_profile: null,
  organization: {
    id: 'org-1',
    name: 'Thirumal Chess Academy',
    slug: 'thirumal-chess-academy',
    status: 'active',
    role: 'admin',
    terms: thirumalTerms,
  },
  organizations: [
    { id: 'org-1', name: 'Thirumal Chess Academy', slug: 'thirumal-chess-academy', status: 'active', role: 'admin' },
  ],
};

// The platform owner works outside any organisation.
const owner = {
  ...admin,
  id: '00000000-0000-4000-8000-000000000009',
  email: 'owner@example.com',
  full_name: 'Kavin Raj',
  role: null,
  is_platform_owner: true,
  organization: null,
  organizations: [],
};

const METRIC_NAMES = [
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
];
const metricValues: Record<string, [number, number, number]> = {
  'booking.created': [64, 51, 412],
  'booking.requested': [38, 29, 187],
  'booking.confirmed': [31, 22, 151],
  'booking.declined': [4, 5, 21],
  'booking.expired': [3, 2, 15],
  'booking.cancelled': [11, 14, 96],
  'booking.rescheduled': [7, 7, 40],
  'email.sent': [286, 240, 1890],
  'email.failed': [2, 0, 9],
  'push.sent': [143, 98, 610],
  'push.failed': [6, 3, 31],
};
const insightMetrics = Object.fromEntries(
  METRIC_NAMES.map((name) => {
    const [current, previous, allTime] = metricValues[name] ?? [0, 0, 0];
    return [name, { current, previous, all_time: allTime }];
  }),
);
const insightSeries = {
  granularity: 'day',
  points: Array.from({ length: 30 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 1, 9 + index));
    const weekend = day.getUTCDay() === 0 || day.getUTCDay() === 6;
    return {
      start: day.toISOString().slice(0, 10),
      bookings_made: (weekend ? 6 : 2) + ((index * 7) % 5),
      cancelled: index % 3 === 0 ? 1 : 0,
      rescheduled: index % 4 === 0 ? 1 : 0,
      emails_sent: 6 + ((index * 5) % 9),
    };
  }),
};
const insightOrganizations = [
  {
    id: 'org-1',
    name: 'Thirumal Chess Academy',
    slug: 'thirumal-chess-academy',
    status: 'active',
    plan: 'Free',
    created_at: '2025-11-02T10:00:00Z',
    admins: 1,
    coaches: 9,
    clients: 142,
    bookings: 520,
    last_booking_at: '2026-03-10T07:12:00Z',
  },
  {
    id: 'org-2',
    name: 'Bright Minds Tutoring',
    slug: 'bright-minds',
    status: 'active',
    plan: 'Premium',
    created_at: '2026-01-15T10:00:00Z',
    admins: 2,
    coaches: 14,
    clients: 61,
    bookings: 79,
    last_booking_at: '2026-03-09T15:40:00Z',
  },
  {
    id: 'org-3',
    name: 'Raga Music School',
    slug: 'raga-music',
    status: 'pending',
    plan: 'Free',
    created_at: '2026-03-09T08:00:00Z',
    admins: 1,
    coaches: 0,
    clients: 0,
    bookings: 0,
    last_booking_at: null,
  },
].map((row, index) => ({
  ...row,
  period: Object.fromEntries(
    METRIC_NAMES.map((name) => [name, Math.round((metricValues[name]?.[0] ?? 0) * [0.7, 0.3, 0][index]!)]),
  ),
}));

const customFields = [
  {
    id: 'f-rating',
    key: 'fide_rating',
    label: 'FIDE rating',
    help_text: 'Leave empty if the player has no rating yet.',
    field_type: 'number',
    match_rule: 'range',
    options: [],
    min_value: 0,
    max_value: 3000,
    ask_coaches: true,
    ask_clients: true,
    coach_required: false,
    client_required: false,
    coach_editable: false,
    ask_on_signup: false,
    position: 1,
    archived: false,
    coaches_filled: 3,
    in_use: true,
  },
  {
    id: 'f-level',
    key: 'level',
    label: 'Level',
    help_text: null,
    field_type: 'choice',
    match_rule: 'includes',
    options: [
      { id: 'o1', label: 'Beginner', archived: false },
      { id: 'o2', label: 'Intermediate', archived: false },
      { id: 'o3', label: 'Advanced', archived: false },
    ],
    min_value: null,
    max_value: null,
    ask_coaches: true,
    ask_clients: true,
    coach_required: false,
    client_required: true,
    coach_editable: true,
    ask_on_signup: true,
    position: 2,
    archived: false,
    coaches_filled: 4,
    in_use: true,
  },
  {
    id: 'f-school',
    key: 'school',
    label: 'School name',
    help_text: null,
    field_type: 'text',
    match_rule: 'none',
    options: [],
    min_value: null,
    max_value: null,
    ask_coaches: false,
    ask_clients: true,
    coach_required: false,
    client_required: false,
    coach_editable: false,
    ask_on_signup: false,
    position: 3,
    archived: false,
    in_use: false,
  },
];

const coaches = [
  {
    id: 'c1',
    user_id: 'u1',
    display_name: 'Arjun Mehta',
    timezone: 'Asia/Kolkata',
    country_code: 'IN',
    meeting_url: 'https://meet.example.com/arjun',
    is_available_for_booking: true,
    email: 'arjun@example.com',
    is_active: true,
  },
  {
    id: 'c2',
    user_id: 'u2',
    display_name: 'Sofia Laurent',
    timezone: 'Europe/Paris',
    country_code: 'FR',
    meeting_url: null,
    is_available_for_booking: true,
    email: 'sofia@example.com',
    is_active: true,
  },
  {
    id: 'c3',
    user_id: 'u3',
    display_name: 'Daniel Okafor',
    timezone: 'America/New_York',
    country_code: 'US',
    meeting_url: null,
    is_available_for_booking: true,
    email: 'daniel@example.com',
    is_active: true,
  },
];

const appointment = (
  id: string,
  coach: (typeof coaches)[number],
  student: string,
  startsAt: string,
  status = 'confirmed',
  pending: string | null = null,
) => ({
  id,
  reference: `TCA-${id.toUpperCase().padEnd(6, 'X')}`,
  hold_expires_at: status === 'requested' ? '2026-03-11T08:00:00Z' : null,
  decline_reason: null,
  instructor_id: coach.id,
  student_id: `s-${id}`,
  starts_at: startsAt,
  ends_at: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
  status,
  meeting_provider: 'manual',
  meeting_url: coach.meeting_url,
  cancellation_reason: status === 'cancelled' ? 'Family asked for another week.' : null,
  reschedule_reason: null,
  instructor_timezone: coach.timezone,
  instructor_name: coach.display_name,
  student: {
    id: `s-${id}`,
    name: student,
    parent_name: 'Parent',
    email: `${student.split(' ')[0]!.toLowerCase()}@example.com`,
    phone: status === 'requested' ? '+13125550147' : null,
    whatsapp: true,
    country_code: 'US',
    timezone: 'America/Chicago',
  },
  pending_request: pending ? { id: `r-${id}`, request_type: pending } : null,
});

const appointments = [
  appointment('a1', coaches[0]!, 'Maya Chen', '2026-03-10T11:00:00Z'),
  appointment('a2', coaches[1]!, 'Leo Martins', '2026-03-10T15:00:00Z', 'confirmed', 'appointment_cancel'),
  appointment('a3', coaches[2]!, 'Ava Johnson', '2026-03-11T14:00:00Z'),
  appointment('a4', coaches[0]!, 'Noah Patel', '2026-03-09T10:00:00Z', 'completed'),
  appointment('a5', coaches[1]!, 'Emma Rossi', '2026-03-12T16:00:00Z', 'cancelled'),
  appointment('a6', coaches[0]!, 'Isla Thompson', '2026-03-12T13:30:00Z', 'requested'),
  appointment('a7', coaches[2]!, 'Kabir Singh', '2026-03-13T15:00:00Z', 'requested'),
];

const notifications = [
  {
    id: 'n1',
    kind: 'booking_requests',
    title: 'New demo request',
    body: 'Isla with Arjun Mehta · Thu 12 Mar, 19:00 IST. Confirm or decline.',
    link: '/requests?tab=bookings&ref=TCA-A6XXXX',
    created_at: '2026-03-10T09:12:00Z',
    read_at: null,
  },
  {
    id: 'n2',
    kind: 'change_requests',
    title: 'Approval needed',
    body: 'Sofia Laurent: Demo cancellation',
    link: '/requests?tab=changes',
    created_at: '2026-03-09T12:30:00Z',
    read_at: null,
  },
  {
    id: 'n3',
    kind: 'booking_updates',
    title: 'Demo class booked',
    body: 'Maya · Tue 10 Mar, 16:30 IST',
    link: '/appointments',
    created_at: '2026-03-08T15:00:00Z',
    read_at: '2026-03-08T16:00:00Z',
  },
];

const weekly = (start: string, end: string) =>
  Array.from({ length: 5 }, (_, day) => ({ day_of_week: day, start_local_time: start, end_local_time: end }));

const changeRequests = [
  {
    id: 'r1',
    request_type: 'weekly_availability',
    label: 'Weekly availability change',
    summary: 'New weekly hours.',
    status: 'pending',
    instructor_id: 'c1',
    instructor_name: 'Arjun Mehta',
    instructor_timezone: 'Asia/Kolkata',
    requested_by_email: 'arjun@example.com',
    appointment_id: null,
    exception_id: null,
    coach_note: 'New school term timetable.',
    proposed: { rules: weekly('10:00:00', '18:00:00') },
    before: { rules: weekly('09:00:00', '17:00:00') },
    review_note: null,
    reviewed_by_email: null,
    reviewed_at: null,
    created_at: '2026-03-09T08:00:00Z',
  },
  {
    id: 'r2',
    request_type: 'appointment_cancel',
    label: 'Demo cancellation',
    summary: 'Cancel the demo.',
    status: 'pending',
    instructor_id: 'c2',
    instructor_name: 'Sofia Laurent',
    instructor_timezone: 'Europe/Paris',
    requested_by_email: 'sofia@example.com',
    appointment_id: 'a2',
    exception_id: null,
    coach_note: 'Travelling to a tournament.',
    proposed: { reason: 'Travelling to a tournament.' },
    before: {
      starts_at: '2026-03-10T15:00:00Z',
      ends_at: '2026-03-10T16:00:00Z',
      student_name: 'Leo Martins',
      student_timezone: 'America/Chicago',
    },
    review_note: null,
    reviewed_by_email: null,
    reviewed_at: null,
    created_at: '2026-03-09T12:30:00Z',
  },
];

const overview = {
  day: '2026-03-10',
  timezone: 'UTC',
  start: '2026-03-10T00:00:00+00:00',
  end: '2026-03-11T00:00:00+00:00',
  coaches: [
    {
      ...coaches[0]!,
      free: [
        { start: '2026-03-10T03:30:00+00:00', end: '2026-03-10T11:00:00+00:00' },
        { start: '2026-03-10T12:00:00+00:00', end: '2026-03-10T12:30:00+00:00' },
      ],
      booked: [
        { id: 'a1', start: '2026-03-10T11:00:00+00:00', end: '2026-03-10T12:00:00+00:00', student_name: 'Maya Chen' },
      ],
      pending_requests: 1,
    },
    {
      ...coaches[1]!,
      free: [{ start: '2026-03-10T08:00:00+00:00', end: '2026-03-10T15:00:00+00:00' }],
      booked: [
        { id: 'a2', start: '2026-03-10T15:00:00+00:00', end: '2026-03-10T16:00:00+00:00', student_name: 'Leo Martins' },
      ],
      pending_requests: 1,
    },
    {
      ...coaches[2]!,
      free: [{ start: '2026-03-10T13:00:00+00:00', end: '2026-03-10T21:00:00+00:00' }],
      booked: [],
      pending_requests: 0,
    },
  ],
};

function respond(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/** Route every /api/v1 call to fixture data. Pass signedIn=false to see the sign-in page. */
export async function mockApi(
  page: Page,
  { signedIn = true, asOwner = false }: { signedIn?: boolean; asOwner?: boolean } = {},
) {
  await page.clock.setFixedTime(FROZEN_NOW);
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = route.request().method();
    if (path === '/auth/me')
      return signedIn ? respond(route, asOwner ? owner : admin) : respond(route, { detail: 'Not authenticated' }, 401);
    if (path === '/platform/insights')
      return respond(route, {
        period: { days: 30, start: '2026-02-09', end: '2026-03-10', timezone: 'Asia/Kolkata' },
        counting_since: '2025-11-02',
        organizations: { pending: 1, active: 2, suspended: 0, declined: 0 },
        people: { accounts: 31, admins: 4, coaches: 23, clients: 203 },
        bookings_now: { total: 599, waiting_for_approval: 3, upcoming: 27 },
        email: { today: 12, daily_limit: 500 },
        metrics: insightMetrics,
        series: insightSeries,
      });
    if (path === '/platform/insights/organizations') return respond(route, insightOrganizations);
    if (path === '/custom-fields') return respond(route, customFields);
    if (path === '/auth/me/security')
      return respond(route, {
        mfa_enabled: false,
        mfa_enabled_at: null,
        recovery_codes_remaining: 0,
        password_changed_at: null,
      });
    if (path === '/dashboard/summary')
      return respond(route, {
        total_instructors: 3,
        upcoming_appointments: 3,
        today_appointments: 2,
        cancelled_appointments: 1,
      });
    if (path === '/appointments' && method === 'GET') {
      const status = url.searchParams.get('status');
      return respond(route, status ? appointments.filter((item) => item.status === status) : appointments);
    }
    if (path === '/change-requests/pending-count')
      return respond(route, {
        pending: changeRequests.length,
        booking_requests: appointments.filter((item) => item.status === 'requested').length,
      });
    if (path === '/public/platform')
      return respond(route, {
        product_name: 'Meeting Scheduler',
        email_enabled: true,
        google_enabled: true,
        registration_open: true,
      });
    if (path === '/organization/getting-started')
      return respond(route, {
        staff_added: true,
        hours_set: true,
        words_chosen: true,
        fields_set_up: false,
        notifications_on: false,
        first_booking: true,
      });
    if (path === '/organization')
      return respond(route, {
        id: 'org-1',
        name: 'Thirumal Chess Academy',
        slug: 'thirumal-chess-academy',
        status: 'active',
        country_code: 'IN',
        timezone: 'Asia/Kolkata',
        contact_phone: '+919876543210',
        reference_prefix: 'TCA',
        booking_url: 'https://meetings.example/thirumal-chess-academy/book',
        plan: {
          id: 'p1',
          code: 'free',
          name: 'Free',
          price_minor: 0,
          currency: 'INR',
          billing_interval: 'month',
          max_admins: 1,
          max_coaches: 10,
          is_public: true,
          online_payment: false,
        },
        extra_admins: 0,
        extra_coaches: 2,
        usage: {
          admins: 1,
          coaches: 9,
          admin_limit: 1,
          coach_limit: 12,
          pending_admin_invites: 0,
          pending_coach_invites: 1,
          admins_left: 0,
          coaches_left: 2,
        },
        subscription_status: null,
        current_period_end: null,
        created_at: '2026-01-05T10:00:00Z',
      });
    if (path === '/organization/seat-requests')
      return respond(route, [
        {
          id: 'sr1',
          extra_admins: 0,
          extra_coaches: 2,
          note: 'Summer camp',
          status: 'approved',
          review_note: null,
          created_at: '2026-02-01T10:00:00Z',
          reviewed_at: '2026-02-02T10:00:00Z',
        },
      ]);
    if (path === '/organization/billing')
      return respond(route, {
        online_payment: true,
        plan: {
          id: 'p1',
          code: 'free',
          name: 'Free',
          price_minor: 0,
          currency: 'INR',
          billing_interval: 'month',
          max_admins: 1,
          max_coaches: 10,
          is_public: true,
          online_payment: false,
        },
        plans: [
          {
            id: 'p1',
            code: 'free',
            name: 'Free',
            price_minor: 0,
            currency: 'INR',
            billing_interval: 'month',
            max_admins: 1,
            max_coaches: 10,
            is_public: true,
            online_payment: false,
          },
          {
            id: 'p2',
            code: 'premium',
            name: 'Premium',
            price_minor: 49900,
            currency: 'INR',
            billing_interval: 'month',
            max_admins: 5,
            max_coaches: 50,
            is_public: true,
            online_payment: true,
          },
        ],
        subscription_status: null,
        current_period_end: null,
      });
    if (path === '/notifications/unread-count')
      return respond(route, { unread: notifications.filter((item) => !item.read_at).length });
    if (path === '/notifications') return respond(route, { items: notifications, next_before: null });
    if (path === '/notifications/push/config')
      return respond(route, { enabled: true, public_key: 'BKvisualtestkey', email_enabled: false });
    if (path === '/notifications/push/devices')
      return respond(route, [
        {
          id: 'd1',
          label: 'Chrome on Android',
          created_at: '2026-03-01T10:00:00Z',
          last_success_at: '2026-03-09T12:30:00Z',
          failing: false,
          endpoint_hint: 'abcdefghijklmnop',
        },
      ]);
    if (path === '/notifications/preferences')
      return respond(route, { booking_requests: true, change_requests: true, booking_updates: false });
    if (path === '/public/booking-settings')
      return respond(route, {
        demo_duration_minutes: 60,
        request_hold_hours: 24,
        academy_contact_phone: '+919876543210',
        email_enabled: false,
        push_public_key: null,
      });
    if (path === '/public/bookings/status')
      return respond(route, {
        reference: 'TCA-A6XXXX',
        status: 'requested',
        next_steps:
          'Your request has been sent. Thirumal Chess Academy will contact you by WhatsApp or phone to confirm it.',
        starts_at: '2026-03-12T13:30:00Z',
        ends_at: '2026-03-12T14:30:00Z',
        client_timezone: 'America/Chicago',
        client_first_name: 'Isla',
        coach_name: 'Arjun Mehta',
        hold_expires_at: '2026-03-11T08:00:00Z',
        reason: null,
        meeting_url: null,
        academy_contact_phone: '+919876543210',
        push_public_key: null,
        organization_name: 'Thirumal Chess Academy',
        terms: thirumalTerms,
      });
    if (path === '/change-requests')
      return respond(route, {
        items: url.searchParams.get('status') === 'pending' ? changeRequests : changeRequests,
        next_cursor: null,
      });
    if (path === '/instructors') return respond(route, coaches);
    if (/^\/instructors\/[^/]+\/availability$/.test(path)) {
      return respond(route, {
        timezone: 'Asia/Kolkata',
        country_code: 'IN',
        rules: weekly('09:00:00', '17:00:00').map((rule, index) => ({ id: `rule-${index}`, ...rule })),
        exceptions: [
          {
            id: 'e1',
            exception_date: '2026-03-20',
            start_local_time: null,
            end_local_time: null,
            exception_type: 'unavailable',
            reason: 'Holi festival',
          },
        ],
        pending_requests: [],
      });
    }
    if (path === '/availability/overview')
      return respond(route, { ...overview, timezone: url.searchParams.get('timezone') ?? 'UTC' });
    if (path === '/settings')
      return respond(route, {
        demo_duration_minutes: 60,
        slot_interval_minutes: 30,
        buffer_before_minutes: 0,
        buffer_after_minutes: 15,
        request_hold_hours: 24,
        academy_contact_phone: '+919876543210',
        whatsapp_confirm_template:
          'Hello {client}, your chess demo class with {coach} on {date} at {time} is confirmed. Booking reference: {reference}.',
        whatsapp_decline_template:
          "Hello {client}, sorry, we can't confirm your demo class on {date} at {time}. Would another time suit you?",
      });
    if (path === '/profile')
      return respond(route, {
        id: admin.id,
        email: admin.email,
        full_name: admin.full_name,
        role: 'admin',
        display_name: admin.full_name,
        timezone: 'UTC',
        country_code: null,
        meeting_url: null,
      });
    return respond(route, method === 'GET' ? [] : {});
  });
}
