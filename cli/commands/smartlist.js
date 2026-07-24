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
    // description must be non-empty or the API returns 400 (confirmed live). The
    // GHL UI sends the workflow name here; we don't have it (that needs the JWT
    // wf domain), so we use the workflowId — non-empty and identifies the target.
    opSpecs: { opType: 'bulk-workflow-v2', note: BULK_NOTE, workflowId: value, description: value },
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
