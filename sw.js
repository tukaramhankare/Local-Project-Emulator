/* ==========================================================================
   Local Project Emulator — sw.js
   Serves every file under the __vfs__/ virtual path from Cache Storage,
   giving the loaded project folder a real same-origin runtime so relative
   fetch(), import(), and CSS url() references all resolve correctly.
   ========================================================================== */

const CACHE_NAME = 'project-files-v1';
const VFS_SEGMENT = '__vfs__/';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (!url.pathname.includes(VFS_SEGMENT)) return; // let non-project requests pass through normally

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const match = await cache.match(event.request.url);
      if (match) return match;
      return new Response(
        '404 — file not found in cached project.\n\nThis path was not part of the folder you selected, or the project references a file that does not exist locally.',
        { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
      );
    })
  );
});
