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
        const context = vm.createContext({ window: { matchMedia: () => ({ matches: false }) }, document: { addEventListener() {} } });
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

test('daily progress counts unique visible habits for the selected date and handles empty lists', () => {
    const source = readFileSync(join(__dirname, '../docs/script.js'), 'utf8');
    const nodes = new Map();
    const element = () => ({
        children: [], style: { setProperty() {} },
        setAttribute() {}, append(child) { this.children.push(child); }
    });
    const el = id => {
        if (!nodes.has(id)) nodes.set(id, element());
        return nodes.get(id);
    };
    const context = vm.createContext({
        document: { getElementById: el, createElement: element, addEventListener() {} },
        window: { matchMedia: () => ({ matches: false }) }
    });
    vm.runInContext(source, context);
    const date = '2024-02-29';
    const history = ['Read', 'Read', 'Hidden'].map(habit_name => ({ habit_name, date, performed: 1 }));
    history.push({ habit_name: 'Walk', date: '2024-02-28', performed: 1 });
    context.renderDay(date, ['Read', 'Walk'], history);
    assert.equal(el('day-percent').textContent, '50%');
    context.renderDay(date, ['Read'], history);
    assert.equal(el('day-title').textContent, 'Perfect day!');
    context.renderDay(date, [], history);
    assert.equal(el('day-percent').textContent, '0%');
    assert.equal(el('day-week').children.length, 7);
});
