// Bulk actions: create (now / scheduled / drip), list, status, pause, resume, cancel.
//
// Every request shape here was captured from the GHL web app on 2026-11-06
// (a test sub-account and test contact, actions cancelled before running).
// Fixtures: cli/__tests__/fixtures/bulk-actions/. Docs: docs/bulk-actions.md.
//
//   POST /bulk-actions/request                 create
//   POST /bulk-actions/request/fetch           list (date range, optional status/opType)
//   PUT  /bulk-actions/request/{id}/pause      body {}
//   PUT  /bulk-actions/request/{id}/resume     body {}
//   PUT  /bulk-actions/request/{id}/cancel     body {}
//
// Auth is the Firebase id token (`token-id` header), same client as smartlist.
// Scheduling (SCHEDULED / DRIP) is only confirmed for add-to-workflow; the GHL
// UI offers no schedule for tag actions, so this module refuses to build one.

export const SEARCH_PAGE_SIZE = 100;
export const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// --- Operations -------------------------------------------------------------

export const BULK_OPS = {
  'add-to-workflow': {
    needsValue: 'workflowId',
    schedulable: true,
    build: ({ value, title, workflowName }) => ({
      bulkActionType: 'bulk-workflow-v2',
      opSpecs: {
        opType: 'bulk-workflow-v2',
        note: title,
        workflowId: value,
        // The UI sends the workflow name; it must be non-empty or GHL 400s.
        description: workflowName || value,
      },
    }),
  },
  'add-tag': {
    needsValue: 'tag',
    schedulable: false,
    build: ({ value, title }) => ({
      bulkActionType: 'bulk-tag-add-v2',
      opSpecs: { opType: 'bulk-tag-add-v2', note: title, tags: [value] },
    }),
  },
  'remove-tag': {
    needsValue: 'tag',
    schedulable: false,
    build: ({ value, title }) => ({
      bulkActionType: 'bulk-tag-remove-v2',
      opSpecs: { opType: 'bulk-tag-remove-v2', note: title, tags: [value] },
    }),
  },
  delete: {
    needsValue: null,
    schedulable: false,
    destructive: true,
    build: () => ({ bulkActionType: 'bulk-delete-v2', opSpecs: { opType: 'bulk-delete-v2' } }),
  },
};

// --- Parsing ----------------------------------------------------------------

/** "16m" | "2h" | "1d" | "16" (minutes) -> { n, type } in GHL's batchRepeatType words. */
export function parseEvery(raw) {
  const m = String(raw).trim().toLowerCase().match(/^(\d+)\s*(m|min|mins|minutes?|h|hrs?|hours?|d|days?)?$/);
  if (!m) throw new Error(`Can't read --every "${raw}". Use e.g. 16m, 2h, 1d.`);
  const n = parseInt(m[1], 10);
  if (n < 1) throw new Error('--every must be at least 1.');
  const u = (m[2] || 'm')[0];
  return { n, type: u === 'h' ? 'hours' : u === 'd' ? 'days' : 'minutes' };
}

export function everyToMinutes({ n, type }) {
  return type === 'hours' ? n * 60 : type === 'days' ? n * 1440 : n;
}

/** "mon-fri" | "mon,wed,fri" | "all" | "weekdays" -> ["mon",...] in week order. */
export function parseDays(raw) {
  const s = String(raw || 'all').trim().toLowerCase();
  if (s === 'all' || s === 'every') return ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  if (s === 'weekdays') return ['mon', 'tue', 'wed', 'thu', 'fri'];
  const out = new Set();
  for (const part of s.split(',').map((p) => p.trim()).filter(Boolean)) {
    const range = part.split('-').map((p) => p.trim().slice(0, 3));
    for (const d of range) if (!DAY_NAMES.includes(d)) throw new Error(`Unknown day "${d}" in --days.`);
    if (range.length === 1) out.add(range[0]);
    else {
      let i = DAY_NAMES.indexOf(range[0]);
      const end = DAY_NAMES.indexOf(range[1]);
      for (let guard = 0; guard < 7; guard++) {
        out.add(DAY_NAMES[i]);
        if (i === end) break;
        i = (i + 1) % 7;
      }
    }
  }
  // GHL's own order: mon..sun
  return ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].filter((d) => out.has(d));
}

