// L'app s'ouvre hors ligne : ses fichiers en réseau d'abord, les affiches en cache d'abord.
// À chaque modification du site, augmenter SHELL_CACHE.
const SHELL_CACHE = 'webflix-v13';
const POSTER_CACHE = 'webflix-posters-v3';
const POSTER_HOSTS = ['images.metahub.space', 'live.metahub.space', 'm.media-amazon.com', 'upload.wikimedia.org', 'thumb.wikimedia.org'];
// Les réponses opaques sont parfois comptabilisées comme plusieurs Mo chacune.
const MAX_POSTERS = 48;
const SHELL = ["./","manifest.webmanifest","icons/icon.svg","icons/icon-180.png","icons/icon-512.png"];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

// Les caches sont partagés avec les autres apps du même site : ne supprimer que les siens.
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('webflix-') && k !== SHELL_CACHE && k !== POSTER_CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function posterFirst(request) {
  const cache = await caches.open(POSTER_CACHE).catch(() => null);
  const cached = await cache?.match(request).catch(() => null);
  if (cached) return cached;
  const res = await fetch(request);
  if (cache && (res.ok || res.type === 'opaque')) {
    try {
      await cache.put(request, res.clone());
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_POSTERS)).map(k => cache.delete(k)));
    } catch {
      // Un refus de stockage ne doit jamais masquer une image bien téléchargée.
    }
  }
  return res;
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE).catch(() => null);
  try {
    const res = await fetch(request);
    if (res.ok && cache) await cache.put(request, res.clone()).catch(() => {});
    return res;
  } catch {
    return (await cache?.match(request, { ignoreSearch: true })) ?? Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // Ne pas masquer une déconnexion avec une icône en cache, ni garder les tests uniques.
  if (url.searchParams.has('wf-check')) return;
  if (POSTER_HOSTS.includes(url.hostname)) event.respondWith(posterFirst(event.request));
  else if (url.origin === self.location.origin) event.respondWith(networkFirst(event.request));
});

// Le navigateur seul peut constater qu'une réponse opaque n'est pas une image.
self.addEventListener('message', (event) => {
  const { type, url } = event.data ?? {};
  if (type !== 'poster-error' || !URL.canParse(url) || !POSTER_HOSTS.includes(new URL(url).hostname)) return;
  event.waitUntil(caches.open(POSTER_CACHE).then(cache => cache.delete(url)));
});
