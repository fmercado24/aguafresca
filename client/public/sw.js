// Service worker mínimo: permite instalar el sistema como aplicación y acelera la carga.
// Los datos (/api) nunca se guardan en caché: siempre se consultan al servidor.
const CACHE = 'aguafresca-v2';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((c) => c !== CACHE).map((c) => caches.delete(c))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (evento) => {
  const { request } = evento;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Archivos con hash en el nombre: nunca cambian, se sirven desde la caché.
  if (url.pathname.startsWith('/assets/')) {
    evento.respondWith(
      caches.match(request).then((guardado) => guardado || fetch(request).then((respuesta) => {
        if (respuesta.ok) {
          const copia = respuesta.clone();
          caches.open(CACHE).then((c) => c.put(request, copia));
        }
        return respuesta;
      })),
    );
    return;
  }

  // Navegación: primero la red (para recibir versiones nuevas); sin conexión, la última copia.
  // La política de privacidad es una página aparte: no debe quedar guardada como la aplicación.
  if (request.mode === 'navigate' && url.pathname !== '/privacidad') {
    evento.respondWith(
      fetch(request).then((respuesta) => {
        if (respuesta.ok) {
          const copia = respuesta.clone();
          caches.open(CACHE).then((c) => c.put('/', copia));
        }
        return respuesta;
      }).catch(() => caches.match('/').then((guardado) => guardado || Response.error())),
    );
  }
});

// Al tocar un aviso del sistema: se abre (o se trae al frente) la aplicación en la pantalla del aviso.
self.addEventListener('notificationclick', (evento) => {
  evento.notification.close();
  const destino = new URL(evento.notification.data?.enlace || '/', self.location.origin).href;
  evento.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const abierta = ventanas.find((v) => new URL(v.url).origin === self.location.origin);
    if (abierta) {
      await abierta.focus();
      return abierta.navigate(destino);
    }
    return self.clients.openWindow(destino);
  })());
});

// Aviso push: llega aunque el sistema no esté abierto (el navegador despierta este service worker).
self.addEventListener('push', (evento) => {
  let aviso = {};
  try { aviso = evento.data ? evento.data.json() : {}; } catch { aviso = { titulo: evento.data?.text() }; }
  evento.waitUntil(self.registration.showNotification(aviso.titulo || 'Gestión Fundo Entre Ríos', {
    body: aviso.detalle || '',
    icon: '/logo-192.png',
    // Silueta para la barra de estado de Android (solo usa la transparencia).
    badge: '/insignia-96.png',
    tag: aviso.id ? `aviso-${aviso.id}` : undefined,
    data: { enlace: aviso.enlace || '/' },
  }));
});
