import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Bell, CheckCheck, Settings2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { cn } from '../../lib/cn';
import { onServiceWorkerMessage } from '../../lib/pwa';
import { useNow } from '../../lib/useNow';
import {
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  useNotificationsQuery,
  useUnreadNotificationCountQuery,
  type NotificationItem,
} from './api';

function ago(value: string, now: number) {
  const minutes = Math.max(0, Math.round((now - new Date(value).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(value).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/** The in-app record of every alert; push notifications are just a nudge to look here. */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const unread = useUnreadNotificationCountQuery(undefined, {
    pollingInterval: 60_000,
    skipPollingIfUnfocused: true,
    refetchOnFocus: true,
  });
  const list = useNotificationsQuery(undefined, { skip: !open });
  const [markRead] = useMarkNotificationReadMutation();
  const [markAll, markAllResult] = useMarkAllNotificationsReadMutation();
  const navigate = useNavigate();
  const now = useNow();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const count = unread.data?.unread ?? 0;
  const { refetch: refetchUnread } = unread;

  // A push arrived while the app is open: refresh the badge straight away.
  useEffect(() => onServiceWorkerMessage((type) => type === 'push-received' && void refetchUnread()), [refetchUnread]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  }

  function openItem(item: NotificationItem) {
    if (!item.read_at) void markRead(item.id);
    setOpen(false);
    if (item.link) navigate(item.link);
  }

  const items = list.data?.items ?? [];
  return (
    <div ref={containerRef} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
        aria-expanded={open}
        aria-controls="notification-panel"
        className="relative grid h-11 w-11 place-items-center rounded-full text-neutral-600 transition hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
      >
        <Bell size={20} aria-hidden="true" />
        {count > 0 && (
          <span
            aria-hidden="true"
            className="absolute right-1.5 top-1.5 min-w-[1.15rem] rounded-full bg-danger px-1 text-center text-[11px] font-semibold leading-[1.15rem] text-white ring-2 ring-surface"
          >
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
      {open && (
        <section
          id="notification-panel"
          aria-label="Notifications"
          className="ui-enter fixed inset-x-3 top-[4.5rem] z-30 max-h-[min(32rem,calc(100dvh-6rem))] overflow-hidden rounded-xl border border-neutral-200 bg-surface shadow-lifted sm:absolute sm:inset-x-auto sm:right-0 sm:top-[3.25rem] sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-neutral-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-heading">Notifications</h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={count === 0 || markAllResult.isLoading}
                onClick={() => void markAll()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-accent-700 hover:bg-accent-50 disabled:text-neutral-400 disabled:hover:bg-transparent"
              >
                <CheckCheck size={14} aria-hidden="true" />
                Mark all read
              </button>
              <Link
                to="/profile#notifications"
                onClick={() => setOpen(false)}
                aria-label="Notification settings"
                className="grid h-9 w-9 place-items-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800"
              >
                <Settings2 size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>
          <div className="max-h-[26rem] overflow-y-auto">
            {list.isLoading ? (
              <div className="space-y-2 p-4">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-12 animate-pulse rounded-lg bg-neutral-100" />
                ))}
              </div>
            ) : items.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-neutral-500">
                You’re all caught up. New requests and changes will appear here.
              </p>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => openItem(item)}
                      className={cn(
                        'flex w-full gap-3 px-4 py-3 text-left transition hover:bg-neutral-50 focus-visible:bg-neutral-50 focus-visible:outline-none',
                        !item.read_at && 'bg-accent-50/50',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                          item.read_at ? 'bg-transparent' : 'bg-accent',
                        )}
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-neutral-900">
                          {item.title}
                          {!item.read_at && <span className="sr-only"> (unread)</span>}
                        </span>
                        <span className="mt-0.5 block text-sm text-neutral-600">{item.body}</span>
                        <span className="mt-1 block text-xs text-neutral-500">{ago(item.created_at, now)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
