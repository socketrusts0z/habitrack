const MOOD_OPTIONS = new Map([
    [1, { emoji: '😞', label: 'Very low' }],
    [2, { emoji: '🙁', label: 'Low' }],
    [3, { emoji: '😐', label: 'Okay' }],
    [4, { emoji: '🙂', label: 'Good' }],
    [5, { emoji: '😄', label: 'Great' }]
]);

const MOOD_QUARTERS = new Map([
    ['overnight', { label: 'Overnight', icon: '☾', hours: '12–6 am' }],
    ['morning', { label: 'Morning', icon: '◒', hours: '6 am–noon' }],
    ['afternoon', { label: 'Afternoon', icon: '☀', hours: 'noon–6 pm' }],
    ['evening', { label: 'Evening', icon: '◐', hours: '6 pm–midnight' }]
]);

function moodCheckIn(day, period) {
    const entry = day?.quarters?.[period];
    return MOOD_OPTIONS.has(entry?.level) ? entry : null;
}

function nextMoodLevel(level) {
    return MOOD_OPTIONS.has(level) ? level % MOOD_OPTIONS.size + 1 : 3;
}

function moodQuarterEntries(day) {
    return Array.from(MOOD_QUARTERS, ([period, quarter]) => ({
        label: quarter.label,
        icon: quarter.icon,
        entry: moodCheckIn(day, period)
    }));
}

function updateMoodDay(day, period, entry) {
    // Leave earlier whole-day records intact for local backup exports.
    const { quarters: existingQuarters, ...archived } = day ?? {};
    const quarters = { ...existingQuarters };
    if (entry) quarters[period] = entry;
    else delete quarters[period];
    if (Object.keys(quarters).length) return { ...archived, quarters };
    return Object.keys(archived).length ? archived : null;
}

