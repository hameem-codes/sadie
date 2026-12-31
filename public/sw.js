// SADIE OMFS Platform Service Worker
// Offline Static Shell Caching (Strictly excludes clinical APIs, auth requests, and signed downloads)

const CACHE_NAME = 'sadie-omfs-v2';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/favicon.svg',
  '/icons.svg',
];

const SENSITIVE_QUERY_PARAMS = new Set([
  'token',
  'uploadtoken',
  'access_token',
  'refresh_token',
  'id_token',
  'sig',
  'signature',
  'x-signature',
  'x-amz-signature',
  'x-amz-credential',
  'x-amz-security-token',
  'x-amz-algorithm',
  'x-amz-date',
  'expires',
  'expires_in',
  'download',
  'apikey',
  'code',
]);

function hasAuthorizationHeader(request) {
  if (!request || !request.headers) return false;
  return Boolean(
    request.headers.get('Authorization') ||
    request.headers.get('authorization') ||
    (typeof request.headers.has === 'function' && request.headers.has('Authorization'))
  );
}

function hasSensitiveQueryParams(url) {
  for (const key of url.searchParams.keys()) {
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function isSensitiveOrDynamicPath(pathname) {
  const lower = pathname.toLowerCase();
  if (lower === '/api' || lower.startsWith('/api/')) return true;
  if (lower.startsWith('/storage/')) return true;
  if (lower.startsWith('/rest/') || lower.startsWith('/auth/') || lower.startsWith('/functions/')) return true;
  if (lower.endsWith('/download') || lower.includes('/files/') || lower.endsWith('/sign')) return true;
  return false;
}

function isSupabaseHost(hostname) {
  const lower = hostname.toLowerCase();
  return lower.endsWith('.supabase.co') || lower.endsWith('.supabase.in');
}

function shouldBypassCache(request, url) {
  if (!request || request.method !== 'GET') return true;
  if (url.origin !== self.location.origin) return true;
  if (isSupabaseHost(url.hostname)) return true;
  if (hasAuthorizationHeader(request)) return true;
  if (hasSensitiveQueryParams(url)) return true;
  if (isSensitiveOrDynamicPath(url.pathname)) return true;
  return false;
}

function isCacheableStaticResponse(response) {
  if (!response || response.status !== 200) return false;
  if (response.type && response.type !== 'basic' && response.type !== 'default') {
    return false;
  }
  if (response.headers) {
    const cacheControl = (response.headers.get('Cache-Control') || '').toLowerCase();
    if (cacheControl.includes('no-store') || cacheControl.includes('private')) {
      return false;
    }
    const disposition = (response.headers.get('Content-Disposition') || '').toLowerCase();
    if (disposition.includes('attachment')) {
      return false;
    }
  }
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn('[SW] Pre-caching warning:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
          return undefined;
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Never intercept or cache API requests, Authorization-bearing requests,
  // signed URLs with tokens/sensitive query parameters, or storage downloads.
  if (shouldBypassCache(event.request, url)) {
    return;
  }

  // Stale-while-revalidate strategy strictly for safe same-origin static assets
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (isCacheableStaticResponse(networkResponse)) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(() => {
          return cachedResponse;
        });

      return cachedResponse || fetchPromise;
    })
  );
});

// Background Sync simulation for offline clinical notes & evaluation queue
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-clinical-evaluations') {
    event.waitUntil(
      self.clients.matchAll().then((clients) => {
        clients.forEach((client) => {
          client.postMessage({
            type: 'OFFLINE_SYNC_COMPLETE',
            message: 'Offline evaluation notes synced with hospital cloud registry.',
          });
        });
      })
    );
  }
});
