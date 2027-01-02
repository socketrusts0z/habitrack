import {
    atTime, dayKey, daysOfWeek, hasDeadlinePassed, moveDeadline, occurrences, reminderGroups, resultFor, shiftDay, timeLabel
} from './deadline-model.mjs?v=52';

const key = 'deadline_board';
const defaultBoard = () => ({ items: [], days: {}, snoozes: {}, lead: 30, morningEnd: '12:00' });
const editDate = () => el('date').value || dayKey();
const readBoard = async () => {
    const value = await getData(key);
    return Array.isArray(value?.items) ? value : defaultBoard();
};
let mutations = Promise.resolve();
let renderVersion = 0;
function mutate(change) {
    const operation = mutations.then(async () => {
        const state = await readBoard();
        await change(state);
        await setData(key, state);
        return true;
    });
    mutations = operation.catch(() => {
        showToast('Could not update the Task Board');
        return false;
    });
    return mutations;
}

function editOccurrence(state, date, id, updates) {
    const edits = state.days[date] ??= {};
    edits[id] = { ...edits[id], ...updates };
}

function make(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
}

function button(text, action, className = 'board-secondary') {
    const control = make('button', text, className);
    control.type = 'button';
    control.onclick = action;
    return control;
}

function input(label, type, value = '', container = el('board-fields')) {
    const wrapper = make('label', label);
    const field = make('input');
    field.type = type;
    field.value = value;
    field.required = true;
    field.className = 'search-bar';
    wrapper.append(field);
    container.append(wrapper);
    return field;
}

function checkbox(label, checked) {
    const wrapper = make('label', '', 'board-choice');
    const field = make('input');
    field.type = 'checkbox';
    field.checked = checked;
    wrapper.append(field, label);
    return { wrapper, field };
}

function dialog(title, saveLabel) {
    el('board-dialog').classList.remove('board-options');
    el('board-dialog-title').textContent = title;
    el('board-fields').replaceChildren();
    el('board-dialog-save').textContent = saveLabel || '';
    el('board-dialog-save').hidden = !saveLabel;
    const form = el('board-form');
    form.onsubmit = event => event.preventDefault();
    return save => {
        el('board-dialog').showModal();
        if (!save) return;
        form.onsubmit = async event => {
            event.preventDefault();
            const submit = el('board-dialog-save');
            submit.disabled = true;
            try { if (await save() !== false) el('board-dialog').close(); }
            finally { submit.disabled = false; }
        };
    };
}

