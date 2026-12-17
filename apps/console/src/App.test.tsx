import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vite-plus/test';
import App from './App.js';

// The shared shell has its own DOM suite. Exercise just the web entry point.
vi.mock('@pump/ui', () => ({
  setApiBaseUrl: vi.fn(),
  installSupabaseTokenSource: vi.fn(),
  ApplicationShell: ({ platform, appVersion }: { platform: string; appVersion: string }) => (
    <span>
      {platform} {appVersion}
    </span>
  ),
}));

it('mounts the console shell with the version baked into the web build', () => {
  expect(renderToStaticMarkup(<App />)).toContain(`console ${__APP_VERSION__}`);
});
