// Receives "your turn" from the server (backend/push.php), even with the page closed, and keeps the assets/ files for fast.js: their name changes with their content.
const NAME = 'melodan-assets';
const ICONS = 'melodan-icon';
const ICON = 'favicon-256.png';
// white silhouette: Android accepts nothing else in the status bar
const BADGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAQAAABIkb+zAAAEi0lEQVR42u2c623jMAyA2UNHEZAbhcV1FBbtKAqaUVQ0ozBAduH9SOr6IUuURDktEOXXFYnMT6b59j0I/O71B+4Ad4A7wG2XA9/0e/n+oIgEQYFNPk68eLmsUL/P+B9f27HQBsKzjJcJAI42ZPHiOok/F17E2wCAyGJjewiU5aLMvQpaAB/Z3Fah3OL01wHcSKmVAE7iy0qh4uLHHmKUMLm+EgAmP1sqVKuFWt8dk98jPQBKenEDhEvu61bFZ/1DnLsHbVbbq46Gyq6nsxIFJ5L4sGJnzqpXFiB9ofrHOX8wVcf1GIkujrCLRh17OMC5IeYBOK3snFrH8mDuDU7R754bxL+sHQCcYL+y/3KdYA+H1QNhYMCyx42afAAJDernm5XnsoMvfeC8mU+mJgAUERYRKjd5YTMEVlg0ztsMP4tSLRG4EoA1cXi4iusiJpA2AYj7fZr+Kn2DeXDxPRCcwrVNQ3pcxgm58+HVp6IdIYjBSvvOaYaMsxOjzlaoGSB/anTr85fmC5OB/rMEIeE6JLgJgo+YS7cdQCuCj1p8t5UKtSJ8BQHfjvEmAPUIPEtW3GDna1SIYGMEnoUlWOzYZnGZpSuiitABm3yDbwUoQyBFpMNbA+gRSJVZlAGQBYAOgZSJUShN923C4hwCqfM6LDt/K4A5glsVnzNpaSgtt9jVndeKsVSUVeufAbQGmCPECoW5Ur3eE4RUZc5KkXAmPhmG2NAHIPUQYlP1enUvkG0Q0ChDXvRR+zTx1mv/beKH5U59+pDTcJkUd431lr8/wLRy443Se47v1EP8udWn5D3QlXldSYPDTnwcBORM/a9SfGsAilgevorIye/ziuAuZwAeDedOCN4n/Zzj0O/ZAcAOGP7OfnEAN/RhEF5HjY0jgLIf1FH3YxMYaVtEQqVtXLsRgvWADQ06nJ0Bpm4oqCPVHwLgZrUGVxBs/wAAjfgdEbYSvxtCH8uzIYJdhytUZG3ulgBcHDJbt0iqATAS/rqbdHkKAC5ekiIDMVzRvzdEeBBNjEPJKZM9vBVGTQifs6GOyyDJ4TpUUjm5WzdnVTc94a1mklorBdSQ/IckBNkAhC7DZ7rdVQh/krrP8C+pf60DUOlprPchW6gav/fwXjEgZrsCYC2Ah1fFYNixM8AOPoFqrBCWl/i6TTJmfHxLmUkMXpZgFQKWAKQttHU8WdDO0wH47GnYAugbGk5jRv2otLE++Wm5jgVFm6wVyos/jl5gdSS1z3oFH/ULi7cldIVWq9lFLO/Nx54BNxQA9VMKzrAtxfUINXMi1u+ahZa7cMkHcHDZDs7gkhHQCZ6bY6CY39c/fTt4GT1/RQ0HNhx6jU2pVtyDxwRn7G8fnWzPAWBS256vFzhetQTBTYxvkXsJXU4/VSyIDUYpEhoXeV1wm9dEqcwPp5N6HqnRadGc6PVybpgo78c12T/XJPXcYV69NN139Tkxbqb7Kb/gWnLir/UEz5tGPW+TClLTK+mnqwHbdp3habg61he28AbKs6wahZbSIm0eMs9rEg6OubLlw/2/JrkD3AF+9/oPWDvUosRGfLIAAAAASUVORK5CYII=';
const MAIN = /\/assets\/main-[^/]+\.js$/;

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(caches.open(ICONS).then((kept) => kept.add(ICON)).catch(() => {}));
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// a new game version: the old one's files are of no more use
async function dropOldVersion(kept, url) {
    if (MAIN.test(url) && (await kept.keys()).some((old) => MAIN.test(old.url))) {
        await Promise.all((await kept.keys()).map((old) => kept.delete(old)));
    }
}

async function serve(event) {
    const { request } = event;
    const kept = await caches.open(NAME).catch(() => null);
    const known = await kept?.match(request.url).catch(() => null);
    if (known) return known;
    const answer = await fetch(request);
    // storage full or refused: the game loads as before
    if (kept && answer.status === 200 && answer.type === 'basic') {
        const copy = answer.clone();
        event.waitUntil(dropOldVersion(kept, request.url).then(() => kept.put(request.url, copy)).catch(() => {}));
    }
    return answer;
}

self.addEventListener('fetch', (event) => {
    const { method, url, headers } = event.request;
    const { origin, pathname } = new URL(url);
    if (method === 'GET' && origin === self.location.origin && pathname.startsWith('/assets/') && !headers.has('range')) event.respondWith(serve(event));
});

const openPages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });
const shows = (page, match) => page.url.includes(`async=${match}.`);

// game closed, the browser has forgotten the site password: the picture is read from the device, not the server
async function iconUrl() {
    try {
        const bytes = new Uint8Array(await (await caches.match(ICON)).arrayBuffer());
        let text = '';
        for (const byte of bytes) text += String.fromCharCode(byte);
        return `data:image/png;base64,${btoa(text)}`;
    } catch {
        return ICON;
    }
}

self.addEventListener('push', (event) => {
    // no content: device subscribed before encryption
    const { match = '', title = 'Melodan', body = "It's your turn.", link = './?async=list' } = event.data?.json() ?? {};
    event.waitUntil((async () => {
        const watched = match && (await openPages()).some((page) => page.visibilityState === 'visible' && shows(page, match));
        await self.registration.showNotification(title, {
            body,
            icon: await iconUrl(),
            badge: BADGE,
            tag: match || 'turn',
            renotify: true,
            data: { match, link },
            // Safari removes the permission if nothing is shown: match already on screen, show it without sound
            ...(watched ? { silent: true } : {}),
        });
        // one notification per waiting match; turn-count.js recounts on opening
        const waiting = (await self.registration.getNotifications()).filter(({ data }) => data?.match).length;
        if (waiting) await self.navigator.setAppBadge?.(waiting).catch(() => {});
    })());
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const { match, link } = event.notification.data;
    event.waitUntil((async () => {
        const playing = match && (await openPages()).find((page) => shows(page, match));
        await (playing ? playing.focus() : self.clients.openWindow(link));
    })());
});
