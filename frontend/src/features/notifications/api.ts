import { api } from '../../app/store/api';
import type { PushSubscriptionBody } from '../../lib/pwa';

export type NotificationItem = {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  created_at: string;
  read_at: string | null;
};
export type PushDevice = {
  id: string;
  label: string;
  created_at: string;
  last_success_at: string | null;
  failing: boolean;
  /** Last characters of the push address, to recognise "this device". */
  endpoint_hint: string;
};
export type NotificationPreferences = {
  booking_requests: boolean;
  change_requests: boolean;
  booking_updates: boolean;
};

export const notificationsApi = api.injectEndpoints({
  endpoints: (build) => ({
    notifications: build.query<{ items: NotificationItem[]; next_before: string | null }, void>({
      query: () => '/notifications',
      providesTags: ['Notifications'],
    }),
    unreadNotificationCount: build.query<{ unread: number }, void>({
      query: () => '/notifications/unread-count',
      providesTags: ['Notifications'],
    }),
    markNotificationRead: build.mutation<void, string>({
      query: (id) => ({ url: `/notifications/${id}/read`, method: 'POST' }),
      invalidatesTags: ['Notifications'],
    }),
    markAllNotificationsRead: build.mutation<void, void>({
      query: () => ({ url: '/notifications/read-all', method: 'POST' }),
      invalidatesTags: ['Notifications'],
    }),
    pushConfig: build.query<{ enabled: boolean; public_key: string | null; email_enabled: boolean }, void>({
      query: () => '/notifications/push/config',
    }),
    pushDevices: build.query<PushDevice[], void>({
      query: () => '/notifications/push/devices',
      providesTags: ['PushDevices'],
    }),
    addPushDevice: build.mutation<PushDevice, PushSubscriptionBody>({
      query: (body) => ({ url: '/notifications/push/devices', method: 'POST', body }),
      invalidatesTags: ['PushDevices'],
    }),
    removePushDevice: build.mutation<void, string>({
      query: (id) => ({ url: `/notifications/push/devices/${id}`, method: 'DELETE' }),
      invalidatesTags: ['PushDevices'],
    }),
    sendTestPush: build.mutation<{ devices: number; delivered: number }, void>({
      query: () => ({ url: '/notifications/push/test', method: 'POST' }),
      invalidatesTags: ['PushDevices'],
    }),
    notificationPreferences: build.query<NotificationPreferences, void>({
      query: () => '/notifications/preferences',
    }),
    saveNotificationPreferences: build.mutation<NotificationPreferences, NotificationPreferences>({
      query: (body) => ({ url: '/notifications/preferences', method: 'PUT', body }),
      async onQueryStarted(body, { dispatch, queryFulfilled }) {
        const patch = dispatch(notificationsApi.util.updateQueryData('notificationPreferences', undefined, () => body));
        try {
          await queryFulfilled;
        } catch {
          patch.undo();
        }
      },
    }),
  }),
});

export const {
  useNotificationsQuery,
  useUnreadNotificationCountQuery,
  useMarkNotificationReadMutation,
  useMarkAllNotificationsReadMutation,
  usePushConfigQuery,
  usePushDevicesQuery,
  useAddPushDeviceMutation,
  useRemovePushDeviceMutation,
  useSendTestPushMutation,
  useNotificationPreferencesQuery,
  useSaveNotificationPreferencesMutation,
} = notificationsApi;
