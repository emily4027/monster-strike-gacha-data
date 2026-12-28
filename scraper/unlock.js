// 解禁公告只補既有角色的形態。node scraper/unlock.js [--dry-run] [--pages N]
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { SITE, htmlToLines, parseNewsList } = require('./parse.js');
const { namesOf, formatRoster, FORMS } = require('../roster.js');
const { poolKey } = require('../pools.js');

const gems = { 紅: '火', 蒼: '水', 碧: '木', 光: '光', 闇: '闇', 暗: '闇' };

function stages(text) {
    return [...new Set((text.match(/真獸神化|獸神化・?改|獸神化/g) || [])
        .map((s) => s === '獸神化改' ? '獸神化・改' : s))];
}

function isUnlock(title) {
    return title.includes('解禁') && stages(title).length > 0 && !/過關即可解放|超究極.*冒險|轉蛋/.test(title);
}

const lines = (html) => htmlToLines(html).join(' ');
const version = (name) => name.match(/\s+(MV|MCG)$/i)?.[1].toUpperCase() || '';
const untag = (name) => name.replace(/\s+(MV|MCG)$/i, '');

// 從分隔處取完整本名，版本字尾不能單獨當本名。
function suffixes(name) {
    return [name, ...[...name.matchAll(/[\s・·‧•]+/g)].map((m) => name.slice(m.index + m[0].length))]
        .map(poolKey).filter((s) => s && !/^(mv|mcg)$/.test(s));
}

function mentions(name, base) {
    const plain = untag(name);
    return suffixes(plain).includes(poolKey(base)) || plain.includes(base + '：');
}

