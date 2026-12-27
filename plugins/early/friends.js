// Plugin "Play with a friend": pick a name, see your current matches, start as many as you like, even with someone who is away.
// No game code is changed: a match is created through the buttons of its "Correspondence match" window (friends-data.js).
(() => {
    const { NAME_MAX, GAME_WAIT_MS, address, state, sameName, cleanName, findFriends, read, write, readJson, player, savedName, loadAt, reloadAt, wasAllowed, post, enterAs, loadFinished, isHosting, waitFor, openMatch, watchMatch, playWith, waitingCount, inMatch } = window.melodanFriends;
    const RESUME = 'mechili-star-resume';
    const SHOWN = 'melodan-friends-shown';
    const TOLD = 'melodan-friends-told';
    const ROOM_POLL_MS = 3000;
    const REFRESH_MS = 30000;
    const ONLINE_SECONDS = 75;
    // same duration as the game's STAR_RESUME_AUTO_MS
    const RESUME_MS = 90000;
    const PLAIN_ENTRY = new Set(['', 'room', 'async']);

    const kind = [...address.searchParams.keys()].join();
    const host = address.searchParams.get('room')?.trim() ?? '';
    const isMatchLink = /^[a-f0-9]{16}\.[a-f0-9]{24}$/.test(address.searchParams.get('async') ?? '');

    let screen = null;

    // --- elements ---

    function element(tag, properties, ...children) {
        const made = Object.assign(document.createElement(tag), properties);
        made.append(...children);
        return made;
    }

    const button = (label, action, className = '') => element('button', { type: 'button', textContent: label, onclick: action, className });

    function closeButton(onClose) {
        const made = button('', onClose, 'close');
        made.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>';
        made.setAttribute('aria-label', 'Close');
        return made;
    }

    /** A whole row to tap: a name, its state, and what tapping does. */
    function row(name, details, verb, action, quiet = false) {
        const text = element('span', {}, element('strong', { textContent: name }), ...details.map((detail) => element('small', { textContent: detail })));
        const made = element('button', { type: 'button', className: quiet ? 'row quiet' : 'row', onclick: action }, text, element('span', { className: 'go', textContent: verb }));
        made.setAttribute('aria-label', [`${verb}: ${name}`, ...details].join(', '));
        return element('li', {}, made);
    }

    function openScreen(name, title, onClose, ...children) {
        screen?.remove();
        const box = element('div', { className: 'friends-box' }, element('h1', { textContent: title }), closeButton(onClose), ...children);
        screen = element('div', { className: 'friends' }, box);
        screen.dataset.screen = name;
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-label', title);
        // the game listens to keyboard and touch on the whole page
        for (const event of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'touchstart', 'wheel']) screen.addEventListener(event, (heard) => heard.stopPropagation());
        const opened = screen;
        opened.addEventListener('click', ({ target }) => target === opened && onClose());
        opened.addEventListener('keydown', ({ key }) => key === 'Escape' && onClose());
        document.body.append(opened);
        return opened;
    }

    function closeScreen() {
        screen?.remove();
        screen = null;
    }

    function statusLine() {
        const line = element('p');
        line.setAttribute('role', 'status');
        line.say = (text, good = false) => {
            if (line.textContent !== text) line.textContent = text;
            line.classList.toggle('good', good);
        };
        return line;
    }

    const isCreating = () => document.documentElement.classList.contains('friends-creating');

    /** Rebuilds a list without losing the row focused by keyboard. */
    function refill(list, rows) {
        const focused = [...list.children].findIndex((line) => line.contains(document.activeElement));
        list.replaceChildren(...rows);
        list.children[focused]?.firstChild.focus();
    }

    async function startWith(friend, status) {
        const buttons = [...screen.querySelectorAll('button')].filter((one) => !one.disabled);
        for (const one of buttons) one.disabled = true;
        status.say(`Setting up the match against ${friend}…`);
        try {
            await playWith(friend);
        } catch (error) {
            console.warn('friends', error);
            status.say('The match could not be started. Check your connection, then try again.');
            for (const one of buttons) one.disabled = false;
        }
    }

    // --- player choice ---

    /** "Who are you?": the known players, or a new name. */
    function showChoice() {
        const switching = player() !== '';
        const status = statusLine();
        const list = element('ul');
        const input = element('input', { id: 'friends-name', maxLength: NAME_MAX, autocomplete: 'nickname', spellcheck: false, value: switching ? '' : savedName() });
        const choose = async (raw) => {
            const name = cleanName(raw);
            if (!name) {
                status.say('Type your name.');
                return input.focus();
            }
            status.say('One moment…');
            try {
                // when switching player, the previous one keeps their matches
                await enterAs(name, switching && !sameName(name, player()) ? [] : undefined);
            } catch (error) {
                console.warn('friends', error);
                return status.say('The server is not answering. Try again in a moment.');
            }
            // a lobby link then goes through the invite screen
            loadAt(switching ? new URL('./', address).href : address.href);
        };
        const label = element('label', { htmlFor: input.id, textContent: 'Your name' });
        const form = element('form', { noValidate: true }, label, element('div', { className: 'entry' }, input, element('button', { type: 'submit', textContent: 'Continue', className: 'main' })));
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            choose(input.value);
        });
        const leave = () => {
            if (switching) showFriends();
            else if (kind) reloadAt(address.href);
            else closeScreen();
        };
        openScreen('choice', 'Who are you?', leave, element('p', { textContent: 'Your friends find you by your name.' }), list, form, status);
        post('friends', 'list', {}).then(({ players: known }) => {
            if (known.length) label.textContent = 'Not in the list? Type your name';
            list.replaceChildren(...known.map(({ name }) => row(name, [], "That's me", () => choose(name), true)));
        }, () => status.say('The server is not answering. Try again in a moment.'));
    }

    // --- matches and friends ---

    function since(seconds) {
        if (seconds < 60) return 'just now';
        if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
        if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
        return `${Math.round(seconds / 86400)} d ago`;
    }

    function lastSeen(ago) {
        if (ago === null) return 'Not here yet';
        return ago < ONLINE_SECONDS ? '🟢 Online' : `Seen ${since(ago)}`;
    }

    function matchRow(match) {
        const round = match.round > 0 ? `Round ${match.round}` : 'Start';
        // "updated" also moves when this player plays: only the friend's last visit says something about them
        const friend = state.players.find(({ name }) => match.with && sameName(name, match.with));
        const details = [match.myTurn ? '⚔️ Your turn' : '⏳ Their turn', friend ? `${round} · ${lastSeen(friend.ago)}` : round];
        const line = row(match.with ?? 'Friend not here yet', details, match.myTurn ? 'Play' : 'View', () => openMatch(match), !match.myTurn);
        if (match.invite && !match.joined) line.append(button('👥 Invite or remind', () => window.melodanInvite(match), 'wide'));
        return line;
    }

    const friendRow = ({ name, ago }, status) => row(name, [lastSeen(ago)], 'Play', () => startWith(name, status));

    async function enableAlerts(status, asked) {
        const { HELP, enable } = window.melodanPush;
        const answer = await enable();
        if (answer === 'off') return;
        if (answer !== 'on') return status.say(HELP[answer]);
        asked.remove();
        status.say("✅ You will be notified when it's your turn, and when a friend starts a match.", true);
    }

    /** A name is enough; if never seen here it gets confirmed, since a typo would send the match to nobody. */
    function friendForm(status) {
        const input = element('input', { id: 'friends-other', maxLength: NAME_MAX, autocomplete: 'off', spellcheck: false, placeholder: 'Their name' });
        const label = element('label', { htmlFor: input.id, textContent: 'Search for a friend, or type their name' });
        const form = element('form', { noValidate: true }, label, element('div', { className: 'entry' }, input, element('button', { type: 'submit', textContent: 'Play', className: 'main' })));
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            const name = cleanName(input.value);
            if (!name) return status.say("Type your friend's name.");
            if (sameName(name, player())) return status.say("That's your own name.");
            const known = state.players.find((friend) => sameName(friend.name, name));
            if (known) startWith(known.name, status);
            else showNewFriend(name);
        });
        return form;
    }

    function showNewFriend(name) {
        const status = statusLine();
        const text = `I'm starting a match with you on Melodan. Open ${new URL('./', address).href} and pick the name "${name}".`;
        const parts = [button('Start the match', () => startWith(name, status), 'main')];
        if (navigator.share) parts.push(button('📨 Send them a message', () => navigator.share({ text }).catch(() => {})));
        openScreen('new-friend', `Play with ${name}`, () => showFriends('new'), element('p', { textContent: `First time here. Your friend will have to open the game and pick "${name}".` }), ...parts, button('Fix the name', () => showFriends('new', name)), status);
    }

    const RESULTS = { victory: '🏆 Won', defeat: '💀 Lost', draw: '🤝 Draw' };

    function finishedRow(match) {
        const rounds = `${match.rounds} round${match.rounds === 1 ? '' : 's'} · ${since(Date.now() / 1000 - match.ts)}`;
        return row(match.with, [RESULTS[match.result] ?? 'Finished', rounds], 'Rewatch', () => watchMatch(match), true);
    }

    /** Three tabs: current matches, finished matches, and friends to start another one with. */
    function showFriends(tab = '', typed = '') {
        const status = statusLine();
        const form = friendForm(status);
        const input = form.querySelector('input');
        const friendList = element('ul', { className: 'people' });
        const nobody = element('p', { textContent: 'Nobody by that name yet. "Play" invites them under this name.' });
        const foundFriends = () => findFriends(input.value);
        const tabs = [
            { name: 'current', label: 'Current', items: () => state.matches, list: element('ul'), toRow: matchRow },
            { name: 'finished', label: 'Finished', items: () => state.finished, list: element('ul'), toRow: finishedRow },
            { name: 'new', label: 'New', items: foundFriends, list: friendList, toRow: (friend) => friendRow(friend, status), panel: element('div', {}, form, nobody, friendList) },
        ];
        for (const one of tabs) {
            one.panel ??= one.list;
            one.button = button(one.label, () => {
                tab = one.name;
                fill();
            });
        }
        const isUsable = ({ name, items }) => name === 'new' || items().length > 0;
        const fill = () => {
            // a match is being set up: the list must not move under the finger
            if (isCreating()) return;
            const shown = tabs.find((one) => one.name === tab && isUsable(one)) ?? tabs.find((one) => one.name !== 'finished' && isUsable(one));
            for (const one of tabs) {
                if (one.name !== 'new') one.button.textContent = `${one.label} (${one.items().length})`;
                one.button.disabled = !isUsable(one);
                one.button.setAttribute('aria-pressed', String(one === shown));
                one.panel.hidden = one !== shown;
                refill(one.list, one.items().map(one.toRow));
            }
            nobody.hidden = !cleanName(input.value) || foundFriends().length > 0;
        };
        const foot = element('div', { className: 'foot' }, element('p', { textContent: `You are playing as ${player()}` }), button('Change', showChoice));
        if ('Notification' in window && 'PushManager' in window && Notification.permission === 'default') {
            const alerts = button('🔔 Notify me', () => enableAlerts(status, alerts));
            foot.append(alerts);
        }
        input.value = typed;
        input.addEventListener('input', () => {
            status.say('');
            fill();
        });
        openScreen('friends', 'Play with a friend', closeScreen, element('div', { className: 'tabs' }, ...tabs.map((one) => one.button)), ...tabs.map((one) => one.panel), status, foot);
        screen.refresh = fill;
        fill();
        update();
    }

    // --- "?room=" link ---

    /** Join the host if they are there; otherwise resume a match with them, or start one that will wait for them. */
    function showInvite() {
        const status = statusLine();
        const list = element('ul');
        const live = button('Join live', () => reloadAt(address.href));
        const fresh = button('New match', () => startWith(state.players.find(({ name }) => sameName(name, host))?.name ?? host, status));
        const shown = openScreen('invite', `${host} invites you to play`, closeScreen, status, list, live, fresh);
        const isStale = () => screen !== shown || isCreating();
        const poll = async () => {
            if (isStale()) return;
            const isThere = await isHosting(host);
            if (isStale()) return;
            const ours = state.matches.filter(({ with: friend, seat }) => [friend, seat].some((name) => name && sameName(name, host)));
            refill(list, ours.map(matchRow));
            live.disabled = !isThere;
            fresh.disabled = false;
            live.classList.toggle('main', isThere);
            fresh.classList.toggle('main', !isThere && !ours.length);
            if (isThere) status.say(`✅ ${host} is waiting for you live.`, true);
            else status.say(ours.length ? `${host} is not here. Your current matches:` : `${host} is not here. Start the match: it will wait for them.`);
            setTimeout(poll, ROOM_POLL_MS);
        };
        live.disabled = fresh.disabled = true;
        status.say('One moment…');
        update().then(poll);
    }

    // --- game menu ---

    async function update() {
        if (!player()) return;
        try {
            await Promise.all([enterAs(player()), loadFinished()]);
        } catch (error) {
            return console.warn('friends', error);
        }
        const label = document.querySelector('.m-btn[data-mode="friends"] .m-label');
        if (label) label.textContent = menuLabel();
        screen?.refresh?.();
    }

    const menuLabel = () => (waitingCount() ? `Play with a friend (${waitingCount()})` : 'Play with a friend');

    async function addMenuButton() {
        const first = await waitFor(() => document.querySelector('.m-btn[data-mode="tutorial"]'), GAME_WAIT_MS);
        const entry = element('button', { className: 'm-btn' }, element('span', { className: 'm-label', textContent: menuLabel() }));
        const icon = document.querySelector('.m-btn[data-mode="multiplayer"] .m-ico');
        if (icon) entry.prepend(icon.cloneNode(true));
        entry.dataset.mode = 'friends';
        entry.addEventListener('click', () => (player() ? showFriends() : showChoice()));
        first.before(entry);
    }

    function followFriends() {
        const refresh = () => document.visibilityState === 'visible' && !inMatch() && update();
        setInterval(refresh, REFRESH_MS);
        document.addEventListener('visibilitychange', refresh);
    }

    /** True only once: a match ended without this player seeing the last battle. */
    function hasUnseenResult() {
        const last = Math.max(0, ...state.finished.filter(({ isOwn }) => !isOwn).map(({ ts }) => ts));
        if (last <= Number(read(localStorage, TOLD))) return false;
        write(localStorage, TOLD, String(last));
        return true;
    }

    /** Link to a finished match: the game only says it is over, so show the result instead. */
    async function replaceOverNotice() {
        await update();
        const [id] = address.searchParams.get('async').split('.');
        if (state.matches.some((match) => match.id === id)) return;
        (await waitFor(() => document.querySelector('.async-back'), GAME_WAIT_MS)).remove();
        showFriends('finished');
    }

    /** On the home screen, an unseen result or a waiting match shows up by itself. */
    async function greet() {
        await update();
        if (inMatch()) return;
        if (!kind && !screen && hasUnseenResult()) return showFriends('finished');
        if (kind || screen || !waitingCount() || read(sessionStorage, SHOWN)) return;
        write(sessionStorage, SHOWN, '1');
        showFriends();
    }

    // an interrupted match resumes by itself: the game handles it
    function isResuming() {
        return Date.now() - (readJson(RESUME, {}).savedAt ?? 0) <= RESUME_MS;
    }

    function start() {
        addMenuButton().catch((error) => console.warn('friends', error));
        if (needsChoice) return showChoice();
        if (needsInvite) return showInvite();
        // during a match, the game handles its own links
        if (!isMatchLink) {
            greet();
            followFriends();
        } else replaceOverNotice().catch(() => {});
    }

    // the same screens, for match-invite.js
    window.melodanFriendsScreen = { element, button, row, openScreen, closeScreen, showFriends, statusLine, refill };

    if (!PLAIN_ENTRY.has(kind)) return;
    const isAllowed = wasAllowed() || isResuming();
    const needsChoice = !isAllowed && !player();
    const isOwnRoom = !needsChoice && host !== '' && sameName(host, player());
    const needsInvite = !isAllowed && !needsChoice && host !== '' && !isOwnRoom;
    // without its link, the game loads its menu behind instead of entering right away
    if (kind && (needsChoice || needsInvite || isOwnRoom)) history.replaceState(history.state, '', address.pathname);
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