function toHHMM(raw) {
  const m = String(raw).trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) throw new Error(`Can't read time "${raw}". Use 09:30, 17:00, 9:30am or 5pm.`);
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2] || '0', 10);
  if (m[3] === 'pm' && h < 12) h += 12;
  if (m[3] === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) throw new Error(`Time out of range: "${raw}".`);
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** "09:30-17:00" | "9:30am-5pm" -> { start: "09:30", end: "17:00" } */
export function parseWindow(raw) {
  const parts = String(raw).split('-');
  if (parts.length !== 2) throw new Error(`Can't read --window "${raw}". Use 09:30-17:00.`);
  const start = toHHMM(parts[0]);
  const end = toHHMM(parts[1]);
  if (start >= end) throw new Error('--window start must be before its end.');
  return { start, end };
}

// --- Time zones (no dependencies; Intl does the work) ------------------------

/** Wall-clock parts of an instant in a time zone. */
export function zonedParts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return {
    y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second,
    weekday: p.weekday.toLowerCase().slice(0, 3),
  };
}

/** "YYYY-MM-DD HH:MM" in tz -> epoch ms. */
export function zonedToUtc(local, tz) {
  const m = String(local).trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}:\d{2}\s*(?:am|pm)?)$/i);
  if (!m) throw new Error(`Can't read date "${local}". Use "YYYY-MM-DD HH:MM", e.g. "2026-11-09 09:30".`);
  const [hh, mm] = toHHMM(m[4]).split(':').map(Number);
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], hh, mm);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(guess, tz);
    const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
    guess += wall - asUtc;
  }
  return guess;
}

export function formatLocal(ms, tz) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(new Date(ms));
}

// --- Schedule ---------------------------------------------------------------

/**
 * Build the schedule part of a create request.
 *   { mode: 'now' }
 *   { mode: 'scheduled', start, tz }
 *   { mode: 'drip', start, tz, batch, every, days, window }
 * Returns { fields, plan } where fields merge into the request body and plan
 * is a parsed form the preview and simulator use.
 */
export function buildSchedule(opts) {
  const mode = opts.mode || 'now';
  if (mode === 'now') return { fields: { scheduleType: 'NOW' }, plan: { mode } };

  if (!opts.tz) throw new Error('A time zone is required for a scheduled or drip action.');
  if (!opts.start) throw new Error('--start is required for a scheduled or drip action.');
  const startMs = zonedToUtc(opts.start, opts.tz);
  const scheduleStartAt = new Date(startMs).toISOString();

  if (mode === 'scheduled') {
    return {
      fields: {
        scheduleType: 'SCHEDULED',
        scheduleStartAt,
        locationTimeZone: opts.tz,
        sprintSchedule: { processAllAtSchedule: true },
      },
      plan: { mode, startMs, tz: opts.tz },
    };
  }

  if (mode !== 'drip') throw new Error(`Unknown schedule mode "${mode}".`);
  const batch = parseInt(opts.batch, 10);
  if (!(batch >= 1)) throw new Error('--drip needs a batch size of 1 or more.');
  const every = typeof opts.every === 'object' ? opts.every : parseEvery(opts.every);
  const days = Array.isArray(opts.days) ? opts.days : parseDays(opts.days);
  if (!days.length) throw new Error('--days selects no days.');
  if (!opts.window) throw new Error('--window is required for a drip (e.g. 09:30-17:00).');
  const window = typeof opts.window === 'object' ? opts.window : parseWindow(opts.window);

  return {
    fields: {
      scheduleType: 'DRIP',
      scheduleStartAt,
      locationTimeZone: opts.tz,
      sprintSchedule: {
        batchRepeatAfter: every.n,
        batchQuantity: batch,
        batchRepeatType: every.type,
        batchExecutionDays: days,
        batchExecutionStartTime: window.start,
        batchExecutionEndTime: window.end,
      },
    },
    plan: { mode, startMs, tz: opts.tz, batch, every, days, window },
  };
}

function minutesOfDay(p) {
  return p.h * 60 + p.mi;
}
function hhmmToMin(s) {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}

