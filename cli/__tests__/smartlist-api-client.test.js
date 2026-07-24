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
