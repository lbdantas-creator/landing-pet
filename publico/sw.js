// Dengo de Pata — aplicativo instalável (PWA).
// Páginas e arquivos: rede primeiro (sempre atual), cache como
// reserva sem internet. API nunca entra no cache.
const CACHE = 'dengo-v5';
const ESSENCIAIS = ['/', '/manifest.webmanifest', '/img/favicon.png'];

self.addEventListener('install', evento => {
    evento.waitUntil(
        caches.open(CACHE)
            .then(cache => cache.addAll(ESSENCIAIS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', evento => {
    evento.waitUntil(
        caches.keys()
            .then(nomes => Promise.all(
                nomes.filter(nome => nome !== CACHE)
                    .map(nome => caches.delete(nome))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', evento => {
    const url = new URL(evento.request.url);

    if (evento.request.method !== 'GET' ||
        url.pathname.startsWith('/api/')) {
        return;
    }

    evento.respondWith(
        fetch(evento.request)
            .then(resposta => {
                if (resposta.ok && url.origin === self.location.origin) {
                    const copia = resposta.clone();
                    caches.open(CACHE).then(cache =>
                        cache.put(evento.request, copia));
                }
                return resposta;
            })
            .catch(() => caches.match(evento.request)
                .then(guardado => guardado || caches.match('/app/')))
    );
});
