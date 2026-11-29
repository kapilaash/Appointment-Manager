import { useEffect } from 'react';
import { currentPushSubscription, onServiceWorkerMessage } from '../../lib/pwa';
import { useAddPushDeviceMutation, usePushConfigQuery } from './api';

/**
 * Re-registers this device's push address with the server when the app opens, and after the
 * browser rotates it. Registration is an idempotent upsert, so this is cheap and safe.
 */
export function usePushDeviceSync(signedIn: boolean) {
  const config = usePushConfigQuery(undefined, { skip: !signedIn });
  const [addDevice] = useAddPushDeviceMutation();
  const enabled = signedIn && Boolean(config.data?.enabled);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    async function sync() {
      const subscription = await currentPushSubscription().catch(() => null);
      if (active && subscription) await addDevice(subscription).catch(() => undefined);
    }
    void sync();
    const stop = onServiceWorkerMessage((type) => {
      if (type === 'push-subscription-changed') void sync();
    });
    return () => {
      active = false;
      stop();
    };
  }, [enabled, addDevice]);
}
