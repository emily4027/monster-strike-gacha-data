const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('HTML and js/ use the merged toolbox paths', () => {
    const root = path.resolve(__dirname, '..');
    const legacyPath = /\/monster-strike-(?:gacha|fruit-assign|bond)\//;
    const htmlFiles = fs.readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.endsWith('.html'));
    const scripts = fs.readdirSync(path.join(root, 'js'), { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.endsWith('.js'));
    const files = [
        ...htmlFiles.map(entry => path.join(root, entry.name)),
        ...scripts.map(entry => path.join(entry.parentPath, entry.name)),
    ];
    const matches = files.filter(file => legacyPath.test(fs.readFileSync(file, 'utf8')));
    assert.deepEqual(matches.map(file => path.relative(root, file)), []);
});
