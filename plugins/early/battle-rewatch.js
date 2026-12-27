// Plugin "Rewatch the battle": with "&rewatch", the game receives the match stopped just before the last battle. Nothing that happens there is sent to the server.
(() => {
    const address = new URL(location.href);
    const [id, token] = (address.searchParams.get('async') ?? '').split('.');
    if (!token) return;
    const isActive = address.searchParams.has('rewatch');
    const send = window.fetch;
    const reply = (data) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    const tell = (name) => window.dispatchEvent(new Event(name));
    const lastRound = (log, test) => Math.max(-1, ...log.filter(test).map(({ round }) => round));
    const endsRound = ({ round, action }) => action?.kind === 'endDeployment' || (round === 0 && action?.kind === 'chooseCard');

    window.melodanRewatch = { isActive, round: 0, isOver: false };

    // moves played offline: the game would erase them by opening the stopped match
    const hasUnsent = () => [0, 1].some((seat) => localStorage.getItem(`melodan-async-unsent-${id}-${seat}`));
    if (isActive && hasUnsent()) {
        address.searchParams.delete('rewatch');
        location.replace(address);
        return;
    }

    let real = null;

    async function open() {
        const answer = await (await send('backend/async.php?action=sync', { method: 'POST', body: JSON.stringify({ id, token, full: true }) })).json();
        if (!answer.ok || answer.over) return answer;
        const round = Math.min(lastRound(answer.mine, endsRound), lastRound(answer.theirs, endsRound));
        const mine = answer.mine.filter((entry) => entry.round < round || (entry.round === round && entry.type !== 'battleEnd'));
        window.melodanRewatch.round = round;
        real = { ...answer, mine, count: mine.length, theirs: answer.theirs.filter((entry) => entry.round <= round), chat: [] };
        return real;
    }

    async function answerSync({ from, messages = [] }) {
        if (!real) return open();
        if (messages.some(({ type }) => type === 'battleEnd')) {
            window.melodanRewatch.isOver = true;
            tell('melodan-rewatched');
        }
        const { mine, ...rest } = real;
        return { ...rest, count: from + messages.length, theirs: [] };
    }

    window.fetch = async function (target, options) {
        const action = /backend\/async\.php\?action=(\w+)/.exec(String(target?.url ?? target))?.[1];
        const isOurs = (action === 'sync' || action === 'join') && typeof options?.body === 'string';
        const body = isOurs ? JSON.parse(options.body) : null;
        if (body?.id !== id) return send.apply(this, arguments);
        if (isActive) return reply(action === 'join' ? { ok: true } : await answerSync(body));
        const answer = await send.apply(this, arguments);
        if (body.messages?.length) tell('melodan-moves');
        return answer;
    };
})();
