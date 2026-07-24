# Smartlists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `smartlist` command domain to `ghl-unlocked` with full CRUD, filter evaluation, and native bulk actions (mass-update contacts) over GoHighLevel Smart Lists.

**Architecture:** A thin transport client (`smartlist-api-client.js`) mints a Firebase id token and talks to two internal hosts with the `token-id` header — mirroring the existing `audit` domain. Pure domain functions (`smartlist.js`) build request paths/bodies and are unit-tested against a mocked client. A commander layer (`smartlist-cli.js`) wires flags to those functions, and `buildSmartlistClient` assembles the client from a profile.

**Tech Stack:** Node.js (ES modules), commander, vitest (mocked `fetch` / mocked client). No new dependencies.

## Global Constraints

- **ES modules** (`import`/`export`), 2-space indentation, async/await.
- **No new dependencies** — Node 24 globals only (`fetch`, `Buffer`, `URLSearchParams`).
- **Auth:** Firebase `token-id` header (NOT PIT, NOT GHL JWT). Shared headers on every call: `channel: APP`, `source: WEB_USER`, `version: 2021-07-28`.
- **Hosts:** `https://services.leadconnectorhq.com` (list/get/create/update/eval/bulk/export) and `https://api.leadconnectorhq.com` (delete/share).
- **Never hardcode tokens.** Config file stays mode 0600 (unchanged by this work).
- **Run `npm test` after each task.** New tests live in `cli/__tests__/`.
- Full spec: `docs/superpowers/specs/2026-07-23-smartlists-design.md`.

---

### Task 1: Transport client + userId decoder

**Files:**
- Create: `cli/lib/smartlist-api-client.js`
- Test: `cli/__tests__/smartlist-api-client.test.js`

**Interfaces:**
- Consumes: `getIdToken()` (async, returns a Firebase id token string) — supplied by Task 4's `buildSmartlistClient`.
- Produces:
  - `SERVICES_HOST` = `'https://services.leadconnectorhq.com'`, `API_HOST` = `'https://api.leadconnectorhq.com'`
  - `decodeUserId(idToken) -> string | null`
  - `createSmartlistApiClient({ getIdToken }) -> { get(path, opts?), post(path, body?, opts?), put(path, body?, opts?) }` where `opts = { host? }`. Returns parsed JSON when the response is JSON, raw text otherwise. Throws `Error("API error <status>: <body>")` on non-2xx.

- [ ] **Step 1: Write the failing test**

Create `cli/__tests__/smartlist-api-client.test.js`:

