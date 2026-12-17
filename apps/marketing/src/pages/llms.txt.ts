import type { APIRoute } from 'astro';
import { buildLlmsTxt } from '../seo';

// Generated at build time so every URL matches the deploy host (Astro.site,
// driven by SITE) and pricing stays single-sourced from src/data/home.ts.
// Preview builds (PUBLIC_NOINDEX) advertise noindex and point to pumpos.app
// so preview deployments never compete with production in AI indexes.
export const GET: APIRoute = ({ site }) => {
  const noindex = import.meta.env.PUBLIC_NOINDEX === 'true';
  const body = buildLlmsTxt({ site, noindex });
  const headers: Record<string, string> = {
    'Content-Type': 'text/plain; charset=utf-8',
  };
  if (noindex) {
    headers['X-Robots-Tag'] = 'noindex, nofollow';
  }
  return new Response(body, { status: 200, headers });
};
