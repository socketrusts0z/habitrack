export const daysOfWeek = [0, 1, 2, 3, 4, 5, 6];

export function dayKey(date = new Date()) {
    const local = new Date(+date - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
}

export function shiftDay(key, offset) {
    const date = new Date(key + 'T12:00');
    date.setDate(date.getDate() + offset);
    return dayKey(date);
}

export function atTime(date, time) {
    return +new Date(date + 'T' + time);
}

export function timeLabel(time) {
    return new Date('2000-01-01T' + time).toLocaleTimeString(undefined, {
        hour: 'numeric', minute: '2-digit'
    });
}

export function occurrences(board, date, history, hidden = [], { includeHiddenTasks = false } = {}) {
    const weekday = new Date(date + 'T12:00').getDay();
    return (board.items || []).flatMap(item => {
        if (date < item.start || (item.until && date >= item.until)) return [];
        if (item.kind === 'habit' && hidden.includes(item.name)) return [];
        if (!includeHiddenTasks && item.kind === 'task' && item.hidden) return [];
        const rule = item.rules.findLast(rule => rule.from <= date);
        if (!rule || (rule.days.length ? !rule.days.includes(weekday) : date !== item.start)) return [];

        const edits = board.days?.[date]?.[item.id] || {};
        const time = edits.time ?? rule.time;
        const deadline = edits.deadline ?? atTime(date, time);
        const cutoff = edits.cutoff ?? deadline;
        const log = item.kind === 'habit' ?
            history.find(entry => entry.habit_name === item.name && entry.date === date) ?? edits : edits;
        return [{
            item, rule, time, deadline, cutoff, order: edits.order ?? 0,
            done: Boolean(log?.performed), completedAt: log?.completed_at,
            loggedAt: log?.logged_at, manual: Boolean(log?.manual_completion)
        }];
    }).sort((a, b) => a.time.localeCompare(b.time) || a.order - b.order);
}

export function hasDeadlinePassed(cutoff, timestamp) {
    // Deadlines are set to the minute, so that entire minute is on time.
    return timestamp >= cutoff + 60_000;
}

export function resultFor(entry, now) {
    if (entry.done && !Number.isFinite(entry.completedAt)) return 'unknown';
    if (entry.done) return hasDeadlinePassed(entry.cutoff, entry.completedAt) ? 'late' : 'onTime';
    return hasDeadlinePassed(entry.cutoff, now) ? 'missed' : 'pending';
}

export function moveDeadline(entry, date, time, now) {
    const deadline = atTime(date, time);
    const preserve = entry.cutoff !== entry.deadline || hasDeadlinePassed(entry.cutoff, now);
    return { time, deadline, cutoff: preserve ? entry.cutoff : deadline };
}

export function reminderGroups(board, history, hidden, today, privateMode, now) {
    const groups = [];
    for (let offset = 0; offset < 7; offset++) {
        const date = shiftDay(today, offset);
        const pending = occurrences(board, date, history, hidden)
            .filter(entry => entry.rule.reminder && !entry.done && entry.deadline > now);
        for (const time of new Set(pending.map(entry => entry.time))) {
            const entries = pending.filter(entry => entry.time === time);
            const scheduled = entries[0].deadline - (board.lead ?? 30) * 60000;
            const snooze = board.snoozes?.[date]?.[time];
            const dueAt = snooze ?? scheduled;
            if (dueAt > entries[0].deadline || dueAt < now - 60000) continue;
            // Send clock time in the device's zone, keeping the deadline date separate for midnight offsets.
            const reminder = new Date(dueAt);
            const minute = [reminder.getHours(), reminder.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
            groups.push({
                date: dayKey(reminder), forDate: date, time: minute, deadline: time,
                count: entries.length, names: privateMode ? [] : entries.slice(0, 3).map(entry => entry.item.name.slice(0, 100))
            });
        }
    }
    return groups;
}
