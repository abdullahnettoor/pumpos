import type { APIContext } from 'astro';
import { describe, expect, it } from 'vite-plus/test';
import {
  CONTACT_EMAIL,
  LINKEDIN_URL,
  STARTING_PRICE,
  WHATSAPP_DISPLAY,
  WHATSAPP_NUMBER,
  WHATSAPP_URL,
} from './config';
import { plans, SCALE_DISCOUNT_LINE } from './data/home';
import { GET as getLlmsTxt } from './pages/llms.txt';
import {
  buildFaqLd,
  buildLlmsTxt,
  buildOrganizationLd,
  buildSoftwareApplicationLd,
  buildWebSiteLd,
} from './seo';

const PROD_SITE = new URL('https://pumpos.app');
const formatInr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

describe('JSON-LD structured data', () => {
  it('builds Organization JSON-LD with India targeting, contact point, and sameAs', () => {
    const org = JSON.parse(JSON.stringify(buildOrganizationLd(PROD_SITE)));
    expect(org['@context']).toBe('https://schema.org');
    expect(org['@type']).toBe('Organization');
    expect(org.name).toBe('PumpOS');
    expect(org.url).toBe('https://pumpos.app/');
    expect(org.logo).toBe('https://pumpos.app/brand/pumpos-mark.svg');
    expect(org.areaServed).toBe('IN');
    expect(org.email).toBe(CONTACT_EMAIL);
    expect(org.sameAs).toContain(LINKEDIN_URL);
    expect(org.contactPoint).toEqual([
      {
        '@type': 'ContactPoint',
        contactType: 'sales',
        telephone: WHATSAPP_NUMBER,
        email: CONTACT_EMAIL,
        url: `https://pumpos.app${WHATSAPP_URL}`,
        areaServed: 'IN',
        availableLanguage: ['en', 'en-IN'],
      },
    ]);
  });

  it('builds WebSite JSON-LD with canonical URL, en-IN language, and organization publisher', () => {
    const org = buildOrganizationLd(PROD_SITE);
    const site = JSON.parse(JSON.stringify(buildWebSiteLd(PROD_SITE)));
    expect(site['@context']).toBe('https://schema.org');
    expect(site['@type']).toBe('WebSite');
    expect(site.name).toBe('PumpOS');
    expect(site.url).toBe('https://pumpos.app/');
    expect(site.inLanguage).toBe('en-IN');
    expect(site.publisher).toEqual({ '@id': org['@id'] });
  });

  it('builds enriched SoftwareApplication JSON-LD with INR offers matching pricing data', () => {
    const app = JSON.parse(JSON.stringify(buildSoftwareApplicationLd(PROD_SITE)));
    expect(app['@context']).toBe('https://schema.org');
    expect(app['@type']).toBe('SoftwareApplication');
    expect(app.name).toBe('PumpOS');
    expect(app.url).toBe('https://pumpos.app/');
    expect(app.inLanguage).toBe('en-IN');
    expect(app.operatingSystem).toBe('Windows, macOS, Web, Android');
    expect(app.applicationCategory).toBe('BusinessApplication');
    expect(app.offers).toHaveLength(plans.length);
    for (const plan of plans) {
      expect(app.offers).toContainEqual({
        '@type': 'Offer',
        name: plan.name,
        price: plan.price.monthly,
        priceCurrency: 'INR',
        description: 'Per station per month, excluding GST',
      });
    }
  });

  it('builds FAQPage JSON-LD with Question/Answer entities', () => {
    const faq = JSON.parse(JSON.stringify(buildFaqLd()));
    expect(faq['@type']).toBe('FAQPage');
    expect(faq.mainEntity.length).toBeGreaterThan(0);
    expect(faq.mainEntity[0]['@type']).toBe('Question');
  });
});

describe('/llms.txt output', () => {
  it('renders an llms.txt markdown document with canonical URLs, sections, pricing, and contact', () => {
    const body = buildLlmsTxt({ site: PROD_SITE });

    expect(body.startsWith('# PumpOS\n\n> ')).toBe(true);
    for (const heading of [
      '## Core Capabilities',
      '## Key Pages',
      '## Documentation & Guides',
      '## Pricing in INR',
      '## Official Contact',
    ]) {
      expect(body).toContain(heading);
    }

    for (const path of [
      '/',
      '/product',
      '/pricing',
      '/demo',
      '/download',
      '/docs',
      '/docs/getting-started',
      '/docs/running-shifts',
      '/blog',
      '/blog/day-closing-and-dsr-guide',
      '/features/shifts-and-drawers',
      '/features/stock-and-dips',
      '/features/credit-and-khata',
      '/features/reports-and-dsr',
    ]) {
      expect(body).toContain(`https://pumpos.app${path}`);
    }

    expect(body).not.toContain('pumpos.abdullahnettoor.com');

    for (const plan of plans) {
      expect(body).toContain(`**${plan.name}**`);
      expect(body).toContain(formatInr(plan.price.monthly));
      expect(body).toContain(formatInr(plan.price.yearly));
    }
    expect(body).toContain(STARTING_PRICE);
    expect(body).toContain(SCALE_DISCOUNT_LINE);
    expect(body).toContain(CONTACT_EMAIL);
    expect(body).toContain(WHATSAPP_DISPLAY);
    expect(body).toContain(LINKEDIN_URL);
  });

  it('suppresses preview URLs when noindex is enabled', () => {
    const previewBody = buildLlmsTxt({
      site: new URL('https://pr-819.pumpos.abdullahnettoor.com'),
      noindex: true,
    });
    expect(previewBody).not.toContain('pr-819.pumpos.abdullahnettoor.com');
    expect(previewBody).toContain('https://pumpos.app/llms.txt');
  });

  it('serves 200 UTF-8 text/plain from the /llms.txt route', async () => {
    const response = await getLlmsTxt({ site: PROD_SITE } as APIContext);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    const text = await response.text();
    expect(text.startsWith('# PumpOS\n')).toBe(true);
    expect(text).toContain('https://pumpos.app/pricing');
    for (const plan of plans) {
      expect(text).toContain(formatInr(plan.price.monthly));
    }
  });
});