async function plan(kind, entry, habitName) {
    const state = await readBoard();
    if (habitName) {
        const item = state.items.find(item => item.kind === 'habit' && item.name === habitName && !item.until);
        if (item) entry = { item, rule: item.rules.at(-1) };
    }
    const today = dayKey();
    const future = Boolean(entry);
    const scheduled = future && entry.item.start > today;
    const commit = dialog(future ? 'Change future deadlines' : kind === 'habit' ? 'Set deadline' : 'Add task', 'Save');
    const fields = el('board-fields');
    let title;
    if (future || habitName) {
        fields.append(make('strong', entry?.item.name || habitName));
        if (future) fields.append(make('p', scheduled
            ? 'Starts ' + new Date(entry.item.start + 'T12:00').toLocaleDateString() + '.'
            : 'Applies from tomorrow. Today and past deadlines stay as recorded.', 'board-muted'));
    } else {
        title = input('Task name', 'text');
        title.maxLength = 100;
    }
    const timing = make('div', '', 'board-timing');
    el('board-fields').append(timing);
    const date = future ? null : input(kind === 'task' ? 'Date or first day' : 'Start date', 'date',
        editDate() < today ? today : editDate(), timing);
    if (date) date.min = today;
    const time = input('Complete by', 'time', entry?.rule.time || '09:00', timing);
    const weekdays = make('fieldset');
    weekdays.id = 'board-weekdays';
    weekdays.append(make('legend', kind === 'task' ? 'Repeat on (optional)' : 'Repeat on'));
    const dayOptions = [1,2,3,4,5,6,0].map(day => {
        const name = new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(2026, 0, 4 + day));
        const option = checkbox(name, (entry?.rule.days || (kind === 'habit' ? daysOfWeek : [])).includes(day));
        option.wrapper.replaceChildren(option.field, make('span', name));
        weekdays.append(option.wrapper);
        return { day, ...option };
    });
    el('board-fields').append(weekdays);
    const reminder = checkbox('Include in deadline reminder', entry?.rule.reminder ?? false);
    reminder.wrapper.classList.add('board-reminder-choice');
    const lead = state.lead ?? 30;
    const hint = make('p', '', 'board-muted');
    hint.id = 'board-reminder-hint';
    reminder.field.setAttribute('aria-describedby', hint.id);
    const error = make('p', '', 'board-error');
    error.setAttribute('role', 'alert');
    error.hidden = true;
    fields.append(reminder.wrapper, hint, error);
    function updateReminderHint() {
        hint.hidden = !reminder.field.checked;
        const [hours, minutes] = time.value.split(':').map(Number);
        const reminderMinute = hours * 60 + minutes - lead;
        if (!Number.isFinite(reminderMinute)) {
            hint.textContent = lead ? `Alerts ${lead} min before if unfinished.` : 'Alerts at the deadline if unfinished.';
            return;
        }
        const firstDay = date?.value || (scheduled ? entry.item.start : shiftDay(dayKey(), 1));
        const deadline = atTime(firstDay, time.value);
        const now = Date.now();
        if (deadline > now && deadline - lead * 60000 <= now) {
            hint.textContent = 'Reminder time has passed. A synced reminder can still arrive by the deadline.';
            return;
        }
        const clockMinute = (reminderMinute + 1440) % 1440;
        const clock = [Math.floor(clockMinute / 60), clockMinute % 60]
            .map(value => String(value).padStart(2, '0')).join(':');
        const timing = reminderMinute < 0 ? ' the day before' : '';
        hint.textContent = `Alerts at ${timeLabel(clock)}${timing} if unfinished.`;
    }
    date?.addEventListener('input', updateReminderHint);
    time.addEventListener('input', updateReminderHint);
    reminder.field.addEventListener('change', updateReminderHint);
    updateReminderHint();
    const invalid = message => {
        error.textContent = message;
        error.hidden = false;
        return false;
    };
    commit(async () => {
        const days = dayOptions.filter(option => option.field.checked).map(option => option.day);
        if ((kind === 'habit' || future) && !days.length) return invalid('Choose at least one weekday.');
        const name = entry?.item.name || habitName || title.value.trim();
        if (!name) return invalid('Enter a task name.');
        const from = scheduled ? entry.item.start : future ? shiftDay(dayKey(), 1) : date.value;
        await mutate(board => {
            const rule = { from, time: time.value, days, reminder: reminder.field.checked };
            if (future) {
                const item = board.items.find(item => item.id === entry.item.id);
                if (item) item.rules = [...item.rules.filter(rule => rule.from < from), rule];
            } else {
                if (kind === 'habit' && board.items.some(item => item.kind === kind && item.name === name && !item.until)) return;
                board.items.push({ id: crypto.randomUUID(), name, kind, start: from, rules: [rule] });
            }
        });
        if (!future && kind === 'task') el('splash-screen').classList.add('hidden');
        if (!future && editDate() !== from) selectDashboardDate(from);
    });
}

async function move(entry, date, time, beforeId) {
    if (entry.done || date < dayKey()) return;
    await mutate(async board => {
        const history = await getData('habit_history');
        const current = occurrences(board, date, history).find(item => item.item.id === entry.item.id);
        if (!current || current.done) return;
        const siblings = occurrences(board, date, history).filter(item => item.time === time && item.item.id !== entry.item.id);
        const before = siblings.findIndex(item => item.item.id === beforeId);
        siblings.splice(before < 0 ? siblings.length : before, 0, current);
        if (time !== current.time) editOccurrence(board, date, current.item.id, moveDeadline(current, date, time, Date.now()));
        siblings.forEach((item, order) => editOccurrence(board, date, item.item.id, { order }));
    });
}

