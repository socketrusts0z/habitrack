const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
const validTime = value => typeof value === 'string' && clock.test(value);
const dateKey = /^\d{4}-\d{2}-\d{2}$/;
const smartTypes = ['morning', 'streak', 'protein', 'evening'];

export function localTime(date, zone) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(date);
    const { year, month, day, hour, minute } = Object.fromEntries(parts.map(p => [p.type, p.value]));
    const key = [year, month, day].join('-');
    return { key, weekday: new Date(key).getUTCDay(), time: hour + ':' + minute };
}

export function validate(p) {
    if (!p || typeof p.zone !== 'string' || !Array.isArray(p.habits) || !p.smart) return false;
    try { localTime(new Date(), p.zone); } catch { return false; }
    if (p.quiet && (!Array.isArray(p.quiet) || p.quiet.length !== 2 ||
        !p.quiet.every(validTime) || p.quiet[0] === p.quiet[1])) return false;
    if (Object.entries(p.smart).some(([key, time]) => !smartTypes.includes(key) || !validTime(time))) return false;
    if (p.board !== undefined && (!Array.isArray(p.board) || !p.board.every(group =>
        group && dateKey.test(group.date) && dateKey.test(group.forDate) &&
        validTime(group.time) && validTime(group.deadline) &&
        Number.isSafeInteger(group.count) && group.count > 0 &&
        Array.isArray(group.names) && group.names.length <= Math.min(group.count, 3) &&
        group.names.every(name => typeof name === 'string' && name.length <= 100)))) return false;
    return typeof p.private === 'boolean' && Number.isFinite(p.remaining) && p.remaining >= 0 &&
        /^\d{4}-\d{2}-\d{2}$/.test(p.date) && p.habits.every(h =>
            h && typeof h.id === 'string' && /^[\da-f]{64}$/.test(h.id) &&
            typeof h.name === 'string' && h.name.length <= 100 &&
            typeof h.skip === 'boolean' && typeof h.done === 'boolean' &&
            Number.isInteger(h.streak) && h.streak >= 0 &&
            Array.isArray(h.times) && h.times.every(validTime) &&
            Array.isArray(h.days) && h.days.every(d => Number.isInteger(d) && d >= 0 && d <= 6));
}

function quietAt(quiet, time) {
    if (!quiet) return false;
    const [from, until] = quiet;
    return from < until ? time >= from && time < until : time >= from || time < until;
}

export function due(p, date) {
    const { key, weekday, time } = localTime(date, p.zone);
    if (quietAt(p.quiet, time)) return [];
    const messages = [];
    function add(type, title, body, target = 'today', slotDate = key, slotTime = time) {
        messages.push({ tag: [slotDate, slotTime, type].join('-'), target,
            title: p.private ? 'HabiTrack' : title,
            body: p.private ? 'Open your dashboard for a reminder.' : body });
    }
    const today = key === p.date;
    const yesterday = Date.parse(key) - Date.parse(p.date) === 86400000;
    const pending = [];
    const atRisk = [];
    for (const habit of p.habits) {
        if (!habit.days.includes(weekday)) continue;
        const done = today && habit.done;
        if (!done) {
            pending.push(habit);
            if (habit.streak && (today || (yesterday && habit.done))) atRisk.push(habit);
        }
        if (habit.times.includes(time) && !(done && habit.skip)) {
            add(habit.id, habit.name || 'Habit reminder', 'Time for your check-in.', habit.id);
        }
    }
    const summary = list => list.slice(0, 3).map(h => h.name).join(', ') +
        (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '');
    if (p.smart.morning === time && pending.length) add('morning', 'Your morning habits', summary(pending));
    if (p.smart.evening === time && pending.length) add('evening', 'Still on your list', summary(pending));
    if (p.smart.streak === time && atRisk.length) {
        add('streak', 'Keep your streak going', summary(atRisk), atRisk[0].id);
    }
    if (p.smart.protein === time && (!today || p.remaining > 0)) {
        add('protein', 'Protein check-in', today ? p.remaining + 'g to reach your goal.' : 'Log today’s protein.', 'protein');
    }
    for (const group of p.board || []) {
        // A late sync or skipped tick can still deliver until the deadline minute ends.
        // Reuse the scheduled slot so D1 suppresses duplicates across ticks and syncs.
        if (group.date > key || (group.date === key && group.time > time)) continue;
        if (group.forDate < key || (group.forDate === key && group.deadline < time)) continue;
        if (quietAt(p.quiet, group.time)) continue;
        const [hour, minute] = group.deadline.split(':').map(Number);
        const label = (hour % 12 || 12) + ':' + String(minute).padStart(2, '0') + (hour < 12 ? ' a.m.' : ' p.m.');
        const rest = group.count - group.names.length;
        const count = group.count + (group.count === 1 ? ' item is' : ' items are') + ' still open.';
        const body = group.names.length ? 'Still open: ' + group.names.join(', ') +
            (rest > 0 ? ' and ' + rest + ' more.' : '.') : count;
        add('board-' + group.forDate + '-' + group.deadline, label + ' deadline', body,
            'board:' + group.forDate + ':' + group.deadline, group.date, group.time);
    }
    return messages;
}

// Recover short scheduling gaps for habit and smart reminders without replaying yesterday.
export function pendingMessages(p, date) {
    const current = localTime(date, p.zone);
    if (quietAt(p.quiet, current.time)) return [];
    const messages = due(p, date);
    const regular = { ...p, board: [] };
    for (let minutes = 1; minutes <= 2; minutes++) {
        const previous = new Date(date.getTime() - minutes * 60000);
        if (localTime(previous, p.zone).key !== current.key) break;
        messages.push(...due(regular, previous));
    }
    return messages;
}
