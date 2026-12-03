const BASE_URL = 'https://backend.leadconnectorhq.com';

// Required headers for all GHL internal API calls (confirmed via network inspection)
const GHL_HEADERS = {
  'channel': 'APP',
  'source': 'WEB_USER',
  'version': '2021-07-28',
};

export function createApiClient({ getToken, locationId }) {
  async function request(method, path, body = null) {
    const token = await getToken();

    const url = new URL(path, BASE_URL);
    if (locationId && !url.searchParams.has('locationId') && !url.searchParams.has('location_id')) {
      url.searchParams.set('locationId', locationId);
    }

    // GHL's IAM rejects the exchanged session JWT via Authorization: Bearer
    // (401 E002 / "Error calling IAM service"). The internal API accepts the
    // raw Firebase id_token via the `token-id` header instead — same path the
    // audit/smartlist/trigger clients use. getToken() returns that id_token,
    // minted from the stored Firebase refresh token, so wf CRUD auto-renews
    // and never needs a fresh Chrome-extension paste unless the refresh token
    // itself is revoked.
    const headers = {
      'token-id': token,
      'Accept': 'application/json',
      ...GHL_HEADERS,
    };

    const opts = { method, headers };

    if (body) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }

    const response = await fetch(url.toString(), opts);

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`API error ${response.status}: ${text}`);
    }

    return response.json();
  }

  // GHL user id of the signed-in user, read from the Firebase id_token claims.
  // Some internal endpoints (workflow change-status) reject a write that does
  // not say who made it (`updatedBy`). Verified 2026-11-11: this claim equals
  // the `updatedBy` stored on workflows saved from the builder.
  async function getUserId() {
    const token = await getToken();
    try {
      const claims = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
      return claims.user_id || claims.sub || null;
    } catch {
      return null;
    }
  }

  return {
    getUserId,
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body),
    put: (path, body) => request('PUT', path, body),
    patch: (path, body) => request('PATCH', path, body),
    delete: (path) => request('DELETE', path),
  };
}