```javascript
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createSmartlistApiClient,
  decodeUserId,
  SERVICES_HOST,
  API_HOST,
} from '../lib/smartlist-api-client.js';

// Build a fake Response
function res(body, { status = 200, json = true } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => (json ? 'application/json' : 'text/plain') },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

// A real Firebase token payload is base64url JSON with a user_id claim.
function fakeToken(payload) {
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `header.${b64}.sig`;
}

describe('smartlist-api-client', () => {
  let fetchMock;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('decodeUserId reads the user_id claim', () => {
    expect(decodeUserId(fakeToken({ user_id: 'U123' }))).toBe('U123');
  });

  it('decodeUserId returns null on a malformed token', () => {
    expect(decodeUserId('not-a-jwt')).toBe(null);
  });

  it('sends token-id + GHL headers on every request', async () => {
    fetchMock.mockResolvedValueOnce(res({ ok: true }));
    const client = createSmartlistApiClient({ getIdToken: async () => 'TOK' });
    await client.get('/contacts/smartlist/search');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${SERVICES_HOST}/contacts/smartlist/search`);
    expect(init.headers['token-id']).toBe('TOK');
    expect(init.headers.channel).toBe('APP');
    expect(init.headers.source).toBe('WEB_USER');
    expect(init.headers.version).toBe('2021-07-28');
  });

  it('post serializes the body and sets Content-Type', async () => {
    fetchMock.mockResolvedValueOnce(res({ smartList: { id: 'X' } }, { status: 201 }));
    const client = createSmartlistApiClient({ getIdToken: async () => 'TOK' });
    const out = await client.post('/contacts/smartlist', { listName: 'A' });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ listName: 'A' });
    expect(out).toEqual({ smartList: { id: 'X' } });
  });

  it('routes to API_HOST when host override is given', async () => {
    fetchMock.mockResolvedValueOnce(res('OK', { json: false }));
    const client = createSmartlistApiClient({ getIdToken: async () => 'TOK' });
    const out = await client.post('/smartlist/delete', { smartlist_id: 'D' }, { host: API_HOST });
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_HOST}/smartlist/delete`);
    expect(out).toBe('OK'); // plain-text response tolerated, not JSON-parsed
  });

  it('throws API error <status>: <body> on non-2xx', async () => {
    fetchMock.mockResolvedValueOnce(res('nope', { status: 401, json: false }));
    const client = createSmartlistApiClient({ getIdToken: async () => 'TOK' });
    await expect(client.get('/x')).rejects.toThrow('API error 401: nope');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run cli/__tests__/smartlist-api-client.test.js`
Expected: FAIL — cannot resolve `../lib/smartlist-api-client.js`.

- [ ] **Step 3: Write minimal implementation**

Create `cli/lib/smartlist-api-client.js`:

```javascript
// Transport for the Smart Lists internal API. Auth is the raw Firebase id
// token via the `token-id` header (same mechanism as the audit domain) — NOT a
// PIT, NOT the exchanged GHL session JWT. Two hosts are in play: most routes
// live on services.*, but delete/share live on api.*.

export const SERVICES_HOST = 'https://services.leadconnectorhq.com';
export const API_HOST = 'https://api.leadconnectorhq.com';

const GHL_HEADERS = {
  channel: 'APP',
  source: 'WEB_USER',
  version: '2021-07-28',
};

/** Pull the `user_id` claim out of a Firebase id token. Returns null on any failure. */
export function decodeUserId(idToken) {
  try {
    const part = String(idToken).split('.')[1];
    const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return payload.user_id || payload.sub || null;
  } catch {
    return null;
  }
}

export function createSmartlistApiClient({ getIdToken }) {
  async function request(method, path, { body, host = SERVICES_HOST } = {}) {
    const idToken = await getIdToken();
    const headers = {
      'token-id': idToken,
      Accept: 'application/json',
      ...GHL_HEADERS,
    };
    const init = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    const response = await fetch(host + path, init);
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`API error ${response.status}: ${text}`);
    }

    // Delete/share return the literal text "OK", not JSON.
    const contentType = response.headers.get('content-type') || '';
    return contentType.includes('application/json') ? response.json() : response.text();
  }

  return {
    get: (path, opts) => request('GET', path, opts),
    post: (path, body, opts) => request('POST', path, { ...opts, body }),
    put: (path, body, opts) => request('PUT', path, { ...opts, body }),
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run cli/__tests__/smartlist-api-client.test.js`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add cli/lib/smartlist-api-client.js cli/__tests__/smartlist-api-client.test.js
git commit -m "feat: smartlist transport client (Firebase token-id, dual-host)"
```

---

### Task 2: Smartlist domain functions — CRUD, share, eval

**Files:**
- Create: `cli/commands/smartlist.js`
- Test: `cli/__tests__/smartlist.test.js`

**Interfaces:**
- Consumes: a `client` object with `get(path)`, `post(path, body, opts?)`, `put(path, body, opts?)` (Task 1's shape); `API_HOST` from `smartlist-api-client.js`.
- Produces (all exported from `smartlist.js`):
  - `DEFAULT_COLUMNS` — array of column objects
  - `listSmartlists(client, { locationId, userId }) -> Promise<{ smartLists: [] }>`
  - `getSmartlist(client, id) -> Promise<{ smartList }>`
  - `createSmartlist(client, { name, data }) -> Promise<{ smartList: { id } }>`
  - `updateSmartlist(client, id, data) -> Promise<{ smartList }>`
  - `deleteSmartlist(client, id) -> Promise<string>` (`"OK"`)
  - `shareSmartlist(client, id, data) -> Promise<string>`
  - `evalSmartlist(client, id, { locationId, page, limit }) -> Promise<{ contacts: [], total }>`
  - `formatSmartlist(item) -> string`

- [ ] **Step 1: Write the failing test**

Create `cli/__tests__/smartlist.test.js`:

```javascript
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DEFAULT_COLUMNS,
  listSmartlists,
  getSmartlist,
  createSmartlist,
  updateSmartlist,
  deleteSmartlist,
  shareSmartlist,
  evalSmartlist,
  formatSmartlist,
} from '../commands/smartlist.js';
import { API_HOST } from '../lib/smartlist-api-client.js';