// 依標題層級和解放日期切段。具名素材可能在角色前面或後面，留在段內再依本名分配。
function* sections(body) {
    let headings = [];
    let parts = [];
    let date = '';
    for (const [, rawTag, html] of body.matchAll(/<(h[2-5]|p)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
        const tag = rawTag.toLowerCase();
        const text = lines(html);
        if (!text) continue;
        const heading = tag !== 'p' && !/^常?★/.test(text);
        const start = text.match(/^▼(?:「([^」]+)」新形態解放日期|.*新形態解放角色)/);
        if (heading || start) {
            if (parts.length) yield { headings, date, parts };
            parts = [];
            date = start?.[1] || '';
            if (heading) {
                const level = Number(tag[1]) - 2;
                headings = headings.slice(0, level);
                headings[level] = text;
            }
        }
        parts.push({ tag, text });
    }
    if (parts.length) yield { headings, date, parts };
}

function formEvidence(types, local, text) {
    // 大標列出多種形態時，以小標或具名素材縮小範圍；彼此矛盾就留白。
    const evidence = new Set(local.length ? local : types);
    if (text.includes('真獸神玉')) {
        if (!local.length && types.includes('真獸神化')) evidence.clear();
        evidence.add('真獸神化');
    }
    const [only] = evidence;
    const form = evidence.size === 1 && types.includes(only) ? only : '';
    const elements = [...new Set([...text.matchAll(/真([紅蒼碧光闇暗])神玉/g)].map((m) => gems[m[1]]))];
    return { form, elements };
}

function parseSection({ headings, date, parts }, title) {
    const heading = headings.join(' ');
    if (/任務|說明|獎勵|獎品|詳細情報|技能|Strike Shot|BGM/.test(heading)) return [];
    const types = stages(title);
    const local = stages(heading);
    const quoted = [...(heading + ' ' + title).matchAll(/「([^」]+)」/g)].map((m) => m[1]);
    const statements = parts.flatMap(({ text }) =>
        [...text.matchAll(/「([^「」]+)」的「(真獸神化|獸神化(?:・?改)?)」/g)]);
    const bases = [date, ...headings, ...quoted, ...statements.map((m) => m[1])]
        .filter((s) => s && !stages(s).length);
    const rows = [];
    const materials = [];
    let normal;
    let marker = '';
    let closed = false;
    for (const { tag, text } of parts) {
        if (/▼任務|更多有關|有關角色的形態變化素材|^▼(?!.*(?:解放|素材))/.test(text)) break;
        const material = text.match(/^▼(?:「([^」]+)」)?形態解放所需素材/);
        if (material || /^真獸神玉/.test(text)) {
            const previous = materials.at(-1);
            if (!material && previous && !previous.text.includes('真獸神玉')) previous.text += text;
            else materials.push({ owner: material?.[1] || date, text });
            if (rows.length && !material?.[1] && types.length === 1) closed = true;
            continue;
        }
        if (/過去推出的?期間限定版本/.test(text)) {
            marker = text.match(/「([^」]+)」[^「」]*過去推出的?期間限定版本/)?.[1] || normal?.base || '';
        }
        const name = text.split('＊')[0].trim().match(/^常?★\s*6(?!\d)\s*(.+)$/)?.[1]?.trim();
        if (closed || !name || /素材|任務|說明|真.神玉|技能|獎品|獎勵|[。！？]/.test(name)) continue;
        const base = bases.find((s) => mentions(name, s)) || '';
        // 段落文字必須能對回解禁標題或具名日期，避免誤讀技能和獎品。
        if (tag === 'p' && !base) continue;
        const period = !!marker && marker === base && normal?.base === base;
        const row = { name, base, period, hasPeriod: period };
        if (period) normal.hasPeriod = true;
        else {
            if (normal && marker === normal.base) marker = '';
            normal = row;
        }
        rows.push(row);
    }

    const single = new Set(rows.map((r) => r.base || r.name)).size === 1;
    return rows.map((row) => {
        const direct = statements.filter((m) => m[1] === row.base).map((m) => m[2]);
        const forms = stages([...local, ...direct].join(' '));
        const allowUnnamed = single && (types.length === 1 || forms.length === 1);
        const text = materials.filter((m) => m.owner ? mentions(row.name, m.owner) : allowUnnamed)
            .map((m) => m.text).join(' ');
        return { ...row, ...formEvidence(types, forms, text) };
    });
}

function parseUnlock(html, title = lines(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '')) {
    if (!isUnlock(title)) return [];
    const body = html.split(/class="news-detail__body">/i).pop().split(/class="news-detail__share">/i)[0];
    return [...sections(body)].flatMap((section) => parseSection(section, title));
}

function originals(characters, pools) {
    const collab = new Set();
    const home = new Set();
    for (const pool of pools) {
        if (pool.kind === 'lineup') continue;   // 大名單可能混合本家與合作，不能當成本家的證據
        const ids = pool.kind === 'collab' ? collab : home;
        for (const id of pool.chars) ids.add(id);
    }
    return characters.filter((c) => c.kind !== 'collab' && (!collab.has(c.id) || home.has(c.id)));
}

function identify(characters, row) {
    const { name, form, period, base, elements } = row;
    const key = poolKey(name);
    const tag = version(name);
    const candidates = characters.filter((c) => version(c.name) === tag);
    const known = candidates.filter((c) => namesOf(c).some((n) => poolKey(n) === key));
    if (known.length > 1) return { review: '正式名稱對到多隻角色' };
    if (known.length) return { id: known[0].id, skip: '名稱已收錄' };
    const keys = base ? [poolKey(base + tag)] : suffixes(name);
    const matches = candidates.filter((c) => {
        if (tag || period) {
            if (!tag && c.kind !== 'period') return false;
            return namesOf(c).some((n) => suffixes(n).some((k) => keys.includes(k)));
        }
        return (c.kind !== 'period' || key.endsWith('α')) &&
            [c.name, ...(c.aliases || [])].some((n) => keys.includes(poolKey(n)));
    });
    if (matches.length > 1) return { review: '對到多隻角色 ' + matches.map((c) => c.id).join('、') };
    if (!matches.length) {
        // 已有一般版正式名稱時，不把它當成缺少的期間限定版。未標版本且資料不足才交由人工確認。
        const suspect = candidates.filter((c) => (c.kind === 'period' || (period && !c.kind && !c.forms?.length)) &&
            (key.endsWith('α') || !poolKey(c.name).endsWith('α')) &&
            namesOf(c).some((n) => suffixes(n.split(/[（(]/)[0]).some((k) => keys.includes(k))));
        if (suspect.length && (period || !row.hasPeriod)) {
            return { review: '無法確認期間限定版 ' + suspect.map((c) => c.id).join('、') };
        }
        return { skip: '名冊沒有此版本' };
    }
    const [c] = matches;
    const id = c.id;
    if (base && !mentions(name, base)) return { id, review: '正式名稱與公告本名不符' };
    if (!form) return { id, review: '形態種類不確定' };
    if (elements.length > 1 || (c.element && elements.length && !elements.includes(c.element))) {
        return { id, review: '神玉屬性 ' + elements.join('、') + ' 與名冊屬性 ' + c.element + ' 不符' };
    }
    const same = (c.forms || []).filter((f) => f.form === form);
    if (same.length > 1 || same[0]?.name) return { id, review: '同種形態已有其他正式名稱或多筆資料' };
    return { id };
}

function applyUnlocks(data, rows, pools = require('../pools.json').pools) {
    const charactersToMatch = originals(data.characters, pools);
    const results = rows.map((row) => ({ ...row, ...identify(charactersToMatch, row) }));
    const pending = results.filter((r) => !r.review && !r.skip);
    // 整批先比對，避免同一形態有兩種寫法時搶先寫入第一筆。
    for (const r of pending) {
        if (pending.some((other) => {
            const sameSlot = other.id === r.id && other.form === r.form;
            const sameName = poolKey(other.name) === poolKey(r.name);
            return sameSlot !== sameName;
        })) r.review = '同批公告的名稱或編號有衝突';
    }
    const characters = data.characters.map((c) => {
        const changes = pending.filter((r) => !r.review && r.id === c.id);
        if (!changes.length) return c;
        const forms = [...(c.forms || [])];
        for (const { name, form } of changes) {
            const i = forms.findIndex((f) => f.form === form);
            if (i >= 0) {
                const { tr, ...old } = forms[i];
                forms[i] = { ...old, name };
            } else {
                const next = forms.findIndex((f) => FORMS.indexOf(f.form) > FORMS.indexOf(form));
                forms.splice(next < 0 ? forms.length : next, 0, { name, form });
            }
        }
        return { ...c, forms };
    });
    return { data: { ...data, characters }, results };
}

async function fetchText(url) {
    const response = await fetch(url, {
        headers: { 'User-Agent': 'monster-strike-gacha-data-bot (+https://github.com/emily4027/monster-strike-gacha-data)' },
        signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
}

async function collect(seen, pages, read = fetchText, wait = sleep) {
    const done = new Set(seen);
    const rows = [];
    const errors = [];
    const news = SITE + '/news/';
    const visited = new Set(seen);
    for (let page = 1; page <= pages; page++) {
        const list = news + (page === 1 ? '' : `index_${page}.html`);
        const items = parseNewsList(await read(list));
        if (!items.length || !items.some((item) => item.title)) throw new Error(list + ' 讀不到公告列表或標題');
        for (const { url, title } of items) {
            if (!isUnlock(title) || visited.has(url)) continue;
            visited.add(url);
            await wait(1000);
            try {
                const parsed = parseUnlock(await read(url), title);
                if (!parsed.length) throw new Error('找不到 ★6 角色小標，請檢查公告格式');
                rows.push(...parsed.map((r) => ({ ...r, url })));
                done.add(url);
            } catch (error) {
                errors.push(url + ' ' + error.message);
            }
        }
    }
    return { rows, seen: [...done].sort(), errors };
}

async function main(args) {
    const dry = args.includes('--dry-run');
    const options = args.filter((s) => s !== '--dry-run');
    const pages = options.length ? Number(options[1]) : 1;
    if (options.length && (options.length !== 2 || options[0] !== '--pages' || !Number.isSafeInteger(pages) || pages < 1)) {
        throw new Error('用法：node scraper/unlock.js [--dry-run] [--pages 正整數]');
    }
    const rosterFile = path.join(__dirname, '../characters.json');
    const seenFile = path.join(__dirname, 'unlock-seen.json');
    const original = fs.readFileSync(rosterFile, 'utf8');
    const roster = JSON.parse(original);
    const previous = JSON.parse(fs.readFileSync(seenFile, 'utf8'));
    if (!Array.isArray(previous) || previous.some((s) => typeof s !== 'string')) throw new Error('已讀清單格式錯誤');
    const { rows, seen, errors } = await collect(previous, pages);
    const { data, results } = applyUnlocks(roster, rows);
    const issues = new Map();
    for (const r of results) {
        const line = [r.name, r.form || '形態未明', r.id, r.review || r.skip || '補上正式名稱'].filter(Boolean).join(' / ');
        console.log(r.url, r.review ? '[需要確認]' : '', line);
        if (r.review) {
            if (!issues.has(r.url)) issues.set(r.url, []);
            issues.get(r.url).push('- ' + line);
        }
    }
    if (!results.length) console.log('沒有可處理的新解禁公告');
    if (!dry) {
        const dir = process.env.UNLOCK_REPORT_DIR;
        if (dir) {
            for (const [url, messages] of issues) {
                const slug = new URL(url).pathname.match(/^\/news\/([\w-]+)\.html$/)?.[1];
                if (!slug) throw new Error('公告網址格式不符 ' + url);
                fs.writeFileSync(path.join(dir, slug + '.md'), [url, '', ...messages, ''].join('\n'), { flag: 'wx' });
            }
        }
        if (results.some((r) => !r.skip && !r.review)) {
            if (formatRoster(roster) !== original.replaceAll('\r\n', '\n')) throw new Error('名冊格式有變，停止寫入');
            const output = formatRoster(data);
            fs.writeFileSync(rosterFile, original.includes('\r\n') ? output.replaceAll('\n', '\r\n') : output);
        }
        if (seen.length !== previous.length) fs.writeFileSync(seenFile, JSON.stringify(seen, null, 2) + '\n');
    }
    if (errors.length) {
        console.error('下次重試：\n' + errors.join('\n'));
        process.exitCode = 2;
    }
}

module.exports = { isUnlock, parseUnlock, applyUnlocks, collect };
if (require.main === module) main(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
