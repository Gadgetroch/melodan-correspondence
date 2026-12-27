// Plugin "End deployment": in a correspondence match, always asks for confirmation, recalling what was played this round.
(() => {
    const { button, element, openScreen, closeScreen } = window.melodanFriendsScreen;
    const { token, readMatch, turnOf } = window.melodanMoves;
    const WAIT_MS = 2500;
    if (!token || window.melodanRewatch?.isActive) return;

    let isAsking = false;
    let isPassing = false;

    function end(pressed) {
        isPassing = true;
        pressed.click();
        isPassing = false;
    }

    /** The title and lines to show; without a server answer, the question is asked anyway. */
    function describe(turn) {
        if (!turn) return ['End the round?', ['Your moves could not be read back: check your army before ending.']];
        if (!turn.count) return [`Round ${turn.round}: nothing played`, ['No purchase, no talent, no move: your army will fight as it is.']];
        const lines = turn.lines.map(([title, text]) => `${title}: ${text}`);
        return [`End round ${turn.round}?`, lines.length ? lines : [`Moves played this round: ${turn.count}`]];
    }

    function ask(turn, pressed) {
        const finish = () => {
            closeScreen();
            end(pressed);
        };
        const [title, lines] = describe(turn);
        openScreen('turn-guard', title, closeScreen, ...lines.map((textContent) => element('p', { textContent })),
            button('Keep playing', closeScreen, 'main'), button('End the round', finish)).querySelector('.main').focus();
    }

    async function readTurn() {
        try {
            const slow = new Promise((_, fail) => setTimeout(fail, WAIT_MS, new Error('timeout')));
            return turnOf(await Promise.race([readMatch(), slow]));
        } catch (error) {
            console.warn('turn guard', error);
            return null;
        }
    }

    async function check(pressed) {
        isAsking = true;
        const turn = await readTurn();
        isAsking = false;
        ask(turn, pressed);
    }

    document.addEventListener('click', (event) => {
        const pressed = event.target.closest?.('.end-deploy');
        if (!pressed || isPassing) return;
        event.stopImmediatePropagation();
        event.preventDefault();
        if (!isAsking) check(pressed);
    }, true);
})();