function moveDialog(entry, date, entries) {
    const commit = dialog('Move to a deadline', 'Move');
    const picker = input('Complete by', 'time', entry.time);
    const times = [...new Set(entries.map(item => item.time))];
    const choices = make('div', '', 'board-heading');
    for (const time of times) choices.append(button(timeLabel(time), () => { picker.value = time; }));
    el('board-fields').append(choices);
    commit(() => move(entry, date, picker.value));
}

async function check(entry, date, done, manualTime) {
    const now = Date.now();
    const timestamp = done ? (manualTime ?? (date === dayKey() ? now : null)) : null;
    const log = {
        performed: Number(done), completed_at: timestamp,
        logged_at: done ? (manualTime !== undefined ? entry.loggedAt ?? now : now) : null,
        manual_completion: manualTime !== undefined
    };
    const deadline = { deadline: entry.deadline, cutoff: entry.cutoff };
    if (entry.item.kind === 'task') {
        await mutate(board => editOccurrence(board, date, entry.item.id, { ...deadline, ...log }));
    } else {
        await mutate(board => editOccurrence(board, date, entry.item.id, deadline));
        await writeHabitCompletion(entry.item.name, date, done, log);
        await Promise.all([updateWeeklyInsights(), renderHabitGraph(entry.item.name)]);
    }
}

function editCompletion(entry, date) {
    const commit = dialog('Edit completion time', 'Save time');
    const actual = Number.isFinite(entry.completedAt) ? new Date(entry.completedAt) : null;
    const value = actual ? [actual.getHours(), actual.getMinutes()].map(n => String(n).padStart(2, '0')).join(':') : entry.time;
    const picker = input('Completed at', 'time', value);
    commit(async () => {
        if (entry.done && actual && picker.value === value) return;
        const time = atTime(date, picker.value);
        if (time > Date.now()) { showToast('Choose a time that has already passed'); return false; }
        await check(entry, date, true, time);
    });
}

async function archive(entry, date, convert = false) {
    const today = dayKey();
    if (convert) {
        const {habits} = await getHabitLists();
        if (habits.includes(entry.item.name)) { showToast('A habit with this name already exists'); return; }
        await setData('habits_list', [...habits, entry.item.name]);
    }
    await mutate(board => {
        const item = board.items.find(item => item.id === entry.item.id);
        if (!item) return;
        const from = convert ? shiftDay(today, 1) : date === today && (entry.done || hasDeadlinePassed(entry.cutoff, Date.now())) ? shiftDay(today, 1) : date;
        item.until = from;
        if (convert) board.items.push({
            id: crypto.randomUUID(), kind: 'habit', name: item.name, start: from,
            rules: [{...entry.rule, from, days: entry.rule.days.length ? entry.rule.days : daysOfWeek}]
        });
    });
    if (convert) {
        await Promise.all([renderHabitTrackers(), updateWeeklyInsights()]);
        showToast('Habit starts tomorrow. Task history kept.');
    }
}

async function setTaskHidden(id, hidden) {
    const saved = await mutate(board => {
        const task = board.items.find(item => item.id === id && item.kind === 'task');
        if (task) task.hidden = hidden;
    });
    if (saved) showToast(hidden ? 'Task hidden. Unhide it in Settings → Task Board.' : 'Task unhidden');
}

let refreshHiddenSheet;

