const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(readFileSync(join(__dirname, '../docs/mood.js'), 'utf8'), context);
const updateMoodDay = vm.runInContext('updateMoodDay', context);
const moodCheckIn = vm.runInContext('moodCheckIn', context);
const moodQuarterEntries = vm.runInContext('moodQuarterEntries', context);
const nextMoodLevel = vm.runInContext('nextMoodLevel', context);

test('recording and removing quarters preserves old whole-day details for backup', () => {
    const daily = { level: 4, tag: 'Social', note: 'Met a friend' };
    const morning = { level: 2, tag: 'Sleep', note: 'Woke early' };
    const evening = { level: 5, tag: '', note: '' };

    let day = updateMoodDay(daily, 'morning', morning);
    day = updateMoodDay(day, 'evening', evening);

    assert.equal(day.note, daily.note);
    assert.equal(moodCheckIn(day, 'morning'), morning);
    assert.equal(moodCheckIn(day, 'evening'), evening);
    assert.equal(moodCheckIn(day, 'afternoon'), null);
    assert.equal(daily.quarters, undefined);

    day = updateMoodDay(day, 'morning', null);
    assert.equal(moodCheckIn(day, 'morning'), null);
    assert.equal(moodCheckIn(day, 'evening'), evening);
    assert.deepEqual({ ...updateMoodDay(day, 'evening', null) }, daily);
});

test('an older whole-day record alone does not populate any quarters', () => {
    const daily = { level: 5, tag: 'Work', note: 'A good day' };
    const quarters = moodQuarterEntries(daily);
    assert.equal(quarters.length, 4);
    assert.ok(quarters.every(quarter => quarter.entry === null));
});

test('all four quarters stay distinct and removing the final quarter clears the date', () => {
    const periods = ['overnight', 'morning', 'afternoon', 'evening'];
    let day;
    for (const [index, period] of periods.entries()) {
        day = updateMoodDay(day, period, { level: index + 1, tag: '', note: period });
    }
    assert.deepEqual(periods.map(period => moodCheckIn(day, period).level), [1, 2, 3, 4]);
    assert.deepEqual(periods.map(period => moodCheckIn(day, period).note), periods);
    assert.equal(day.level, undefined);

    for (const period of periods) day = updateMoodDay(day, period, null);
    assert.equal(day, null);
});

test('a first tap starts at Okay and repeated taps cycle through the five moods', () => {
    let level;
    const sequence = Array.from({ length: 6 }, () => {
        level = nextMoodLevel(level);
        return level;
    });
    assert.deepEqual(sequence, [3, 4, 5, 1, 2, 3]);
});
