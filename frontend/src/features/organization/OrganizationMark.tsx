import { Crown } from 'lucide-react';
import type { Branding } from './branding';

/** The organisation's logo on its public pages, or a neutral mark when it has none. */
export function OrganizationMark({
  branding,
  name,
}: {
  branding?: Branding | null | undefined;
  name?: string | undefined;
}) {
  if (branding?.logo_url) {
    return (
      <img
        src={branding.logo_url}
        alt={name ? `${name} logo` : 'Logo'}
        className="h-11 w-11 rounded-xl bg-surface object-contain ring-1 ring-neutral-200"
      />
    );
  }
  return (
    <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent text-on-accent">
      <Crown size={20} aria-hidden="true" />
    </span>
  );
}
