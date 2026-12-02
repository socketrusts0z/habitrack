const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

for (const build of ['docs', 'pwa']) {
    const source = readFileSync(join(__dirname, '..', build, 'script.js'), 'utf8');

    test(`${build}: creating a habit refreshes the summary and tracker with saved data`, async () => {
        const nodes = new Map();
        const el = (id) => {
            if (!nodes.has(id)) nodes.set(id, { addEventListener() {} });
            return nodes.get(id);
        };
        const initialHabits = ['Existing habit'];
        let storedHabits = initialHabits;
        const renders = [];
        const context = vm.createContext({
            el,
            document: { addEventListener() {}, querySelectorAll: () => [] },
            getData: async () => storedHabits,
            setData: async (key, value) => {
                assert.equal(key, 'habits_list');
                await Promise.resolve();
                storedHabits = value;
            },
            renderHabitTrackers: async () => renders.push(['tracker', ...storedHabits]),
            updateWeeklyInsights: async () => renders.push(['summary', ...storedHabits]),
            showToast() {},
            refreshDashboard() {},
            renderProteinTrendChart() {},
            loadSnippet() {}
        });
        const handler = source.match(/^function setupEventListeners\(\) \{[\s\S]*?^\}/m)[0];
        vm.runInContext(handler + '\nsetupEventListeners();', context);

        el('new-habit-name').value = '  Read  ';
        await el('create-habit').onclick();
        assert.deepEqual(renders, [
            ['tracker', 'Existing habit', 'Read'],
            ['summary', 'Existing habit', 'Read']
        ]);
        assert.deepEqual(initialHabits, ['Existing habit']);
        assert.equal(el('new-habit-name').value, '');

        el('splash-habit-name').value = 'Drink water';
        await el('splash-create-btn').onclick();
        assert.deepEqual(renders.slice(-2), [
            ['tracker', 'Existing habit', 'Read', 'Drink water'],
            ['summary', 'Existing habit', 'Read', 'Drink water']
        ]);

        el('new-habit-name').value = 'Read';
        await el('create-habit').onclick();
        assert.equal(renders.length, 4);
    });

    test(`${build}: week pickers use the ISO week year`, () => {
        const context = vm.createContext({ document: { addEventListener() {} } });
        vm.runInContext(source, context);
        const dates = vm.runInContext(`[
            getWeekValue(new Date(2021, 0, 1)),
            getWeekValue(new Date(2018, 11, 31))
        ]`, context);
        assert.deepEqual(Array.from(dates), ['2020-W53', '2019-W01']);
        if (build === 'docs') {
            const ends = vm.runInContext(`[
                getLocalDateString(getWeekEnd('2020-W53')),
                getLocalDateString(getWeekEnd('2017-W01'))
            ]`, context);
            assert.deepEqual(Array.from(ends), ['2021-01-03', '2017-01-08']);
        }
    });
}
