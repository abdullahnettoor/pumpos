import {
  CONTACT_EMAIL,
  LINKEDIN_URL,
  STARTING_PRICE,
  WHATSAPP_DISPLAY,
  WHATSAPP_NUMBER,
  WHATSAPP_URL,
} from './config';
import { faqs, plans, SCALE_DISCOUNT_LINE } from './data/home';

export const DEFAULT_SITE = 'https://pumpos.abdullahnettoor.com';
export const SITE_NAME = 'PumpOS';
export const SITE_DESCRIPTION =
  'Fuel station management software for Indian petrol pump owners: nozzle readings, attendant drawer handovers, tank dips, credit/khata, office books, and immutable DSR.';

const formatInr = (amount: number): string => `₹${amount.toLocaleString('en-IN')}`;

/** Normalize the configured Astro site URL to an origin without trailing slash. */
export function resolveSiteOrigin(site?: URL | string): string {
  const raw = site ?? DEFAULT_SITE;
  const parsed = typeof raw === 'string' ? new URL(raw) : raw;
  return parsed.toString().replace(/\/$/, '');
}

export function buildOrganizationLd(site?: URL | string) {
  const origin = resolveSiteOrigin(site);
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${origin}/#organization`,
    name: SITE_NAME,
    url: `${origin}/`,
    logo: `${origin}/brand/pumpos-mark.svg`,
    description: SITE_DESCRIPTION,
    areaServed: 'IN',
    email: CONTACT_EMAIL,
    sameAs: [LINKEDIN_URL],
    contactPoint: [
      {
        '@type': 'ContactPoint',
        contactType: 'sales',
        telephone: WHATSAPP_NUMBER,
        email: CONTACT_EMAIL,
        url: `${origin}${WHATSAPP_URL}`,
        areaServed: 'IN',
        availableLanguage: ['en', 'en-IN'],
      },
    ],
  };
}

export function buildWebSiteLd(site?: URL | string) {
  const origin = resolveSiteOrigin(site);
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${origin}/#website`,
    name: SITE_NAME,
    alternateName: 'PumpOS Fuel Station Management',
    url: `${origin}/`,
    inLanguage: 'en-IN',
    publisher: {
      '@id': `${origin}/#organization`,
    },
  };
}

export function buildSoftwareApplicationLd(site?: URL | string) {
  const origin = resolveSiteOrigin(site);
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: SITE_NAME,
    url: `${origin}/`,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Windows, macOS, Web, Android',
    inLanguage: 'en-IN',
    description:
      'Fuel station management for Indian pump owners: nozzle readings, attendant drawers, stock, credit and the day report.',
    publisher: {
      '@id': `${origin}/#organization`,
    },
    offers: plans
      .filter((p) => p.price.monthly !== null)
      .map((p) => ({
        '@type': 'Offer',
        name: p.name,
        price: p.price.monthly,
        priceCurrency: 'INR',
        description: 'Per station per month, excluding GST',
      })),
  };
}

export function buildFaqLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(([q, a]) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  };
}

export interface LlmsTxtOptions {
  site?: URL | string;
  noindex?: boolean;
}

export function buildLlmsTxt({ site, noindex = false }: LlmsTxtOptions = {}): string {
  if (noindex) {
    return [
      '# PumpOS (Preview)',
      '',
      '> Non-indexed preview deployment. For the official PumpOS index, see https://pumpos.app/llms.txt.',
      '',
    ].join('\n');
  }

  const origin = resolveSiteOrigin(site);
  const pricingLines = plans.map(
    (p) =>
      `- **${p.name}**: ${formatInr(p.price.monthly)}/station/month or ${formatInr(p.price.yearly)}/station/year (excluding GST)${p.popular ? ' — Most popular' : ''}`,
  );

  return [
    `# ${SITE_NAME}`,
    '',
    `> ${SITE_DESCRIPTION} Works for any Indian OMC dealership (IOCL, BPCL, HPCL, Nayara Energy, Jio-bp, Shell).`,
    '',
    '## Core Capabilities',
    '',
    '- **Shifts & Nozzle Readings**: Open and close shifts per business day; fuel sales derive directly from opening-to-closing nozzle readings with opening readings carried forward automatically.',
    '- **Attendant Drawer Handovers**: Assign each attendant a dispensing unit (DU) and opening float; reconcile cash sales, card/UPI, and cash drops per drawer at handover so shortages show immediately.',
    '- **Tank Stock, Decantation & Dips**: Track underground tank stock from decantation and nozzle sales, compare physical dip readings against expected book stock, and record variance with reasons.',
    '- **Credit Customers & Khata**: Record credit sales and collections by entry date, monitor customer credit limits, and inspect customer statements without mixing collections into drawer cash.',
    '- **Office Books & Immutable DSR**: Separate forecourt shift operations from office ledger entries (collections, supplier payments, expenses), and close each business day into a saved Daily Sales Report (DSR) that is never recalculated.',
    '',
    '## Key Pages',
    '',
    `- [Home](${origin}/): Overview of PumpOS for Indian fuel station owners`,
    `- [Product](${origin}/product): Walkthrough of shifts, drawers, stock, credit, and day closing`,
    `- [Pricing](${origin}/pricing): Plans, login limits, and billing FAQ in INR`,
    `- [Request a Demo](${origin}/demo): Guided pilot setup for fuel stations`,
    `- [Download Desktop App](${origin}/download): PumpOS for Windows and macOS (plus web and Android phone access)`,
    `- [Shifts and Drawers](${origin}/features/shifts-and-drawers): Nozzle readings and per-attendant drawer handover`,
    `- [Stock and Dips](${origin}/features/stock-and-dips): Tank stock, tanker decantation, and dip variance`,
    `- [Credit and Khata](${origin}/features/credit-and-khata): Fleet credit accounts, collections, and statements`,
    `- [Reports and DSR](${origin}/features/reports-and-dsr): Immutable shift summaries, DSR, and office books`,
    '',
    '## Documentation & Guides',
    '',
    `- [Documentation Home](${origin}/docs): Setup and daily operations guides`,
    `- [Getting Started](${origin}/docs/getting-started): Set up your first station, tanks, nozzles, and business day`,
    `- [Running Shifts](${origin}/docs/running-shifts): Open, operate, and close shifts with drawer reconciliation`,
    `- [Journal / Blog](${origin}/blog): Product notes and operational guides for Indian pump owners`,
    `- [Day Closing and DSR Guide](${origin}/blog/day-closing-and-dsr-guide): End-of-day reconciliation for any OMC dealership`,
    `- [Introducing PumpOS](${origin}/blog/introducing-pumpos): Why PumpOS was built for station owners`,
    `- [What Petrol Pump Owners Say Keeps Them Up](${origin}/blog/what-petrol-pump-owners-say-keeps-them-up): Thin margins, staff accounting, and daily reconciliation checks`,
    '',
    '## Pricing in INR',
    '',
    STARTING_PRICE,
    '',
    ...pricingLines,
    '',
    `- Yearly billing includes 2 months free.`,
    `- Logins: 3 on Core, 10 on Pro, unlimited on Pro+. Attendants without a login are unlimited on every plan.`,
    `- ${SCALE_DISCOUNT_LINE}`,
    '',
    '## Official Contact',
    '',
    `- Website: ${origin}/`,
    `- WhatsApp: ${WHATSAPP_DISPLAY} (${origin}${WHATSAPP_URL})`,
    `- Email: ${CONTACT_EMAIL}`,
    `- LinkedIn: ${LINKEDIN_URL}`,
    '',
  ].join('\n');
}
