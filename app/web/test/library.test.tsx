// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTRIB_TEXT, LIBRARY_TERMS, LIBRARY_TERMS_VERSION, type AdminGlobalAsset, type ContributeStatus, type LibrarySettings, type MyGlobalAsset } from '@fx/shared';
import { LibraryAdminPage } from '../src/pages/LibraryAdminPage';
import { ContributeSection } from '../src/contribute/ContributeSection';

type Call = { method: string; path: string; body: unknown };

const settings = (over: Partial<LibrarySettings> = {}): LibrarySettings => ({
  contribute: false,
  termsAcceptedAt: null,
  termsVersion: LIBRARY_TERMS_VERSION,
  terms: LIBRARY_TERMS,
  available: true,
  note: null,
  preparing: false,
  shared: 0,
  held: 0,
  removed: 0,
  ...over,
});

const mine = (id: string, over: Partial<MyGlobalAsset> = {}): MyGlobalAsset => ({
  id,
  kind: 'texture',
  description: `glow ${id}`,
  tags: ['glow'],
  prompt: 'a soft glow',
  status: 'approved',
  safety: { text: false, logo: false, face: false, notes: [] },
  reuseCount: 2,
  thumb: `/api/library/global/${id}/thumb`,
  createdAt: '2026-11-22T10:00:00Z',
  ...over,
});

const entry = (id: string, over: Partial<AdminGlobalAsset> = {}): AdminGlobalAsset => ({
  ...mine(id),
  ownerHash: 'abc123hash',
  model: 'some-model',
  qualityVia: 'judge',
  qualityScore: 0.82,
  madeFrom: null,
  ...over,
});

let calls: Call[];
let routes: (call: Call) => { status?: number; body: unknown } | undefined;

beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const call: Call = {
      method: init.method ?? 'GET',
      path: url.replace(/^\/api/, ''),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const r = routes(call) ?? { status: 404, body: { error: { code: 'not_found', message: 'No such route' } } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPage(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const contrib = (over: Partial<ContributeStatus> = {}): ContributeStatus => ({
  consent: 'unasked',
  cc0: false,
  answeredAt: null,
  endpoint: null,
  operator: null,
  operatorError: null,
  installId: '00000000-0000-4000-8000-000000000000',
  queue: { items: 0, bytes: 0, byKind: {} },
  sent: { bundles: 0, items: 0, lastAt: null },
  lastError: null,
  text: CONTRIB_TEXT,
  ...over,
});

/** The routes the sharing section reads; `over` answers first. */
const sharingRoutes =
  (o: { library?: () => LibrarySettings; contribute?: () => ContributeStatus; items?: () => MyGlobalAsset[]; savings?: unknown; stats?: unknown }) =>
  (c: Call) => {
    if (c.path === '/me/library' && c.method === 'GET') return { body: (o.library ?? (() => settings()))() };
    if (c.path === '/me/contribute' && c.method === 'GET') return { body: (o.contribute ?? (() => contrib()))() };
    if (c.path === '/me/library/assets' && c.method === 'GET') return { body: { items: (o.items ?? (() => []))() } };
    if (c.path === '/me/library/savings') return { body: o.savings ?? { reuses: 0, savedUsd: 0 } };
    if (c.path === '/library/stats') return { body: o.stats ?? { reuses: 0, savedUsd: 0, entries: 0, contributors: 0 } };
    return { status: 403, body: { error: { code: 'admin_only', message: 'admins' } } };
  };

describe('settings: the one sharing switch', () => {
  it('one switch turns on the library and helping improve together, even without an upload endpoint', async () => {
    let lib = settings();
    let con = contrib();
    const base = sharingRoutes({ library: () => lib, contribute: () => con });
    routes = (c) => {
      if (c.path === '/me/library' && c.method === 'PATCH') {
        lib = settings({ contribute: true, termsAcceptedAt: '2026-11-22T10:00:00Z' });
        return { body: lib };
      }
      if (c.path === '/me/contribute' && c.method === 'PATCH') {
        con = contrib({ consent: 'yes', cc0: true });
        return { body: con };
      }
      return base(c);
    };
    renderPage(<ContributeSection />);
    const sw = (await screen.findByTestId('contribute-switch')) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    expect(sw.disabled).toBe(false);
    // nothing shared, nothing sent, no endpoint: no counters, savings, install id or delete button
    expect(screen.queryByTestId('library-counts')).toBeNull();
    expect(screen.queryByTestId('library-savings')).toBeNull();
    expect(screen.queryByTestId('contribute-install-id')).toBeNull();
    expect(screen.queryByTestId('contribute-delete')).toBeNull();
    // the terms are one click away
    fireEvent.click(screen.getByTestId('sharing-details-toggle'));
    expect(within(screen.getByTestId('library-terms')).getAllByRole('listitem')).toHaveLength(LIBRARY_TERMS.length);
    expect(screen.getByTestId('privacy-notice').textContent).toContain('What is never sent');

    fireEvent.click(sw);
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH' && c.path === '/me/library')?.body).toEqual({ contribute: true, acceptTerms: true }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH' && c.path === '/me/contribute')?.body).toEqual({ consent: true, cc0: true }));
    await waitFor(() => expect((screen.getByTestId('contribute-switch') as HTMLInputElement).checked).toBe(true));
    expect(screen.getByTestId('contribute-state').textContent).toBe('On: data collection is not enabled yet');
    expect(screen.getByTestId('contribute-no-endpoint')).toBeTruthy();
    expect(screen.getByTestId('contribute-delete')).toBeTruthy();

    // and off again: both halves
    fireEvent.click(screen.getByTestId('contribute-switch'));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH' && c.path === '/me/library').at(-1)?.body).toEqual({ contribute: false }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH' && c.path === '/me/contribute').at(-1)?.body).toEqual({ consent: false }));
  });

  it('says CLIP is being fetched by itself while it downloads', async () => {
    routes = sharingRoutes({
      library: () => settings({ contribute: true, termsAcceptedAt: '2026-11-22T10:00:00Z', available: false, preparing: true, note: 'Getting CLIP.' }),
      contribute: () => contrib({ consent: 'yes', cc0: true }),
    });
    renderPage(<ContributeSection />);
    expect((await screen.findByTestId('contribute-state')).textContent).toBe('On: setting up');
    expect(screen.getByTestId('library-unavailable').textContent).toBe('Getting CLIP.');
  });

  it('lists contributions with status and counts; withdraw everything asks first', async () => {
    let items = [mine('a1'), mine('a2', { status: 'pending', safety: { text: true, logo: false, face: false, notes: ['text'] } })];
    const base = sharingRoutes({
      library: () => settings({ contribute: true, termsAcceptedAt: '2026-11-22T10:00:00Z', shared: items.filter((i) => i.status === 'approved').length, held: items.filter((i) => i.status === 'pending').length, removed: 1 }),
      items: () => items,
    });
    routes = (c) => {
      if (c.path === '/me/library/assets' && c.method === 'DELETE') {
        const n = items.length;
        items = [];
        return { body: { withdrawn: n } };
      }
      return base(c);
    };
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal('confirm', confirmSpy);
    renderPage(<ContributeSection />);
    const rows = await screen.findAllByTestId('library-asset');
    expect(rows).toHaveLength(2);
    expect(within(rows[1]!).getByTestId('library-asset-status').textContent).toBe('waiting for review');
    expect(within(rows[0]!).getByTestId('library-asset-status').textContent).toBe('shared');
    expect(rows[0]!.textContent).toContain('used 2 times');
    expect(screen.getByTestId('library-count-shared').textContent).toBe('1');
    expect(screen.getByTestId('library-count-held').textContent).toBe('1');
    expect(screen.getByTestId('library-count-removed').textContent).toBe('1');

    fireEvent.click(screen.getByTestId('library-withdraw-all'));
    // asked in the page, nothing sent yet
    expect(screen.getByTestId('library-confirm-all')).toBeTruthy();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(confirmSpy).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId('library-confirm-all')).getByText('Cancel'));
    expect(screen.queryByTestId('library-confirm-all')).toBeNull();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

    fireEvent.click(screen.getByTestId('library-withdraw-all'));
    fireEvent.click(screen.getByTestId('library-confirm-all-yes'));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/me/library/assets')).toBe(true));
    await waitFor(() => expect(screen.queryByTestId('library-asset')).toBeNull());
  });

  it('withdraws one contribution by its id', async () => {
    const base = sharingRoutes({ library: () => settings({ contribute: true, termsAcceptedAt: '2026-11-22T10:00:00Z', shared: 1 }), items: () => [mine('a1')] });
    routes = (c) => (c.path === '/me/library/assets/a1' && c.method === 'DELETE' ? { body: { id: 'a1' } } : base(c));
    renderPage(<ContributeSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw glow a1' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/me/library/assets/a1')).toBe(true));
  });
});

