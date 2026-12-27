// Correspondence match windows: match list, invitation, leaving, status banner.
import { createAsyncMatch, listAsyncMatches, matchLink, type MatchKey, type MatchSummary } from '../game/asyncMatch';
import { pushDevice } from './turnAlerts';

const STYLE = `
.async-back { position: fixed; inset: 0; z-index: 10000; display: grid; place-items: center; background: rgb(8 10 14 / .72); font: 16px/1.4 system-ui, sans-serif; color: #f1e9d8; }
.async-box { box-sizing: border-box; width: min(92vw, 460px); max-height: 86vh; overflow: auto; padding: 20px; border: 1px solid #8a744a; border-radius: 10px; background: #1d2027; }
.async-box h2 { margin: 0 0 12px; font-size: 20px; }
.async-box p { margin: 0 0 12px; }
.async-box button, .async-box input { box-sizing: border-box; width: 100%; min-height: 48px; margin: 0 0 10px; padding: 8px 12px; border: 1px solid #8a744a; border-radius: 8px; background: #2a2f3a; color: inherit; font: inherit; text-align: left; }
.async-box button { cursor: pointer; }
.async-box button:hover, .async-box button:focus-visible { background: #3a4252; }
.async-box button:disabled { opacity: .55; cursor: default; }
.async-box button.main { background: #7a5a1e; text-align: center; }
.async-links { display: flex; gap: 8px; margin: -4px 0 14px; }
.async-links button { margin: 0; min-height: 44px; font-size: 14px; text-align: center; }
.async-box button small { display: block; opacity: .8; }
.async-badge { position: fixed; left: 50%; top: 96px; width: max-content; transform: translateX(-50%); z-index: 9000; box-sizing: border-box; max-width: 92vw; text-align: center; padding: 6px 14px; border: 1px solid #8a744a; border-radius: 8px; background: rgb(29 32 39 / .92); color: #f1e9d8; font: 14px/1.3 system-ui, sans-serif; pointer-events: none; }
@media (max-width: 600px) { .async-badge { top: 156px; } }
.async-badge.idle { display: none; }
.async-badge.good { border-color: #6fbf73; animation: async-badge-leaves .6s 6s forwards; }
@keyframes async-badge-leaves { to { opacity: 0; visibility: hidden; } }
.async-badge.bad { border-color: #e06c5a; }
`;

function addStyle(): void {
    if (document.getElementById('async-style')) return;
    const style = document.createElement('style');
    style.id = 'async-style';
    style.textContent = STYLE;
    document.head.append(style);
}

function openBox(title: string): { box: HTMLElement; close: () => void } {
    addStyle();
    document.querySelector('.async-back')?.remove();
    const back = document.createElement('div');
    back.className = 'async-back';
    const box = document.createElement('div');
    box.className = 'async-box';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', title);
    box.append(Object.assign(document.createElement('h2'), { textContent: title }));
    back.append(box);
    for (const kind of ['keydown', 'pointerdown', 'wheel']) back.addEventListener(kind, (e) => e.stopPropagation());
    document.body.append(back);
    return { box, close: () => back.remove() };
}

function addText(box: HTMLElement, text: string): void {
    box.append(Object.assign(document.createElement('p'), { textContent: text }));
}

function addButton(box: HTMLElement, label: string, run: () => void, note = '', main = false): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (main) button.className = 'main';
    if (note) button.append(Object.assign(document.createElement('small'), { textContent: note }));
    button.addEventListener('click', run);
    box.append(button);
    return button;
}

function addCopy(box: HTMLElement, label: string, link: string): void {
    const button = addButton(box, label, () => {
        const done = () => (button.textContent = 'Link copied');
        const byHand = () => window.prompt(label, link);
        if (navigator.clipboard) navigator.clipboard.writeText(link).then(done, byHand);
        else byHand();
    });
}

function addLinks(box: HTMLElement, m: MatchSummary & MatchKey): void {
    const row = document.createElement('div');
    row.className = 'async-links';
    addCopy(row, 'Copy my link', matchLink(m));
    if (m.invite) addCopy(row, "Copy my friend's link", matchLink({ id: m.id, token: m.invite }));
    box.append(row);
}

const go = (key: MatchKey): void => (window.melodanFriends ? window.melodanFriends.openMatch(key) : location.assign(matchLink(key)));

