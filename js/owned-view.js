(function (root) {
    'use strict';

    const elements = ['火', '水', '木', '光', '闇'];
    const elementOrder = new Map(elements.map((element, index) => [element, index]));
    const nameOrder = new Intl.Collator('zh-Hant');

    function filterUnits(rows, { query = '', elements = [], status = '' } = {}, key) {
        const needle = key(query);
        return rows.filter(({ unit, name, character, names }) =>
            (!elements.length || elements.includes(character?.element))
            && (status !== 'unlinked' || unit.cid === null)
            && (status !== 'tagged' || unit.tags.length > 0)
            && (!needle || [name, unit.name, ...names, ...unit.tags].some((value) => key(value).includes(needle))));
    }

    function sortUnits(rows, order = 'recent') {
        const rank = (row) => elementOrder.get(row.character?.element) ?? elements.length;
        const compareNumber = (a, b) => {
            const number = (row) => Number.isFinite(row.character?.no) ? row.character.no : Infinity;
            return Number(a.unit.cid === null) - Number(b.unit.cid === null) || number(a) - number(b) || 0;
        };
        const compare = {
            recent: (a, b) => b.unit.createdAt - a.unit.createdAt,
            name: (a, b) => nameOrder.compare(a.name, b.name),
            element: (a, b) => rank(a) - rank(b),
            number: compareNumber
        };
        // Array.sort 為穩定排序，同值沿用原陣列順序。
        return rows.slice().sort(compare[order]);
    }

    function tileSubtitles(rows) {
        const counts = new Map();
        const seen = new Map();
        for (const { name } of rows) counts.set(name, (counts.get(name) || 0) + 1);
        return new Map(rows.map(({ unit, name }) => {
            const index = (seen.get(name) || 0) + 1;
            seen.set(name, index);
            const text = counts.get(name) > 1 ? '第 ' + index + ' 隻'
                : unit.tags[0] || (unit.cid === null ? '⚠ 未對應' : '');
            return [unit.id, text];
        }));
    }

    function choiceLabels(rows, displayForms) {
        const counts = new Map();
        const labels = rows.map((row) => {
            const forms = [...new Set(displayForms(row).map(({ form }) => form).filter(Boolean))];
            const details = [row.element || '屬性未知', forms.join('／')].filter(Boolean).join('・');
            const label = row.name + '（' + details + '）';
            counts.set(label, (counts.get(label) || 0) + 1);
            return label;
        });
        return labels.map((label, index) => {
            if (counts.get(label) === 1) return label;
            const { no, id } = rows[index];
            return label.slice(0, -1) + '／' + (no == null ? id : 'No.' + no) + '）';
        });
    }

    const api = { elements, filterUnits, sortUnits, tileSubtitles, choiceLabels };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.OwnedView = api;
})(this);
