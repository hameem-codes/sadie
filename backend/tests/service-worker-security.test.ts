/**
 * ADRAB / SADIE — Phase 02A Service Worker Security Tests
 *
 * Executes the actual `public/sw.js` inside an isolated Node `vm` Service Worker
 * harness to verify:
 * 1. `/api/` GET requests are never intercepted or cached.
 * 2. Requests containing an `Authorization` header are never intercepted or cached.
 * 3. Signed URLs with tokens/sensitive query parameters and Supabase Storage URLs
 *    are never intercepted or cached.
 * 4. Safe static frontend assets continue using Cache Storage (`sadie-omfs-v2`).
 * 5. Old caches (`sadie-omfs-v1`) are deleted during worker activation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

interface MockCacheStore {
  addedAll: string[];
  entries: Map<string, any>;
}

function createServiceWorkerHarness(
  origin = 'https://sadie-omfs.example.org',
  initialCaches: Record<string, Record<string, any>> = {}
) {
  const swPath = path.resolve('public/sw.js');
  const swCode = fs.readFileSync(swPath, 'utf8');

  const cacheStores = new Map<string, MockCacheStore>();
  for (const [name, obj] of Object.entries(initialCaches)) {
    cacheStores.set(name, { addedAll: [], entries: new Map(Object.entries(obj)) });
  }

  const deletedCaches: string[] = [];
  const listeners = new Map<string, (event: any) => void>();
  const fetchedUrls: string[] = [];

  const mockCaches = {
    async open(name: string) {
      if (!cacheStores.has(name)) {
        cacheStores.set(name, { addedAll: [], entries: new Map() });
      }
      const store = cacheStores.get(name)!;
      return {
        async addAll(urls: string[]) {
          store.addedAll.push(...urls);
          for (const u of urls) {
            store.entries.set(u, { status: 200, type: 'basic', cachedFrom: u });
          }
        },
        async put(req: { url: string }, res: any) {
          store.entries.set(req.url, res);
        },
      };
    },
    async keys() {
      return Array.from(cacheStores.keys());
    },
    async delete(name: string) {
      deletedCaches.push(name);
      return cacheStores.delete(name);
    },
    async match(req: { url: string }) {
      for (const store of cacheStores.values()) {
        if (store.entries.has(req.url)) {
          return store.entries.get(req.url);
        }
      }
      return undefined;
    },
  };

  let mockNetworkResponseFactory: (req: any) => any = (req) => ({
    status: 200,
    type: 'basic',
    url: req.url,
    headers: new Headers({ 'Content-Type': 'text/html' }),
    clone() {
      return { ...this, headers: this.headers };
    },
  });

  const sandboxSelf: any = {
    location: { origin },
    addEventListener(type: string, fn: (event: any) => void) {
      listeners.set(type, fn);
    },
    skipWaiting() {},
    clients: {
      claim() {},
      async matchAll() {
        return [];
      },
    },
  };

  const context = vm.createContext({
    self: sandboxSelf,
    location: sandboxSelf.location,
    caches: mockCaches,
    URL,
    Headers,
    console,
    fetch: async (req: any) => {
      fetchedUrls.push(req.url);
      return mockNetworkResponseFactory(req);
    },
  });

  vm.runInContext(swCode, context, { filename: 'public/sw.js' });

  async function dispatchInstall() {
    const fn = listeners.get('install');
    assert.ok(fn, 'install listener must exist');
    const promises: Promise<any>[] = [];
    fn({ waitUntil: (p: Promise<any>) => promises.push(p) });
    await Promise.all(promises);
  }

  async function dispatchActivate() {
    const fn = listeners.get('activate');
    assert.ok(fn, 'activate listener must exist');
    const promises: Promise<any>[] = [];
    fn({ waitUntil: (p: Promise<any>) => promises.push(p) });
    await Promise.all(promises);
  }

  async function dispatchFetch(
    requestUrl: string,
    options: { method?: string; headers?: Record<string, string> } = {}
  ) {
    const fn = listeners.get('fetch');
    assert.ok(fn, 'fetch listener must exist');
    let respondedWith: Promise<any> | null = null;
    const req = {
      url: requestUrl,
      method: options.method || 'GET',
      headers: new Headers(options.headers || {}),
    };
    fn({
      request: req,
      respondWith(promise: Promise<any>) {
        respondedWith = promise;
      },
    });
    const response = respondedWith ? await respondedWith : null;
    // Flush microtasks for background caches.open().then(cache.put)
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { intercepted: Boolean(respondedWith), response };
  }

  return {
    cacheStores,
    deletedCaches,
    fetchedUrls,
    setNetworkResponseFactory(fn: (req: any) => any) {
      mockNetworkResponseFactory = fn;
    },
    dispatchInstall,
    dispatchActivate,
    dispatchFetch,
  };
}

test('Service Worker Security: Never caches /api/ requests, Authorization requests, or signed URLs', async () => {
  const origin = 'https://sadie-omfs.example.org';
  const harness = createServiceWorkerHarness(origin);
  await harness.dispatchInstall();

  // 1. /api/ clinical GET requests must NEVER be intercepted or cached
  const apiCases = await harness.dispatchFetch(`${origin}/api/cases`);
  assert.strictEqual(apiCases.intercepted, false);

  const apiClinical = await harness.dispatchFetch(`${origin}/api/cases/case-001/clinical/examinations`);
  assert.strictEqual(apiClinical.intercepted, false);

  // 2. Requests carrying Authorization header must NEVER be intercepted or cached
  const authReq = await harness.dispatchFetch(`${origin}/clinical-dossier-preview`, {
    headers: { Authorization: 'Bearer secret-jwt-token' },
  });
  assert.strictEqual(authReq.intercepted, false);

  // 3. Signed download URLs with tokens or sensitive query params must NEVER be cached
  const signedLocalDownload = await harness.dispatchFetch(
    `${origin}/api/cases/case-001/files/file-001/download?token=signed.hmac.token`
  );
  assert.strictEqual(signedLocalDownload.intercepted, false);

  const genericTokenUrl = await harness.dispatchFetch(`${origin}/preview?uploadToken=abc123`);
  assert.strictEqual(genericTokenUrl.intercepted, false);

  const presignedS3Url = await harness.dispatchFetch(
    `${origin}/object?X-Amz-Signature=deadbeef&X-Amz-Credential=cred`
  );
  assert.strictEqual(presignedS3Url.intercepted, false);

  // 4. Supabase Storage / external storage URLs must NEVER be intercepted or cached
  const supabaseStorageUrl = await harness.dispatchFetch(
    'https://uwbxalyhjroizaenjzcn.supabase.co/storage/v1/object/sign/case-files/test.dcm?token=abc'
  );
  assert.strictEqual(supabaseStorageUrl.intercepted, false);

  const localStorageProxy = await harness.dispatchFetch(`${origin}/storage/v1/object/case-files/test.dcm`);
  assert.strictEqual(localStorageProxy.intercepted, false);

  // Confirm none of the sensitive URLs exist anywhere in Cache Storage
  const v2Entries = harness.cacheStores.get('sadie-omfs-v2')?.entries;
  assert.ok(v2Entries);
  for (const key of v2Entries.keys()) {
    assert.strictEqual(key.includes('/api/'), false, `Sensitive API key leaked into cache: ${key}`);
    assert.strictEqual(key.includes('token='), false, `Signed URL leaked into cache: ${key}`);
    assert.strictEqual(key.includes('/storage/'), false, `Storage URL leaked into cache: ${key}`);
  }
});

test('Service Worker Security: Preserves static asset caching and cleans up old cache versions on activate', async () => {
  const origin = 'https://sadie-omfs.example.org';
  const harness = createServiceWorkerHarness(origin, {
    'sadie-omfs-v1': {
      [`${origin}/api/cases`]: { status: 200, leaked: true },
    },
  });

  await harness.dispatchInstall();
  await harness.dispatchActivate();

  // Old v1 cache holding potentially sensitive API entries must be deleted on activate
  assert.ok(harness.deletedCaches.includes('sadie-omfs-v1'), 'activate must delete legacy sadie-omfs-v1 cache');
  assert.strictEqual(harness.cacheStores.has('sadie-omfs-v1'), false);

  // Safe static asset IS cached under sadie-omfs-v2
  const assetUrl = `${origin}/assets/main-app.js`;
  const staticFetch = await harness.dispatchFetch(assetUrl);
  assert.strictEqual(staticFetch.intercepted, true);
  assert.strictEqual(staticFetch.response?.status, 200);
  const v2Store = harness.cacheStores.get('sadie-omfs-v2');
  assert.ok(v2Store?.entries.has(assetUrl), 'Static asset should remain cacheable in sadie-omfs-v2');

  // Defense-in-depth: even if a same-origin URL returns no-store or attachment, never store in cache
  harness.setNetworkResponseFactory((req) => ({
    status: 200,
    type: 'basic',
    url: req.url,
    headers: new Headers({ 'Cache-Control': 'no-store' }),
    clone() {
      return { ...this, headers: this.headers };
    },
  }));
  const noStoreAsset = `${origin}/dynamic-report.html`;
  await harness.dispatchFetch(noStoreAsset);
  assert.strictEqual(v2Store?.entries.has(noStoreAsset), false, 'Cache-Control: no-store responses must never be cached');
});
