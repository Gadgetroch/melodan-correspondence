// Plugin "Play with a friend": its styling, without touching the game's.
document.head.append(Object.assign(document.createElement('style'), {
    textContent: `
.friends { position: fixed; inset: 0; z-index: 9600; display: flex; box-sizing: border-box; padding: 12px; overflow: auto; background: rgb(12 16 12 / .82); font: 17px/1.4 system-ui, sans-serif; }
.friends-box { position: relative; box-sizing: border-box; width: min(100%, 440px); margin: auto; padding: 18px; border: 1px solid #8a744a; border-radius: 12px; background: #1d2027; color: #f1e9d8; overflow-wrap: anywhere; }
.friends[data-screen=friends] .friends-box { margin-top: min(6vh, 48px); }
.friends h1 { min-height: 48px; margin: 0 44px 8px; display: grid; place-items: center; text-align: center; font-size: 22px; line-height: 1.2; }
.friends p { margin: 0 0 12px; text-align: center; }
.friends [role=status] { margin: 12px 0 0; padding: 10px 12px; border-radius: 8px; background: #30353f; }
.friends [role=status]:empty { display: none; }
.friends [role=status].good { background: #22543a; }
.friends label { display: block; margin: 18px 0 6px; }
.friends input { box-sizing: border-box; width: 100%; min-height: 48px; padding: 8px 12px; border: 1px solid #8a744a; border-radius: 8px; background: #fff; color: #1d2027; font: inherit; }
.friends button { min-height: 48px; padding: 8px 14px; border: 0; border-radius: 8px; background: #7d89a3; color: #10131a; font: inherit; font-weight: 600; overflow-wrap: break-word; cursor: pointer; }
.friends button.main, .friends .row .go { background: #d9a441; color: #1d2027; }
.friends button:disabled { opacity: .55; cursor: default; }
.friends-box > button { display: block; width: 100%; margin-top: 12px; }
.friends button.close { position: absolute; top: 12px; right: 12px; width: 48px; margin: 0; padding: 12px; background: #3a4252; color: #fff; }
.friends .close svg { display: block; width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 2.5; stroke-linecap: round; }
.friends .entry { display: flex; gap: 10px; }
.friends .entry input { flex: 1 1 0; min-width: 0; }
.friends .foot { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; padding-top: 18px; border-top: 1px solid #4a5162; }
.friends .foot p { flex: 1 0 100%; margin: 0; }
.friends .foot button { flex: 1 1 0; min-width: min-content; }
.friends ul { display: grid; gap: 10px; margin: 8px 0 0; padding: 0; list-style: none; }
.friends ul.people { max-height: 50vh; overflow-y: auto; margin-top: 14px; }
.friends form + p { margin: 12px 0 0; }
.friends ul:empty { display: none; }
.friends button.row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 60px; border: 1px solid #8a744a; background: #30353f; color: #f1e9d8; text-align: left; overflow-wrap: anywhere; }
.friends .row > :first-child { flex: 1 1 0; min-width: 0; }
.friends .row .go { flex: 0 0 auto; padding: 6px 14px; border-radius: 6px; }
.friends .row.quiet .go { background: #7d89a3; color: #10131a; }
.friends .row:hover { background: #3a4252; }
.friends strong, .friends small { display: block; }
.friends small { font-weight: 400; opacity: .9; }
.friends :focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
.friends .tabs { display: flex; gap: 8px; margin: 8px 0 14px; }
.friends .tabs button { flex: 1 1 0; min-width: min-content; padding: 8px 6px; border: 1px solid #8a744a; background: #30353f; color: #f1e9d8; font-size: 16px; white-space: nowrap; }
.friends .tabs [aria-pressed=true] { background: #f1e9d8; color: #1d2027; }
.friends [hidden] { display: none !important; }
.friends .hint { margin: 6px 0 0; font-size: 15px; opacity: .9; }
.friends button.wide { width: 100%; margin-top: 10px; }
.match-side { position: fixed; left: 4px; top: 70px; z-index: 9000; display: grid; justify-items: center; width: 76px; min-height: 52px; padding: 4px 0; border: 1px solid #8a744a; border-radius: 8px; background: #1d2027; color: #f1e9d8; font: 600 13px/1.3 system-ui, sans-serif; cursor: pointer; }
@media (max-width: 599px), (max-height: 540px) { .match-side { top: 60px; } }
.match-side span { font-size: 20px; }
.match-side:hover { background: #3a4252; }
.match-side:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
body:has(.overlay-open, .mechili-pause, .mechili-settings, .mechili-gameover, .mechili-suggest) :is(.match-side, .async-badge) { visibility: hidden; }
.friends-creating .async-back { visibility: hidden; }`,
}));
