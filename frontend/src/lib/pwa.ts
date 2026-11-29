/** Installable-app and Web Push helpers shared by staff and client pages. */

declare const __APP_BUILD__: string;

export type PushSubscriptionBody = { endpoint: string; keys: { p256dh: string; auth: string } };

/** Chrome/Edge/Android fire this when the site can be installed; it lets us show our own button. */
export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

let deferredInstallPrompt: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

export function startPwa() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event as InstallPromptEvent;
    installListeners.forEach((listener) => listener());
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installListeners.forEach((listener) => listener());
  });
  if ('serviceWorker' in navigator && window.isSecureContext) {
    const build = typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'dev';
    // Register after the first paint so it never competes with loading the page.
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(build)}`).catch(() => undefined);
    });
  }
}

export function onInstallAvailabilityChange(listener: () => void) {
  installListeners.add(listener);
  return () => installListeners.delete(listener);
}

export function canPromptInstall() {
  return deferredInstallPrompt !== null;
}

export async function promptInstall(): Promise<boolean> {
  const event = deferredInstallPrompt;
  if (!event) return false;
  await event.prompt();
  const choice = await event.userChoice;
  deferredInstallPrompt = null;
  installListeners.forEach((listener) => listener());
  return choice.outcome === 'accepted';
}

export function isInstalled() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    // iOS Safari's own flag for apps opened from the Home Screen.
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIos() {
  const agent = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(agent) || (agent.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

export type PushSupport = 'supported' | 'needs-install' | 'unsupported';

/** iPhones only allow push for apps added to the Home Screen (iOS 16.4+). */
export function pushSupport(): PushSupport {
  if (typeof window === 'undefined' || !window.isSecureContext) return 'unsupported';
  const capable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (isIos() && !isInstalled()) return 'needs-install';
  return capable ? 'supported' : 'unsupported';
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

function keyBytes(base64Url: string) {
  const padded = `${base64Url}${'='.repeat((4 - (base64Url.length % 4)) % 4)}`.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function toBody(subscription: PushSubscription): PushSubscriptionBody {
  const json = subscription.toJSON();
  return {
    endpoint: subscription.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
  };
}

async function readyRegistration() {
  return navigator.serviceWorker.ready;
}

export async function currentPushSubscription(): Promise<PushSubscriptionBody | null> {
  if (pushSupport() !== 'supported' || notificationPermission() !== 'granted') return null;
  const registration = await readyRegistration();
  const subscription = await registration.pushManager.getSubscription();
  return subscription ? toBody(subscription) : null;
}

/** Ask permission (must follow a tap) and subscribe this device. Null if the person said no. */
export async function subscribeToPush(publicKey: string): Promise<PushSubscriptionBody | null> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return null;
  const registration = await readyRegistration();
  const existing = await registration.pushManager.getSubscription();
  if (existing) return toBody(existing);
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey),
  });
  return toBody(subscription);
}

export async function unsubscribeFromPush(): Promise<string | null> {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return null;
  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();
  return endpoint;
}

/** Calls back when the service worker reports a push or a rotated push address. */
export function onServiceWorkerMessage(listener: (type: string) => void) {
  if (!('serviceWorker' in navigator)) return () => undefined;
  const handler = (event: MessageEvent) => {
    const type = (event.data as { type?: unknown } | null)?.type;
    if (typeof type === 'string') listener(type);
  };
  navigator.serviceWorker.addEventListener('message', handler);
  return () => navigator.serviceWorker.removeEventListener('message', handler);
}
