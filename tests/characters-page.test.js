const test = require('node:test');
const assert = require('node:assert/strict');
const { openPage, events } = require('./page-dom');
const characters = options => openPage('characters', options);

test('手機只收合進階篩選，切換寬度保留節點、展開狀態及條件', async () => {
    const { get, media } = await characters();
    const toggle = get('catalog-filter-toggle');
    const panel = get('catalog-advanced');
    const pool = get('pool-filter');
    assert.equal(panel.hidden, true);
    for (const id of ['search-input', 'account-filter', 'sort-select']) assert.equal(get(id).hidden, false);
    toggle.dispatch('click');
    assert.equal(panel.hidden, false);
    pool.value = 'limited';
    get('tag-filter-honke').checked = true;
    get('tag-filter-collab').checked = true;
    pool.dispatch('change');
    get('catalog-collapse').dispatch('click');
    assert.equal(get('catalog-active-filters').textContent, '所有限定角色・本家、合作');
    assert.equal(toggle.attributes['aria-expanded'], 'false');
    media.matches = false;
    media.dispatch('change');
    assert.equal(panel.hidden, false);
    assert.equal(toggle.hidden, true);
    media.matches = true;
    media.dispatch('change');
    assert.equal(panel.hidden, true);
    assert.equal(get('pool-filter'), pool);
    assert.equal(pool.value, 'limited');
    assert.equal(get('tag-filter-collab').checked, true);
});

test('清除進階條件保留帳號、排序、搜尋及共用名稱偏好', async () => {
    const { get, storage } = await characters({ search: '?q=三途' });
    get('account-filter').value = '帳號B';
    get('sort-select').value = 'count';
    get('pool-filter').value = 'none';
    get('tag-filter-free').checked = true;
    get('name-mode-select').value = 'final';
    get('name-mode-select').dispatch('change');
    get('catalog-filter-reset').dispatch('click');
    assert.equal(get('pool-filter').value, '');
    assert.equal(get('tag-filter-free').checked, false);
    assert.equal(get('account-filter').value, '帳號B');
    assert.equal(get('sort-select').value, 'count');
    assert.equal(get('search-input').value, '三途');
    assert.equal(get('name-mode-select').value, 'final');
    assert.equal(storage.get('ms.shared.nameMode'), 'final');
    assert.equal(get('catalog-active-filters').textContent, '名稱顯示　最終形態');
});

test('匿名資料依抽到日期排序，搜尋只改變符合種類', async () => {
    const { get } = await characters();
    assert.equal(get('source-notice').hidden, true);
    assert.equal(get('summary').textContent, '5 種角色・共 6 隻');
    const list = get('catalog-list');
    assert.deepEqual(list.querySelectorAll('.catalog-name').map(n => n.textContent), ['盧涅桑絲', '三途', '亞森', '基度山', '莉莉涅薇α']);
    assert.deepEqual(list.querySelectorAll('.catalog-count').map(n => n.textContent), ['×1', '×2', '×1', '×1', '×1']);
    assert.deepEqual(list.querySelectorAll('.catalog-date').map(n => n.dateTime), [0, 1, 3, 5, 7].map(i => events[i].date));
    assert.equal(list.querySelector('.catalog-date').querySelector('.d-md-none').textContent, '12/11 抽到');
    const linked = await characters({ search: '?q=' + encodeURIComponent('三途') });
    assert.equal(linked.get('summary').textContent, '5 種角色・共 6 隻　符合 1 種');
    assert.equal(linked.get('catalog-list').querySelector('.catalog-name').textContent, '三途');
    assert.equal(linked.storage.size, 0);
});

test('雲端讀取失敗保留本機備援警告，無紀錄時提供重新整理', async () => {
    const options = { user: { uid: 'demo' }, shared: { readCloudRecords: async () => { throw Error(); } } };
    const { get } = await characters(options);
    assert.equal(get('source-notice').hidden, false);
    assert.ok(get('source-notice').classList.contains('is-error'));
    assert.match(get('source-notice').textContent, /目前顯示這台裝置的紀錄/);
    assert.match(get('summary').textContent, /5 種角色/);
    const empty = await characters({ ...options, local: [] });
    assert.match(empty.get('empty-message').textContent, /重新整理/);
});

