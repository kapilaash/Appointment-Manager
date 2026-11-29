import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useInstallAction } from './useInstallAction';

const DISMISSED_KEY = 'chess-academy.install-card-dismissed';

/** A dismissible dashboard card suggesting the installed app. Hidden once installed. */
export function InstallAppCard() {
  const { available, install, stepsDialog } = useInstallAction();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  if (!available || dismissed) return stepsDialog;

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Storage disabled: it simply shows again next time.
    }
  }

  return (
    <>
      <Card className="ui-enter flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-accent-50 text-accent-700">
          <Download size={20} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-heading">Install the academy app</h3>
          <p className="mt-0.5 text-sm text-neutral-600">
            Open it from your phone or computer like any app, and get a notification when a client books.
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => void install()}>Install app</Button>
          <Button variant="ghost" aria-label="Dismiss install suggestion" onClick={dismiss}>
            <X size={16} aria-hidden="true" />
          </Button>
        </div>
      </Card>
      {stepsDialog}
    </>
  );
}