function openBoardList(title, renderRow) {
    const open = dialog(title);
    const search = make('input', '', 'search-bar');
    search.type = 'search';
    search.placeholder = 'Search ' + title.toLowerCase();
    search.setAttribute('aria-label', search.placeholder);
    const list = make('ul');
    list.id = 'board-hidden-list';
    const status = make('span', '', 'board-muted');
    status.setAttribute('role', 'status');
    const previous = button('Previous', () => changePage(-1));
    const next = button('Next', () => changePage(1));
    const footer = make('div', '', 'board-hidden-footer');
    footer.append(previous, status, next);
    el('board-fields').append(search, list, footer);

    const pageSize = 15;
    let page = 0;
    let items = [];

    function changePage(delta) {
        page += delta;
        list.scrollTop = 0;
        updateList();
    }

    function updateList() {
        const query = search.value.trim().toLocaleLowerCase();
        const matches = items.filter(item => item.name.toLocaleLowerCase().includes(query));
        const pages = Math.ceil(matches.length / pageSize);
        page = Math.max(0, Math.min(page, pages - 1));
        const offset = page * pageSize;
        const visible = matches.slice(offset, offset + pageSize);
        previous.hidden = next.hidden = pages <= 1;
        previous.disabled = page === 0;
        next.disabled = page + 1 >= pages;
        status.textContent = matches.length
            ? `${offset + 1}–${offset + visible.length} of ${matches.length}`
            : 'No matches';
        const scrollTop = list.scrollTop;
        list.replaceChildren(...visible.map(renderRow));
        list.scrollTop = scrollTop;
    }

    search.oninput = () => {
        page = 0;
        list.scrollTop = 0;
        updateList();
    };
    el('board-dialog').addEventListener('close', () => {
        items = [];
        list.replaceChildren();
    }, { once: true });
    open();
    return rows => {
        items = rows;
        updateList();
    };
}

function openHiddenTasks() {
    const update = openBoardList('Hidden tasks', task => {
        const row = make('li', '', 'board-hidden-row');
        const unhide = button('Unhide', async () => {
            unhide.disabled = true;
            await setTaskHidden(task.id, false);
            unhide.disabled = false;
        });
        unhide.setAttribute('aria-label', 'Unhide ' + task.name);
        row.append(make('span', task.name), unhide);
        return row;
    });
    const collator = new Intl.Collator(undefined, { numeric: true });
    const sheet = el('board-dialog');
    sheet.addEventListener('close', () => { refreshHiddenSheet = null; }, { once: true });
    refreshHiddenSheet = hidden => {
        if (!hidden.length) {
            sheet.close();
            el('board-settings').querySelector('button').focus();
            return;
        }
        update(hidden.sort((a, b) => collator.compare(a.name, b.name)));
    };
    render();
}

function renderHiddenTasks(board) {
    const tasks = board.items.filter(item => item.kind === 'task' && item.hidden);
    el('board-hidden-tasks').hidden = !tasks.length;
    el('board-hidden-count').textContent = tasks.length;
    refreshHiddenSheet?.(tasks);
}

function itemMenu(entry, date, all) {
    const open = dialog(entry.item.name);
    const fields = el('board-fields');
    el('board-dialog').classList.add('board-options');
    fields.append(make('p', 'By ' + timeLabel(entry.time), 'board-options-time'));
    const actions = make('div', '', 'board-option-list');
    fields.append(actions);
    const action = (label, run, destructive = false) => {
        const control = button(label, () => {
            el('board-dialog').close();
            return run();
        }, 'board-option');
        if (destructive) control.classList.add('board-option-danger');
        actions.append(control);
    };
    if (entry.done) action('Edit completion time', () => editCompletion(entry, date));
    if (date < dayKey()) {
        if (!entry.done) action('Log completion time', () => editCompletion(entry, date));
        if (entry.item.kind === 'task') action('Hide task', () => setTaskHidden(entry.item.id, true));
        open();
        return;
    }
    if (!entry.done) {
        action('Move to…', () => moveDialog(entry, date, all));
        const group = all.filter(item => item.time === entry.time);
        const index = group.indexOf(entry);
        if (index > 0) action('Move up in this deadline', () => move(entry, date, entry.time, group[index - 1].item.id));
        if (index < group.length - 1) action('Move down in this deadline', () => move(entry, date, entry.time, group[index + 2]?.item.id));
    }
    if (entry.rule.days.length) action('Change future deadlines', () => plan(entry.item.kind, entry));
    if (entry.item.kind === 'task') {
        action('Make task a habit', () => archive(entry, date, true));
        action('Hide task', () => setTaskHidden(entry.item.id, true));
    }
    if (!entry.item.until) action(entry.item.kind === 'task' ? 'Archive task' : 'Stop scheduling deadline', () => archive(entry, date), true);
    open();
}

