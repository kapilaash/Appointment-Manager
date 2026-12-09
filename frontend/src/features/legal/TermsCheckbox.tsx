// Plain links (not router links), so these also work on pages rendered outside the router.
const link = 'font-semibold text-accent-700 underline underline-offset-2';

/** "I accept the terms and privacy policy" for whoever registers an organisation. */
export function TermsCheckbox({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-start gap-2.5 text-sm leading-6 text-neutral-700">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 h-4 w-4 shrink-0 accent-accent-600"
      />
      <span>
        I accept the{' '}
        <a href="/terms" target="_blank" rel="noopener noreferrer" className={link}>
          terms of service
        </a>{' '}
        and the{' '}
        <a href="/privacy" target="_blank" rel="noopener noreferrer" className={link}>
          privacy policy
        </a>
        , and I’ll ask only for the information my organisation needs.
      </span>
    </label>
  );
}

/** Small links to the legal pages, for page footers. */
export function LegalLinks({ className = '' }: { className?: string }) {
  return (
    <nav aria-label="Legal" className={`flex justify-center gap-4 text-xs text-neutral-500 ${className}`}>
      <a href="/privacy" className="underline-offset-4 hover:text-neutral-800 hover:underline">
        Privacy
      </a>
      <a href="/terms" className="underline-offset-4 hover:text-neutral-800 hover:underline">
        Terms
      </a>
    </nav>
  );
}
