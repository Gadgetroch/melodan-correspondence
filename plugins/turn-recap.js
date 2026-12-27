// Plugin "Where am I": a button tells what this player played this round; it also opens the last round both have finished. Only reads backend/async.php.
(() => {
    const { readJson, write, player, matchHref, loadAt, post } = window.melodanFriends;
    const { element, button, openScreen, closeScreen, statusLine } = window.melodanFriendsScreen;
    const { id, token, keptActions, lastRound, endedRound, linesOf, readMatch, turnOf, whenCalm } = window.melodanMoves;
    const SEEN = 'melodan-recap-seen';
    const CHECK_MS = 8000;

    /** The last round to tell; null until this player has watched their battle. */
    function recapOf({ mine, theirs, opponent }) {
        const [own, other] = [keptActions(mine), keptActions(theirs)];
        const round = Math.min(endedRound(own), endedRound(other));
        const watched = lastRound(mine.filter(({ type }) => type === 'battleEnd'));
        if (round < 1 || watched < round) return null;
        return { round, sides: [['You', linesOf(own, round)], [opponent ?? 'Your friend', linesOf(other, round)]] };
    }

    const plural = (count) => `${count} move${count > 1 ? 's' : ''}`;
    const side = (name, lines, none) => element('section', { className: 'recap-side' }, element('h2', { textContent: name }),
        ...(lines.length ? lines.map(([title, text]) => element('p', {}, element('strong', { textContent: title }), text)) : [element('p', { textContent: none })]));

    let recap = null;
    let turn = null;
    let opponent = null;
    let waiting = false;

    function turnBlock() {
        const title = turn.isSent ? `Round ${turn.round}: sent` : `Round ${turn.round}: your turn`;
        const none = turn.count ? 'Only moves or placed items.' : `Nothing played${turn.isSent ? '' : ' yet'}.`;
        const block = side(title, turn.lines, none);
        if (turn.isSent) block.append(element('p', { textContent: `${opponent ?? 'Your friend'} has not finished theirs: you can still change.` }));
        return block;
    }

    /** Reopens the sent round; the game reloads on its own moves. */
    async function reopen(status) {
        status.say('One moment…');
        try {
            await post('async', 'reopen', { id, token });
            loadAt(matchHref({ id, token }));
        } catch (error) {
            console.warn('reopen', error);
            status.say(error.message === 'too-late' ? 'Too late: your friend finished their round, the battle has started.' : 'The server is not responding. Try again in a moment.');
        }
    }

    function show({ isAsked = false } = {}) {
        const parts = [];
        const status = statusLine();
        // the current round only on request: on its own, the screen tells the battle that just ended
        if (isAsked && turn) parts.push(turnBlock());
        if (isAsked && turn?.isSent) parts.push(button('✏️ Change my round', () => reopen(status)));
        if (isAsked) parts.push(...(window.melodanAlerts?.entries(status) ?? []), status);
        if (recap) {
            if (isAsked) parts.push(element('h2', { className: 'recap-last', textContent: `Last battle: round ${recap.round}` }));
            parts.push(element('div', { className: 'recap' }, ...recap.sides.map(([name, lines]) => side(name, lines, 'Nothing bought.'))));
            parts.push(button('🎬 Rewatch the battle', () => loadAt(`${matchHref({ id, token })}&rewatch`)));
        }
        openScreen('recap', isAsked ? 'Where am I' : `Round ${recap.round}`, closeScreen, ...parts, button('Continue', closeScreen, 'main')).querySelector('.main').focus();
    }

    const STYLE = `
.friends .recap { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
.friends .recap-side { padding: 10px 12px; border: 1px solid #8a744a; border-radius: 8px; background: #30353f; }
.friends .recap-side h2, .friends .recap-last { margin: 0 0 8px; font-size: 18px; }
.friends .recap-last { margin-top: 16px; text-align: center; }
.friends .recap-side p { margin: 0 0 8px; font-size: 16px; text-align: left; }
.recap-open.match-side.empty { background: #d9a441; color: #1d2027; }`;

    function labels() {
        if (document.querySelector('.mechili-topbar.battle')) return ['⚔️', 'Battle', `Round ${turn.isSent ? turn.round : turn.round - 1}`];
        if (turn.isSent) return ['✏️', 'Change', `Round ${turn.round} sent`];
        return [turn.count ? '📋' : '✋', turn.count ? plural(turn.count) : 'Nothing played', `Round ${turn.round}`];
    }

    function follow() {
        const [icon, state, round] = ['span', 'b', 'small'].map((tag) => element(tag, {}));
        icon.ariaHidden = 'true';
        const opener = button('', () => show({ isAsked: true }), 'match-side recap-open');
        opener.append(icon, state, round);
        opener.addEventListener('pointerdown', (event) => event.stopPropagation());
        document.head.append(element('style', { textContent: STYLE }));
        const draw = () => {
            if (!turn || turn.round < 1 || !document.querySelector('.async-badge')) return opener.remove();
            const texts = labels();
            [icon, state, round].forEach((one, index) => one.textContent !== texts[index] && (one.textContent = texts[index]));
            opener.setAttribute('aria-label', `Where am I: ${texts[2]}, ${texts[1]}`);
            opener.classList.toggle('empty', texts[0] === '✋');
            if (!opener.isConnected) document.body.append(opener);
        };
        setInterval(draw, 500);
        whenCalm(() => waiting, () => {
            waiting = false;
            write(localStorage, SEEN, JSON.stringify({ ...readJson(SEEN, {}), [id]: recap.round }));
            show();
        });
    }

    /** A round already told no longer opens on its own on this device. */
    async function check() {
        const answer = await readMatch();
        if (answer.over) {
            waiting = false;
            turn = null;
            return;
        }
        recap = recapOf(answer);
        turn = turnOf(answer);
        opponent = answer.opponent;
        waiting = Boolean(recap) && (readJson(SEEN, {})[id] ?? 0) < recap.round;
    }

    const refresh = () => check().catch((error) => console.warn('recap', error));

    async function watch() {
        if (document.visibilityState === 'visible') await refresh();
        setTimeout(watch, CHECK_MS);
    }

    if (!token || !player() || window.melodanRewatch?.isActive) return;
    follow();
    watch();
    window.addEventListener('melodan-moves', refresh);
})();