function dragHandle(handle, row, entry, date) {
    let target;
    let pointer;
    let start;
    function highlight(next) {
        if (next === target) return;
        target?.classList.remove('board-drop-target');
        target = next;
        target?.classList.add('board-drop-target');
    }
    handle.onpointerdown = event => {
        if (event.button !== 0) return;
        pointer = event.pointerId;
        start = {x:event.clientX, y:event.clientY};
        handle.setPointerCapture(pointer);
    };
    handle.onpointermove = event => {
        if (pointer !== event.pointerId) return;
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8) return;
        row.classList.add('board-dragging');
        const next = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-board-drop]');
        highlight(next?.dataset.id !== entry.item.id ? next : null);
        if (event.clientY < 72) window.scrollBy(0, -18);
        else if (event.clientY > window.innerHeight - 112) window.scrollBy(0, 18);
    };
    function finish(event) {
        if (event.pointerId !== pointer) return;
        const drop = target;
        pointer = undefined;
        highlight(null);
        row.classList.remove('board-dragging');
        if (event.type === 'pointerup' && drop) move(entry, date, drop.dataset.boardDrop, drop.dataset.id);
    }
    handle.onpointerup = handle.onpointercancel = finish;
}

function renderRow(entry, date, entries) {
    const row = make('div', '', 'board-row');
    row.dataset.boardDrop = entry.time;
    row.dataset.id = entry.item.id;
    row.dataset.kind = entry.item.kind;
    row.dataset.done = entry.done;
    const {wrapper, field} = checkbox('', entry.done);
    wrapper.classList.remove('board-choice');
    field.disabled = date > dayKey();
    field.onchange = () => check(entry, date, field.checked);
    const copy = make('span', '', 'board-card-copy');
    copy.append(make('span', entry.item.name, 'board-card-name'));
    const labels = {onTime:'On time', late:'Late', missed:'Missed cutoff', unknown:'Time unknown', pending:''};
    const status = resultFor(entry, Date.now());
    const details = make('small', '', 'board-card-details');
    details.append(make('span', entry.item.kind === 'task' ? 'Task' : 'Habit', 'board-kind'));
    if (labels[status]) {
        const badge = make('span', labels[status], 'board-status');
        badge.dataset.status = status;
        details.append(badge);
    }
    if (entry.manual) details.append(make('span', 'Time edited', 'board-muted'));
    copy.append(details);
    wrapper.append(copy);
    row.append(wrapper);
    if (!entry.done && date >= dayKey()) {
        const grip = button('', () => {}, 'board-handle');
        grip.title = 'Drag to move or reorder';
        grip.setAttribute('aria-hidden', 'true');
        grip.tabIndex = -1;
        dragHandle(grip, row, entry, date);
        row.append(grip);
    }
    const menu = button('⋯', () => itemMenu(entry, date, entries));
    menu.setAttribute('aria-label', 'Options for ' + entry.item.name);
    row.append(menu);
    return row;
}

function snooze(date, time) {
    const until = Math.ceil((Date.now() + 10 * 60000) / 60000) * 60000;
    if (until >= atTime(date, time)) { showToast('The deadline is less than 10 minutes away'); return; }
    mutate(board => { (board.snoozes[date] ??= {})[time] = until; });
    showToast('Reminder snoozed for 10 minutes');
}

