// The game rebuilds the whole shop and the top bar at each frame, even when nothing changes; here, three times per second at most for equal values. It also announces the match to the other scripts.
(() => {
    const REST_MS = 300;
    const REPEATED = ['setSupply', 'setShopRuneCost', 'setPhase', 'setDeploys'];
    // position of the remaining time in setPhase(round, phase, seconds…)
    const SECONDS = 2;
    const FLAG = 'mechiliTest';
    const eased = new WeakSet();

    /** Same values as a moment ago: the call is skipped. A real change goes through at once. */
    function rest(shape, name) {
        const run = shape[name];
        if (typeof run !== 'function') return;
        const last = new WeakMap();
        shape[name] = function (...given) {
            // the clock moves at each frame, its text once per second
            if (name === 'setPhase') given[SECONDS] = Math.ceil(given[SECONDS]);
            const before = last.get(this);
            const now = performance.now();
            if (before && now - before.at < REST_MS && before.given.length === given.length && before.given.every((one, i) => one === given[i])) return undefined;
            last.set(this, { given, at: now });
            return run.apply(this, given);
        };
    }

    function ease(game) {
        const shape = game?.hud && Object.getPrototypeOf(game.hud);
        if (!shape || eased.has(shape)) return Boolean(shape);
        eased.add(shape);
        for (const name of REPEATED) rest(shape, name);
        return true;
    }

    // the panel is created a little after the game object
    function follow(game) {
        easeSoon(game);
        // the other scripts wait for the match
        window.dispatchEvent?.(new CustomEvent('melodan-game', { detail: game }));
    }

    function easeSoon(game, tries = 600) {
        // for scripts that need the HUD
        if (ease(game)) window.dispatchEvent?.(new CustomEvent('melodan-hud', { detail: game.hud }));
        else if (tries > 0) window.requestAnimationFrame(() => easeSoon(game, tries - 1));
    }

    /** The game only exposes its match on test addresses, right after setting mechiliHorde: the address becomes one for the length of that line. */
    function watchGames() {
        if (location.search.includes(FLAG)) {
            let shown;
            Object.defineProperty(window, 'mechiliGame', { configurable: true, get: () => shown, set: (game) => { shown = game; if (game) follow(game); } });
            return;
        }
        let horde;
        let address = null;
        const restore = () => {
            if (address === null) return;
            history.replaceState(history.state, '', address);
            address = null;
        };
        Object.defineProperty(window, 'mechiliHorde', {
            configurable: true,
            get: () => horde,
            set(look) {
                horde = look;
                if (address !== null) return;
                const url = new URL(location.href);
                address = url.href;
                url.search += `${url.search ? '&' : '?'}${FLAG}`;
                history.replaceState(history.state, '', url.href);
                queueMicrotask(restore);
            },
        });
        Object.defineProperty(window, 'mechiliGame', { configurable: true, get: () => undefined, set(game) { restore(); if (game) follow(game); } });
    }

    try {
        watchGames();
    } catch (error) {
        console.warn('melodan-calm-shop', error);
    }
})();
