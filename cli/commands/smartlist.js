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
