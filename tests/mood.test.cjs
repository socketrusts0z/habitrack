const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(readFileSync(join(__dirname, '../docs/mood.js'), 'utf8'), context);
const updateMoodDay = vm.runInContext('updateMoodDay', context);
const moodCheckIn = vm.runInContext('moodCheckIn', context);
const nextMoodLevel = vm.runInContext('nextMoodLevel', context);

test('quarter check-ins coexist with a legacy whole-day mood and can be removed independently', () => {
    const daily = { level: 4, tag: 'Social', note: 'Met a friend' };
    const morning = { level: 2, tag: 'Sleep', note: 'Woke early' };
    const evening = { level: 5, tag: '', note: '' };

    let day = updateMoodDay(daily, 'morning', morning);
    day = updateMoodDay(day, 'evening', evening);

    assert.equal(moodCheckIn(day, 'day').note, daily.note);
    assert.equal(moodCheckIn(day, 'morning'), morning);
    assert.equal(moodCheckIn(day, 'evening'), evening);
    assert.equal(moodCheckIn(day, 'afternoon'), null);
    assert.equal(daily.quarters, undefined);

    day = updateMoodDay(day, 'day', null);
    assert.equal(moodCheckIn(day, 'day'), null);
    assert.equal(moodCheckIn(day, 'evening'), evening);

    day = updateMoodDay(day, 'morning', null);
    assert.equal(moodCheckIn(day, 'morning'), null);
    assert.equal(updateMoodDay(day, 'evening', null), null);
});

test('removing the last quarter restores the original whole-day record shape', () => {
    const daily = { level: 3, tag: 'Work', note: '' };
    const quarter = { level: 5, tag: 'Exercise', note: 'Long walk' };
    const day = updateMoodDay(updateMoodDay(undefined, 'morning', quarter), 'day', daily);
    const restored = updateMoodDay(day, 'morning', null);
    assert.deepEqual({ ...restored }, daily);
});

test('all four quarters can be logged as distinct entries without creating a daily score', () => {
    const periods = ['overnight', 'morning', 'afternoon', 'evening'];
    let day;
    for (const [index, period] of periods.entries()) {
        day = updateMoodDay(day, period, { level: index + 1, tag: '', note: period });
    }
    assert.equal(moodCheckIn(day, 'day'), null);
    assert.deepEqual(periods.map(period => moodCheckIn(day, period).level), [1, 2, 3, 4]);
    assert.deepEqual(periods.map(period => moodCheckIn(day, period).note), periods);
});

test('a first tap starts at Okay and repeated taps cycle through the five moods', () => {
    let level;
    const sequence = Array.from({ length: 6 }, () => {
        level = nextMoodLevel(level);
        return level;
    });
    assert.deepEqual(sequence, [3, 4, 5, 1, 2, 3]);
});

test('whole-day mood averages logged quarters and marks incomplete days as provisional', () => {
    const summary = vm.runInContext('(day) => compositeMood(moodQuarterEntries(day))', context);
    const historical = { level: 1, tag: '', note: 'Manual check-in' };
    assert.equal(summary(historical), null);

    let day = updateMoodDay(historical, 'morning', { level: 5 });
    day = updateMoodDay(day, 'evening', { level: 1 });
    assert.deepEqual({ ...summary(day) }, { level: 3, count: 2, complete: false });

    day = updateMoodDay(day, 'overnight', { level: 5 });
    day = updateMoodDay(day, 'afternoon', { level: 4 });
    assert.deepEqual({ ...summary(day) }, { level: 4, count: 4, complete: true });
    assert.equal(moodCheckIn(day, 'day').level, 1);

    day = updateMoodDay(day, 'evening', null);
    assert.deepEqual({ ...summary(day) }, { level: 5, count: 3, complete: false });
});