function stateText(m: MatchSummary): string {
    if (m.over) return 'Finished';
    if (!m.joined) return m.myTurn ? "Your turn; your friend hasn't opened their link yet" : "Your friend hasn't opened their link yet";
    return m.myTurn ? "It's your turn" : `${m.opponent}'s turn`;
}

export async function openAsyncPanel(notice = ''): Promise<void> {
    const { box, close } = openBox('Correspondence matches');
    if (notice) addText(box, notice);
    const list = document.createElement('div');
    list.textContent = 'Loading…';
    const alerts = document.createElement('div');
    alerts.className = 'async-alerts';
    box.append(list, alerts);
    void showAlerts(alerts);
    addButton(box, 'New match', () => void createAndInvite(), '', true);
    addButton(box, 'Close', close);
    try {
        const matches = await listAsyncMatches();
        list.textContent = '';
        for (const m of matches) {
            const label = `${m.opponent ?? 'Invited friend'} · ${m.round < 1 ? 'Commander pick' : `Round ${m.round}`}`;
            addButton(list, label, () => go(m), stateText(m)).disabled = m.over;
            if (!m.over) addLinks(list, m);
        }
        if (matches.length === 0) addText(list, 'Everyone plays whenever they want, even with the page closed.');
    } catch {
        list.textContent = 'The server is not responding.';
    }
}

async function showAlerts(area: HTMLElement, failed = false): Promise<void> {
    const state = await pushDevice().state();
    area.textContent = '';
    if (failed && state === 'off') addText(area, pushDevice().HELP.failed);
    if (state === 'blocked' || state === 'install') addText(area, pushDevice().HELP[state]);
    if (state !== 'on' && state !== 'off') return;
    const change = async () => {
        button.disabled = true;
        const answer = await (state === 'on' ? pushDevice().disable() : pushDevice().enable());
        await showAlerts(area, answer === 'failed');
    };
    const [label, note] = state === 'on' ? ['🔕 Stop notifying me', "This device is notified when it's your turn"] : ['🔔 Notify me', "A notification when it's your turn"];
    const button = addButton(area, label!, () => void change(), note);
    if (state === 'on') addTestButton(area);
}

function addTestButton(area: HTMLElement): void {
    const result = document.createElement('p');
    result.setAttribute('role', 'status');
    const button = addButton(area, '📨 Send a test', async () => {
        button.disabled = true;
        result.textContent = 'Sending…';
        result.textContent = await pushDevice().test().then(
            () => "Test sent: the notification arrives within a few seconds. If not, check the phone's notification settings.",
            (e) => (console.warn('test alert', e), 'The test was not sent. Press "Stop notifying me", then "Notify me", and try again.'),
        );
        button.disabled = false;
    }, 'A notification right now, on this device');
    area.append(result);
}

async function createAndInvite(): Promise<void> {
    try {
        const { mine, friend } = await createAsyncMatch();
        showInvite(mine, matchLink(friend));
    } catch (e) {
        console.error('async create', e);
        void openAsyncPanel('The match could not be created.');
    }
}

function showInvite(key: MatchKey, link: string): void {
    const { box } = openBox('Match created');
    addText(box, 'Send this link to your friend: they use it to get in and to come back.');
    const field = document.createElement('input');
    field.readOnly = true;
    field.value = link;
    field.setAttribute('aria-label', 'Link for your friend');
    field.addEventListener('focus', () => field.select());
    box.append(field);
    const copy = addButton(box, 'Copy link', () => {
        field.select();
        void navigator.clipboard?.writeText(link).then(() => (copy.textContent = 'Link copied'));
    });
    addButton(box, 'Pick my commander', () => go(key), '', true);
}

export function askLeave(forfeit: () => void, leave: () => void): void {
    const { box, close } = openBox('Leave the match?');
    addButton(box, 'Leave, the match is kept', leave, '', true);
    addButton(box, 'Keep playing', close);
    const giveUp = () => {
        close();
        forfeit();
    };
    addButton(box, 'Forfeit', giveUp, 'A loss, for good');
}

export function setBadge(text: string | null, kind: 'good' | 'bad' | 'wait' | 'idle' = 'wait'): void {
    let badge = document.querySelector<HTMLElement>('.async-badge');
    if (text === null) {
        badge?.remove();
        return;
    }
    addStyle();
    if (!badge) {
        badge = document.createElement('div');
        document.body.append(badge);
    }
    badge.className = `async-badge ${kind}`;
    badge.textContent = text;
}
