# Melodan correspondence mode

> **The version proposed for the game itself is in [pull request 10](https://github.com/alexanderthurn/mechili/pull/10).** It is newer and safer: each player has a private key instead of only a name, so nobody can play in somebody else's place. This repository keeps the first version, made for a group of friends behind one shared password.

An unofficial add-on for [Melodan](https://github.com/alexanderthurn/mechili): two friends play a match **without being online at the same time**. Each one plays the turn when they have a moment, closes the page, and gets a notification when it is their turn again.

**Made with Claude** (Claude Code, Opus 5.6): the code, the tests and this text. It is not an official part of the game.

## What it looks like

1. In the menu, "Play with a friend": pick a name, pick a friend, start. The friend can be away, or never have opened the game.
2. Choose a commander, deploy, press "End deployment", close the page.
3. When both have finished a round, each one watches the battle at their next visit, then plays the next round.

## How it works

- **The server only stores commands.** `backend/async.php` keeps the command log of each seat. It never runs the simulation.
- **The opponent's moves of an open round stay hidden.** The server hands them out only when both players have finished that round, so reading the network traffic reveals nothing.
- **The game itself is almost unchanged.** `src/game/asyncMatch.ts` presents itself to the game as a guest's connection and answers in place of the host. Each browser replays the log and computes the same battles. Three lines change in `src/main.ts` (`async-match.patch`).
- **Both battle hashes are compared**, and a mismatch is written in the match log.
- **Undo is sent as it is**: an undone purchase still uses up a unit number, so dropping it would shift every later one.

| Part | Role |
| --- | --- |
| `files/backend/async.php` | Matches: create, join, sync, list, reopen a turn, subscribe to notifications |
| `files/backend/friends.php` | Players of the site, their matches, challenges and reminders |
| `files/backend/push.php` | Web Push, signed (VAPID) and encrypted for the one device (RFC 8291), without any library |
| `files/backend/storage.php` | Locked reads and writes |
| `files/public/sw.js`, `manifest.json` | Shows the notification with the game closed; keeps `/assets/` on the device |
| `files/src/game/asyncMatch.ts` | The match itself, seen by the game as a guest session |
| `files/src/game/battleMemory.ts` | Remembers the outcome of past battles, so reopening a long match is faster (round 9: 13.4 to 8.2 s) |
| `files/src/ui/asyncPanel.ts`, `turnAlerts.ts` | Windows and banner |

| Plugin | Role |
| --- | --- |
| `early/friends.js`, `friends-data.js`, `friends-style.js` | "Play with a friend": current matches, finished ones, new one |
| `early/match-invite.js` | Invite or remind a friend, from the match menu or the list |
| `early/push-device.js`, `alert-prompt.js` | Turning notifications on for this device |
| `turn-count.js` | Number of matches waiting, in the tab title and on the installed icon |
| `turn-guard.js` | Asks before ending a deployment, with a reminder of what was played |
| `turn-recap.js`, `moves.js`, `game-names.js` | What was played this round and the last one, and a way back into a turn the opponent has not answered yet |
| `early/battle-rewatch.js`, `rewatch-view.js` | Watch the last battle again |
| `rematch.js` | A rematch against the same friend |

## Install

You need Node, PHP with `openssl` and `mbstring`, and a copy of the game's source with its dependencies installed.

```
git clone --branch v0.9.79 https://github.com/alexanderthurn/mechili
(cd mechili && npm ci)
node install.mjs mechili
```

It stops before changing anything if the patch does not apply or if a file already exists. Then serve `mechili/dist` with PHP. Tested with 0.9.79. The "Invite a friend" entry of the match menu needs 0.9.79 or later: it relies on the game's experimental `mechili:match` event.

Your own settings go in one file, which git ignores: copy `files/backend/config.example.php` to `files/backend/config.php` before installing, and put your address there. The push services require it.

Folders can be moved with environment variables:

| Variable | Meaning | Default |
| --- | --- | --- |
| `MELODAN_ASYNC_DIR`, `MELODAN_FRIENDS_DIR`, `MELODAN_PUSH_DIR` | Where matches, players and the notification key are kept | `data/…`, one level above the site |

## Before you put it online

- **Protect the site with a password.** There are no accounts: whoever enters a name gets the matches of that name. It is made for a group of friends behind one shared password, not for a public site.
- **A match link is a key.** Whoever has it plays in that player's place.
- **Keep the data folders out of the served folder.** They hold the match links and the private key of the notifications.
- Notifications and `sw.js` need HTTPS.

## Limits

- One against one only.
- A match must be finished with the game version it was started with.
- The windows are in English only, not translated like the rest of the game.
- On an iPhone, notifications need the page added to the home screen first.

## License

GPL-3.0, like the game.
