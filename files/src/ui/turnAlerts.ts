// "It's your turn": typed bridge to the push-device.js plugin, which subscribes this device.
import type { MatchKey } from '../game/asyncMatch';

export type AlertState = 'on' | 'off' | 'blocked' | 'install' | 'unsupported';

interface PushDevice {
    HELP: Record<'blocked' | 'install' | 'failed', string>;
    state(): Promise<AlertState>;
    follow(keys: MatchKey[]): Promise<void>;
    enable(): Promise<'on' | 'off' | 'blocked' | 'failed'>;
    disable(): Promise<void>;
    test(): Promise<unknown>;
}

export const pushDevice = (): PushDevice => (window as unknown as { melodanPush: PushDevice }).melodanPush;

export function setupAlerts(): void {
    // the site asks for a password: without this attribute the browser would read the file without signing in
    const link = Object.assign(document.createElement('link'), { rel: 'manifest', href: 'manifest.json', crossOrigin: 'use-credentials' });
    document.head.append(link);
}

/** Adds these matches to those this device is notified about, if it asked for it. */
export async function alertFor(keys: MatchKey[]): Promise<void> {
    await pushDevice().follow(keys).catch((e) => console.warn('alerts', e));
}
