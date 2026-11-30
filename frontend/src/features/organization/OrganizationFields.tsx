import { useDeferredValue, useState, type Dispatch, type SetStateAction } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { TimeZoneSelect } from '../../components/ui/TimeZoneSelect';
import { useSlugCheckQuery } from '../auth/api';
import { slugFrom, type OrganizationDraft } from './organizationDraft';

const inputClass =
  'mt-2 block w-full rounded-lg border border-neutral-300 bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-100';

export function OrganizationFields({
  value,
  onChange,
  onAvailability,
}: {
  value: OrganizationDraft;
  // Updates use the latest draft: the country picker changes two fields in one go.
  onChange: Dispatch<SetStateAction<OrganizationDraft>>;
  onAvailability: (available: boolean | undefined) => void;
}) {
  const slug = useDeferredValue(value.slug);
  const check = useSlugCheckQuery({ slug }, { skip: slug.length < 3 });
  const result = check.currentData;
  const [reported, setReported] = useState<boolean | undefined>(undefined);
  const available = slug.length >= 3 && result?.slug === slug ? result.available : undefined;
  if (available !== reported) {
    setReported(available);
    onAvailability(available);
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block text-sm font-medium text-neutral-700 sm:col-span-2">
        Organisation name
        <input
          className={inputClass}
          value={value.name}
          maxLength={120}
          autoComplete="organization"
          onChange={(event) => {
            const name = event.target.value;
            onChange((prev) => ({ ...prev, name, slug: prev.slugEdited ? prev.slug : slugFrom(name) }));
          }}
          placeholder="e.g. Thirumal Chess Academy"
        />
      </label>
      <div className="sm:col-span-2">
        <label className="block text-sm font-medium text-neutral-700" htmlFor="organization-slug">
          Web name for your booking page
        </label>
        <div className="mt-2 flex items-stretch overflow-hidden rounded-lg border border-neutral-300 focus-within:border-accent-500 focus-within:ring-2 focus-within:ring-accent-100">
          <span className="hidden items-center bg-neutral-50 px-3 text-sm text-neutral-500 sm:flex">
            {window.location.host}/
          </span>
          <input
            id="organization-slug"
            className="min-w-0 flex-1 bg-surface px-3 py-2.5 text-sm outline-none"
            value={value.slug}
            maxLength={40}
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby="organization-slug-status"
            onChange={(event) =>
              onChange({
                ...value,
                slugEdited: true,
                slug: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''),
              })
            }
          />
          <span className="flex items-center bg-neutral-50 px-3 text-sm text-neutral-500">/book</span>
        </div>
        <p id="organization-slug-status" role="status" className="mt-1 flex items-center gap-1.5 text-xs">
          {slug.length < 3 ? (
            <span className="text-neutral-500">Letters, numbers and hyphens; at least 3 characters.</span>
          ) : check.isFetching || result?.slug !== slug ? (
            <>
              <Loader2 size={13} className="animate-spin text-neutral-500" aria-hidden="true" />
              <span className="text-neutral-500">Checking…</span>
            </>
          ) : result.available ? (
            <>
              <Check size={13} className="text-success-700" aria-hidden="true" />
              <span className="text-success-700">Available</span>
            </>
          ) : (
            <>
              <X size={13} className="text-danger-700" aria-hidden="true" />
              <span className="text-danger-700">
                {result.problem}{' '}
                {result.suggestion !== slug && result.suggestion && (
                  <button
                    type="button"
                    className="font-semibold underline underline-offset-2"
                    onClick={() => onChange((prev) => ({ ...prev, slugEdited: true, slug: result.suggestion }))}
                  >
                    Use {result.suggestion}
                  </button>
                )}
              </span>
            </>
          )}
        </p>
      </div>
      <div className="sm:col-span-2">
        <TimeZoneSelect
          required
          countryCode={value.country_code}
          timezone={value.timezone}
          onCountryCodeChange={(country_code) => onChange((prev) => ({ ...prev, country_code, timezone: '' }))}
          onTimezoneChange={(timezone) => onChange((prev) => ({ ...prev, timezone }))}
          countryLabel="Country"
          timezoneLabel="Time zone"
        />
      </div>
      <label className="block text-sm font-medium text-neutral-700 sm:col-span-2">
        Contact number for clients (optional)
        <input
          className={inputClass}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={value.contact_phone ?? ''}
          onChange={(event) => onChange((prev) => ({ ...prev, contact_phone: event.target.value }))}
          placeholder="+91 98765 43210"
        />
        <span className="mt-1 block text-xs font-normal text-neutral-500">
          Shown to clients so they can WhatsApp or call you.
        </span>
      </label>
    </div>
  );
}