function renderBoard(board, date, entries) {
    const target = el('board-columns');
    target.replaceChildren();
    if (!entries.length) return;
    const sections = [
        ['Morning', '05:00', board.morningEnd, 'morning'],
        ['Afternoon', board.morningEnd, '17:00', 'afternoon'],
        ['Evening', '17:00', '21:00', 'evening'],
        ['Night', '21:00', '05:00', 'night']
    ];
    for (const [name, from, until, period] of sections) {
        const group = entries.filter(entry => from < until ?
            entry.time >= from && entry.time < until : entry.time >= from || entry.time < until);
        if (!group.length) continue;
        const section = make('section', '', 'board-section');
        section.dataset.period = period;
        const heading = make('div', '', 'board-period-heading');
        heading.append(make('h3', name), make('span',
            group.every(item => item.done) ? 'All done' : group.filter(item => !item.done).length + ' left',
            'board-period-count'));
        section.append(heading);
        for (const time of new Set(group.map(entry => entry.time))) {
            const items = group.filter(entry => entry.time === time);
            const deadline = make('div', '', 'board-group');
            deadline.dataset.boardDrop = time;
            deadline.id = 'board-slot-' + time;
            deadline.tabIndex = -1;
            const header = make('div', '', 'board-group-heading');
            header.append(make('h4', 'By ' + timeLabel(time)));
            const now = Date.now();
            const remindAt = board.snoozes[date]?.[time] ?? items[0].deadline - board.lead * 60000;
            if (date === dayKey() && now >= remindAt &&
                items.some(entry => entry.rule.reminder && !entry.done && entry.deadline > now + 11 * 60000)) {
                header.append(button('Snooze 10 min', () => snooze(date, time)));
            }
            deadline.append(header, ...items.map(entry => renderRow(entry, date, entries)));
            section.append(deadline);
        }
        target.append(section);
    }
}

function trendCounts(name) {
    return { name, onTime: 0, late: 0, missed: 0, unknown: 0 };
}

function trendBreakdown(row) {
    const total = row.onTime + row.late + row.missed;
    const parts = [];
    if (total) parts.push(row.onTime + ' of ' + total + ' on time');
    if (row.late) parts.push(row.late + ' late');
    if (row.missed) parts.push(row.missed + ' missed');
    if (row.unknown) parts.push(row.unknown + ' time unknown');
    return parts.join(' · ');
}

function trendPercent(row) {
    const total = row.onTime + row.late + row.missed;
    return total ? Math.round(row.onTime / total * 100) + '%' : '—';
}

function openTrendDetails(group) {
    const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
    const update = openBoardList(group.name, item => {
        const row = make('li', '', 'board-trend-detail');
        const date = dateFormat.format(item.latest);
        const heading = make('div', '', 'board-trend-heading');
        const single = item.onTime + item.late + item.missed + item.unknown === 1;
        const details = single ? date + ' · ' + new Date(item.latest).toLocaleTimeString(
            undefined, { hour: 'numeric', minute: '2-digit' }
        ) : 'Latest ' + date + ' · ' + trendBreakdown(item);
        let score = trendPercent(item);
        if (single) {
            if (item.onTime) score = 'On time';
            if (item.late) score = 'Late';
            if (item.missed) score = 'Missed';
            if (item.unknown) score = 'Time unknown';
        }
        heading.append(make('strong', item.name), make('span', score));
        row.append(heading, make('span', details, 'board-muted'));
        return row;
    });
    update([...group.items.values()].sort((a, b) => b.latest - a.latest));
}

function trendSummary(group) {
    const card = button('', () => openTrendDetails(group), 'board-trend-summary');
    const heading = make('span', '', 'board-trend-heading');
    heading.append(make('strong', group.name), make('strong', trendPercent(group)));
    const bar = make('span', '', 'board-trend-bar');
    bar.setAttribute('aria-hidden', 'true');
    for (const key of ['onTime', 'late', 'missed']) {
        if (!group[key]) continue;
        const segment = make('span', '', 'trend-' + key);
        segment.style.flex = String(group[key]);
        bar.append(segment);
    }
    card.append(heading, bar, make('span', trendBreakdown(group), 'board-muted'));
    return card;
}

