import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
import { join } from 'node:path';

export const fixturesDir = join(import.meta.dirname, '../../fixtures');
export const effectsDir = join(import.meta.dirname, '../../../effects');

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Every test fails if the page asks for anything that is not on this machine (fonts, scripts, analytics...).
 */
export const test = base.extend<{ offMachineRequests: string[] }>({
  offMachineRequests: [
    async ({ page }, use) => {
      const seen: string[] = [];
      page.on('request', (req) => {
        const url = new URL(req.url());
        if (url.protocol === 'data:' || url.protocol === 'blob:') return;
        if (!LOCAL_HOSTS.has(url.hostname)) seen.push(req.url());
      });
      await use(seen);
      expect(seen, 'requests that left the machine').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export async function createProject(request: APIRequestContext, name: string): Promise<string> {
  const res = await request.post('/api/projects', { data: { name } });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

/**
 * The page as on a server without the effect agent (no ANTHROPIC_API_KEY): Generate effect then builds from the
 * catalogue, as before spec 14.
 */
export async function withoutAgent(page: Page) {
  await page.route('**/api/agent', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ available: false, model: '', limitUsdPerRun: 0 }) }),
  );
}
