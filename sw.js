// Garde les fichiers de l'application sur l'appareil : la page s'ouvre même sans réseau, et vite quand il est faible.
// Seulement les fichiers du site. Les données, la connexion et la lecture par Claude ne passent jamais par ici.
const F = {"index.html": "4d842113026656a9546aebb4", "acces.css": "1e9d080a704e3c2297d4234d", "acces.js": "51cc6ed7b7a7197d17b9c5e4", "pointage.js": "d9755e50cec0c2bd55c3209c", "caisse.js": "a1de2c159012097ed1b3b5d5", "config.js": "2125a8780875e77d5568ad45", "vendor/claude.js": "06ea788e0b8463405f6337ab", "vendor/firebase-app-compat.js": "2ac3f051aa8c357f050c18b6", "vendor/firebase-auth-compat.js": "444be4c9e8bb4d16d2778177", "vendor/firebase-firestore-compat.js": "a0f75faf230ae93e1618625b", "vendor/inter.woff2": "7607354f1c7c3affaa83d5ef", "vendor/space-grotesk.woff2": "0640890476fc1198ab4de571"}; // fichier -> empreinte ; cette liste change à chaque mise en ligne, c'est ce qui déclenche la mise à jour
const RACINE = new URL('./', self.location).pathname, NOM = 'erratel-app', cle = f => new URL(RACINE + f + '?v=' + F[f], self.location).href;
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

async function prendre(c, f) {
  if (await c.match(cle(f))) return; // inchangé depuis la version précédente : pas retéléchargé
  const r = await fetch(RACINE + (f === 'index.html' ? '' : f), { cache: 'reload' }); if (!r.ok) throw new Error(f + ' ' + r.status);
  const b = await r.arrayBuffer();
  if (hex(await crypto.subtle.digest('SHA-256', b)).slice(0, 24) !== F[f]) throw new Error(f + ' : mise en ligne en cours'); // jamais deux versions mélangées : on réessaiera
  await c.put(cle(f), new Response(b, { headers: { 'Content-Type': r.headers.get('Content-Type') || 'application/octet-stream' } }));
}
self.addEventListener('install', e => e.waitUntil(caches.open(NOM).then(c => Promise.all(Object.keys(F).map(f => prendre(c, f)))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  const c = await caches.open(NOM), garde = new Set(Object.keys(F).map(cle)); for (const k of await c.keys()) if (!garde.has(k.url)) await c.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== self.location.origin || !u.pathname.startsWith(RACINE)) return;
  const f = u.pathname.slice(RACINE.length) || 'index.html'; if (!Object.prototype.hasOwnProperty.call(F, f)) return;
  e.respondWith(caches.open(NOM).then(c => c.match(cle(f))).then(r => r || fetch(e.request)));
});
