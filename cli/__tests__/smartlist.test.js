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
  buildBulkPayload,
  applyBulkAction,
  exportSmartlist,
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
    // description must be non-empty or the API 400s (confirmed live)
    expect(p.opSpecs.description).toBeTruthy();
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
