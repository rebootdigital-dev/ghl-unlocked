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
