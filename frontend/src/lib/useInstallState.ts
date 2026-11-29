import { useSyncExternalStore } from 'react';
import { canPromptInstall, isInstalled, isIos, onInstallAvailabilityChange } from './pwa';

export type InstallState = {
  installed: boolean;
  /** Chrome, Edge and Android can show the browser's own install prompt. */
  canPrompt: boolean;
  /** iPhone/iPad: installing is a manual "Add to Home Screen" step. */
  ios: boolean;
};

function snapshot() {
  return `${isInstalled()}|${canPromptInstall()}|${isIos()}`;
}

export function useInstallState(): InstallState {
  const value = useSyncExternalStore(
    (listener) => onInstallAvailabilityChange(listener),
    snapshot,
    () => 'false|false|false',
  );
  const [installed, canPrompt, ios] = value.split('|').map((part) => part === 'true');
  return { installed: Boolean(installed), canPrompt: Boolean(canPrompt), ios: Boolean(ios) };
}
