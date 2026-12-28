// Plugin "Invite": invite a friend, remind them and get both links, from the match list or the open match's menu. Nothing runs until you tap it.
(() => {
    const { NAME_MAX, address, state, sameName, cleanName, findFriends, player, post, enterAs, matchHref } = window.melodanFriends;
    const { element, button, row, openScreen, closeScreen, showFriends, statusLine, refill } = window.melodanFriendsScreen;
    const ERRORS = { 'too-soon': 'Reminder already sent. Wait a minute before the next one.' };
    const [openId, openToken] = (address.searchParams.get('async') ?? '').split('.');
    const leave = () => (openToken ? closeScreen() : showFriends());

    const explain = (error) => ERRORS[error.message] ?? 'The server is not answering. Try again in a moment.';
    const alerted = (name, devices) => (devices ? `✅ ${name} just got a notification.` : `${name} has not turned on notifications. Send them the link below.`);

    /** A link shown in full, to copy or send. */
    function linkLine(label, link, status, shareText = '') {
        const field = element('input', { id: `friends-link-${label.length}`, readOnly: true, value: link, onfocus: () => field.select() });
        const copy = button('Copy', async () => {
            field.select();
            try {
                await navigator.clipboard.writeText(link);
                status.say('✅ Link copied.', true);
            } catch {
                status.say('The link is selected: copy it by hand.');
            }
        });
        copy.setAttribute('aria-label', `Copy: ${label}`);
        const line = element('div', {}, element('label', { htmlFor: field.id, textContent: label }), element('div', { className: 'entry' }, field, copy));
        if (shareText && navigator.share) line.append(button('📨 Send the link', () => navigator.share({ text: `${shareText} ${link}` }).catch(() => {}), 'wide'));
        return line;
    }

    /** Sends a request to the server, then shows the match again with its result. */
    async function run(status, seat, work) {
        status.say('One moment…');
        try {
            const [text, good] = await work();
            await showMatch(seat, text, good);
        } catch (error) {
            console.warn('match invite', error);
            status.say(explain(error));
        }
    }

    const invite = (friend, match, status) => run(status, match, async () => {
        const { devices } = await post('friends', 'challenge', { name: player(), to: friend, id: match.id, token: match.invite });
        return [alerted(friend, devices), devices > 0];
    });

    const remind = (match, status) => run(status, match, async () => {
        const { devices } = await post('friends', 'remind', { name: player(), id: match.id, token: match.token });
        return [alerted(match.with, devices), devices > 0];
    });

    /** Pick the friend in the list, or type a name that has never come yet. */
    function friendPicker(match, status) {
        const input = element('input', { id: 'friends-invited', maxLength: NAME_MAX, autocomplete: 'off', spellcheck: false, placeholder: 'Their name' });
        const list = element('ul', { className: 'people' });
        const form = element('form', { noValidate: true }, element('label', { htmlFor: input.id, textContent: 'Search for a friend, or type their name' }), element('div', { className: 'entry' }, input, element('button', { type: 'submit', textContent: 'Invite', className: 'main' })));
        const fill = () => refill(list, findFriends(input.value).map(({ name }) => row(name, [], 'Invite', () => invite(name, match, status))));
        input.addEventListener('input', fill);
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            const name = cleanName(input.value);
            if (!name) return status.say("Type your friend's name.");
            if (sameName(name, player())) return status.say("That's your own name.");
            invite(state.players.find((friend) => sameName(friend.name, name))?.name ?? name, match, status);
        });
        fill();
        return element('div', {}, form, list);
    }

    async function showMatch({ id, token }, text = '', good = false, isChanging = false) {
        await enterAs(player());
        const match = state.matches.find((one) => one.id === id && one.token === token);
        if (!match) throw new Error('unknown');
        const status = statusLine();
        const canInvite = Boolean(match.invite) && !match.joined;
        const parts = [];
        if (match.with) parts.push(element('p', { textContent: match.joined || !match.invite ? `Match with ${match.with}` : `${match.with} is invited, but has not joined yet.` }));
        if (!match.myTurn) parts.push(element('p', { textContent: 'Your turn is sent, you can close the page.' }));
        if (match.with && !isChanging) parts.push(button(`🔔 Remind ${match.with}`, () => remind(match, status), 'main'));
        if (canInvite && match.with && !isChanging) parts.push(button('Invite someone else', () => showMatch(match, '', false, true).catch((error) => status.say(explain(error)))));
        if (canInvite && (!match.with || isChanging)) parts.push(friendPicker(match, status));
        parts.push(status);
        if (match.invite) parts.push(linkLine("Your friend's link", matchHref({ id, token: match.invite }), status, 'Join my match on Melodan:'));
        parts.push(linkLine('Your link, just for you', matchHref({ id, token }), status), element('p', { className: 'hint', textContent: 'Open it on another device to take your seat there.' }));
        openScreen('match', 'Invite to the match', leave, ...parts);
        status.say(text, good);
    }

    const open = (seat) => showMatch(seat).catch((error) => {
        console.warn('match invite', error);
        const status = statusLine();
        openScreen('match', 'Invite to the match', leave, status);
        status.say(explain(error));
    });

    /** The match menu is rebuilt on every opening: the entry is added at that moment. */
    function addToMenu(hud) {
        const show = hud.showPauseMenu;
        if (typeof show !== 'function') return;
        hud.showPauseMenu = function () {
            show.call(this);
            const entry = button('👥 Invite a friend', () => {
                this.hidePauseMenu();
                open({ id: openId, token: openToken });
            }, 'pause-invite');
            document.querySelector('.mechili-pause .pause-quit')?.before(entry);
        };
    }

    window.melodanInvite = open;
    if (openToken && player()) window.addEventListener('mechili:match', ({ detail }) => addToMenu(detail.game.hud));
})();
