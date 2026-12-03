import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApiClient } from '../lib/api-client.js';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('api-client', () => {
  let client;

  beforeEach(() => {
    vi.clearAllMocks();
    client = createApiClient({
      getToken: async () => 'mock_ghl_jwt',
      locationId: 'LOC_TEST',
    });
  });

  it('sends GET with token-id auth header and required GHL headers', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ workflows: [] }),
    });

    await client.get('/workflows/copyWorkflow/statusList');

    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toContain('backend.leadconnectorhq.com');
    expect(url).toContain('/workflows/copyWorkflow/statusList');
    // Internal API auths via the raw Firebase id_token in the `token-id` header,
    // NOT Authorization: Bearer (GHL IAM 401s the exchanged session JWT).
    expect(opts.headers['token-id']).toBe('mock_ghl_jwt');
    expect(opts.headers['Authorization']).toBeUndefined();
    expect(opts.headers['channel']).toBe('APP');
    expect(opts.headers['source']).toBe('WEB_USER');
    expect(opts.headers['version']).toBe('2021-07-28');
  });

  it('getUserId reads user_id from the id_token claims', async () => {
    const claims = Buffer.from(JSON.stringify({ user_id: 'USER_1', sub: 'SUB_1' })).toString('base64url');
    const c = createApiClient({ getToken: async () => `h.${claims}.s`, locationId: 'LOC_TEST' });
    expect(await c.getUserId()).toBe('USER_1');
  });

  it('getUserId returns null for a token that is not a JWT', async () => {
    expect(await client.getUserId()).toBeNull();
  });

  it('appends locationId as query param', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: [] }),
    });

    await client.get('/workflows/');

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('locationId=LOC_TEST');
  });

  it('sends POST with JSON body', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ id: 'new_action' }),
    });

    await client.post('/workflows/wf1/actions', { type: 'add_contact_tag' });

    const [, opts] = mockFetch.mock.calls[0];
    expect(opts.method).toBe('POST');
    expect(opts.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(opts.body)).toEqual({ type: 'add_contact_tag' });
  });

  it('throws on non-ok response with status', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () => 'Forbidden',
    });

    await expect(client.get('/workflows/')).rejects.toThrow('403');
  });
});