describe('settings: what reuse saved', () => {
  it('shows what this user saved and what everyone saved', async () => {
    routes = sharingRoutes({
      library: () => settings({ contribute: true, termsAcceptedAt: '2026-11-22T10:00:00Z' }),
      savings: { reuses: 3, savedUsd: 0.1194 },
      stats: { reuses: 41, savedUsd: 1.6318, entries: 1, contributors: 1 },
    });
    renderPage(<ContributeSection />);
    expect((await screen.findByTestId('library-saved-you')).textContent).toBe('$0.119');
    expect(screen.getByTestId('library-savings').textContent).toContain('3 reuses');
    expect(screen.getByTestId('library-saved-all').textContent).toBe('$1.63');
    expect(screen.getByTestId('library-savings').textContent).toContain('41 reuses, 1 shared asset from 1 person');
  });
});

describe('admin page: the shared library', () => {
  const baseRoutes = (items: AdminGlobalAsset[]) => (c: Call) => {
    if (c.path.startsWith('/admin/library') && c.method === 'GET') return { body: { items } };
    if (c.path.startsWith('/admin/library/') && c.method === 'PATCH') return { body: { id: 'x' } };
    return undefined;
  };

  it('shows the entry with its facts and flags, and approve and remove call the right routes', async () => {
    const held = entry('h1', {
      status: 'pending',
      safety: { text: true, logo: false, face: false, notes: ['prompt mentions "text"'] },
    });
    routes = baseRoutes([held, entry('g1')]);
    renderPage(<LibraryAdminPage />);
    const rows = await screen.findAllByTestId('library-admin-entry');
    expect(rows).toHaveLength(2);
    const first = within(rows[0]!);
    expect(first.getByTestId('library-admin-owner').textContent).toBe('abc123hash');
    expect(first.getByTestId('library-admin-prompt').textContent).toBe('a soft glow');
    expect(first.getByTestId('library-admin-safety').textContent).toContain('prompt mentions "text"');
    expect(rows[0]!.textContent).toContain('judge, score 0.82');
    expect(first.getByTestId('library-admin-status').textContent).toBe('waiting for review');
    // approve only on a held entry
    expect(first.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(within(rows[1]!).queryByRole('button', { name: 'Approve' })).toBeNull();

    fireEvent.click(first.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toEqual({ method: 'PATCH', path: '/admin/library/h1', body: { action: 'approve' } }));

    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').at(-1)).toEqual({ method: 'PATCH', path: '/admin/library/g1', body: { action: 'remove' } }));
  });

  it('asks the server for the chosen status', async () => {
    routes = baseRoutes([]);
    renderPage(<LibraryAdminPage />);
    await screen.findByTestId('library-admin-empty');
    fireEvent.change(screen.getByTestId('library-admin-filter'), { target: { value: 'pending' } });
    await waitFor(() => expect(calls.some((c) => c.path === '/admin/library?status=pending')).toBe(true));
  });

  it('says the page is for admins on a 403', async () => {
    routes = () => ({ status: 403, body: { error: { code: 'admin_only', message: 'Admins only.' } } });
    renderPage(<LibraryAdminPage />);
    expect(await screen.findByText(/is for admins/)).toBeTruthy();
  });
});