describe('smartlist domain', () => {
  let client;
  beforeEach(() => {
    client = { get: vi.fn(), post: vi.fn(), put: vi.fn() };
  });

  it('listSmartlists builds the search query with userId + globals + transform', async () => {
    client.get.mockResolvedValueOnce({ smartLists: [] });
    await listSmartlists(client, { locationId: 'L1', userId: 'U1' });
    const path = client.get.mock.calls[0][0];
    expect(path).toContain('/contacts/smartlist/search?');
    expect(path).toContain('locationId=L1');
    expect(path).toContain('userId=U1');
    expect(path).toContain('globals=true');
    expect(path).toContain('transform=true');
  });

  it('getSmartlist requests the id with transform=true', async () => {
    client.get.mockResolvedValueOnce({ smartList: { id: 'S1' } });
    await getSmartlist(client, 'S1');
    expect(client.get).toHaveBeenCalledWith('/contacts/smartlist/S1?transform=true');
  });

  it('createSmartlist sets listName and defaults columns when omitted', async () => {
    client.post.mockResolvedValueOnce({ smartList: { id: 'NEW' } });
    await createSmartlist(client, { name: 'Hot Leads', data: { filterSpecs: { filters: [] } } });
    const [path, body] = client.post.mock.calls[0];
    expect(path).toBe('/contacts/smartlist');
    expect(body.listName).toBe('Hot Leads');
    expect(body.columns).toEqual(DEFAULT_COLUMNS);
    expect(body.filterSpecs).toEqual({ filters: [] });
  });

  it('createSmartlist keeps caller-supplied columns', async () => {
    client.post.mockResolvedValueOnce({ smartList: { id: 'NEW' } });
    const cols = [{ key: 'email', value: 'email', order: 0 }];
    await createSmartlist(client, { name: 'X', data: { columns: cols } });
    expect(client.post.mock.calls[0][1].columns).toEqual(cols);
  });

  it('updateSmartlist PUTs the full data object to the id', async () => {
    client.put.mockResolvedValueOnce({ smartList: { id: 'S1' } });
    await updateSmartlist(client, 'S1', { locationId: 'L1', columns: [] });
    expect(client.put).toHaveBeenCalledWith('/contacts/smartlist/S1', { locationId: 'L1', columns: [] });
  });

  it('deleteSmartlist posts smartlist_id to API_HOST', async () => {
    client.post.mockResolvedValueOnce('OK');
    await deleteSmartlist(client, 'S1');
    expect(client.post).toHaveBeenCalledWith('/smartlist/delete', { smartlist_id: 'S1' }, { host: API_HOST });
  });

  it('shareSmartlist posts smartlist_id + extra data to API_HOST', async () => {
    client.post.mockResolvedValueOnce('OK');
    await shareSmartlist(client, 'S1', { sharedWith: ['U2'] });
    expect(client.post).toHaveBeenCalledWith(
      '/smartlist/update_shares',
      { smartlist_id: 'S1', sharedWith: ['U2'] },
      { host: API_HOST },
    );
  });

  it('evalSmartlist fetches the list then searches with its filters', async () => {
    client.get.mockResolvedValueOnce({ smartList: { id: 'S1', filterSpecs: { filters: [{ group: 'AND', filters: [] }] } } });
    client.post.mockResolvedValueOnce({ contacts: [{ id: 'c1' }], total: 1 });
    const out = await evalSmartlist(client, 'S1', { locationId: 'L1', page: 2, limit: 25 });
    const [path, body] = client.post.mock.calls[0];
    expect(path).toBe('/contacts/search/2');
    expect(body.filters).toEqual([{ group: 'AND', filters: [] }]);
    expect(body.locationId).toBe('L1');
    expect(body.page).toBe(2);
    expect(body.pageLimit).toBe(25);
    expect(body.includeTotal).toBe(true);
    expect(out.total).toBe(1);
  });

  it('formatSmartlist shows id, name, scope and filter count', () => {
    const line = formatSmartlist({
      id: 'S1', listName: 'Hot Leads', global: false,
      filterSpecs: { filters: [{ group: 'AND', filters: [{ field: 'tags' }, { field: 'email' }] }] },
    });
    expect(line).toContain('S1');
    expect(line).toContain('Hot Leads');
    expect(line).toContain('own');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run cli/__tests__/smartlist.test.js`
Expected: FAIL — cannot resolve `../commands/smartlist.js`.

- [ ] **Step 3: Write minimal implementation**

Create `cli/commands/smartlist.js`:

```javascript
import { API_HOST } from '../lib/smartlist-api-client.js';

// Default display columns for a freshly created smart list — matches what the
// GHL UI sends when you save a list without customizing columns.
export const DEFAULT_COLUMNS = [
  { key: 'name', value: 'name', order: 0 },
  { key: 'phone', value: 'phone', order: 1 },
  { key: 'email', value: 'email', order: 2 },
  { key: 'dateAdded', value: 'dateAdded', order: 3 },
  { key: 'tags', value: 'tags', order: 4 },
];

export function listSmartlists(client, { locationId, userId }) {
  const params = new URLSearchParams({
    locationId,
    userId,
    globals: 'true',
    transform: 'true',
  });
  return client.get(`/contacts/smartlist/search?${params.toString()}`);
}

export function getSmartlist(client, id) {
  return client.get(`/contacts/smartlist/${id}?transform=true`);
}

export function createSmartlist(client, { name, data = {} }) {
  const body = { ...data };
  if (name) body.listName = name;
  if (!body.columns) body.columns = DEFAULT_COLUMNS;
  return client.post('/contacts/smartlist', body);
}

export function updateSmartlist(client, id, data) {
  return client.put(`/contacts/smartlist/${id}`, data);
}

export function deleteSmartlist(client, id) {
  return client.post('/smartlist/delete', { smartlist_id: id }, { host: API_HOST });
}

export function shareSmartlist(client, id, data = {}) {
  return client.post('/smartlist/update_shares', { smartlist_id: id, ...data }, { host: API_HOST });
}

/**
 * Run a smart list's filters and return the contacts it currently matches.
 * Fetches the list first, then POSTs its filterSpecs to /contacts/search/2.
 */
export async function evalSmartlist(client, id, { locationId, page = 1, limit = 50 } = {}) {
  const { smartList } = await getSmartlist(client, id);
  const filters = (smartList && smartList.filterSpecs && smartList.filterSpecs.filters) || [];
  return client.post('/contacts/search/2', {
    filters,
    locationId,
    page,
    pageLimit: limit,
    sort: [],
    includeTotal: true,
  });
}

/** Count leaf filter conditions in a filterSpecs tree. */
function countFilters(node) {
  if (!node) return 0;
  if (Array.isArray(node.filters)) return node.filters.reduce((n, f) => n + countFilters(f), 0);
  return 1; // leaf condition
}

/** One-line human summary of a smart list row. */
export function formatSmartlist(item) {
  const scope = item.global ? 'global' : 'own';
  const count = countFilters(item.filterSpecs);
  const name = item.listName || '(unnamed)';
  return `  ${String(item.id).padEnd(22)} ${name.padEnd(30)} ${scope.padEnd(7)} ${count} filter(s)`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run cli/__tests__/smartlist.test.js`
Expected: PASS (9 tests).

- [ ] **Step 5: Commit**

```bash
git add cli/commands/smartlist.js cli/__tests__/smartlist.test.js
git commit -m "feat: smartlist CRUD/share/eval domain functions"
```

---

### Task 3: Bulk actions — apply + export payload builders

**Files:**
- Modify: `cli/commands/smartlist.js` (append)
- Test: `cli/__tests__/smartlist.test.js` (append a describe block)

**Interfaces:**
- Consumes: `evalSmartlist` (Task 2), the `client` shape (Task 1).
- Produces (exported from `smartlist.js`):
  - `BULK_BUILDERS` — map of action key → `(value) => ({ bulkActionType, opSpecs })`
  - `buildBulkPayload({ action, value, locationId, documentIds }) -> object` — the full `/bulk-actions/request` body
  - `applyBulkAction(client, id, { action, value, data, locationId, limit }) -> Promise<{ documentIds, payload, result }>` — resolves ids via `evalSmartlist`, builds the payload, POSTs it unless `data` is a preformed override. `result` is null for a caller-driven dry-run (caller decides not to send — see CLI Task 4); this function always sends unless told otherwise via the `send: false` option.
  - `exportSmartlist(client, id, { locationId, name, projections }) -> Promise<object>` — POSTs `/bulk-actions/export`

Design note: to keep dry-run logic testable, `applyBulkAction` accepts `send` (default `true`). When `send` is `false` it returns `{ documentIds, payload, result: null }` without calling the network. The CLI passes `send: !dryRun`.

- [ ] **Step 1: Write the failing test**

Append to `cli/__tests__/smartlist.test.js`:

```javascript
import {
  buildBulkPayload,
  applyBulkAction,
  exportSmartlist,
} from '../commands/smartlist.js';

describe('smartlist bulk actions', () => {
  let client;
  beforeEach(() => {
    client = { get: vi.fn(), post: vi.fn(), put: vi.fn() };
  });

  it('buildBulkPayload maps add-tag to bulk-tag-add-v2 with opSpecs.tags', () => {
    const p = buildBulkPayload({ action: 'add-tag', value: 'vip', locationId: 'L1', documentIds: ['c1', 'c2'] });
    expect(p.bulkActionType).toBe('bulk-tag-add-v2');
    expect(p.opSpecs.opType).toBe('bulk-tag-add-v2');
    expect(p.opSpecs.tags).toEqual(['vip']);
    expect(p.documentSource).toBe('search');
    expect(p.scheduleType).toBe('NOW');
    expect(p.documentIds).toEqual(['c1', 'c2']);
    expect(p.locationId).toBe('L1');
  });

  it('buildBulkPayload maps remove-tag to bulk-tag-remove-v2', () => {
    const p = buildBulkPayload({ action: 'remove-tag', value: 'vip', locationId: 'L1', documentIds: [] });
    expect(p.bulkActionType).toBe('bulk-tag-remove-v2');
    expect(p.opSpecs.tags).toEqual(['vip']);
  });

  it('buildBulkPayload maps add-to-workflow to bulk-workflow-v2 with workflowId', () => {
    const p = buildBulkPayload({ action: 'add-to-workflow', value: 'wf9', locationId: 'L1', documentIds: [] });
    expect(p.bulkActionType).toBe('bulk-workflow-v2');
    expect(p.opSpecs.workflowId).toBe('wf9');
  });

  it('buildBulkPayload maps delete to bulk-delete-v2 with a bare opSpecs', () => {
    const p = buildBulkPayload({ action: 'delete', locationId: 'L1', documentIds: ['c1'] });
    expect(p.bulkActionType).toBe('bulk-delete-v2');
    expect(p.opSpecs).toEqual({ opType: 'bulk-delete-v2' });
  });

  it('buildBulkPayload throws on an unknown action', () => {
    expect(() => buildBulkPayload({ action: 'nope', locationId: 'L1', documentIds: [] })).toThrow(/unknown bulk action/i);
  });

  it('applyBulkAction resolves ids via eval then posts the built payload', async () => {
    client.get.mockResolvedValueOnce({ smartList: { filterSpecs: { filters: [] } } });
    client.post
      .mockResolvedValueOnce({ contacts: [{ id: 'c1' }, { id: 'c2' }], total: 2 }) // eval
      .mockResolvedValueOnce({ bulkRequest: { id: 'job1' } }); // bulk
    const out = await applyBulkAction(client, 'S1', { action: 'add-tag', value: 'vip', locationId: 'L1' });
    expect(out.documentIds).toEqual(['c1', 'c2']);
    expect(out.payload.opSpecs.tags).toEqual(['vip']);
    expect(out.result).toEqual({ bulkRequest: { id: 'job1' } });
    // second post is the bulk-actions/request
    expect(client.post.mock.calls[1][0]).toBe('/bulk-actions/request');
  });

  it('applyBulkAction with send:false does not post the bulk request (dry-run)', async () => {
    client.get.mockResolvedValueOnce({ smartList: { filterSpecs: { filters: [] } } });
    client.post.mockResolvedValueOnce({ contacts: [{ id: 'c1' }], total: 1 }); // eval only
    const out = await applyBulkAction(client, 'S1', { action: 'delete', locationId: 'L1', send: false });
    expect(out.result).toBe(null);
    expect(out.documentIds).toEqual(['c1']);
    expect(client.post).toHaveBeenCalledTimes(1); // eval only, no bulk post
  });

  it('applyBulkAction accepts a raw data override instead of a built action', async () => {
    client.get.mockResolvedValueOnce({ smartList: { filterSpecs: { filters: [] } } });
    client.post
      .mockResolvedValueOnce({ contacts: [{ id: 'c1' }], total: 1 })
      .mockResolvedValueOnce({ bulkRequest: { id: 'job2' } });
    const raw = { bulkActionType: 'bulk-sms-v2', opSpecs: { opType: 'bulk-sms-v2', message: 'hi' } };
    const out = await applyBulkAction(client, 'S1', { data: raw, locationId: 'L1' });
    expect(out.payload.bulkActionType).toBe('bulk-sms-v2');
    expect(out.payload.documentIds).toEqual(['c1']); // ids injected
    expect(out.payload.locationId).toBe('L1');
  });

  it('exportSmartlist posts to /bulk-actions/export with projections', async () => {
    client.post.mockResolvedValueOnce({ ok: true });
    await exportSmartlist(client, 'S1', { locationId: 'L1', name: 'My List', projections: [{ key: 'email', name: 'Email', exportName: 'Email' }] });
    const [path, body] = client.post.mock.calls[0];
    expect(path).toBe('/bulk-actions/export');
    expect(body.documentType).toBe('contact');
    expect(body.locationId).toBe('L1');
    expect(body.projections).toEqual([{ key: 'email', name: 'Email', exportName: 'Email' }]);
    expect(body.title).toContain('My List');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run cli/__tests__/smartlist.test.js`
Expected: FAIL — `buildBulkPayload`/`applyBulkAction`/`exportSmartlist` are not exported.

- [ ] **Step 3: Write minimal implementation**

Append to `cli/commands/smartlist.js`:

```javascript
// --- Bulk actions -----------------------------------------------------------
// All bulk actions POST to /bulk-actions/request with the same envelope; only
// bulkActionType + opSpecs vary. Payloads confirmed via HAR capture.

const BULK_NOTE = 'ghl-unlocked';

export const BULK_BUILDERS = {
  'add-tag': (value) => ({
    bulkActionType: 'bulk-tag-add-v2',
    opSpecs: { opType: 'bulk-tag-add-v2', note: BULK_NOTE, tags: [value] },
  }),
  'remove-tag': (value) => ({
    bulkActionType: 'bulk-tag-remove-v2',
    opSpecs: { opType: 'bulk-tag-remove-v2', note: BULK_NOTE, tags: [value] },
  }),
  'add-to-workflow': (value) => ({
    bulkActionType: 'bulk-workflow-v2',
    opSpecs: { opType: 'bulk-workflow-v2', note: BULK_NOTE, workflowId: value, description: '' },
  }),
  delete: () => ({
    bulkActionType: 'bulk-delete-v2',
    opSpecs: { opType: 'bulk-delete-v2' },
  }),
};

/** Build the full /bulk-actions/request body for a first-class action. */
export function buildBulkPayload({ action, value, locationId, documentIds }) {
  const build = BULK_BUILDERS[action];
  if (!build) throw new Error(`Unknown bulk action: ${action}`);
  const { bulkActionType, opSpecs } = build(value);
  return {
    bulkActionType,
    title: `ghl-unlocked ${action}`,
    scheduleType: 'NOW',
    locationId,
    opSpecs,
    documentSource: 'search',
    documentIds,
  };
}

/**
 * Mass-update the contacts a smart list matches.
 * Resolves matching contact IDs via evalSmartlist, then either builds a
 * first-class action payload (via `action`+`value`) or uses a raw `data`
 * override. Posts to /bulk-actions/request unless `send` is false (dry-run).
 */
export async function applyBulkAction(client, id, { action, value, data, locationId, limit = 500, send = true } = {}) {
  const evalRes = await evalSmartlist(client, id, { locationId, page: 1, limit });
  const documentIds = (evalRes.contacts || []).map((c) => c.id);

  let payload;
  if (data) {
    payload = { scheduleType: 'NOW', documentSource: 'search', ...data, locationId, documentIds };
  } else {
    payload = buildBulkPayload({ action, value, locationId, documentIds });
  }

  if (!send) return { documentIds, payload, result: null };
  const result = await client.post('/bulk-actions/request', payload);
  return { documentIds, payload, result };
}

/** Trigger a CSV export of a smart list's contacts. */
export function exportSmartlist(client, id, { locationId, name, projections }) {
  const cols = projections || DEFAULT_COLUMNS.map((c) => ({
    key: c.key,
    name: c.value,
    exportName: c.value,
  }));
  return client.post('/bulk-actions/export', {
    title: `Export_Contacts_${name || id}.csv`,
    documentType: 'contact',
    locationId,
    projections: cols,
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run cli/__tests__/smartlist.test.js`
Expected: PASS (all — 9 CRUD + 10 bulk).

- [ ] **Step 5: Commit**

```bash
git add cli/commands/smartlist.js cli/__tests__/smartlist.test.js
git commit -m "feat: smartlist bulk actions (apply) + export"
```

---

### Task 4: CLI wiring — buildSmartlistClient, smartlist-cli.js, registration

**Files:**
- Modify: `cli/lib/client-builder.js` (add `buildSmartlistClient`)
- Create: `cli/commands/smartlist-cli.js`
- Modify: `cli/index.js` (import + register)

**Interfaces:**
- Consumes: `resolveProfile`, `updateProfileField`, `FIREBASE_API_KEY`, `firebase` (all present in `client-builder.js`); `createSmartlistApiClient`, `decodeUserId` (Task 1); all domain functions (Tasks 2–3).
- Produces:
  - `buildSmartlistClient(cmd) -> { client, locationId, getIdToken }`
  - `registerSmartlistCommands(program)`

This task is code + manual smoke test (the commander layer is not unit-tested in this codebase — cf. `audit-cli.js`). The domain logic it calls is already covered by Tasks 1–3.

- [ ] **Step 1: Add `buildSmartlistClient` to `client-builder.js`**

Add the import near the other client imports (top of file, after line 4):

```javascript
import { createSmartlistApiClient } from './smartlist-api-client.js';
```

Append this function (after `buildAuditClient`, end of file):

```javascript
/**
 * Build the Smart Lists API client (services/api.leadconnectorhq.com).
 * Auth: raw Firebase ID token via `token-id` header — same as the audit domain.
 * Returns getIdToken too, so the caller can derive userId for the list route.
 */
export function buildSmartlistClient(cmd) {
  const { profile, profileName, locationId, configPath } = resolveProfile(cmd);

  if (!profile.firebase_refresh_token) {
    console.error(
      'No Firebase token configured for this profile.\n' +
      'Run: ghl-unlocked auth refresh — open GHL and re-copy tokens from the Chrome extension.'
    );
    process.exit(1);
  }

  let cachedIdToken = null;
  const getIdToken = async () => {
    if (cachedIdToken) return cachedIdToken;
    const fb = await firebase.exchangeRefreshToken(profile.firebase_refresh_token, FIREBASE_API_KEY);
    updateProfileField(profileName, 'firebase_refresh_token', fb.refresh_token, configPath);
    cachedIdToken = fb.id_token;
    return cachedIdToken;
  };

  const client = createSmartlistApiClient({ getIdToken });
  return { client, locationId, getIdToken };
}
```

- [ ] **Step 2: Create `cli/commands/smartlist-cli.js`**

```javascript
import { buildSmartlistClient } from '../lib/client-builder.js';
import { decodeUserId } from '../lib/smartlist-api-client.js';
import {
  listSmartlists,
  getSmartlist,
  createSmartlist,
  updateSmartlist,
  deleteSmartlist,
  shareSmartlist,
  evalSmartlist,
  applyBulkAction,
  exportSmartlist,
  formatSmartlist,
} from './smartlist.js';

function parseData(raw) {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error(`Invalid --data JSON: ${err.message}`);
    process.exit(1);
  }
}

export function registerSmartlistCommands(program) {
  const sl = program.command('smartlist').description('Smart Lists — CRUD + mass-update contacts (internal API, Firebase token)');
  const jsonOut = (cmd) => cmd.parent.parent.opts().json;

  sl.command('list')
    .description('List smart lists (own + global) for the location')
    .action(async function () {
      const { client, locationId, getIdToken } = buildSmartlistClient(this);
      const userId = decodeUserId(await getIdToken());
      const res = await listSmartlists(client, { locationId, userId });
      if (jsonOut(this)) return console.log(JSON.stringify(res, null, 2));
      const lists = res.smartLists || [];
      lists.forEach((l) => console.log(formatSmartlist(l)));
      console.log(`\n${lists.length} smart list(s).`);
    });

  sl.command('get <id>')
    .description('Get one smart list (columns, filterSpecs, sortSpecs)')
    .action(async function (id) {
      const { client } = buildSmartlistClient(this);
      const res = await getSmartlist(client, id);
      console.log(JSON.stringify(res, null, 2));
    });

  sl.command('create')
    .description('Create a smart list (supply filterSpecs via --data; columns default if omitted)')
    .requiredOption('--name <name>', 'List name')
    .option('--data <json>', 'JSON with filterSpecs (and optionally columns)')
    .action(async function (opts) {
      const { client } = buildSmartlistClient(this);
      const res = await createSmartlist(client, { name: opts.name, data: parseData(opts.data) });
      if (jsonOut(this)) return console.log(JSON.stringify(res, null, 2));
      console.log(`Created smart list ${res.smartList && res.smartList.id}`);
    });

  sl.command('update <id>')
    .description('Update a smart list (full object via --data)')
    .requiredOption('--data <json>', 'Full smart list JSON (columns, filterSpecs, locationId)')
    .action(async function (id, opts) {
      const { client } = buildSmartlistClient(this);
      const res = await updateSmartlist(client, id, parseData(opts.data));
      if (jsonOut(this)) return console.log(JSON.stringify(res, null, 2));
      console.log(`Updated smart list ${id}`);
    });

  sl.command('delete <id>')
    .description('Delete a smart list (the list definition, not its contacts)')
    .action(async function (id) {
      const { client } = buildSmartlistClient(this);
      await deleteSmartlist(client, id);
      console.log(`Deleted smart list ${id}`);
    });

  sl.command('share <id>')
    .description('Update a smart list\'s sharing (via --data)')
    .option('--data <json>', 'Sharing JSON (e.g. {"sharedWith":[...]})')
    .action(async function (id, opts) {
      const { client } = buildSmartlistClient(this);
      await shareSmartlist(client, id, parseData(opts.data) || {});
      console.log(`Updated sharing for smart list ${id}`);
    });

  sl.command('eval <id>')
    .description('Show the contacts a smart list currently matches')
    .option('--page <n>', 'Page (1-indexed)', (v) => parseInt(v, 10), 1)
    .option('--limit <n>', 'Page size', (v) => parseInt(v, 10), 50)
    .action(async function (id, opts) {
      const { client, locationId } = buildSmartlistClient(this);
      const res = await evalSmartlist(client, id, { locationId, page: opts.page, limit: opts.limit });
      if (jsonOut(this)) return console.log(JSON.stringify(res, null, 2));
      (res.contacts || []).forEach((c) => console.log(`  ${c.id}  ${c.contactName || ''}  ${c.email || ''}`));
      console.log(`\n${(res.contacts || []).length} shown of ${res.total} total.`);
    });

  sl.command('apply <id>')
    .description('Mass-update the contacts a smart list matches')
    .option('--add-tag <tag>', 'Add a tag')
    .option('--remove-tag <tag>', 'Remove a tag')
    .option('--add-to-workflow <workflowId>', 'Add to a workflow')
    .option('--delete', 'Delete the matched contacts (requires --confirm)')
    .option('--export', 'Export matched contacts to CSV (async job)')
    .option('--data <json>', 'Raw bulkActionType/opSpecs override')
    .option('--confirm', 'Required to actually run --delete')
    .option('--dry-run', 'Resolve IDs + print payload without sending')
    .option('--limit <n>', 'Max contacts to act on', (v) => parseInt(v, 10), 500)
    .action(async function (id, opts) {
      const { client, locationId } = buildSmartlistClient(this);

      // Export is a distinct endpoint.
      if (opts.export) {
        const { smartList } = await getSmartlist(client, id);
        const res = await exportSmartlist(client, id, {
          locationId,
          name: smartList && smartList.listName,
        });
        return console.log(jsonOut(this) ? JSON.stringify(res, null, 2) : `Export job started for ${id}`);
      }

      // Pick the action.
      let action, value, data;
      if (opts.data) {
        data = parseData(opts.data);
      } else if (opts.addTag) { action = 'add-tag'; value = opts.addTag; }
      else if (opts.removeTag) { action = 'remove-tag'; value = opts.removeTag; }
      else if (opts.addToWorkflow) { action = 'add-to-workflow'; value = opts.addToWorkflow; }
      else if (opts.delete) { action = 'delete'; }
      else {
        console.error('Pick an action: --add-tag, --remove-tag, --add-to-workflow, --delete, --export, or --data');
        process.exit(1);
      }

      // Delete is irreversible: without --confirm, force dry-run.
      const isDelete = action === 'delete';
      const send = !opts.dryRun && !(isDelete && !opts.confirm);

      const out = await applyBulkAction(client, id, { action, value, data, locationId, limit: opts.limit, send });

      if (!send) {
        console.log(`DRY RUN — would act on ${out.documentIds.length} contact(s):`);
        console.log(JSON.stringify(out.payload, null, 2));
        if (isDelete && !opts.confirm) console.log('\nRe-run with --confirm to actually delete.');
        return;
      }
      console.log(jsonOut(this)
        ? JSON.stringify(out.result, null, 2)
        : `Bulk job ${out.result && out.result.bulkRequest && out.result.bulkRequest.id} queued for ${out.documentIds.length} contact(s).`);
    });
}
```

- [ ] **Step 3: Register in `cli/index.js`**

Add the import after line 22 (`registerAuditCommands`):

```javascript
import { registerSmartlistCommands } from './commands/smartlist-cli.js';
```

Add the registration after line 56 (`registerAuditCommands(program);`):

```javascript
registerSmartlistCommands(program);
```

- [ ] **Step 4: Run the full test suite + a smoke check**

Run: `npm test`
Expected: PASS — all prior tests plus the two new smartlist test files.

Run: `node cli/index.js smartlist --help`
Expected: prints the `smartlist` subcommands (list/get/create/update/delete/share/eval/apply) with no crash.

Run: `node cli/index.js smartlist list --help`
Expected: prints the `list` command help.

- [ ] **Step 5: Commit**

```bash
git add cli/lib/client-builder.js cli/commands/smartlist-cli.js cli/index.js
git commit -m "feat: wire up smartlist CLI commands"
```

---

### Task 5: Documentation

**Files:**
- Modify: `CLAUDE.md`
- Modify: `README.md`

**Interfaces:** none (docs only).

- [ ] **Step 1: Update `CLAUDE.md`**

In the opening description line, bump the domain count from `20 command domains` to `21 command domains`.

Add this block to the "All Commands" section, right after the Audit log block:

```markdown
# Smart Lists (Firebase token-id -- internal API, like audit)
smartlist list                       # own + global lists for the location
smartlist get <id>                   # columns, filterSpecs, sortSpecs
smartlist create --name <n> [--data '<json>']   # filterSpecs via --data; columns default
smartlist update <id> --data '<json>'
smartlist delete <id>                # deletes the list, not its contacts
smartlist share <id> [--data '<json>']
smartlist eval <id> [--page] [--limit]          # contacts the list matches now
smartlist apply <id> [--add-tag <t>] [--remove-tag <t>] [--add-to-workflow <id>] \
                     [--delete --confirm] [--export] [--data '<json>'] [--dry-run]
```

Under "## Rules", add a bullet:

```markdown
- Smart Lists use the Firebase token (like `audit`), not the PIT. Before `smartlist apply --delete`, dry-run first; it requires `--confirm`.
```

- [ ] **Step 2: Update `README.md`**

Add a `Smart Lists` command-reference section mirroring the CLAUDE.md block above (match the README's existing per-domain formatting), noting: auth is the Firebase token (same profile as `audit`); `apply` mass-updates the matched contacts; `--delete` needs `--confirm`; `eval` shows current matches; SMS/email/opportunities bulk types are reachable via `--data`.

- [ ] **Step 3: Verify no stale counts**

Run: `grep -rn "20 command domains\|20 domains" CLAUDE.md README.md`
Expected: no matches (all bumped to 21).

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md README.md
git commit -m "docs: document the smartlist domain"
```

---

## Self-Review

**Spec coverage:**
- List/Get/Create/Update/Delete/Share/Eval → Task 2. ✓
- Bulk `apply` (add-tag, remove-tag, add-to-workflow, delete) + export → Task 3 (logic), Task 4 (flags). ✓
- Dual-host transport + Firebase `token-id` + text-vs-JSON → Task 1. ✓
- `userId` decoded from token for list route → Task 1 (`decodeUserId`), used in Task 4. ✓
- Default columns when `--data` omits them → Task 2. ✓
- `--dry-run` everywhere + `--delete` requires `--confirm` → Task 4. ✓
- SMS/email/opportunities via `--data` → Task 3 (`applyBulkAction` data override), Task 4 (`--data`). ✓
- Missing-token guided error → Task 4 (`buildSmartlistClient`). ✓
- Malformed `--data` fails before network → Task 4 (`parseData`). ✓
- Tests mirror `__tests__` style → Tasks 1–3. ✓
- Docs (CLAUDE.md/README, domain count) → Task 5. ✓

**Placeholder scan:** No TBD/TODO; every code step shows complete code; every test step shows real assertions. ✓

**Type consistency:** `client` shape `{get, post, put}` consistent across Tasks 1–4. `applyBulkAction` returns `{documentIds, payload, result}` — used identically in Task 3 tests and Task 4 CLI. `evalSmartlist` returns `{contacts, total}` — consumed by `applyBulkAction` (`.contacts.map`) and the `eval` CLI. `buildSmartlistClient` returns `{client, locationId, getIdToken}` — matches Task 4 usage. `decodeUserId` exported from `smartlist-api-client.js`, imported in both Task 1 tests and Task 4 CLI. ✓