async function setupMoodTracking() {
    const storageKey = 'mood_history';
    const dateInput = el('date');
    const options = el('mood-options');
    const slots = new Map();
    const calendar = el('mood-calendar');
    const details = el('mood-details');
    const status = el('mood-status');
    const tag = el('mood-tag');
    const note = el('mood-note');
    const nextMonth = el('mood-next');
    const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
    const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
    const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short' });

    let history;
    let displayedMonth;
    let selectedDay;
    let editingPeriod = null;
    let pending = Promise.resolve();

    const localDate = day => new Date(`${day}T00:00:00`);
    const monthStart = date => new Date(date.getFullYear(), date.getMonth(), 1);
    const readHistory = async () => {
        const stored = await getData(storageKey);
        return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    };

    const moodLabel = entry => {
        const mood = MOOD_OPTIONS.get(entry?.level);
        return mood ? `${mood.emoji} ${mood.label}` : 'No check-in';
    };

    const periodLabel = period => MOOD_QUARTERS.get(period).label;

    const renderCheckIn = (message = '') => {
        const day = dateInput.value;
        const today = getLocalDateString();
        const future = day > today;
        const currentPeriod = [...MOOD_QUARTERS.keys()][Math.floor(new Date().getHours() / 6)];
        el('mood-check-in-date').textContent = formatDateShort(day);
        for (const [period, slot] of slots) {
            const entry = moodCheckIn(history[day], period);
            const mood = MOOD_OPTIONS.get(entry?.level);
            slot.button.disabled = future;
            slot.button.setAttribute('aria-label', `${periodLabel(period)}, ${slot.hours ? `${slot.hours}, ` : ''}${mood?.label ?? 'Unset'}. Cycle mood`);
            slot.emoji.textContent = mood?.emoji ?? '＋';
            slot.label.textContent = mood?.label ?? 'Unset';
            slot.button.dataset.level = entry?.level ?? '';
            if (day === today && period === currentPeriod) slot.button.setAttribute('aria-current', 'time');
            else slot.button.removeAttribute('aria-current');
            slot.edit.classList.toggle('hidden', !entry || future);
        }
        status.textContent = message || (future ? 'Choose today or an earlier date.' : '');
    };

    const closeEditor = (restoreFocus = false) => {
        if (restoreFocus && editingPeriod) slots.get(editingPeriod).edit.focus();
        editingPeriod = null;
        details.classList.add('hidden');
    };

    const openEditor = period => {
        const entry = moodCheckIn(history[dateInput.value], period);
        if (!entry) return;
        editingPeriod = period;
        el('mood-details-label').textContent = `${periodLabel(period)} details`;
        tag.value = entry.tag ?? '';
        note.value = entry.note ?? '';
        details.classList.remove('hidden');
        el('mood-details-label').focus();
    };

    const renderReadout = (expand = false) => {
        const day = history[selectedDay];
        const quarters = el('mood-day-quarters');
        const quarterEntries = moodQuarterEntries(day);
        const hasQuarters = quarterEntries.some(quarter => quarter.entry);
        quarters.replaceChildren();
        if (hasQuarters) {
            for (const quarter of quarterEntries) {
                const row = document.createElement('div');
                const label = document.createElement('strong');
                const value = document.createElement('p');
                const icon = document.createElement('span');
                icon.setAttribute('aria-hidden', 'true');
                icon.textContent = quarter.icon;
                label.append(icon, ` ${quarter.label}`);
                row.className = expand ? 'mood-quarter-detail mood-expand' : 'mood-quarter-detail';
                row.append(label);
                if (quarter.entry) {
                    const mood = MOOD_OPTIONS.get(quarter.entry.level);
                    row.dataset.level = quarter.entry.level;
                    const emoji = document.createElement('span');
                    emoji.className = 'mood-detail-emoji';
                    emoji.setAttribute('aria-hidden', 'true');
                    emoji.textContent = mood.emoji;
                    row.append(emoji);
                    value.textContent = mood.label;
                } else {
                    value.textContent = 'Not logged';
                    value.className = 'mood-quarter-missing';
                }
                row.append(value);
                for (const [className, text] of [['mood-day-tag', quarter.entry?.tag], ['mood-day-note', quarter.entry?.note]]) {
                    if (!text) continue;
                    const field = document.createElement('p');
                    field.className = className;
                    field.textContent = text;
                    row.append(field);
                }
                quarters.append(row);
            }
        }
        const date = dateFormat.format(localDate(selectedDay));
        el('mood-day-title').textContent = hasQuarters ? date : `${date} · No check-in`;
        for (const button of calendar.querySelectorAll('button')) {
            button.setAttribute('aria-pressed', button.dataset.date === selectedDay);
        }
    };

    const renderCalendar = () => {
        const year = displayedMonth.getFullYear();
        const month = displayedMonth.getMonth();
        const offset = (displayedMonth.getDay() + 6) % 7;
        const lastDay = new Date(year, month + 1, 0).getDate();
        const today = getLocalDateString();
        el('mood-month').textContent = monthFormat.format(displayedMonth);
        nextMonth.disabled = displayedMonth >= monthStart(new Date());
        calendar.replaceChildren();
        let hasQuarters = false;
        for (let index = 0; index < offset; index++) calendar.append(document.createElement('span'));
        for (let number = 1; number <= lastDay; number++) {
            const date = new Date(year, month, number);
            const day = getLocalDateString(date);
            const record = history[day];
            const quarterEntries = moodQuarterEntries(record);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'mood-day';
            button.dataset.date = day;
            if (day === today) button.setAttribute('aria-current', 'date');
            const numeral = document.createElement('span');
            numeral.textContent = number;
            button.append(numeral);
            const labels = [];
            if (quarterEntries.some(quarter => quarter.entry)) {
                hasQuarters = true;
                button.classList.add('mood-day-split');
                const split = document.createElement('span');
                split.className = 'mood-quarter-grid';
                split.setAttribute('aria-hidden', 'true');
                for (const quarter of quarterEntries) {
                    const cell = document.createElement('span');
                    cell.className = 'mood-quarter-cell';
                    if (quarter.entry) cell.dataset.level = quarter.entry.level;
                    split.append(cell);
                }
                button.append(split);
                for (const quarter of quarterEntries) {
                    if (quarter.entry) labels.push(`${quarter.label}: ${moodLabel(quarter.entry)}`);
                }
            }
            button.setAttribute('aria-label', `${dateFormat.format(date)}, ${labels.join(', ') || 'No check-in'}`);
            calendar.append(button);
        }
        el('mood-quarter-legend').classList.toggle('hidden', !hasQuarters);
        renderReadout();
    };

    const selectLogDate = () => {
        const day = dateInput.value || getLocalDateString();
        selectedDay = day;
        displayedMonth = monthStart(localDate(day));
        closeEditor();
        renderCheckIn();
        renderCalendar();
    };

    const saveMood = (period, changeEntry, message, cycling = false) => {
        const day = dateInput.value;
        if (!day || day > getLocalDateString()) return;
        // Read and advance each tap in order, including rapid taps on the same quarter.
        pending = pending.then(async () => {
            history = await readHistory();
            const entry = changeEntry(moodCheckIn(history[day], period));
            const updated = updateMoodDay(history[day], period, entry);
            if (updated) history[day] = updated;
            else delete history[day];
            await setData(storageKey, history);
            if (day === dateInput.value) {
                renderCheckIn(message(entry));
                if (cycling) {
                    const bold = effectsMode() === 'bold';
                    playEffect(slots.get(period).button, bold ? [
                        { transform: 'perspective(420px) rotateX(-86deg) scale(.94)', opacity: .45 },
                        { transform: 'perspective(420px) rotateX(11deg) scale(1.06)', opacity: 1, offset: .72 },
                        { transform: 'none', opacity: 1 }
                    ] : [{ opacity: .62 }, { opacity: 1 }], bold ? 360 : 155);
                }
            }
            renderCalendar();
        }).catch(() => { status.textContent = 'Unable to save this check-in.'; });
    };

    const cycleMood = period => {
        saveMood(
            period,
            entry => ({ ...entry, level: nextMoodLevel(entry?.level) }),
            entry => `${periodLabel(period)} · ${moodLabel(entry)}`,
            true
        );
    };

    const createSlot = (period, { label: title, icon: periodIcon, hours }) => {
        const container = document.createElement('div');
        container.className = 'mood-slot';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'mood-cycle';
        button.dataset.period = period;
        const heading = document.createElement('span');
        heading.className = 'mood-slot-title';
        const icon = document.createElement('span');
        icon.className = 'mood-period-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = periodIcon;
        heading.append(icon, title);
        const emoji = document.createElement('span');
        emoji.className = 'mood-slot-emoji';
        emoji.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.className = 'mood-slot-label';
        button.append(heading, emoji, label);
        button.onclick = () => cycleMood(period);

        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'mood-details-button';
        edit.textContent = 'Details';
        edit.setAttribute('aria-label', `Edit ${title.toLowerCase()} details`);
        edit.onclick = () => openEditor(period);
        container.append(button, edit);
        slots.set(period, { button, emoji, label, edit, hours });
        return container;
    };

    history = await readHistory();
    for (const [period, quarter] of MOOD_QUARTERS) options.append(createSlot(period, quarter));
    for (const [level, mood] of MOOD_OPTIONS) {
        const legend = document.createElement('span');
        legend.dataset.level = level;
        legend.textContent = mood.emoji;
        legend.title = mood.label;
        legend.setAttribute('aria-label', mood.label);
        el('mood-legend').append(legend);
    }
    for (let index = 1; index <= 7; index++) {
        const weekday = document.createElement('span');
        weekday.textContent = weekdayFormat.format(new Date(2024, 0, index));
        el('mood-weekdays').append(weekday);
    }
    calendar.onclick = event => {
        const day = event.target.closest('button[data-date]')?.dataset.date;
        if (!day) return;
        selectedDay = day;
        renderReadout(true);
    };
    const moveMonth = offset => {
        displayedMonth = new Date(displayedMonth.getFullYear(), displayedMonth.getMonth() + offset, 1);
        selectedDay = getLocalDateString(displayedMonth);
        renderCalendar();
    };
    el('mood-prev').onclick = () => moveMonth(-1);
    nextMonth.onclick = () => moveMonth(1);
    el('mood-details-close').onclick = () => closeEditor(true);
    el('mood-form').onsubmit = event => {
        event.preventDefault();
        if (!editingPeriod) return;
        const fields = { tag: tag.value.trim(), note: note.value.trim() };
        saveMood(editingPeriod, entry => entry && { ...entry, ...fields }, () => 'Details saved.');
    };
    el('mood-remove').onclick = () => {
        const period = editingPeriod;
        if (!period || !confirm('Remove this mood check-in and its details?')) return;
        closeEditor();
        slots.get(period).button.focus();
        saveMood(period, () => null, () => 'Check-in removed.');
    };
    dateInput.addEventListener('change', selectLogDate);
    selectLogDate();
}
