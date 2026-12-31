import assert from 'node:assert/strict';
import test from 'node:test';
import {createVisibleAssetHandles} from './asset-lifetime.mjs';

const scope = (guildId = 'guild-a', boardId = 'board-a', lineageId = 'lineage-a',
  accessPeriod = 'access-a') => ({guildId, boardId, lineageId, accessPeriod});
const ref = (assetId, bytes = `bytes:${assetId}`) => ({assetId, bytes});
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return {promise, resolve, reject};
};
const tick = () => new Promise(resolve => setImmediate(resolve));

test('revalidates fast creations when an interrupted batch finishes', async () => {
  for (const interruption of ['removal', 'access', 'scope', 'dispose', 'reattach', 'partial']) {
    const slow = deferred();
    const revoked = [];
    let fastCalls = 0;
    const manager = createVisibleAssetHandles({
      createHandle: (bytes, {assetId}) => assetId === 'slow'
        ? slow.promise : `${assetId}:${++fastCalls}`,
      revokeHandle: handle => revoked.push(handle),
    });
    const batch = manager.update({scope: scope(), visibleAssets: [ref('fast'), ref('slow')]});
    await tick();
    assert.equal(manager.get('fast'), 'fast:1', interruption);

    if (interruption === 'dispose') manager.dispose();
    else if (interruption === 'access') await manager.update({scope: scope(), readAccess: false});
    else if (interruption === 'scope') await manager.update({scope: scope('other'), visibleAssets: []});
    else if (interruption === 'partial') await manager.update({scope: scope(), visibleAssets: [ref('fast')]});
    else {
      await manager.update({scope: scope(), visibleAssets: []});
      if (interruption === 'reattach') {
        await manager.update({scope: scope(), visibleAssets: [ref('fast')]});
        assert.equal(manager.get('fast'), 'fast:2');
      }
    }

    slow.resolve('slow:1');
    const result = await batch;
    assert.deepEqual(result.created, interruption === 'partial'
      ? [{assetId: 'fast', status: 'ready', handle: 'fast:1'}] : [], interruption);
    assert.equal(revoked.includes('fast:1'), interruption !== 'partial', interruption);
    assert.ok(revoked.includes('slow:1'), interruption);
    manager.dispose();
  }
});

test('shares one handle for multiple visible references and revokes on the last removal', async () => {
  const created = [];
  const revoked = [];
  const manager = createVisibleAssetHandles({
    createHandle: async (bytes, context) => {
      const handle = {bytes, context};
      created.push(handle);
      return handle;
    },
    revokeHandle: handle => revoked.push(handle),
  });
  const result = await manager.update({scope: scope(), visibleAssets: [ref('asset-a'), ref('asset-a')]});

  assert.equal(result.created.length, 1);
  assert.equal(created.length, 1);
  assert.equal(manager.get('asset-a'), created[0]);
  await manager.update({scope: scope(), visibleAssets: [ref('asset-a')]});
  assert.deepEqual(revoked, []);
  await manager.update({scope: scope(), visibleAssets: []});
  assert.deepEqual(revoked, [created[0]]);
  manager.dispose();
  assert.deepEqual(revoked, [created[0]]);
});

test('scopes colliding asset IDs by guild, board, lineage and access period', async () => {
  const createdContexts = [];
  const revoked = [];
  const manager = createVisibleAssetHandles({
    createHandle: async (bytes, context) => {
      const handle = {bytes, context};
      createdContexts.push(handle);
      return handle;
    },
    revokeHandle: handle => revoked.push(handle),
  });

  await manager.update({scope: scope(), visibleAssets: [ref('same-id', 'first')]});
  const first = manager.get('same-id');
  for (const nextScope of [
    scope('guild-b', 'board-a', 'lineage-a', 'access-a'),
    scope('guild-a', 'board-b', 'lineage-a', 'access-a'),
    scope('guild-a', 'board-a', 'lineage-b', 'access-a'),
    scope('guild-a', 'board-a', 'lineage-a', 'access-b'),
  ]) {
    await manager.update({scope: nextScope, visibleAssets: [ref('same-id', 'next')]});
    assert.notEqual(manager.get('same-id'), first);
    assert.equal(manager.get('same-id').context.guildId, nextScope.guildId);
  }
  assert.equal(createdContexts.length, 5);
  assert.equal(revoked.length, 4);
  manager.dispose();
  assert.equal(revoked.length, 5);
});

test('read withdrawal fences a late completion and starts a new access period cleanly', async () => {
  const firstCreate = deferred();
  const revoked = [];
  let calls = 0;
  const manager = createVisibleAssetHandles({
    createHandle: () => (++calls === 1 ? firstCreate.promise : Promise.resolve('new-handle')),
    revokeHandle: handle => revoked.push(handle),
  });
  const oldUpdate = manager.update({scope: scope(), visibleAssets: [ref('asset-a')]});
  await tick();
  await manager.update({scope: scope(), readAccess: false});
  firstCreate.resolve('old-handle');
  assert.deepEqual((await oldUpdate).created, []);
  assert.equal(manager.get('asset-a'), undefined);
  assert.deepEqual(revoked, ['old-handle']);

  const resumed = await manager.update({scope: scope(), visibleAssets: [ref('asset-a')]});
  assert.equal(resumed.created[0].handle, 'new-handle');
  assert.equal(manager.get('asset-a'), 'new-handle');
  manager.dispose();
});

