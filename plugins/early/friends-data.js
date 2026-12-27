// Plugin "Play with a friend": players, matches and server calls (backend/friends.php). The screens are in friends.js.
window.melodanFriends = (() => {
    const PLAYER = 'melodan-player';
    const GAME_NAME = 'mechili-user-name';
    const MATCHES = 'melodan-async-matches';
    const PASS = 'melodan-friends-pass';
    const NAME_MAX = 32;
    const GAME_WAIT_MS = 60000;
    const CREATE_WAIT_MS = 20000;
    const DEFAULT_NAME = /^Player\d{4}$/;

    const address = new URL(location.href);
    const state = { players: [], matches: [], finished: [] };
    const sameName = (one, other) => one.trim().toLowerCase() === other.trim().toLowerCase();
    /** For searching: ignores case and accents. */
    const searchable = (text) => cleanName(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const findFriends = (text) => state.players.filter(({ name }) => searchable(name).includes(searchable(text)));
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // --- browser ---

    function read(store, key) {
        try {
            return store.getItem(key) ?? '';
        } catch {
            return '';
        }
    }

    function write(store, key, value) {
        try {
            store.setItem(key, value);
        } catch {}
    }

    function readJson(key, fallback) {
        try {
            return JSON.parse(read(localStorage, key)) ?? fallback;
        } catch {
            return fallback;
        }
    }

    const player = () => read(localStorage, PLAYER);

    function cleanName(raw) {
        return Array.from(raw.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim()).slice(0, NAME_MAX).join('').trim();
    }

    function loadAt(target) {
        // the same address would not reload the page
        if (target === location.href) location.reload();
        else location.replace(target);
    }

    /** Reloads and lets the game handle the link, with no screen in front. */
    function reloadAt(target) {
        write(sessionStorage, PASS, target);
        loadAt(target);
    }

    function wasAllowed() {
        const allowed = read(sessionStorage, PASS) === address.href;
        try {
            sessionStorage.removeItem(PASS);
        } catch {}
        return allowed;
    }

    // --- server ---

    /** Prefilled name: the game's one, unless it is a default name. */
    function savedName() {
        const saved = read(localStorage, GAME_NAME);
        return DEFAULT_NAME.test(saved) ? '' : saved;
    }

    async function post(service, action, body) {
        const response = await fetch(`backend/${service}.php?action=${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const answer = await response.json();
        if (!answer.ok) throw new Error(answer.error ?? 'refused');
        return answer;
    }

    async function currentDevice() {
        try {
            if (Notification.permission !== 'granted') return undefined;
            const worker = await navigator.serviceWorker.getRegistration();
            return (await worker?.pushManager.getSubscription())?.toJSON();
        } catch {
            return undefined;
        }
    }

    /** Introduces itself to the server; this browser then knows all of this player's matches. */
    async function enterAs(name, local = readJson(MATCHES, [])) {
        const saved = read(localStorage, GAME_NAME);
        const was = DEFAULT_NAME.test(saved) ? saved : undefined;
        const answer = await post('friends', 'enter', { name, was, matches: local, device: await currentDevice() });
        state.players = answer.players;
        write(localStorage, PLAYER, answer.name);
        write(localStorage, GAME_NAME, answer.name);
        write(localStorage, MATCHES, JSON.stringify(answer.matches.map(({ id, token }) => ({ id, token }))));
        const states = answer.matches.length ? (await post('async', 'list', { matches: answer.matches })).matches : [];
        state.matches = answer.matches.flatMap((match) => {
            const current = states.find(({ id }) => id === match.id);
            return current && !current.over ? [{ ...current, ...match }] : [];
        });
        // your turn first, then the most recently played
        state.matches.sort((one, other) => other.myTurn - one.myTurn || other.updated - one.updated);
    }

    /** A finished match as seen by this player: their own record, else the opponent's one, flipped. */
    function finishedFor(name, { ts, records }) {
        const played = records.filter(({ source, hasReplay }) => source === 'player' && hasReplay);
        const own = played.find(({ names }) => sameName(names.local, name));
        const record = own ?? played.find(({ names }) => sameName(names.opponent, name));
        if (!record) return [];
        const flipped = { victory: 'defeat', defeat: 'victory' };
        const { id, side, result, rounds, names } = record;
        return [{ id, side, ts, rounds, isOwn: Boolean(own), with: own ? names.opponent : names.local, result: own ? result : (flipped[result] ?? result) }];
    }

    /** Finished matches between players, which the game records itself with all their moves. */
    async function loadFinished() {
        try {
            const response = await fetch('backend/stats.php?action=grouped&mode=mp&limit=100', { cache: 'no-store' });
            const { groups } = await response.json();
            state.finished = groups.flatMap((group) => finishedFor(player(), group));
        } catch (error) {
            console.warn('friends', error);
        }
    }

    async function isHosting(host) {
        try {
            const answer = await fetch('backend/matchmaking.php?action=list', { cache: 'no-store' });
            const { rooms } = await answer.json();
            return rooms.some((room) => room.kind === 'lobby' && sameName(room.name, host) && room.peer.startsWith('mechili-room-'));
        } catch {
            return false;
        }
    }

    // --- match ---

    async function waitFor(find, limit) {
        const end = Date.now() + limit;
        while (Date.now() < end) {
            const found = find();
            if (found) return found;
            await pause(100);
        }
        throw new Error('timeout');
    }

    /** Presses the game's buttons for the player; returns the friend's seat. */
    async function createMatch() {
        const root = document.documentElement;
        root.classList.add('friends-creating');
        try {
            (await waitFor(() => document.querySelector('.m-btn[data-mode="async"]'), GAME_WAIT_MS)).click();
            (await waitFor(() => document.querySelector('.async-box button.main'), CREATE_WAIT_MS)).click();
            const field = await waitFor(() => document.querySelector('.async-box input[readonly]'), CREATE_WAIT_MS);
            const [id, token] = new URL(field.value).searchParams.get('async').split('.');
            return { id, token };
        } finally {
            document.querySelector('.async-back')?.remove();
            root.classList.remove('friends-creating');
        }
    }

    /** The game's viewer, which replays the match round by round. */
    const watchMatch = ({ id, side }) => loadAt(new URL(`./?watch=${id}&side=${side}`, address).href);

    const matchHref = ({ id, token }) => new URL(`./?async=${id}.${token}`, address).href;

    // these plugins are only useful inside a match: on the menu they stopped right away
    const MATCH_PLUGINS = ['battle-rewatch', 'match-invite', 'moves', 'rematch', 'turn-guard', 'turn-recap'];
    const inMatch = () => new URL(location.href).searchParams.has('async');
    let isUsed = inMatch();

    const runAgain = (name) => new Promise((resolve, reject) => {
        const { src } = document.querySelector(`script[src$="/${name}.js"]`);
        document.head.append(Object.assign(document.createElement('script'), { src, async: false, onload: resolve, onerror: () => reject(new Error(name)) }));
    });

    /** Opens the match without reloading the page: the game prepares its units only once. */
    async function openHere(target) {
        isUsed = true;
        address.href = target;
        history.replaceState(history.state, '', target);
        await Promise.all(MATCH_PLUGINS.map(runAgain));
        window.melodanFriendsScreen.closeScreen();
        document.querySelector('.async-back')?.remove();
        // game still loading: it will read the address itself
        await window.melodanEnter?.();
    }

    function openMatch(match) {
        const target = matchHref(match);
        if (isUsed) return reloadAt(target);
        openHere(target).catch((error) => {
            console.warn('friends', error);
            reloadAt(target);
        });
    }

    async function playWith(friend) {
        const theirs = await createMatch();
        const mine = readJson(MATCHES, []).find(({ id }) => id === theirs.id);
        await post('friends', 'challenge', { name: player(), to: friend, ...theirs });
        openMatch(mine);
    }

    const waitingCount = () => state.matches.filter(({ myTurn }) => myTurn).length;

    return { NAME_MAX, GAME_WAIT_MS, address, state, sameName, cleanName, findFriends, matchHref, inMatch, read, write, readJson, player, savedName, loadAt, reloadAt, wasAllowed, post, currentDevice, enterAs, loadFinished, isHosting, waitFor, openMatch, watchMatch, playWith, waitingCount };
})();
