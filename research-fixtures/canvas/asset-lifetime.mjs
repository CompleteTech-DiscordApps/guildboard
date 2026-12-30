function scopeKey(scope) {
  const fields = ['guildId', 'boardId', 'lineageId', 'accessPeriod'];
  if (!scope || fields.some(field => typeof scope[field] !== 'string' || scope[field].length === 0)) {
    throw new TypeError('scope requires guildId, boardId, lineageId and accessPeriod');
  }
  return JSON.stringify(fields.map(field => scope[field]));
}

function assetIdOf(reference) {
  if (!reference || typeof reference.assetId !== 'string' || reference.assetId.length === 0) {
    throw new TypeError('each visible asset reference requires an assetId');
  }
  return reference.assetId;
}

// Synthetic client-side lifetime model. Bytes arrive through the caller's already
// authorized input; this helper has no fetch, storage or editor integration.
export function createVisibleAssetHandles({createHandle, revokeHandle}) {
  if (typeof createHandle !== 'function' || typeof revokeHandle !== 'function') {
    throw new TypeError('createHandle and revokeHandle callbacks are required');
  }

  let activeScopeKey;
  let activeScope;
  let entries = new Map();
  let disposed = false;

  function revoke(entry) {
    if (entry.state !== 'ready' || entry.revoked) return;
    entry.revoked = true;
    revokeHandle(entry.handle, entry.context);
  }

  function clear() {
    const previous = entries;
    entries = new Map();
    for (const entry of previous.values()) revoke(entry);
    activeScopeKey = undefined;
    activeScope = undefined;
  }

  function start(assetId, bytes, entry) {
    entry.state = 'pending';
    const context = {...activeScope, assetId};
    entry.context = context;
    return Promise.resolve().then(() => createHandle(bytes, context)).then(handle => {
      if (disposed || entries.get(assetId) !== entry || activeScopeKey !== entry.scopeKey) {
        revokeHandle(handle, context);
        return {assetId, status: 'stale'};
      }
      entry.state = 'ready';
      entry.handle = handle;
      return {assetId, status: 'ready', handle};
    }, error => {
      if (entries.get(assetId) === entry) entries.delete(assetId);
      return {assetId, status: 'failed', error};
    });
  }

  async function update({scope, visibleAssets = [], readAccess = true} = {}) {
    if (disposed) throw new Error('asset handle manager is disposed');
    if (!Array.isArray(visibleAssets)) throw new TypeError('visibleAssets must be an array');
    if (!readAccess) {
      clear();
      return {created: [], failed: [], visible: 0};
    }

    const nextScopeKey = scopeKey(scope);
    if (activeScopeKey !== nextScopeKey) {
      clear();
      activeScopeKey = nextScopeKey;
      activeScope = {...scope};
    }

    const desired = new Map();
    for (const reference of visibleAssets) {
      const assetId = assetIdOf(reference);
      if (!desired.has(assetId)) desired.set(assetId, reference.bytes);
    }

    for (const [assetId, entry] of entries) {
      if (!desired.has(assetId)) {
        entries.delete(assetId);
        revoke(entry);
      }
    }

    const pending = [];
    for (const [assetId, bytes] of desired) {
      if (entries.has(assetId)) continue;
      const entry = {scopeKey: activeScopeKey, state: 'pending', revoked: false};
      entries.set(assetId, entry);
      pending.push(start(assetId, bytes, entry).then(result => ({entry, result})));
    }
    const results = await Promise.all(pending);
    return {
      created: results.filter(({entry, result}) => result.status === 'ready' &&
        !disposed && !entry.revoked && entry.state === 'ready' &&
        entries.get(result.assetId) === entry && activeScopeKey === entry.scopeKey)
        .map(({result}) => result),
      failed: results.filter(({result}) => result.status === 'failed').map(({result}) => result),
      visible: desired.size,
    };
  }

  function get(assetId) {
    const entry = entries.get(assetId);
    return entry?.state === 'ready' ? entry.handle : undefined;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clear();
  }

  return {update, get, dispose};
}
