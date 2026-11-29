import { useState } from 'react';
import { Dialog } from '../../components/ui/Dialog';
import { promptInstall } from '../../lib/pwa';
import { useInstallState } from '../../lib/useInstallState';
import { IosSteps } from './IosSteps';

/** Starts installation: the browser's own prompt where available, otherwise the iPhone steps. */
export function useInstallAction() {
  const state = useInstallState();
  const [showSteps, setShowSteps] = useState(false);
  const available = !state.installed && (state.canPrompt || state.ios);
  async function install() {
    if (state.canPrompt) await promptInstall();
    else setShowSteps(true);
  }
  const stepsDialog = (
    <Dialog
      open={showSteps}
      title="Add the app to your Home Screen"
      description="It opens like a normal app and can show notifications."
      confirmLabel="Done"
      cancelLabel="Close"
      onClose={() => setShowSteps(false)}
      onConfirm={() => setShowSteps(false)}
    >
      <IosSteps />
    </Dialog>
  );
  return { available, install, stepsDialog };
}
