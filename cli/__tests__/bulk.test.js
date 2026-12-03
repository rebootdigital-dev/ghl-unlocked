import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  parseEvery,
  parseDays,
  parseWindow,
  zonedToUtc,
  buildSchedule,
  buildCreateRequest,
  simulateDrip,
  checkPlan,
  tagFilters,
  searchAll,
  listBulkActions,
  getBulkAction,
  controlBulkAction,
  describeSchedule,
  SEARCH_PAGE_SIZE,
} from '../commands/bulk.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => {
  const j = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/bulk-actions', name), 'utf8'));
  delete j._captured;
  return j;
};

describe('bulk parsing', () => {
  it('parseEvery reads minutes, hours and days', () => {
    expect(parseEvery('16m')).toEqual({ n: 16, type: 'minutes' });
    expect(parseEvery('16')).toEqual({ n: 16, type: 'minutes' });
    expect(parseEvery('2h')).toEqual({ n: 2, type: 'hours' });
    expect(parseEvery('1 day')).toEqual({ n: 1, type: 'days' });
    expect(() => parseEvery('soon')).toThrow();
  });

  it('parseDays reads ranges, lists and keywords in GHL order', () => {
    expect(parseDays('mon-fri')).toEqual(['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(parseDays('fri,mon')).toEqual(['mon', 'fri']);
    expect(parseDays('sat-mon')).toEqual(['mon', 'sat', 'sun']);
    expect(parseDays('all')).toHaveLength(7);
    expect(() => parseDays('funday')).toThrow();
  });

  it('parseWindow accepts 24h and am/pm', () => {
    expect(parseWindow('09:30-17:00')).toEqual({ start: '09:30', end: '17:00' });
    expect(parseWindow('9:30am-5pm')).toEqual({ start: '09:30', end: '17:00' });
    expect(() => parseWindow('17:00-09:00')).toThrow();
  });

  it('zonedToUtc converts Eastern wall time across DST', () => {
    expect(new Date(zonedToUtc('2026-11-30 09:30', 'US/Eastern')).toISOString()).toBe('2026-11-30T14:30:00.000Z');
    expect(new Date(zonedToUtc('2026-07-01 09:30', 'US/Eastern')).toISOString()).toBe('2026-07-01T13:30:00.000Z');
  });
});

describe('bulk create request matches the captured GHL requests', () => {
  const base = {
    op: 'add-to-workflow',
    value: 'WORKFLOW_ID',
    workflowName: 'Example Workflow | Send Opener',
    locationId: 'LOCATION_ID',
    documentIds: ['CONTACT_1'],
  };

  it('drip', () => {
    const schedule = buildSchedule({
      mode: 'drip', tz: 'US/Eastern', start: '2026-11-30 09:30', batch: '2', every: '17m', days: 'mon-fri', window: '09:30-17:00',
    });
    const body = buildCreateRequest({ ...base, title: 'ghl-unlocked capture test (cancel me)', schedule });
    expect(JSON.stringify(body)).toBe(JSON.stringify(fixture('create-drip.request.json')));
  });

  it('scheduled', () => {
    const schedule = buildSchedule({ mode: 'scheduled', tz: 'US/Eastern', start: '2026-11-30 09:30' });
    const body = buildCreateRequest({ ...base, title: 'ghl-unlocked capture test 2 scheduled (cancel me)', schedule });
    expect(JSON.stringify(body)).toBe(JSON.stringify(fixture('create-scheduled.request.json')));
  });

  it('now keeps the existing NOW envelope', () => {
    const body = buildCreateRequest({ ...base, title: 't', schedule: buildSchedule({ mode: 'now' }) });
    expect(body.scheduleType).toBe('NOW');
    expect(body.scheduleStartAt).toBeUndefined();
    expect(body.sprintSchedule).toBeUndefined();
  });

  it('refuses a schedule on ops the UI only runs now', () => {
    const schedule = buildSchedule({ mode: 'scheduled', tz: 'US/Eastern', start: '2026-11-30 09:30' });
    expect(() => buildCreateRequest({ ...base, op: 'add-tag', value: 'x', title: 't', schedule })).toThrow(/only run now/);
  });

  it('requires a title, a value and contacts', () => {
    expect(() => buildCreateRequest({ ...base, title: '' })).toThrow(/title/);
    expect(() => buildCreateRequest({ ...base, value: '', title: 't' })).toThrow(/workflowId/);
    expect(() => buildCreateRequest({ ...base, documentIds: [], title: 't' })).toThrow(/No contacts/);
  });

  it('drip needs a window', () => {
    expect(() => buildSchedule({ mode: 'drip', tz: 'US/Eastern', start: '2026-11-30 09:30', batch: 1, every: '16m' })).toThrow(/window/);
  });
});

describe('drip simulation and checks', () => {
  const plan = (over = {}) => buildSchedule({
    mode: 'drip', tz: 'US/Eastern', start: '2026-11-06 09:30', batch: 1, every: '16m', days: 'mon-fri', window: '09:30-17:00', ...over,
  }).plan;

  it('28 contacts at 1 per 16 min from 9:30 end at 4:42 pm the same day', () => {
    const t = simulateDrip(plan(), 28);
    expect(t).toHaveLength(28);
    expect(new Date(t[27]).toISOString()).toBe('2026-11-06T21:42:00.000Z');
  });

  it('spills past the window to the next allowed day (Friday -> Monday)', () => {
    const t = simulateDrip(plan(), 30);
    // batch 29 would be 16:58 Fri (inside), batch 30 at 17:14 -> Monday 09:30
    expect(new Date(t[28]).toISOString()).toBe('2026-11-06T21:58:00.000Z');
    expect(new Date(t[29]).toISOString()).toBe('2026-11-09T14:30:00.000Z');
    const c = checkPlan(plan(), { contactCount: 30, nowMs: 0 });
    expect(c.warnings.join(' ')).toMatch(/past the first day/);
  });

  it('a start before the window waits for it', () => {
    const t = simulateDrip(plan({ start: '2026-11-06 07:00' }), 1);
    expect(new Date(t[0]).toISOString()).toBe('2026-11-06T14:30:00.000Z');
  });

  it('--min-gap refuses batches over 1, short intervals, and all-at-once', () => {
    expect(checkPlan(plan({ batch: 2 }), { contactCount: 4, minGapMinutes: 15, nowMs: 0 }).errors).toHaveLength(1);
    expect(checkPlan(plan({ every: '10m' }), { contactCount: 4, minGapMinutes: 15, nowMs: 0 }).errors).toHaveLength(1);
    expect(checkPlan(plan(), { contactCount: 28, minGapMinutes: 15, nowMs: 0 }).errors).toHaveLength(0);
    expect(checkPlan({ mode: 'now' }, { contactCount: 5, minGapMinutes: 15 }).errors).toHaveLength(1);
  });
});

describe('bulk API calls', () => {
  let client;
  beforeEach(() => {
    client = { get: vi.fn(), post: vi.fn(), put: vi.fn() };
  });

  it('tagFilters matches the smart-list filter shape', () => {
    expect(tagFilters(['a', 'b'])).toEqual([{ group: 'AND', filters: [
      { field: 'tags', operator: 'contains', value: ['a'] },
      { field: 'tags', operator: 'contains', value: ['b'] },
    ] }]);
  });

  it('searchAll pages until a short page and de-duplicates', async () => {
    const page = (n, start) => ({ contacts: Array.from({ length: n }, (_, i) => ({ id: `c${start + i}` })), total: SEARCH_PAGE_SIZE + 3 });
    client.post.mockResolvedValueOnce(page(SEARCH_PAGE_SIZE, 0)).mockResolvedValueOnce(page(3, SEARCH_PAGE_SIZE));
    const out = await searchAll(client, { filters: tagFilters(['x']), locationId: 'L' });
    expect(out).toHaveLength(SEARCH_PAGE_SIZE + 3);
    expect(client.post.mock.calls[1][1].page).toBe(2);
    expect(client.post.mock.calls[0][0]).toBe('/contacts/search/2');
  });

  it('listBulkActions sends the captured fetch shape', async () => {
    client.post.mockResolvedValueOnce({ list: [] });
    await listBulkActions(client, { locationId: 'LOCATION_ID', tz: 'US/Eastern', days: 184, limit: 21, nowMs: Date.parse('2026-11-06T15:00:00Z') });
    const [p, body] = client.post.mock.calls[0];
    expect(p).toBe('/bulk-actions/request/fetch');
    expect(body).toEqual(fixture('list.request.json'));
  });

  it('getBulkAction finds by id in the list', async () => {
    client.post.mockResolvedValueOnce({ list: [fixture('list-item.drip-cancelled.json')] });
    const b = await getBulkAction(client, 'BULK_ID', { locationId: 'L', tz: 'US/Eastern' });
    expect(b.status).toBe('cancelled');
    expect(describeSchedule(b, 'US/Eastern')).toMatch(/^drip 2 every 17 minutes, mon,tue,wed,thu,fri 09:30-17:00/);
  });

  it('controlBulkAction PUTs {} to the action path and rejects unknown actions', async () => {
    client.put.mockResolvedValueOnce(fixture('control.responses.json').cancel);
    const r = await controlBulkAction(client, 'BULK_ID', 'cancel');
    expect(client.put).toHaveBeenCalledWith('/bulk-actions/request/BULK_ID/cancel', {});
    expect(r.code).toBe('MESSAGES_BULK_ACTION_CANCELLED');
    expect(() => controlBulkAction(client, 'BULK_ID', 'delete')).toThrow();
  });
});
