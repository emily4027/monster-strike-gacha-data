const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { read } = require('./page-dom');
const { NAME_MODES } = require('../pools.js');

const shared = 'cloudStatus statusDot cloudStatusText auth-container google-login-btn user-info user-avatar user-display-name logout-btn';
const required = {
    index: `admin-badge prev-month month-title month-picker next-month today-btn account-filter
        show-all-events show-all-hint records-source calendar-grid calendar-weeks month-list
        eventModal event-modal-title event-modal-body toast-message`,
    characters: `admin-badge edit-mode-btn source-notice search-input issue-filter account-filter sort-select
        name-mode-select pool-filter tag-filter-group tag-filter-honke tag-filter-collab
        tag-filter-free summary edit-intro roster-view-todo roster-view-dupes roster-view-all roster-undo roster-tools
        roster-bar roster-message roster-selection merge-dialog roster-names fix-names pool-names catalog-list
        empty-message`,
    owned: `owned-title owned-success owned-error owned-local-notice owned-retry owned-reset-local
        owned-editor account-select account-count unit-add-toggle accounts-empty owned-units unit-add
        unit-name unit-choice roster-notice unit-search unit-filter unit-sort unit-count units-empty
        active-units account-management account-add account-new-name account-tools account-rename
        account-name account-up account-down account-trash account-bin trashed-accounts unit-bin
        unit-bin-label unit-bin-empty trashed-units filter-dialog filter-form filter-title filter-all
        filter-火 filter-水 filter-木 filter-光 filter-闇 filter-status filter-reset filter-cancel
        unit-dialog unit-dialog-title unit-dialog-close unit-dialog-current unit-dialog-error
        unit-detail unit-detail-element unit-detail-source unit-tags-form unit-tags unit-link-hints
        unit-rename unit-link unit-trash unit-edit unit-edit-name-label unit-edit-name
        unit-edit-choice unit-roster-name-label unit-roster-name unit-edit-submit unit-edit-cancel
        unit-draw-choices unit-draw-sync unit-draw-owned unit-draw-cancel`
};
const tabs = [['./', '行事曆'], ['characters.html', '抽到的角色'], ['owned.html', '我的角色']];
Object.keys(required).forEach((key, index) => {
    const html = read(key + '.html');
    test(key + ' 頂列、頁首、分頁和頁尾唯一且順序一致', () => {
        assert.match(html, /<body class="ms-page ms-compact gacha-data">/);
        assert.doesNotMatch(html, /ms-has-dock/);
        for (const token of ['ms-toolhead', 'ms-float page-tools', 'toolbox-main-btn', 'toolbox-items-list', 'github-project-link']) {
            assert.equal(html.split(token + '"').length, 2, token);
        }
        assert.equal(html.match(/<h1\b/g).length, 1);
        assert.ok(html.includes('<title>' + tabs[index][1] + '－轉蛋資料庫－怪物彈珠工具箱</title>'));
        assert.match(html, /id="howto-toggle"[^>]*hidden>[\s\S]*<header[\s\S]*<details class="ms-howto" id="howto">\s*<summary>怎麼用<\/summary>[\s\S]*<main/);
        const links = [...html.matchAll(/<a href="([^"]+)" class="page-tab([^"]*)"([^>]*)>.*?<\/i> ([^<]+)<\/a>/g)];
        assert.deepEqual(links.map(m => [m[1], m[4]]), tabs);
        assert.equal(html.match(/aria-current="page"/g).length, 1);
        assert.equal(links[index][2], ' active');
        assert.match(links[index][3], /aria-current="page"/);
        assert.match(html.match(/<footer[\s\S]*?<\/footer>/)[0], /https:\/\/github.com\/emily4027\/monster-strike-gacha-data" target="_blank" rel="noopener" class="github-project-link"/);
    });
    test(key + ' 保留既有 ID、登入顯示控制與共用檔順序', () => {
        const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
        assert.equal(new Set(ids).size, ids.length);
        for (const id of (shared + ' ' + required[key]).split(/\s+/)) assert.ok(ids.includes(id), id);
        assert.match(html, /id="user-info"[^>]* hidden>/);
        assert.match(html, /id="user-avatar"[^>]* hidden>/);
        assert.match(html, /id="cloudStatus"[^>]*role="status"/);
        assert.match(html, /id="google-login-btn"[^>]*aria-label="Google 登入，[^"]+">/);
        const files = ['ms.shared.theme', '/monster-strike-toolbox/theme.css', 'css/style.css',
            'js/firebase.js', 'pools.js', 'roster.js', ...(index !== 2 ? ['js/catalog.js'] : []),
            '/monster-strike-toolbox/shared/shared.js',
            ...(index === 2 ? ['/monster-strike-toolbox/shared/owned.js', '/monster-strike-toolbox/gacha/notes.js'] : []),
            'js/common.js', ...[['js/calendar.js', 'js/calendar-page.js'], ['js/characters-page.js'], ['js/owned-view.js', 'js/owned-page.js']][index]];
        let last = -1;
        for (const file of files) {
            assert.ok(html.indexOf(file) > last, file);
            last = html.indexOf(file);
        }
    });
});

test('手機：提示訊息在畫面底部、我的角色名稱不只兩行', () => {
    const phone = (css) => css.split('@media (max-width: 767.98px) {').slice(1).join('');
    assert.match(phone(read('css/style.css')), /#toast-message \{ inset: auto 12px 16px;/);
    assert.match(phone(read('css/owned.css')), /\.owned-tile-name \{ -webkit-line-clamp: 5; \}/);
});

test('排序值、名稱偏好與新增按鈕的停用範圍', () => {
    const html = read('owned.html');
    assert.match(html, /<select id="unit-sort"[^>]*>\s*<option value="recent">最近加入<\/option>/);
    assert.match(html.match(/<fieldset id="owned-editor"[\s\S]*?<\/fieldset>/)[0], /id="unit-add-toggle"/);
    const select = read('characters.html').match(/<select id="name-mode-select" class="form-select">[\s\S]*?<\/select>/)[0];
    assert.deepEqual([...select.matchAll(/<option value="([^"]+)">([^<]+)</g)].map(([, value, label]) => ({ value, label })), NAME_MODES);
});

test('說明支援片段與手動切換，備援選單支援 Esc、外部點擊且不重綁', () => {
    function eventTarget() {
        const listeners = {};
        return {
            addEventListener(name, fn) { (listeners[name] ||= []).push(fn); },
            dispatch(name, event = {}) {
                for (const fn of listeners[name] || []) fn(event);
            }
        };
    }
    const attributes = {};
    let open = false;
    const button = {
        ...eventTarget(),
        setAttribute: (key, value) => { attributes[key] = value; },
        focus: () => { button.focused = true; }
    };
    const wrap = {
        querySelector: () => button, hasAttribute: key => key in attributes, setAttribute: button.setAttribute,
        classList: { contains: () => open, toggle: (_, value) => { open = value; } }, contains: () => false
    };
    const summary = {};
    const help = { querySelector: () => summary, ...eventTarget() };
    const toggle = { ...button, ...eventTarget() };
    const context = {
        MSShared: {}, location: { hash: '#howto' },
        ...eventTarget(),
        document: {
            getElementById: id => id === 'howto' ? help : toggle, querySelector: () => wrap,
            ...eventTarget()
        }
    };
    vm.runInNewContext(read('js/common.js'), context);
    assert.ok(help.open && summary.hidden && !toggle.hidden);
    toggle.dispatch('click');
    assert.equal(help.open, false);
    context.dispatch('hashchange');
    assert.equal(help.open, true);
    attributes['data-toolbox-bound'] = 'shared';
    context.dispatch('load');
    button.dispatch('click');
    assert.equal(open, false);
    delete attributes['data-toolbox-bound'];
    context.dispatch('load');
    button.dispatch('click');
    assert.equal(attributes['aria-expanded'], 'true');
    context.document.dispatch('keydown', { key: 'Escape' });
    assert.ok(!open && button.focused);
    button.dispatch('click');
    context.document.dispatch('pointerdown');
    assert.equal(open, false);
});
