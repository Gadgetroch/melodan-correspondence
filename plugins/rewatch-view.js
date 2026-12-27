// Plugin "Rewatch the battle": what shows during and after the rewatched battle (early/battle-rewatch.js).
(() => {
    const { matchHref, loadAt } = window.melodanFriends;
    const { element, button, openScreen } = window.melodanFriendsScreen;
    const { id, token, whenCalm } = window.melodanMoves;
    const rewatch = window.melodanRewatch;
    if (!token || !rewatch?.isActive) return;

    const leave = () => loadAt(matchHref({ id, token }));
    const back = button('', leave, 'match-side rewatch-back');
    back.append(element('span', { textContent: '↩️', ariaHidden: 'true' }), element('b', { textContent: 'My match' }));
    back.addEventListener('pointerdown', (event) => event.stopPropagation());
    document.head.append(element('style', { textContent: '.rewatch-back.match-side { background: #d9a441; color: #1d2027; }' }));
    document.body.append(back);

    whenCalm(() => rewatch.isOver, () => {
        openScreen('rewatch', `Round ${rewatch.round} battle over`, leave,
            element('p', { textContent: 'Your match has not moved in the meantime.' }),
            button('Back to my match', leave, 'main'), button('Watch again', () => location.reload())).querySelector('.main').focus();
    });
})();
