// 備註很長時解析不能變慢，而且結果要和改寫前相同
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseGachaCharacters } = require('../js/catalog.js');
const { poolKey } = require('../pools.js');

// 放在子程序跑：變慢時會被逾時停掉，不會卡住整套測試
const LONG = {
    連續數字: "'亞' + '1'.repeat(300000) + '森'",
    連續星號: "'亞' + '*'.repeat(300000) + '森'",
    連續乘號: "'亞' + '×'.repeat(300000)",
    連續空白: "'亞森' + ' '.repeat(300000) + '尼奧'",
    開頭數字: "'1'.repeat(300000) + '森'",
    連續驚嘆號: "'亞' + '！'.repeat(300000) + '森'",
    連續句號: "'亞' + '。'.repeat(300000) + '森'",
    連續編號: "'亞' + '-1'.repeat(150000) + '森'",
    連續括號: "'亞' + '(同族'.repeat(100000)"
};
for (const [name, notes] of Object.entries(LONG)) {
    test('很長的備註不會停住：' + name, () => {
        // 和頁面一樣帶名冊索引與名稱修正
        const code = `const C = require('./js/catalog.js'); const P = require('./pools.js'); const notes = ${notes};
            const index = P.buildCharacterIndex(require('./characters.json'));
            const fixes = P.readNameFixes({ renames: [{ from: '甲', to: '乙' }] });
            C.buildCatalog([{ notes, account: 'a', event: 'e', date: '2026-01-01' }], { index, rename: (n) => P.resolveName(fixes, n) });
            require('./js/calendar.js').poolCharacterCounts([notes], index, fixes)('亞森');
            process.stdout.write('ok');`;
        const child = spawnSync(process.execPath, ['-e', code], { cwd: path.join(__dirname, '..'), timeout: 5000, encoding: 'utf8' });
        assert.equal(child.error, undefined, '逾時');
        assert.equal(child.stdout, 'ok', child.stderr);
    });
}

// 1.30.0 的解析，只留著當對照
const OLD_NOT_CHARACTER = /^(?:[\d?？]+\s*抽|\d+\s*[顆連石]?|[NnＮｎ]連|[?？]+[.…‥。]*|保底|石|無|沒有|没有|-|－)$/;
function oldParse(notes) {
    const counts = new Map();
    let last = '';
    String(notes || '').replace(/^(?:\d+|[?？]+)\s*抽(?:[^:：\s]*[:：]|[中到得出]{0,2}\s+|(?=[^\s,，、;；+]))/, '').split(/[,，、\s+]+/).forEach((p) => {
        if (!p) return;
        if (OLD_NOT_CHARACTER.test(p)) { last = ''; return; }
        const bare = p.match(/^[*xX×](\d+)$/);
        if (bare) {
            if (last) counts.set(last, counts.get(last) + parseInt(bare[1], 10) - 1);
            return;
        }
        const m = p.match(/^(.+?)(?:(?:[*×]+|[xX])(\d+)[隻體]?|(\d+)[隻體])?$/);
        if (!m) return;
        let name = m[1].trim();
        let count = parseInt(m[2] || m[3] || '1', 10);
        const lead = !m[2] && !m[3] && name.match(/^(\d+)(\D{2,}.*)$/);
        if (lead) { count = parseInt(lead[1], 10); name = lead[2].trim(); }
        if (OLD_NOT_CHARACTER.test(name)) { last = ''; return; }
        if (!name || count <= 0) return;
        counts.set(name, (counts.get(name) || 0) + count);
        last = name;
    });
    return [...counts].map(([name, count]) => ({ name, count }));
}

test('比對用的名稱：只去掉結尾標點', () => {
    const old = (s) => s.replace(/[。，,、!?]+$/, '');
    for (const s of ['', '!', '亞森', '亞森。', '亞森！？', '亞!森,、', '。亞。', '\n!']) {
        assert.equal(poolKey(s), old(poolKey(s + '森').slice(0, -1)), JSON.stringify(s));
    }
});

test('固定種子的隨機備註：結果和改寫前相同', () => {
    let seed = 20261224;
    const random = (n) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor(seed / 4294967296 * n);
    };
    const parts = ['亞森', '尼', 'X', 'x', '*', '×', '**', '0', '1', '2', '10', '隻', '體', '個', '顆', '抽', '連', '石',
        '保底', '無', '?', '？', '-', '.', '(同族)', ' ', '　', '、', ',', '+', ';', '：', '２', '＊', '𠮷', '\n', '\u2028'];
    for (let i = 0; i < 100000; i++) {
        const notes = Array.from({ length: 1 + random(9) }, () => parts[random(parts.length)]).join('');
        assert.deepEqual(parseGachaCharacters(notes), oldParse(notes), JSON.stringify(notes));
    }
});
