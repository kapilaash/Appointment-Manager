import { Share, SquarePlus } from 'lucide-react';

/** How to add the web app to an iPhone or iPad Home Screen. */
export function IosSteps() {
  return (
    <ol className="space-y-3 text-sm leading-6 text-neutral-700">
      <li className="flex gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-50 text-xs font-semibold text-accent-700">
          1
        </span>
        <span>
          Open this page in <strong>Safari</strong> and tap <Share size={15} className="inline" aria-label="Share" />{' '}
          <strong>Share</strong>.
        </span>
      </li>
      <li className="flex gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-50 text-xs font-semibold text-accent-700">
          2
        </span>
        <span>
          Choose <SquarePlus size={15} className="inline" aria-hidden="true" /> <strong>Add to Home Screen</strong>,
          then <strong>Add</strong>.
        </span>
      </li>
      <li className="flex gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-50 text-xs font-semibold text-accent-700">
          3
        </span>
        <span>
          Open the academy from the new icon, then turn on notifications in <strong>My profile</strong>.
        </span>
      </li>
    </ol>
  );
}