function renderTrends(board, history) {
    const now = Date.now();
    const today = dayKey();
    const first = shiftDay(today, -29);
    const recent = { ...board, items: board.items.filter(item => {
        if (item.start > today || (item.until && item.until <= first)) return false;
        return item.start >= first || item.rules.some(rule => rule.days.length);
    }) };
    const recentHistory = history.filter(log => log.date >= first && log.date <= today);
    const groups = {
        task: { ...trendCounts('Tasks'), items: new Map() },
        habit: { ...trendCounts('Habits'), items: new Map() }
    };
    for (let offset = 0; offset < 30; offset++) {
        const date = shiftDay(today, -offset);
        for (const entry of occurrences(recent, date, recentHistory, [], { includeHiddenTasks: true })) {
            if (!hasDeadlinePassed(entry.cutoff, now)) continue;
            const group = groups[entry.item.kind];
            const id = entry.item.id;
            if (!group.items.has(id)) {
                group.items.set(id, { ...trendCounts(entry.item.name), latest: entry.cutoff });
            }
            const result = resultFor(entry, now);
            group[result]++;
            group.items.get(id)[result]++;
        }
    }
    const panel = el('deadline-trends');
    const active = Object.values(groups).filter(group => group.items.size);
    panel.replaceChildren(...active.map(trendSummary));
    if (!active.length) panel.append(make('p', 'On-time stats appear after your first deadline.', 'board-muted'));
}

async function render() {
    const version = ++renderVersion;
    const [board, history, hidden] = await Promise.all([readBoard(), getData('habit_history'), getData('hidden_habits')]);
    if (version !== renderVersion || !el('board-columns')) return;
    const date = editDate();
    renderBoard(board, date, occurrences(board, date, history, hidden));
    renderTrends(board, history);
    renderHiddenTasks(board);
}

async function start() {
    el('board-hidden-tasks').onclick = openHiddenTasks;
    el('board-add-task').onclick = () => plan('task');
    el('splash-task').onclick = () => plan('task');
    el('board-close').onclick = () => el('board-dialog').close();
    el('date').addEventListener('change', render);
    const state = await readBoard();
    el('board-lead').value = state.lead;
    el('board-morning-end').value = state.morningEnd;
    el('board-settings').onsubmit = event => {
        event.preventDefault();
        mutate(board => {
            board.lead = el('board-lead').valueAsNumber;
            board.morningEnd = el('board-morning-end').value;
        });
        showToast('Board settings saved');
    };
    window.addEventListener('storage', event => {
        if (event.key === key || event.key === 'habit_history') render();
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
    setInterval(() => { if (!document.hidden && !el('board-dialog').open && !el('deadline-board').contains(document.activeElement)) render(); }, 60000);
    await render();
}

window.deadlineBoard = {
    editHabit: name => plan('habit', null, name),
    start,
    changed: changed => { if ([key,'habit_history','hidden_habits','habits_list'].includes(changed)) render(); },
    removeHabit: name => mutate(async board => {
        const history = await getData('habit_history');
        const items = board.items.filter(item => item.kind === 'habit' && item.name === name);
        for (const item of items) {
            if (!item.until) item.until = item.start < dayKey() ? dayKey() : item.start;
            for (const entry of history) {
                if (entry.habit_name === name && entry.performed && entry.date >= item.start && entry.date < item.until) {
                    editOccurrence(board, entry.date, item.id, {
                        performed: 1, completed_at: entry.completed_at, logged_at: entry.logged_at,
                        manual_completion: entry.manual_completion
                    });
                }
            }
        }
    }),
    snapshot: async (history, hidden, date, privateMode) =>
        reminderGroups(await readBoard(), history, hidden, date, privateMode, Date.now()),
    openGroup: async (date, time) => {
        selectDashboardDate(date);
        await render();
        const group = el('board-slot-' + time) || el('deadline-board');
        group.scrollIntoView({block:'center'});
        group.focus({preventScroll:true});
    }
};
