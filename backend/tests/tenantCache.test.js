'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const TenantCache = require('../src/services/TenantCache');

test('getOrLoadOnce — memoizes within a single request', async () => {
  TenantCache.invalidateAll();
  const req = {};
  let calls = 0;
  const loader = async () => { calls++; return { hello: 'world' }; };

  const a = await TenantCache.getOrLoadOnce(req, 'tenant', loader);
  const b = await TenantCache.getOrLoadOnce(req, 'tenant', loader);
  assert.equal(calls, 1);
  assert.equal(a, b);
});

test('getOrLoadOnce — separate keys are independent', async () => {
  const req = {};
  let aCalls = 0, bCalls = 0;
  await TenantCache.getOrLoadOnce(req, 'a', async () => { aCalls++; return 1; });
  await TenantCache.getOrLoadOnce(req, 'b', async () => { bCalls++; return 2; });
  await TenantCache.getOrLoadOnce(req, 'a', async () => { aCalls++; return 1; });
  assert.equal(aCalls, 1);
  assert.equal(bCalls, 1);
});

test('getOrLoadOnce — failed loader is NOT memoized', async () => {
  const req = {};
  let calls = 0;
  await assert.rejects(
    () => TenantCache.getOrLoadOnce(req, 'k', async () => { calls++; throw new Error('boom'); })
  );
  // Next call must retry rather than caching the rejection.
  await assert.rejects(
    () => TenantCache.getOrLoadOnce(req, 'k', async () => { calls++; throw new Error('boom'); })
  );
  assert.equal(calls, 2);
});

test('getOrLoad — caches across calls and respects TTL', async () => {
  TenantCache.invalidateAll();
  let calls = 0;
  const loader = async () => {
    calls++;
    return { client: { id: 'cid-1' }, payload: calls };
  };

  const a = await TenantCache.getOrLoad({ uid: 'u1', loader, ttlMs: 50 });
  const b = await TenantCache.getOrLoad({ uid: 'u1', loader, ttlMs: 50 });
  assert.equal(calls, 1);
  assert.equal(a.payload, b.payload);

  await new Promise(r => setTimeout(r, 70));
  await TenantCache.getOrLoad({ uid: 'u1', loader, ttlMs: 50 });
  assert.equal(calls, 2);
});

test('getOrLoad — different slugs are separate cache entries for the same uid', async () => {
  TenantCache.invalidateAll();
  let calls = 0;
  const loader = async () => { calls++; return { client: { id: 'cid-' + calls } }; };
  await TenantCache.getOrLoad({ uid: 'u1', slug: 'la-isla', loader });
  await TenantCache.getOrLoad({ uid: 'u1', slug: 'demo',    loader });
  await TenantCache.getOrLoad({ uid: 'u1', slug: 'la-isla', loader });
  assert.equal(calls, 2);
});

test('invalidateUser drops every entry for that uid only', async () => {
  TenantCache.invalidateAll();
  let calls = 0;
  const loader = async () => { calls++; return { client: { id: 'cid' } }; };

  await TenantCache.getOrLoad({ uid: 'a', loader });
  await TenantCache.getOrLoad({ uid: 'b', loader });
  TenantCache.invalidateUser('a');
  await TenantCache.getOrLoad({ uid: 'a', loader });
  await TenantCache.getOrLoad({ uid: 'b', loader });
  assert.equal(calls, 3); // a (initial) + b (initial) + a (after invalidate)
});

test('invalidateClient drops every entry for that client', async () => {
  TenantCache.invalidateAll();
  const loaderA = async () => ({ client: { id: 'shared' }, who: 'A' });
  const loaderB = async () => ({ client: { id: 'shared' }, who: 'B' });
  const loaderC = async () => ({ client: { id: 'other'  }, who: 'C' });

  await TenantCache.getOrLoad({ uid: 'a', loader: loaderA });
  await TenantCache.getOrLoad({ uid: 'b', loader: loaderB });
  await TenantCache.getOrLoad({ uid: 'c', loader: loaderC });

  const removed = TenantCache.invalidateClient('shared');
  assert.equal(removed, 2);
});
