// Correspondence match: this browser is both referee and player, the server (backend/async.php) only keeps the moves.
import { Game } from './game';
import type { Action, LoggedAction } from './actions';
import type { GuestSession, NetMessage } from './net';
import { clearStarResumeMarker, contentHashFor, GAME_VERSION } from './net';
import type { ChatItem } from './emotes';
import { getPlayerName } from './player';
import { getAvatarDataUrl } from './avatar';
import { activeLoadout } from './loadouts';
import { lobbyMatchSettings } from '../menu/matchSettings';
import { forgetBattles, hookBattles, keepBattles } from './battleMemory';
import { askLeave, openAsyncPanel, setBadge } from '../ui/asyncPanel';
import { alertFor, setupAlerts } from '../ui/turnAlerts';

type Stored = Extract<NetMessage, { type: 'action' | 'undo' | 'battleEnd' }> | { type: 'quit' | 'over'; round: number };
type CatchUp = Extract<NetMessage, { type: 'matchCatchUp' }>;
export interface MatchKey {
    id: string;
    token: string;
}
export interface MatchSummary {
    joined: boolean;
    opponent: string | null;
    round: number;
    myTurn: boolean;
    over: boolean;
    updated: number;
    /** friend's token, returned to the creator only */
    invite?: string;
}
interface ChatLine {
    key: string;
    item: ChatItem;
    seat: number;
    /** rank given by the server */
    seq: number;
}
interface SyncAnswer extends MatchSummary {
    seat: number;
    count: number;
    theirs: Stored[];
    mine?: Stored[];
    chat?: ChatLine[];
    version?: number;
    contentHash?: string;
    seed?: number;
    settings?: CatchUp['settings'];
    roster?: CatchUp['roster'];
}

declare global {
    interface Window {
        melodanEnter?: () => Promise<boolean>;
        melodanFriends?: { openMatch(key: MatchKey): void };
    }
}

const WEEK_SECONDS = 7 * 24 * 3600;
const POLL_MS = 5_000;
const KEYS = 'melodan-async-matches';
const UNDO = 'asyncUndo';

export class AsyncError extends Error {}

