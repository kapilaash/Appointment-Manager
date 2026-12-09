import { Link, useParams } from 'react-router-dom';
import { BookingPage } from './BookingPage';
import { usePublicBookingSettingsQuery } from './api';
import { PRODUCT_NAME } from '../../lib/brand';
import { wordsFrom } from '../organization/terms';
import { brandStyle } from '../organization/branding';
import { OrganizationMark } from '../organization/OrganizationMark';
import { LegalLinks } from '../legal/TermsCheckbox';

/** An organisation's public booking page: /<web-name>/book (older /book-demo links open the first one). */
export function PublicBookingPage() {
  const { slug } = useParams();
  const settings = usePublicBookingSettingsQuery(slug);
  const organizationName = settings.data?.organization.name;
  const w = wordsFrom(settings.data?.organization.terms);

  if (settings.isError) {
    return (
      <main className="grid min-h-screen place-items-center bg-neutral-50 px-4">
        <section className="w-full max-w-md rounded-2xl border border-neutral-200 bg-surface p-6 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-heading">This booking page isn’t available</h1>
          <p className="mt-2 text-sm leading-6 text-neutral-600">
            Check the link with the organisation, or try again later.
          </p>
          <Link to="/" className="mt-5 inline-block text-sm font-semibold text-accent-700 underline underline-offset-2">
            {PRODUCT_NAME}
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main
      style={brandStyle(settings.data?.organization.branding?.brand_color)}
      className="min-h-screen bg-neutral-50 px-4 py-8 sm:px-6 sm:py-12"
    >
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex items-center gap-3">
          <OrganizationMark branding={settings.data?.organization.branding} name={organizationName} />
          <div>
            <p className="text-xs font-medium uppercase tracking-[.14em] text-neutral-500">{organizationName ?? ' '}</p>
            <h1 className="text-lg font-semibold text-heading">Book {w.aSession}</h1>
          </div>
        </header>
        <BookingPage publicMode organizationSlug={slug} />
        <p className="mx-auto mt-8 max-w-2xl text-center text-xs leading-5 text-neutral-500">
          Your name and contact details are used only to arrange this {w.session} and tell you about it. They are kept
          by {organizationName ?? 'the organisation'} and never shared or used for marketing. Booking by {PRODUCT_NAME}.
        </p>
        <LegalLinks className="mt-3" />
      </div>
    </main>
  );
}
