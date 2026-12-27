// Plugin "Notify me": the only place that subscribes this device to notifications (backend/async.php, public/sw.js); screens are in friends.js, alert-prompt.js and asyncPanel.ts.
window.melodanPush = (() => {
    const { read, write, readJson, player, post, enterAs, currentDevice } = window.melodanFriends;
    const MATCHES = 'melodan-async-matches';
    const WISH = 'melodan-push';
    const HELP = {
        install: 'On iPhone, to be notified: open your match link in Safari, tap "Share", "Add to Home Screen", then open the game from that icon.',
        blocked: 'Notifications are blocked. Tap the icon left of the site address, then "Permissions". On a phone, also check that the browser is allowed to send them.',
        failed: 'This browser refuses notifications. In Brave: Settings > Privacy, "Use Google services for push messaging".',
    };
    const isSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    /** "on", "off", "blocked", "install" (iPhone, game not yet on the Home Screen) or "unsupported". */
    async function state() {
        if (!isSupported) return isApple ? 'install' : 'unsupported';
        if (Notification.permission === 'denied') return 'blocked';
        return (await currentDevice()) ? 'on' : 'off';
    }

    /** Tells the server this device follows these matches; does nothing if not subscribed. */
    async function follow(keys) {
        const device = await currentDevice();
        if (!device || !keys.length) return;
        const sent = await Promise.allSettled(keys.map(({ id, token }) => post('async', 'subscribe', { id, token, ...device })));
        if (sent.every(({ status }) => status === 'rejected')) throw sent[0].reason;
    }

    async function subscribe() {
        await navigator.serviceWorker.register('sw.js');
        const { pushManager } = await navigator.serviceWorker.ready;
        const { key } = await post('async', 'pushKey', {});
        const options = { userVisibleOnly: true, applicationServerKey: key };
        await pushManager.subscribe(options).catch(async (error) => {
            if (error.name !== 'InvalidStateError') throw error;
            // subscribed with an old server key
            await (await pushManager.getSubscription())?.unsubscribe();
            return pushManager.subscribe(options);
        });
        write(localStorage, WISH, 'on');
        await follow(readJson(MATCHES, []));
        // friends notify by name, even before a match exists
        if (player()) await enterAs(player()).catch((error) => console.warn('push', error));
    }

    /** Call from the tap, before any "await": the browser needs a fresh gesture. Returns "on", "blocked", "off" (no answer) or "failed". */
    async function enable() {
        const answer = await Notification.requestPermission();
        if (answer !== 'granted') return answer === 'denied' ? 'blocked' : 'off';
        return subscribe().then(() => 'on', (error) => (console.warn('push', error), 'failed'));
    }

    async function disable() {
        write(localStorage, WISH, 'off');
        const worker = await navigator.serviceWorker.getRegistration();
        await (await worker?.pushManager.getSubscription())?.unsubscribe();
    }

    /** A real notification right away; fails if the server could not send it. */
    const test = async () => post('async', 'pushTest', await currentDevice());

    /** The browser sometimes silently loses the subscription: a player who wanted it is resubscribed on opening. */
    async function repair() {
        if (!isSupported || Notification.permission !== 'granted') return;
        if (await currentDevice()) return write(localStorage, WISH, 'on');
        if (read(localStorage, WISH) === 'on') await subscribe();
    }

    const repaired = repair().catch((error) => console.warn('push repair', error));

    return { HELP, state, follow, enable, disable, test, repaired };
})();