export async function call<T>(action: string, body: unknown): Promise<T> {
    const response = await fetch(`backend/async.php?action=${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as T & { ok: boolean; error?: string };
    if (!data.ok) throw new AsyncError(data.error ?? 'refused');
    return data;
}

export function savedMatches(): MatchKey[] {
    try {
        return JSON.parse(localStorage.getItem(KEYS) ?? '[]') as MatchKey[];
    } catch {
        return [];
    }
}

function rememberMatch({ id, token }: MatchKey): void {
    const others = savedMatches().filter((m) => m.token !== token);
    localStorage.setItem(KEYS, JSON.stringify([{ id, token }, ...others].slice(0, 50)));
}

export function matchLink(key: MatchKey): string {
    return `${location.origin}${location.pathname}?async=${key.id}.${key.token}`;
}

export async function listAsyncMatches(): Promise<(MatchSummary & MatchKey)[]> {
    const keys = savedMatches();
    if (keys.length === 0) return [];
    const { matches } = await call<{ matches: (MatchSummary & { id: string })[] }>('list', { matches: keys });
    return matches.map((m) => ({ ...m, token: keys.find((k) => k.id === m.id)!.token }));
}

const mySeatEntry = () => ({ name: getPlayerName(), avatar: getAvatarDataUrl() || undefined, loadout: activeLoadout() });

/** Creates the match; returns the creator's key and the friend's. */
export async function createAsyncMatch(): Promise<{ mine: MatchKey; friend: MatchKey }> {
    const { seed, ...settings } = lobbyMatchSettings(null, false, [
        { side: 'a', controller: 'human', name: getPlayerName() },
        { side: 'b', controller: 'human', name: '…' },
    ]);
    settings.buildTimeSeconds = WEEK_SECONDS;
    settings.specialistTimeSeconds = WEEK_SECONDS;
    settings.cardTimeSeconds = WEEK_SECONDS;
    const { id, tokens } = await call<{ id: string; tokens: [string, string] }>('create', {
        version: GAME_VERSION,
        contentHash: contentHashFor(settings.level),
        seed,
        settings,
        seat: mySeatEntry(),
    });
    const mine = { id, token: tokens[0] };
    rememberMatch(mine);
    void alertFor([mine]);
    return { mine, friend: { id, token: tokens[1] } };
}

/**
 * A seat's moves, undos included: an undone purchase consumes a squad number,
 * erasing it would shift the numbers that later moves refer to.
 */
function logOf(messages: Stored[], seat: number): LoggedAction[] {
    const log: LoggedAction[] = [];
    for (const m of messages) {
        if (m.type === 'action') log.push({ round: m.round, t: 0, action: { ...m.action, seat } });
        else if (m.type === 'undo') log.push({ round: m.round, t: 0, action: { kind: UNDO, team: 'player', seat } as unknown as Action });
    }
    return log;
}

const endsRound = (m: Stored): boolean =>
    m.type === 'action' && (m.action.kind === 'endDeployment' || (m.round === 0 && m.action.kind === 'chooseCard'));
const lastRound = (messages: Stored[], test: (m: Stored) => boolean): number =>
    messages.reduce((max, m) => (test(m) ? Math.max(max, m.round) : max), -1);
/** the game recounts the moves on each rebuild: start from its count */
const lastSeqSeen = (game: Game | null): number[] => game?.['lastSeqSeen'] ?? [];
const isOver = (game: Game | null): boolean => game?.['matchOver'] ?? false;

/** Presents itself to the game as a guest's link, and answers in the host's place. */
export class AsyncSession implements GuestSession {
    onClose: (() => void) | null = null;
    private handler: ((msg: NetMessage) => void) | null = null;
    private readonly backlog: NetMessage[] = [];
    private mine: Stored[] = [];
    private theirs: Stored[] = [];
    /** how many of my moves the server has kept */
    private acked = 0;
    private seat = 0;
    private base!: Pick<CatchUp, 'version' | 'contentHash' | 'seed' | 'settings' | 'roster'>;
    private summary!: MatchSummary;
    /** last round whose opponent moves were shown to the game */
    private shownRound = -1;
    private ready = false;
    private game: Game | null = null;
    private syncing = false;
    private failed = false;
    private closed = false;
    private rebuildWanted = false;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private readonly compared = new Set<number>();
    /** everything said, shown again on every return to the match */
    private readonly chat: Omit<ChatLine, 'seq'>[] = [];
    private unsaid: Pick<ChatLine, 'key' | 'item'>[] = [];
    private heard = 0;

    private constructor(private readonly key: MatchKey) {}

    static async open(key: MatchKey): Promise<AsyncSession> {
        await call('join', { ...key, seat: mySeatEntry() });
        const session = new AsyncSession(key);
        const full = await session.request(true);
        session.seat = full.seat;
        session.mine = full.mine!;
        session.acked = full.count;
        session.theirs = full.theirs;
        session.summary = full;
        session.base = {
            version: full.version!,
            contentHash: full.contentHash,
            seed: full.seed!,
            settings: full.settings!,
            roster: full.roster!,
        };
        session.receiveChat(full.chat);
        session.restoreUnsent();
        rememberMatch(key);
        void alertFor([key]);
        window.addEventListener('beforeunload', session.warnUnsent);
        session.schedule();
        return session;
    }

    get over(): boolean {
        return this.summary.over;
    }

    // --- server --------------------------------------------------------------

    private get outboxKey(): string {
        return `melodan-async-unsent-${this.key.id}-${this.seat}`;
    }

    /** Moves played that never reached the server: page closed or network cut too early. */
    private restoreUnsent(): void {
        const saved = JSON.parse(localStorage.getItem(this.outboxKey) ?? 'null') as { from: number; messages: Stored[] } | null;
        if (saved && saved.from <= this.mine.length) this.mine.push(...saved.messages.slice(this.mine.length - saved.from));
    }

    private saveUnsent(): void {
        const messages = this.mine.slice(this.acked);
        if (messages.length === 0) localStorage.removeItem(this.outboxKey);
        else localStorage.setItem(this.outboxKey, JSON.stringify({ from: this.acked, messages }));
    }

    private readonly warnUnsent = (e: BeforeUnloadEvent): void => {
        if (this.hasUnsent) e.preventDefault();
    };

    private get hasUnsent(): boolean {
        return this.acked < this.mine.length || this.unsaid.length > 0;
    }

    private request(full = false): Promise<SyncAnswer> {
        return call<SyncAnswer>('sync', {
            ...this.key,
            full,
            have: this.theirs.length,
            from: this.acked,
            messages: this.mine.slice(this.acked),
            heard: this.heard,
            chat: this.unsaid.slice(0, 10),
        });
    }

    private schedule(delay = POLL_MS): void {
        clearTimeout(this.timer);
        if (!this.closed) this.timer = setTimeout(() => void this.sync(), delay);
    }

    private async sync(): Promise<void> {
        if (this.syncing) return;
        this.syncing = true;
        try {
            this.receive(await this.request(!this.summary.joined));
            this.failed = false;
        } catch (e) {
            this.failed = true;
            if (e instanceof AsyncError && e.message === 'stale') this.stopStale();
            else console.warn('async sync', e);
        }
        this.syncing = false;
        this.refreshBadge();
        this.schedule(!this.failed && this.hasUnsent ? 0 : POLL_MS);
    }

    private receive(answer: SyncAnswer): void {
        // more moves than ours: the same seat plays elsewhere; fewer: it reopened its round there, resending ours would undo that
        if (answer.count > this.mine.length || answer.count < this.acked) throw new AsyncError('stale');
        const wasJoined = this.summary.joined;
        this.acked = answer.count;
        this.saveUnsent();
        this.theirs.push(...answer.theirs);
        this.summary = answer;
        if (answer.joined && !wasJoined && answer.roster) {
            this.base.roster = answer.roster;
            this.rebuildWanted = true;
        }
        this.receiveChat(answer.chat);
        this.reveal();
    }

    private stopStale(): void {
        this.close();
        localStorage.removeItem(this.outboxKey);
        setBadge('Match open elsewhere: reload the page', 'bad');
    }

    private store(message: Stored): void {
        if (this.closed) return;
        this.mine.push(message);
        this.saveUnsent();
        this.refreshBadge();
        void this.sync();
    }

    // --- chat ----------------------------------------------------------------

    private sayToFriend(item: ChatItem): void {
        if (this.closed) return;
        const key = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('');
        this.chat.push({ key, item, seat: this.seat });
        this.unsaid.push({ key, item });
        void this.sync();
    }

    private receiveChat(lines: ChatLine[] = []): void {
        const fresh = lines.filter(({ key }) => !this.chat.some((known) => known.key === key));
        this.chat.push(...fresh);
        this.heard = lines.at(-1)?.seq ?? this.heard;
        this.unsaid = this.unsaid.filter(({ key }) => !lines.some((line) => line.key === key));
        this.showChat(fresh);
    }

    private showChat(lines: Omit<ChatLine, 'seq'>[]): void {
        const nameOf = (seat: number): string => (seat === this.seat ? this.base.roster[seat]!.name : (this.summary.opponent ?? 'Friend'));
        this.game?.seedChatHistory(lines.map(({ item, seat }) => ({ name: nameOf(seat), item, role: 'player' })));
    }

    // --- referee -------------------------------------------------------------

    /** What to replay at once; the last battle is held back if not watched yet. */
    catchUp(): CatchUp {
        const seen = lastRound(this.mine, (m) => m.type === 'battleEnd');
        const complete = this.completeRound();
        this.shownRound = complete >= 1 && seen < complete ? complete - 1 : complete;
        this.ready = false;
        const theirs = logOf(this.theirs, 1 - this.seat).filter((e) => e.round <= this.shownRound);
        return {
            type: 'matchCatchUp',
            ...structuredClone(this.base),
            actions: [...logOf(this.mine, this.seat), ...theirs].sort((x, y) => x.round - y.round),
            battleElapsed: null,
            phaseRemaining: WEEK_SECONDS,
            speedMultiplier: 1,
            viewer: { kind: 'seat', seat: this.seat },
        };
    }


    private completeRound(): number {
        return Math.min(lastRound(this.mine, endsRound), lastRound(this.theirs, endsRound));
    }

    private rebuild(): void {
        this.rebuildWanted = false;
        this.game?.onNeedsFullResync?.(this, this.catchUp());
    }

    /** Shows the game the round both players just finished, then starts the battle. */
    private reveal(): void {
        if (!this.ready || this.closed) return;
        if (this.theirs.some((m) => m.type === 'quit')) {
            this.deliver({ type: 'starForfeit', team: this.seat === 0 ? 'enemy' : 'player' });
            this.close();
            return;
        }
        if (this.rebuildWanted) {
            this.rebuild();
            return;
        }
        this.compareBattles();
        const complete = this.completeRound();
        if (complete <= this.shownRound) return;
        const shown = this.shownRound;
        this.shownRound = complete;
        const seat = 1 - this.seat;
        for (const m of this.theirs) {
            if ((m.type !== 'action' && m.type !== 'undo') || m.round <= shown || m.round > complete) continue;
            const seq = (lastSeqSeen(this.game)[seat] ?? 0) + 1;
            this.deliver(m.type === 'action' ? { ...m, action: { ...m.action, seat }, seq } : { ...m, seat, seq });
        }
        if (complete >= 1) this.deliver({ type: 'starBattleStart', round: complete });
    }

    private compareBattles(): void {
        for (const m of this.theirs) {
            if (m.type !== 'battleEnd' || this.compared.has(m.round)) continue;
            const own = this.mine.find((o) => o.type === 'battleEnd' && o.round === m.round);
            if (own?.type !== 'battleEnd') continue;
            this.compared.add(m.round);
            if (own.hash === m.hash) continue;
            console.error(`async desync round ${m.round}`, own.hash, m.hash);
            this.say(`The two browsers disagree on battle ${m.round}.`);
        }
    }

    private say(text: string): void {
        this.deliver({ type: 'chat', item: { kind: 'text', text }, from: { name: 'Melodan', role: 'system' } });
    }

    private deliver(msg: NetMessage): void {
        if (this.handler) this.handler(msg);
        else this.backlog.push(msg);
    }

    // --- GuestSession --------------------------------------------------------

    send(msg: NetMessage): void {
        switch (msg.type) {
            case 'action':
            case 'undo':
                this.store(msg);
                break;
            case 'battleEnd':
                this.store(msg);
                setTimeout(() => {
                    this.deliver({ type: 'starNextRound', round: msg.round });
                    this.noteEnd();
                    if (this.game) keepBattles(this.key.id, this.game);
                });
                break;
            case 'starCheck':
                setTimeout(() => {
                    this.deliver({ type: 'starSync', suspended: false, round: msg.round, phase: 'battle', target: 0, names: [] });
                });
                break;
            case 'ready':
                this.ready = true;
                setTimeout(() => this.reveal());
                break;
            case 'starResyncRequest':
                setTimeout(() => this.rebuild());
                break;
            case 'quit':
                this.store({ type: 'quit', round: 0 });
                break;
            case 'chat':
                this.sayToFriend(msg.item);
                break;
        }
    }

    private noteEnd(): void {
        if (isOver(this.game) && !this.mine.some((m) => m.type === 'over')) this.store({ type: 'over', round: 0 });
    }

    attach(handler: (msg: NetMessage) => void): void {
        this.handler = handler;
        while (this.backlog.length > 0) handler(this.backlog.shift()!);
    }

    once(): Promise<NetMessage> {
        return Promise.reject(new Error('unused'));
    }

    redial(): Promise<GuestSession> {
        return Promise.resolve(this);
    }

    close(): void {
        this.closed = true;
        clearTimeout(this.timer);
        window.removeEventListener('beforeunload', this.warnUnsent);
        setBadge(null);
    }

    // --- page ----------------------------------------------------------------

    /** Every game built on this match: "quit" no longer means "forfeit". */
    onGame(game: Game): void {
        this.game = game;
        const quit = game.voluntaryQuit.bind(game);
        game.voluntaryQuit = () => {
            if (!isOver(game)) {
                askLeave(quit, () => location.assign(location.pathname));
                return;
            }
            history.replaceState(null, '', location.pathname);
            quit();
        };
        // once the player cards are in place, which give messages their colour
        setTimeout(() => this.game === game && this.showChat(this.chat));
        this.refreshBadge();
    }

    private refreshBadge(): void {
        if (this.closed || !this.game) return;
        if (this.mine.some((m) => m.type === 'over' || m.type === 'quit')) setBadge(null);
        else if (this.acked < this.mine.length && this.failed) setBadge('No network: keep the page open', 'bad');
        else if (this.acked < this.mine.length) setBadge('Sending…');
        else if (lastRound(this.mine, endsRound) > lastRound(this.theirs, endsRound)) {
            setBadge(`Turn sent, you can close the page. Waiting for ${this.summary.opponent ?? 'your friend'}.`, 'good');
        } else setBadge("It's your turn", 'idle');
    }
}

/** Hooks into the game without touching its code; a name changed by the author stops the build. */
function hookGame(): void {
    const redispatch = Game.prototype['redispatch'];
    Game.prototype['redispatch'] = function (this: Game, entry: LoggedAction): void {
        if ((entry.action.kind as string) === UNDO) this['dispatcher'].undoLast(entry.round, entry.action.seat!);
        else redispatch.call(this, entry);
    };
    const wire = Game.prototype['wireStarGuestSession'];
    Game.prototype['wireStarGuestSession'] = function (this: Game, session: GuestSession): void {
        wire.call(this, session);
        if (session instanceof AsyncSession) session.onGame(this);
    };
    // the game notes how to call back a live host: there is none here, the link is enough
    window.addEventListener('pagehide', clearStarResumeMarker);
}

function parseLink(search: string): MatchKey | null {
    const found = /^([a-f0-9]{16})\.([a-f0-9]{24})$/.exec(new URLSearchParams(search).get('async') ?? '');
    return found ? { id: found[1]!, token: found[2]! } : null;
}

function addMenuButton(): void {
    const button = document.createElement('button');
    button.className = 'm-btn';
    button.dataset.mode = 'async';
    button.innerHTML = '<span class="m-label">Correspondence match</span>';
    button.addEventListener('click', () => void openAsyncPanel());
    document.querySelector('.m-btn[data-mode="custom"]')?.after(button);
}

type Play = (session: AsyncSession, first: NetMessage) => void;
let hooked = false;
let opened = '';

/** Adds the menu button and opens the linked match; "false": the menu shows as usual. */
export async function startAsync(play: Play): Promise<boolean> {
    addMenuButton();
    setupAlerts();
    // a match tapped in the menu opens without reloading the page (friends-data.js)
    window.melodanEnter = () => openLinked(play);
    return openLinked(play);
}

async function openLinked(play: Play): Promise<boolean> {
    const key = parseLink(location.search);
    if (!key) {
        // address opened by the notification
        if (new URLSearchParams(location.search).get('async') === 'list') void openAsyncPanel();
        return false;
    }
    try {
        const session = await AsyncSession.open(key);
        if (!session.over) {
            if (!hooked) hookGame();
            if (!hooked) hookBattles(() => opened);
            hooked = true;
            opened = key.id;
            forgetBattles(savedMatches().map(({ id }) => id));
            play(session, session.catchUp());
            return true;
        }
        session.close();
        void openAsyncPanel('This match is finished.');
    } catch (e) {
        const unknown = e instanceof AsyncError && e.message === 'unknown';
        void openAsyncPanel(unknown ? 'This link leads to no match.' : 'The server is not responding: reload the page.');
    }
    return false;
}
