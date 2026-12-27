// Plugin "Matches waiting for you": their count in the tab title and on the installed game's icon. Only reads backend/async.php.
(() => {
    const { address, readJson, post } = window.melodanFriends;
    const MATCHES = 'melodan-async-matches';
    const CHECK_MS = 60000;
    const openId = () => (address.searchParams.get('async') ?? '').split('.')[0];
    const title = document.title;

    async function findWaiting() {
        const matches = readJson(MATCHES, []);
        if (!matches.length) return new Set();
        const { matches: states } = await post('async', 'list', { matches });
        return new Set(states.filter(({ myTurn, over }) => myTurn && !over).map(({ id }) => id));
    }

    /** A notification already handled, or about the match on screen, has nothing left to say. */
    async function dropAnswered(waiting) {
        const worker = await navigator.serviceWorker?.getRegistration();
        for (const notification of (await worker?.getNotifications()) ?? []) {
            const match = notification.data?.match;
            if (match && (match === openId() || !waiting.has(match))) notification.close();
        }
    }

    function show(waiting) {
        const count = waiting.size;
        document.title = count ? `(${count}) ${title}` : title;
        const badge = count ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.();
        badge?.catch(() => {});
        if (document.visibilityState === 'visible') dropAnswered(waiting).catch((error) => console.warn('turn count', error));
    }

    // with no network, the last known count stays displayed
    const check = () => findWaiting().then(show, (error) => console.warn('turn count', error));

    check();
    setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', check);
})();
