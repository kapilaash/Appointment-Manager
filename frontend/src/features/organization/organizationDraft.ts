import { getCountryCode } from '@vvo/tzdb';
import { normalisedPhone } from '../../lib/phone';
import type { OrganizationDetailsInput } from '../auth/api';

const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function slugFrom(name: string) {
  return name
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export type OrganizationDraft = OrganizationDetailsInput & { slugEdited: boolean };

export function emptyOrganization(): OrganizationDraft {
  return {
    name: '',
    slug: '',
    slugEdited: false,
    country_code: getCountryCode(browserZone) ?? '',
    timezone: browserZone,
    contact_phone: '',
  };
}

/** Problems that block submitting; the web-name check runs live as people type. */
export function organizationProblem(draft: OrganizationDraft, slugAvailable: boolean | undefined) {
  if (draft.name.trim().length < 2) return 'Enter your organisation’s name.';
  if (!slugAvailable) return 'Choose an available web name.';
  if (!draft.country_code || !draft.timezone) return 'Choose your country and time zone.';
  if (draft.contact_phone?.trim() && !normalisedPhone(draft.contact_phone, draft.country_code))
    return 'Check the contact number, including the country code.';
  return null;
}

export function toOrganizationInput(draft: OrganizationDraft): OrganizationDetailsInput {
  const phone = draft.contact_phone?.trim();
  return {
    name: draft.name.trim(),
    slug: draft.slug,
    country_code: draft.country_code,
    timezone: draft.timezone,
    ...(phone ? { contact_phone: normalisedPhone(phone, draft.country_code) ?? phone } : {}),
  };
}
