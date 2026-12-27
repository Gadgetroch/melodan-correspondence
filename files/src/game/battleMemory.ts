// Faster opening of a correspondence match: past battle outcomes are kept on the device instead of replaying them all. A differing hash makes them replay.
import { Game } from './game';
import { mergeCarries, type BattleCarry } from './battleCarry';
import { GAME_VERSION } from './net';

const PREFIX = 'melodan-battles-';
const COUNTERS = ['damageDealt', 'kills', 'damageTaken', 'damageTakenRaw'] as const;

/** the outcome kept by the game, plus the statistics it leaves out */
interface FullCarry extends BattleCarry {
    units?: number[][];
    damage?: [string, number][];
}
interface Saved {
    version: string;
    battles: FullCarry[];
}

export function loadBattles(match: string): FullCarry[] {
    try {
        const saved = JSON.parse(localStorage.getItem(PREFIX + match) ?? 'null') as Saved | null;
        return saved?.version === String(GAME_VERSION) ? saved.battles : [];
    } catch {
        return [];
    }
}

/** "rewatch the battle" rebuilds fewer rounds: outcomes already known stay */
export function keepBattles(match: string, game: Game): void {
    const battles = mergeCarries(loadBattles(match), game.battleResults());
    if (battles.length === 0) return;
    try {
        localStorage.setItem(PREFIX + match, JSON.stringify({ version: String(GAME_VERSION), battles }));
    } catch (e) {
        console.warn('melodan-battles', e);
    }
}

/** keeps only the matches still in the device's list */
export function forgetBattles(matches: string[]): void {
    const wanted = new Set(matches.map((match) => PREFIX + match));
    for (const key of Object.keys(localStorage)) {
        if (key.startsWith(PREFIX) && !wanted.has(key)) localStorage.removeItem(key);
    }
}

/** "current": the open match; "Rewatch" loses nothing, its match stops before the last battle */
export function hookBattles(current: () => string): void {
    const capture = Game.prototype['captureCarry'];
    Game.prototype['captureCarry'] = function (this: Game): FullCarry {
        const units = this['placement'].allUnits().map((unit) => [unit.id, ...COUNTERS.map((name) => unit[name])]);
        return { ...capture.call(this), units, damage: [...this['matchDamageByType']] };
    };
    const apply = Game.prototype['applyCarry'];
    Game.prototype['applyCarry'] = function (this: Game, carry: FullCarry): void {
        apply.call(this, carry);
        const known = new Map(carry.units?.map(([id, ...values]) => [id, values]));
        for (const unit of this['placement'].allUnits()) {
            known.get(unit.id)?.forEach((value, index) => (unit[COUNTERS[index]!] = value));
        }
        for (const [type, amount] of carry.damage ?? []) this['matchDamageByType'].set(type, amount);
    };
    const hydrate = Game.prototype['hydrate'];
    Game.prototype['hydrate'] = function (this: Game, ...args): void {
        const match = current();
        this['carriesIn'] = new Map(loadBattles(match).filter(({ units }) => units).map((battle) => [battle.r, battle]));
        hydrate.apply(this, args);
        this['carriesIn'] = null;
        keepBattles(match, this);
    };
}
