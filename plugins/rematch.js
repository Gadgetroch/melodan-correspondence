// Plugin "Rematch": at the end of a correspondence match, a button starts a new one against the same friend. friends-data.js creates it from the home screen.
(() => {
    const { address, state, sameName, read, write, player, post, enterAs, loadAt, openMatch, playWith } = window.melodanFriends;
    const { button, openScreen, closeScreen, statusLine } = window.melodanFriendsScreen;
    const WANTED = 'melodan-rematch';
    const UNSENT = 'melodan-async-unsent-';
    const FRESH_SECONDS = 3600;
    const SEND_WAIT_MS = 8000;
    const [id, token] = (address.searchParams.get('async') ?? '').split('.');

    const hasUnsent = () => Object.keys(localStorage).some((key) => key.startsWith(UNSENT + id));

    /** The end of the match reaches the server before we leave the page. */
    async function leave(friend) {
        const limit = Date.now() + SEND_WAIT_MS;
        while (hasUnsent() && Date.now() < limit) await new Promise((resolve) => setTimeout(resolve, 200));
        write(sessionStorage, WANTED, friend);
        loadAt(new URL('./', address).href);
    }

    async function addButton(actions) {
        const { matches } = await post('async', 'list', { matches: [{ id, token }] });
        const friend = matches[0]?.opponent;
        if (!friend || !actions.isConnected || actions.querySelector('.go-rematch')) return;
        const again = button(`Rematch against ${friend}`, () => {
            again.disabled = true;
            leave(friend);
        }, 'go-rematch');
        actions.prepend(again);
    }

    function watchEnd() {
        const seen = new WeakSet();
        new MutationObserver(() => {
            const actions = document.querySelector('.mechili-gameover .go-actions');
            if (!actions || seen.has(actions)) return;
            seen.add(actions);
            addButton(actions).catch((error) => console.warn('rematch', error));
        }).observe(document.body, { childList: true, subtree: true });
    }

    /** The friend may have asked for theirs first: join it instead of creating a second one. */
    const alreadyAsked = (friend) => state.matches.find((match) => match.with && sameName(match.with, friend) && match.round < 1 && Date.now() / 1000 - match.updated < FRESH_SECONDS);

    async function start(friend) {
        const status = statusLine();
        openScreen('rematch', 'Rematch', closeScreen, status);
        status.say(`Setting up the match against ${friend}…`);
        try {
            await enterAs(player());
            const waiting = alreadyAsked(friend);
            if (waiting) openMatch(waiting);
            else await playWith(friend);
        } catch (error) {
            console.warn('rematch', error);
            status.say(`The rematch could not be started. Use "Play with a friend".`);
        }
    }

    if (!player()) return;
    if (token) return watchEnd();
    const friend = read(sessionStorage, WANTED);
    if (!friend) return;
    sessionStorage.removeItem(WANTED);
    start(friend);
})();