/** Next instant >= ms that falls on an allowed day inside the window. */
function nextAllowed(ms, plan) {
  const ws = hhmmToMin(plan.window.start);
  const we = hhmmToMin(plan.window.end);
  let t = ms;
  for (let guard = 0; guard < 15; guard++) {
    const p = zonedParts(t, plan.tz);
    const mod = minutesOfDay(p);
    if (plan.days.includes(p.weekday) && mod >= ws && mod < we) return t;
    if (plan.days.includes(p.weekday) && mod < ws) return t + (ws - mod) * 60000 - p.s * 1000;
    // jump to the window start of the next day
    t = t + (1440 - mod + ws) * 60000 - p.s * 1000;
  }
  throw new Error('No allowed send time found in the next two weeks; check --days and --window.');
}

/**
 * Estimate when each batch fires. This is our model of GHL's drip, not GHL's
 * own scheduler: batches every interval from the start, and a batch that lands
 * outside the days/window waits for the next opening.
 */
export function simulateDrip(plan, contactCount) {
  const batches = Math.ceil(contactCount / plan.batch);
  const step = everyToMinutes(plan.every) * 60000;
  const times = [];
  let t = plan.startMs;
  for (let i = 0; i < batches; i++) {
    t = nextAllowed(t, plan);
    times.push(t);
    t += step;
  }
  return times;
}

/** Warnings and hard refusals for a plan. */
export function checkPlan(plan, { contactCount, minGapMinutes, nowMs = Date.now() } = {}) {
  const warnings = [];
  const errors = [];
  if (plan.mode === 'now') {
    if (minGapMinutes && contactCount > 1) {
      errors.push(`--min-gap ${minGapMinutes}m: "now" sends all ${contactCount} at once. Use --drip 1 --every ${minGapMinutes}m.`);
    }
    return { warnings, errors, times: [] };
  }
  if (plan.startMs < nowMs) warnings.push('The start time is in the past; GHL may start it right away.');
  if (plan.mode === 'scheduled') {
    if (minGapMinutes && contactCount > 1) {
      errors.push(`--min-gap ${minGapMinutes}m: a scheduled action sends all ${contactCount} at once. Use --drip.`);
    }
    return { warnings, errors, times: [plan.startMs] };
  }
  const times = simulateDrip(plan, contactCount);
  if (minGapMinutes) {
    if (plan.batch > 1) errors.push(`--min-gap ${minGapMinutes}m: batch size ${plan.batch} sends ${plan.batch} at once. Use --drip 1.`);
    if (everyToMinutes(plan.every) < minGapMinutes) {
      errors.push(`--min-gap ${minGapMinutes}m: --every is only ${everyToMinutes(plan.every)} min.`);
    }
  }
  const first = zonedParts(times[0], plan.tz);
  const last = zonedParts(times[times.length - 1], plan.tz);
  if (first.y !== last.y || first.mo !== last.mo || first.d !== last.d) {
    warnings.push(`The drip runs past the first day: last batch about ${formatLocal(times[times.length - 1], plan.tz)}.`);
  }
  if (times[0] !== plan.startMs) {
    warnings.push(`The start is outside the days/window; first batch about ${formatLocal(times[0], plan.tz)}.`);
  }
  return { warnings, errors, times };
}

// --- Request body -----------------------------------------------------------

export function buildCreateRequest({ op, value, title, workflowName, locationId, documentIds, schedule }) {
  const def = BULK_OPS[op];
  if (!def) throw new Error(`Unknown bulk operation "${op}". Use: ${Object.keys(BULK_OPS).join(', ')}.`);
  if (def.needsValue && !value) throw new Error(`${op} needs a ${def.needsValue}.`);
  if (!title) throw new Error('A --title is required (it shows on the Bulk Actions page).');
  if (!documentIds || !documentIds.length) throw new Error('No contacts selected.');
  const fields = (schedule && schedule.fields) || { scheduleType: 'NOW' };
  if (fields.scheduleType !== 'NOW' && !def.schedulable) {
    throw new Error(`${op} can only run now: GHL's UI offers no schedule for it, so none is sent.`);
  }
  const { bulkActionType, opSpecs } = def.build({ value, title, workflowName });
  // Key order follows the captured UI request.
  const body = { bulkActionType, title, scheduleType: fields.scheduleType, locationId, opSpecs, documentSource: 'search' };
  if (fields.scheduleStartAt) body.scheduleStartAt = fields.scheduleStartAt;
  if (fields.locationTimeZone) body.locationTimeZone = fields.locationTimeZone;
  if (fields.sprintSchedule) body.sprintSchedule = fields.sprintSchedule;
  body.documentIds = documentIds;
  return body;
}