test('late completion cannot cross board, lineage or access-period changes', async () => {
  for (const nextScope of [
    scope('guild-a', 'board-b', 'lineage-a', 'access-a'),
    scope('guild-a', 'board-a', 'lineage-b', 'access-a'),
    scope('guild-a', 'board-a', 'lineage-a', 'access-b'),
  ]) {
    const oldCreate = deferred();
    const revoked = [];
    let calls = 0;
    const manager = createVisibleAssetHandles({
      createHandle: () => (++calls === 1 ? oldCreate.promise : Promise.resolve('current')),
      revokeHandle: handle => revoked.push(handle),
    });
    const oldUpdate = manager.update({scope: scope(), visibleAssets: [ref('same-id')]});
    await tick();
    const current = await manager.update({scope: nextScope, visibleAssets: [ref('same-id')]});
    assert.equal(manager.get('same-id'), 'current');
    oldCreate.resolve('stale');
    assert.deepEqual((await oldUpdate).created, []);
    assert.equal(manager.get('same-id'), 'current');
    assert.deepEqual(revoked, ['stale']);
    assert.equal(current.created[0].handle, 'current');
    manager.dispose();
  }
});

test('isolates a partial loading failure and permits a later retry', async () => {
  const revoked = [];
  let failFirst = true;
  const manager = createVisibleAssetHandles({
    createHandle: async (bytes, {assetId}) => {
      if (assetId === 'bad' && failFirst) throw new Error('synthetic failure');
      return `${assetId}:${bytes}`;
    },
    revokeHandle: handle => revoked.push(handle),
  });
  const result = await manager.update({scope: scope(), visibleAssets: [ref('good'), ref('bad')]});

  assert.deepEqual(result.created.map(item => item.handle), ['good:bytes:good']);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].assetId, 'bad');
  assert.equal(manager.get('good'), 'good:bytes:good');
  assert.equal(manager.get('bad'), undefined);

  failFirst = false;
  const retry = await manager.update({scope: scope(), visibleAssets: [ref('good'), ref('bad')]});
  assert.deepEqual(retry.created.map(item => item.handle), ['bad:bytes:bad']);
  manager.dispose();
  assert.deepEqual(revoked, ['good:bytes:good', 'bad:bytes:bad']);
});

test('late completion after removal cannot replace an immediate reattachment', async () => {
  const oldCreate = deferred();
  const revoked = [];
  let calls = 0;
  const manager = createVisibleAssetHandles({
    createHandle: () => (++calls === 1 ? oldCreate.promise : Promise.resolve('replacement')),
    revokeHandle: handle => revoked.push(handle),
  });

  const removed = manager.update({scope: scope(), visibleAssets: [ref('asset-a')]});
  await tick();
  await manager.update({scope: scope(), visibleAssets: []});
  const attached = await manager.update({scope: scope(), visibleAssets: [ref('asset-a')]});
  assert.equal(manager.get('asset-a'), 'replacement');
  oldCreate.resolve('stale');
  assert.deepEqual((await removed).created, []);
  assert.equal(manager.get('asset-a'), 'replacement');
  assert.deepEqual(revoked, ['stale']);
  assert.equal(attached.created[0].handle, 'replacement');
  manager.dispose();
  assert.deepEqual(revoked, ['stale', 'replacement']);
});

test('repeated disposal revokes each installed handle once and fences pending work', async () => {
  const pending = deferred();
  const revoked = [];
  const manager = createVisibleAssetHandles({
    createHandle: () => pending.promise,
    revokeHandle: handle => revoked.push(handle),
  });
  const loading = manager.update({scope: scope(), visibleAssets: [ref('asset-a')]});
  await tick();
  manager.dispose();
  manager.dispose();
  pending.resolve('after-dispose');
  assert.deepEqual((await loading).created, []);
  assert.deepEqual(revoked, ['after-dispose']);
  await assert.rejects(manager.update({scope: scope()}), /disposed/);
});

test('repeated disposal revokes a ready handle only once', async () => {
  const revoked = [];
  const manager = createVisibleAssetHandles({
    createHandle: async () => 'ready-handle',
    revokeHandle: handle => revoked.push(handle),
  });
  await manager.update({scope: scope(), visibleAssets: [ref('asset-a')]});
  manager.dispose();
  manager.dispose();
  assert.deepEqual(revoked, ['ready-handle']);
});

test('rejects invalid scope and asset references before creating handles', async () => {
  let creates = 0;
  const manager = createVisibleAssetHandles({
    createHandle: async () => { creates++; return 'handle'; },
    revokeHandle() {},
  });
  await assert.rejects(manager.update({scope: {guildId: 'guild-a'}, visibleAssets: []}), /scope requires/);
  await assert.rejects(manager.update({scope: scope(), visibleAssets: [{bytes: 'x'}]}), /assetId/);
  assert.equal(creates, 0);
  manager.dispose();
});
