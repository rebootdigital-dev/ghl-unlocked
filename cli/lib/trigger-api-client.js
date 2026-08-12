// Transport for the workflow-trigger endpoints on the internal API
// (backend.leadconnectorhq.com). Auth is the raw Firebase id token via the
// `token-id` header — the same mechanism as the audit/smartlist domains, and
// NOT the GHL session JWT the rest of the wf domain uses. Verified live: these
// endpoints reject `Authorization: Bearer <ghl_jwt>` (401) but accept `token-id`.

const BASE_URL = 'https://backend.leadconnectorhq.com';

const GHL_HEADERS = {
  channel: 'APP',
  source: 'WEB_USER',
  version: '2021-07-28',
};

export function createTriggerApiClient({ getIdToken }) {
  async function request(method, path, body) {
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

    const response = await fetch(BASE_URL + path, init);
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`API error ${response.status}: ${text}`);
    }

    // Delete may return the literal text "OK" rather than JSON.
    const contentType = response.headers.get('content-type') || '';
    return contentType.includes('application/json') ? response.json() : response.text();
  }

  return {
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body),
    put: (path, body) => request('PUT', path, body),
    delete: (path) => request('DELETE', path),
  };
}
