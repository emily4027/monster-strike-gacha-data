// 只模擬畫面需要的節點與事件，資料彙整沿用正式模組。
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const read = file => readFileSync(require.resolve('../' + file), 'utf8');
const flush = () => new Promise(setImmediate);

// 固定匿名資料與日期，避免依賴相鄰工具箱或即時公告。
const events = [
    ['12-11', '激獸神祭', '盧涅桑絲'], ['12-09', '怪物彈珠世代', '三途*2'],
    ['12-06', '彩獸神祭', ''], ['12-04', '水之遊宴', '亞森'], ['12-04', '真英雄祭', ''],
    ['12-02', '怪物彈珠聖誕節2026', '基度山'], ['11-29', '超獸神祭', ''], ['11-23', '火焰之星', '莉莉涅薇α']
].map(([day, name, notes], i) => ({
    date: '2026-' + day, event: '2026-' + day.slice(0, 2) + '月 ' + name, tag: i === 2 ? 'free' : 'honke', notes
}));
const records = events.flatMap(({ event, date, tag, notes }, i) => ['帳號A', '帳號B'].map((account, j) => ({
    event, date, tag, account, id: i * 2 + j, pulls: tag === 'free' ? 0 : 10 * (1 + (i + j) % 3),
    notes: i % 2 === j ? notes : ''
})));

async function openPage(page, { search = '', hostname = 'localhost', local = records, user = null, admin = false, shared = {}, mobile = true, globals = {} } = {}) {
    const html = read(page === 'calendar' ? 'index.html' : 'characters.html');
    const nodes = new Map();
    class Element {
        constructor(tag, classes = '', text = '') {
            this.tagName = tag.toUpperCase();
            this.children = [];
            this.value = '';
            this.style = {};
            this.attributes = {};
            this.dataset = {};
            this.listeners = {};
            this.text = text;
            const tokens = new Set(classes.split(' '));
            this.classList = {
                add: key => tokens.add(key), remove: key => tokens.delete(key), contains: key => tokens.has(key),
                toggle: (key, on) => on ? tokens.add(key) : tokens.delete(key)
            };
        }
        get textContent() { return this.text + this.children.map(c => c.textContent).join(''); }
        set textContent(value) { this.text = value; this.children = []; }
        get isConnected() { return this === document || !!(this.parentElement?.children.includes(this) && this.parentElement.isConnected); }
        get options() { return this.children; }
        get selectedOptions() { return this.options.filter(o => o.value === this.value); }
        get firstChild() { return this.children[0]; }
        setAttribute(key, value) { this.attributes[key] = value; }
        append(...items) { items.forEach(item => this.appendChild(item)); }
        appendChild(item) {
            item.parentElement = this;
            this.children.push(item);
            return item;
        }
        replaceChildren(...items) { this.textContent = ''; this.append(...items); }
        addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
        dispatch(type, props = {}) {
            for (const fn of this.listeners[type] || []) fn({ preventDefault() {}, ...props });
        }
        focus() { document.activeElement = this; }
        matches(selector) {
            if (selector === 'option[data-pool]') return !!this.dataset.pool;
            if (selector.startsWith('[')) return selector === '[aria-label="' + this.attributes['aria-label'] + '"]';
            if (selector.startsWith('.')) return selector.slice(1).split('.').every(c => this.classList.contains(c));
            return selector.toUpperCase().split(', ').includes(this.tagName);
        }
        querySelectorAll(selector) {
            return this.children.flatMap(child => [
                ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)
            ]);
        }
        querySelector(selector) { return this.querySelectorAll(selector)[0]; }
    }
    class Option extends Element {
        constructor(text, value) { super('option', '', text); this.value = value; }
    }
    const document = new Element('document');
    document.body = document.appendChild(new Element('body'));
    document.activeElement = document.body;
    document.createDocumentFragment = () => new Element('fragment');
    const get = id => nodes.get(id);
    document.getElementById = get;
    for (const [tag, type, id] of html.matchAll(/<(\w+) [^>]*\bid="([^"]+)"[^>]*>/g)) {
        const node = new Element(type, tag.match(/class="([^"]+)"/)?.[1]);
        node.hidden = /\shidden\b/.test(tag);
        node.value = tag.match(/value="([^"]*)"/)?.[1] || '';
        nodes.set(id, node);
        document.body.appendChild(node);
        if (type === 'select') {
            const options = html.split(tag)[1].split('</select>')[0];
            for (const [, value, text] of options.matchAll(/<option value="([^"]*)">([^<]+)</g)) {
                node.appendChild(new Option(text, value));
            }
            node.value = node.firstChild?.value || '';
        }
    }
    const media = new Element('media');
    media.matches = mobile;
    const storage = new Map();
    const context = {
        Date: class extends Date { constructor() { super('2026-12-19T12:00:00Z'); } },
        document, location: { search, hostname }, Node: Element, Option, URLSearchParams,
        addEventListener() {}, matchMedia: query => query.includes('767') ? media : { matches: false, addEventListener() {} },
        setTimeout: fn => { if (page === 'characters') fn(); }, clearTimeout() {},
        console: { warn() {}, error() {} },
        bootstrap: { Modal: class { constructor(node) { this.show = () => node.classList.add('show'); } } },
        CalendarCore: { ...require('../js/calendar.js'), todayString: () => '2026-12-19' },
        Catalog: require('../js/catalog.js'), Roster: require('../roster.js'), CharacterPools: require('../pools.js'),
        Shared: {
            el: (...args) => new Element(...args), storage, loadToolboxMenu() {},
            setStatus: (_, text) => { get('cloudStatusText').textContent = text; },
            loadEvents: async () => ({ events, source: 'cloud' }), loadPools: async () => [],
            loadRoster: async () => ({ data: { characters: [] } }), loadNameFixes: async () => null,
            loadElementClasses: async () => () => '', checkAdmin: async () => admin,
            initAuth: async fn => { fn(user); return true; },
            readLocalRecords: () => local, readSignedOutRecords: () => local, readRecordsOnDevice: () => local, readCloudRecords: async () => records, ...shared
        },
        ...globals
    };
    context.window = context;
    vm.runInNewContext(read('js/' + page + '-page.js'), context);
    document.dispatch('DOMContentLoaded');
    await flush();
    return { get, document, media, storage };
}
module.exports = { openPage, read, flush, records, events };