test('管理員編輯模式與普通查詢可以往返，預覽限本機', async () => {
    const remote = await characters({ search: '?previewAdmin', hostname: 'example.org' });
    assert.equal(remote.get('edit-mode-btn').hidden, true);
    const { get, document } = await characters({ search: '?previewAdmin' });
    const edit = get('edit-mode-btn');
    assert.equal(edit.hidden, false);
    edit.dispatch('click');
    assert.equal(edit.attributes['aria-pressed'], 'true');
    assert.ok(document.body.classList.contains('edit-mode'));
    assert.match(get('summary').textContent, /名冊/);
    edit.dispatch('click');
    assert.equal(edit.attributes['aria-pressed'], 'false');
    assert.equal(get('summary').textContent, '5 種角色・共 6 隻');
});

test('編輯模式：不在任何卡池不算有狀況，排在真正要確認的後面，另有篩選', async () => {
    const list = [
        { id: 'c0001', name: '不在卡池', element: '火', kind: 'limited' },
        { id: 'c0002', name: '正常角色', element: '水', kind: 'collab' },
        { id: 'c0003', name: '沒有屬性又不在卡池', kind: 'period' },
        { id: 'c0004', name: '爬蟲剛加的', element: '木', kind: 'collab', new: true }
    ];
    const { get } = await characters({ search: '?previewAdmin', local: [], shared: {
        loadPools: async () => [], loadRoster: async () => ({ data: { characters: list } })
    } });
    get('edit-mode-btn').dispatch('click');
    const names = () => get('catalog-list').querySelectorAll('.catalog-name').map((n) => n.textContent);
    const filter = (value) => { get('issue-filter').value = value; get('issue-filter').dispatch('change'); return names(); };
    assert.match(get('summary').textContent, /有狀況 2 隻$/);
    assert.deepEqual(names(), ['爬蟲剛加的', '沒有屬性又不在卡池']);   // 一進來先看「待處理」
    get('roster-view-all').dispatch('click');
    assert.deepEqual(names(), ['爬蟲剛加的', '沒有屬性又不在卡池', '不在卡池', '正常角色']);
    assert.deepEqual(filter('issues'), ['爬蟲剛加的', '沒有屬性又不在卡池']);
    assert.deepEqual(filter('nopool'), ['沒有屬性又不在卡池', '不在卡池']);
});

test('保留動態卡池、圖鑑編號、形態、譯名、延遲展開與活動連結', async () => {
    const character = { name: '盧涅桑絲', id: 'c0218', no: 123, forms: [{ form: '獸神化', tr: '範例譯名', no: 124 }] };
    const { get } = await characters({ shared: {
        loadPools: async () => [{ kind: 'limited', pool: '激獸神祭', months: [], chars: [character.name] }],
        loadRoster: async () => ({ data: { characters: [character] } })
    } });
    assert.equal(get('pool-filter').querySelector('option[data-pool]').value, 'pool:激獸神祭');
    get('name-mode-select').value = 'final';
    get('name-mode-select').dispatch('change');
    const first = get('catalog-list').firstChild;
    assert.match(first.textContent, /No.123.*範例譯名.*譯.*本名：盧涅桑絲/);
    assert.equal(first.dataset.built, undefined);
    first.open = true;
    first.dispatch('toggle');
    first.dispatch('toggle');
    assert.equal(first.dataset.built, '1');
    assert.equal(first.querySelectorAll('.catalog-detail').length, 1);
    assert.match(first.querySelector('.form-row').textContent, /獸神化.*範例譯名.*No.124/);
    const link = new URL(first.querySelector('.event-name').href, 'https://example.org/characters.html');
    assert.equal(link.searchParams.get('event'), events[0].event);
    assert.equal(link.searchParams.get('date'), events[0].date);
});

test('查無角色可清除搜尋，空帳號可前往抽卡統計', async () => {
    const { get } = await characters({ search: '?q=missing' });
    get('empty-message').querySelector('button').dispatch('click');
    assert.equal(get('search-input').value, '');
    assert.equal(get('catalog-list').children.length, 5);
    const empty = await characters({ local: [] });
    assert.equal(empty.get('empty-message').querySelector('a').href, '/monster-strike-toolbox/gacha/');
});
