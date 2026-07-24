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
