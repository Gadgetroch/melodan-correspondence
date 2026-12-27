// The moves of a correspondence match, read and told: shared by turn-recap.js, turn-guard.js and rewatch-view.js.
(() => {
    const { address, readJson, post } = window.melodanFriends;
    const { units, techs, runes } = window.melodanNames;
    const [id, token] = (address.searchParams.get('async') ?? '').split('.');

    const unit = (key) => units[key] ?? key;
    const FAMILIES = [['buy', '🪙 Bought'], ['unlock', '🔓 Unlocked'], ['card', '🃏 Card'], ['tech', '⚔️ Talents'], ['level', '⬆️ Levels'], ['rune', '💠 Runes'], ['base', '🏰 Base'], ['sold', '💰 Sold']];
    const BASE = {
        upgradeTower: 'Building upgraded', buyDeploySlot: 'Extra purchase', buyRoundRangeBoost: 'Range for the round', buyRoundSpeedBoost: 'Speed for the round', buyRuneSlot: 'Rune slot',
        upgradeRuneWorks: 'Forge upgraded', digMoat: 'Moat', buyForgeSpell: 'Spell', forgeLight: 'Forge lit', buyWallPost: 'Posted archer', buyStrongholdArcher: 'Posted archer', buildWallWalk: 'Walkway', makeGate: 'Gate',
    };

    function cardName(key) {
        const [kind, ...rest] = (key ?? '').split(':');
        if (!key) return 'None';
        if (kind === 'u' && rest.length === 3) return `${rest[1]} × ${unit(rest[0])} level ${rest[2]}`;
        return kind === 'r' ? key.slice(2).split('+').map((part) => runes[part.split(':')[0]] ?? part).join(' + ') : key;
    }

    /** [family, label, count]; nothing for a simple move. */
    function describe(action) {
        switch (action.kind) {
            case 'buy': return ['buy', unit(action.typeId), 1];
            case 'unlockUnit': return ['unlock', unit(action.typeId), 1];
            case 'buyLevel':
            case 'buyLevelBatch': return ['level', 'Level gained', action.unitIds?.length ?? 1];
            case 'buyTech': return ['tech', `${techs[action.techId] ?? action.techId} (${unit(action.typeId)})`, 1];
            case 'buyRune': return ['rune', runes[action.itemId] ?? action.itemId, 1];
            case 'roundCard': return ['card', cardName(action.cardId), 1];
            case 'buyBoost': return ['base', action.boost === 'attack' ? 'Army attack' : 'Army HP', 1];
            case 'sellUnit': return ['sold', 'Unit', 1];
            default: return BASE[action.kind] ? ['base', BASE[action.kind], 1] : null;
        }
    }

    /** A player's moves, without the ones they undid. */
    function keptActions(log) {
        const kept = [];
        for (const entry of log) {
            if (entry.type === 'action') kept.push(entry);
            else if (entry.type === 'undo' && kept.at(-1)?.round === entry.round) kept.pop();
        }
        return kept;
    }

    const lastRound = (entries) => Math.max(-1, ...entries.map(({ round }) => round));
    const endedRound = (kept) => lastRound(kept.filter(({ action }) => action.kind === 'endDeployment'));

    function linesOf(kept, round) {
        const families = new Map();
        for (const { action } of kept.filter((entry) => entry.round === round)) {
            const [family, label, count] = describe(action) ?? [];
            if (!family) continue;
            const labels = families.get(family) ?? families.set(family, new Map()).get(family);
            labels.set(label, (labels.get(label) ?? 0) + count);
        }
        return FAMILIES.filter(([family]) => families.has(family)).map(([family, title]) => [title, [...families.get(family)].map(([label, count]) => (count > 1 ? `${count} × ${label}` : label)).join(', ')]);
    }

    let seen = '';
    let full = null;

    /** The whole match, player pictures included: read again only if the server has something new. */
    async function readFull() {
        const { matches: [state] } = await post('async', 'list', { matches: [{ id, token }] });
        const now = JSON.stringify(state);
        if (!full || now !== seen) full = await post('async', 'sync', { id, token, full: true });
        seen = now;
        return full;
    }

    /** This player's moves, including those the server has not received yet. */
    async function readMatch() {
        const known = await readFull();
        const answer = { ...known, mine: [...known.mine] };
        const unsent = readJson(`melodan-async-unsent-${id}-${answer.seat}`, null);
        if (unsent && unsent.from <= answer.mine.length) answer.mine.push(...unsent.messages.slice(answer.mine.length - unsent.from));
        return answer;
    }

    /** Where this player is: their round, and what they really played in it; the round card is forced, so it doesn't count. */
    function turnOf({ mine, myTurn }) {
        const own = keptActions(mine);
        const ended = endedRound(own);
        const round = Math.max(ended, 0) + (myTurn ? 1 : 0);
        const played = own.filter((entry) => entry.round === round && !['endDeployment', 'roundCard'].includes(entry.action.kind));
        return { round, isSent: !myTurn, count: played.length, lines: linesOf(own, round) };
    }

    // what the game still shows after the battle: health, winner portrait, card choice, end of match
    const BUSY = '.mechili-topbar.battle, .mechili-victor-face, .mechili-cards, .mechili-gameover, .friends';
    const LOOK_MS = 250;
    // looks rather than a duration: a page frozen for two seconds is not a calm page
    const CALM_LOOKS = 6;

    /** Calls "open" when "isWanted" is true and nothing moves on screen any more. */
    function whenCalm(isWanted, open) {
        let looks = 0;
        setInterval(() => {
            const calm = isWanted() && document.visibilityState === 'visible' && document.querySelector('.mechili-topbar') && !document.querySelector(BUSY);
            looks = calm ? looks + 1 : 0;
            if (looks === CALM_LOOKS) open();
        }, LOOK_MS);
    }

    window.melodanMoves = { id, token, keptActions, lastRound, endedRound, linesOf, readMatch, turnOf, whenCalm };
})();
