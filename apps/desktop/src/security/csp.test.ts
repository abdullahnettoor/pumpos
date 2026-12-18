import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vite-plus/test';

interface TauriConfig {
  app: {
    security: {
      csp: Record<string, string | string[]>;
    };
  };
}

function readCspTokens(directive: string): string[] {
  const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')) as TauriConfig;
  const raw = config.app.security.csp[directive];
  if (!raw) return [];
  return (Array.isArray(raw) ? raw.join(' ') : raw).trim().split(/\s+/);
}

describe('desktop Tauri CSP for client-side PDF rendering and previews', () => {
  it('allows WebAssembly instantiation for @react-pdf/renderer Yoga without allowing JS eval', () => {
    const scriptSrc = readCspTokens('script-src');
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
  });

  it('allows data: and blob: fetches for inline Yoga WASM and PDF/image resources', () => {
    const connectSrc = readCspTokens('connect-src');
    expect(connectSrc).toContain("'self'");
    expect(connectSrc).toContain('data:');
    expect(connectSrc).toContain('blob:');
  });

  it('allows self and blob workers for pdfjs-dist rasterization', () => {
    const workerSrc = readCspTokens('worker-src');
    expect(workerSrc).toContain("'self'");
    expect(workerSrc).toContain('blob:');
  });

  it('allows data: and blob: images for rasterized PNG previews and station logos', () => {
    const imgSrc = readCspTokens('img-src');
    expect(imgSrc).toContain("'self'");
    expect(imgSrc).toContain('data:');
    expect(imgSrc).toContain('blob:');
  });
});