// --- Contact sources --------------------------------------------------------

/** Filters for /contacts/search/2: every tag must be present (AND). Shape copied from a saved smart list. */
export function tagFilters(tags) {
  return [{ group: 'AND', filters: tags.map((t) => ({ field: 'tags', operator: 'contains', value: [t] })) }];
}

/** Page through /contacts/search/2 and return every matching contact. */
export async function searchAll(client, { filters, locationId, max = 5000 }) {
  const out = [];
  for (let page = 1; ; page++) {
    const res = await client.post('/contacts/search/2', {
      filters, locationId, page, pageLimit: SEARCH_PAGE_SIZE, sort: [], includeTotal: true,
    });
    const batch = res.contacts || [];
    out.push(...batch);
    if (batch.length < SEARCH_PAGE_SIZE || out.length >= (res.total ?? Infinity) || out.length >= max) break;
  }
  const seen = new Set();
  return out.filter((c) => (seen.has(c.id) ? false : seen.add(c.id)));
}

// --- API calls --------------------------------------------------------------

export function createBulkAction(client, body) {
  return client.post('/bulk-actions/request', body);
}

function ymd(ms, tz) {
  const p = zonedParts(ms, tz);
  return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** List bulk actions created in the last `days` days (contacts only), newest first. */
export async function listBulkActions(client, { locationId, tz, days = 30, limit = 50, status = null, opType = null, nowMs = Date.now() }) {
  const res = await client.post('/bulk-actions/request/fetch', {
    from: `${ymd(nowMs - days * 86400000, tz)} 00:00:00`,
    locationId,
    timezone: tz,
    to: `${ymd(nowMs + 86400000, tz)} 23:59:59`,
    documentType: 'contact',
    limit,
    status,
    opType,
    userId: null,
  });
  return res.list || [];
}

export async function getBulkAction(client, id, opts) {
  const list = await listBulkActions(client, { ...opts, days: opts.days || 90, limit: 200 });
  return list.find((b) => b.id === id) || null;
}

export const CONTROL_ACTIONS = ['pause', 'resume', 'cancel'];

export function controlBulkAction(client, id, action) {
  if (!CONTROL_ACTIONS.includes(action)) throw new Error(`Unknown control "${action}".`);
  return client.put(`/bulk-actions/request/${id}/${action}`, {});
}

// --- Display ----------------------------------------------------------------

export function describeSchedule(b, tz) {
  const s = b.sprintSchedule || {};
  const zone = s.locationTimezone || tz;
  const start = s.startAt ? formatLocal(Date.parse(s.startAt), zone) : '';
  if (b.scheduleType === 'DRIP') {
    return `drip ${s.batchQuantity} every ${s.batchRepeatAfter} ${s.batchRepeatType}, ` +
      `${(s.batchExecutionDays || []).join(',')} ` +
      `${s.batchExecutionStartTime ? `${s.batchExecutionStartTime}-${s.batchExecutionEndTime}` : 'any time'}, from ${start}`;
  }
  if (b.scheduleType === 'SCHEDULED') return `scheduled ${start}`;
  return 'now';
}

export function formatBulkRow(b, tz) {
  const done = b.processedCount ?? (b.stats && b.stats.processed) ?? 0;
  const total = b.totalCount ?? (b.stats && b.stats.total) ?? '?';
  return `  ${String(b.id).padEnd(22)} ${String(b.status).padEnd(10)} ${String(done).padStart(4)}/${String(total).padEnd(5)} ` +
    `${String(b.operationType || b.opType || '').padEnd(18)} ${b.title}\n${' '.repeat(26)}${describeSchedule(b, tz)}`;
}
