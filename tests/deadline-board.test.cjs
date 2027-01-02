const { test } = require('node:test');
const assert = require('node:assert/strict');

function fixture() {
    const daily = [0,1,2,3,4,5,6];
    const items = [
        ['shake', 'Shake', 'task', '09:00', daily],
        ['read', 'Read', 'habit', '10:00', daily],
        ['email', 'Email', 'task', '10:00', []]
    ].map(([id,name,kind,time,days]) => ({
        id,name,kind,start:'2027-01-01',rules:[{from:'2027-01-01',time,days,reminder:true}]
    }));
    return {items,days:{},snoozes:{},lead:30};
}

test('a move after the cutoff keeps the score deadline, and future occurrences retain their schedule', async () => {
    const {atTime, occurrences, moveDeadline, resultFor} = await import('../docs/deadline-model.mjs');
    const date = '2027-01-01';
    const board = fixture();
    const [first] = occurrences(board,date,[]);
    const moved = moveDeadline(first,date,'10:00',atTime(date,'09:10'));
    board.days[date] = {shake:{...moved,performed:1,completed_at:atTime(date,'09:20')}};
    const today = occurrences(board,date,[]);
    assert.equal(today.length,3);
    assert.ok(today.every(entry => entry.time === '10:00'));
    assert.equal(resultFor(today.find(entry => entry.item.id === 'shake'),atTime(date,'10:30')),'late');
    assert.deepEqual(occurrences(board,'2027-01-02',[]).map(entry=>entry.time),['09:00','10:00']);
    assert.equal(resultFor(occurrences(board,date,[{habit_name:'Read',date,performed:1}])
        .find(entry=>entry.item.id === 'read'),atTime(date,'12:30')),'unknown');
    board.days[date].shake.completed_at = atTime(date,'08:55');
    assert.equal(resultFor(occurrences(board,date,[]).find(entry=>entry.item.id === 'shake'),atTime(date,'12:30')),'onTime');
});

test('grouping excludes completed items, redacts names, and carries midnight reminders across dates', async () => {
    const {atTime, reminderGroups} = await import('../docs/deadline-model.mjs');
    const date = '2027-01-01';
    const board = fixture();
    const history = [{habit_name:'Read',date,performed:1}];
    const pending = reminderGroups(board,history,[],date,false,atTime(date,'08:00')).filter(group=>group.forDate===date);
    assert.equal(pending.length,2);
    assert.deepEqual(pending.map(group=>group.names),[['Shake'],['Email']]);
    const p = reminderGroups(board,[],[],date,true,atTime(date,'08:00')).find(group=>group.time==='09:30');
    assert.equal(p.count,2);
    assert.deepEqual(p.names,[]);
    board.lead = 0;
    const exact = reminderGroups(board,history,[],date,false,atTime(date,'08:00'))[0];
    assert.equal(exact.time, exact.deadline);
    board.lead = 30;
    board.items[2].rules[0].time = '00:10';
    const midnight = reminderGroups(board,[],[], '2026-12-31',false,atTime('2026-12-31','23:30')).find(group=>group.deadline==='00:10');
    assert.equal(midnight.date,'2026-12-31');
    assert.equal(midnight.forDate,date);
    assert.equal(midnight.time,'23:40');
});

test('the full displayed deadline minute counts as on time', async () => {
    const {atTime, occurrences, moveDeadline, resultFor} = await import('../docs/deadline-model.mjs');
    const date = '2027-01-01';
    const [entry] = occurrences(fixture(), date, []);
    const cutoff = atTime(date, '09:00');
    const lastMillisecond = cutoff + 59_999;
    const nextMinute = cutoff + 60_000;
    assert.equal(resultFor({...entry, done: true, completedAt: lastMillisecond}, lastMillisecond), 'onTime');
    assert.equal(resultFor({...entry, done: true, completedAt: cutoff}, lastMillisecond), 'onTime');
    assert.equal(resultFor({...entry, done: true, completedAt: nextMinute}, nextMinute), 'late');
    assert.equal(resultFor(entry, lastMillisecond), 'pending');
    assert.equal(resultFor(entry, nextMinute), 'missed');
    assert.equal(moveDeadline(entry, date, '10:00', lastMillisecond).cutoff, atTime(date, '10:00'));
    assert.equal(moveDeadline(entry, date, '10:00', nextMinute).cutoff, cutoff);
});

test('a task added inside its reminder window stays scheduled until completion or expiry', async () => {
    const {atTime, reminderGroups} = await import('../docs/deadline-model.mjs');
    const board = fixture();
    const day = '2027-01-01';
    const group = time => reminderGroups(board, [], [], day, false, atTime(day, time))
        .find(item => item.forDate === day && item.deadline === '09:00');
    assert.equal(group('08:45').time, '08:30');
    assert.equal(group('09:00:30').time, '08:30');
    assert.equal(group('09:01'), undefined);
    board.days[day] = {shake: {performed: 1}};
    assert.equal(group('08:45'), undefined);
});
