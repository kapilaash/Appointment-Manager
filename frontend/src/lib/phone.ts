import { isValidPhoneNumber, parsePhoneNumberWithError, type CountryCode } from 'libphonenumber-js/min';

/** International form (+919876543210) or null if the number isn't valid for the country. */
export function normalisedPhone(raw: string, country: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const parsed = parsePhoneNumberWithError(value, (country || undefined) as CountryCode | undefined);
    return isValidPhoneNumber(parsed.number) ? parsed.number : null;
  } catch {
    return null;
  }
}
