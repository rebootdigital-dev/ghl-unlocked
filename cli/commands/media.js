// Media library via GHL Public API v2
// Base endpoint: /medias/

export async function listMedia(client, params = {}) {
  // sortBy, sortOrder, type, altType and altId are required by the API (422 without them)
  return client.get('/medias/files', { params: { sortBy: 'createdAt', sortOrder: 'asc', type: 'file', altType: 'location', altId: client.locationId, ...params } });
}

export async function deleteMedia(client, id) {
  return client.delete(`/medias/${id}`, { params: { locationId: client.locationId } });
}
