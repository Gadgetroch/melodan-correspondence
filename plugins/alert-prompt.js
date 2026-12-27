// Plugin: "Notify me" for a correspondence match, as a button in the "Where am I" screen (turn-recap.js), never on top of the game.
window.melodanAlerts = (() => {
    const { HELP, state, enable, test, repaired } = window.melodanPush;
    const { element, button } = window.melodanFriendsScreen;
    let current = null;
    const refresh = async () => (current = await state());
    repaired.then(refresh);

    /** What to offer: nothing if the device is already notified, or if the player refused. */
    function entries(status) {
        if (current === 'install') return [element('p', { className: 'hint', textContent: HELP.install })];
        if (current !== 'off') return [];
        const asked = button("🔔 Notify me when it's my turn", async () => {
            const answer = await enable();
            await refresh();
            if (answer === 'off') return;
            if (answer !== 'on') return status.say(HELP[answer]);
            asked.remove();
            status.say('One moment…');
            await test().then(
                () => status.say("✅ It's on: a test notification is coming.", true),
                (error) => (console.warn('alert test', error), status.say(`It's on, but the test was not sent. Try again from "Correspondence match".`)),
            );
        });
        return [asked];
    }

    return { entries };
})();
