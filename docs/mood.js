const MOOD_OPTIONS = new Map([
    [1, { emoji: '😞', label: 'Very low' }],
    [2, { emoji: '🙁', label: 'Low' }],
    [3, { emoji: '😐', label: 'Okay' }],
    [4, { emoji: '🙂', label: 'Good' }],
    [5, { emoji: '😄', label: 'Great' }]
]);

const MOOD_QUARTERS = new Map([
    ['overnight', { label: 'Overnight', hours: '12–6 am' }],
    ['morning', { label: 'Morning', hours: '6 am–noon' }],
    ['afternoon', { label: 'Afternoon', hours: 'noon–6 pm' }],
    ['evening', { label: 'Evening', hours: '6 pm–midnight' }]
]);

function moodCheckIn(day, period) {
    const entry = period === 'day' ? day : day?.quarters?.[period];
    return MOOD_OPTIONS.has(entry?.level) ? entry : null;
}

function moodQuarterEntries(day) {
    return Array.from(MOOD_QUARTERS, ([period, quarter]) => ({
        label: quarter.label,
        entry: moodCheckIn(day, period)
    }));
}

function updateMoodDay(day, period, entry) {
    const { quarters: existingQuarters, ...existingDaily } = day ?? {};
    const daily = period === 'day' ? entry : moodCheckIn(existingDaily, 'day');
    const quarters = { ...existingQuarters };

    if (period !== 'day') {
        if (entry) quarters[period] = entry;
        else delete quarters[period];
    }
    return Object.keys(quarters).length ? { ...daily, quarters } : daily;
}

async function setupMoodTracking() {
    const storageKey = 'mood_history';
    const dateInput = el('date');
    const options = el('mood-options');
    const periodInput = el('mood-period');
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

    const renderCheckIn = (message = '') => {
        const day = dateInput.value;
        const entry = moodCheckIn(history[day], periodInput.value);
        const future = day > getLocalDateString();
        periodInput.disabled = future;
        el('mood-check-in-date').textContent = formatDateShort(day);
        for (const button of options.children) {
            button.disabled = future;
            button.setAttribute('aria-pressed', Number(button.dataset.level) === entry?.level);
        }
        details.classList.toggle('hidden', future || !MOOD_OPTIONS.has(entry?.level));
        el('mood-details-label').textContent = entry?.tag || entry?.note ? 'Edit tag or note' : 'Add tag or note';
        tag.value = entry?.tag ?? '';
        note.value = entry?.note ?? '';
        status.textContent = message || (future ? 'Choose today or an earlier date.' : '');
    };

    const renderReadout = () => {
        const day = history[selectedDay];
        const entry = moodCheckIn(day, 'day');
        const quarters = el('mood-day-quarters');
        const quarterEntries = moodQuarterEntries(day);
        const hasQuarters = quarterEntries.some(quarter => quarter.entry);
        quarters.replaceChildren();
        if (hasQuarters) {
            for (const quarter of quarterEntries) {
                const row = document.createElement('div');
                const label = document.createElement('strong');
                const value = document.createElement('p');
                label.textContent = quarter.label;
                value.textContent = quarter.entry ? moodLabel(quarter.entry) : 'Not logged';
                if (!quarter.entry) value.className = 'mood-quarter-missing';
                row.append(label, value);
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
        const title = el('mood-day-title');
        if (hasQuarters) title.textContent = entry ? `${date} · Whole day: ${moodLabel(entry)}` : date;
        else title.textContent = `${date} · ${moodLabel(entry)}`;
        for (const [id, value] of [['mood-day-tag', entry?.tag], ['mood-day-note', entry?.note]]) {
            const field = el(id);
            field.textContent = value ?? '';
            field.classList.toggle('hidden', !value);
        }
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
            const entry = moodCheckIn(record, 'day');
            const quarterEntries = moodQuarterEntries(record);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'mood-day';
            button.dataset.date = day;
            if (day === today) button.setAttribute('aria-current', 'date');
            const numeral = document.createElement('span');
            numeral.textContent = number;
            button.append(numeral);
            const loggedQuarters = quarterEntries.filter(quarter => quarter.entry);
            const labels = [];
            if (entry) labels.push(loggedQuarters.length ? `Whole day: ${moodLabel(entry)}` : moodLabel(entry));
            if (loggedQuarters.length) {
                hasQuarters = true;
                button.classList.add('mood-day-split');
                if (entry) {
                    numeral.classList.add('mood-date-badge');
                    numeral.dataset.level = entry.level;
                }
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
                for (const quarter of loggedQuarters) labels.push(`${quarter.label}: ${moodLabel(quarter.entry)}`);
            } else if (entry) {
                button.dataset.level = entry.level;
                const emoji = document.createElement('span');
                emoji.textContent = MOOD_OPTIONS.get(entry.level).emoji;
                emoji.setAttribute('aria-hidden', 'true');
                button.append(emoji);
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
        details.open = false;
        renderCheckIn();
        renderCalendar();
    };

    const saveMood = (level, message) => {
        const day = dateInput.value;
        const period = periodInput.value;
        if (!day || day > getLocalDateString()) return;
        const entry = level === null ? null : { level, tag: tag.value.trim(), note: note.value.trim() };
        // Queue writes so quick taps preserve the final choice and edits on other dates.
        pending = pending.then(async () => {
            history = await readHistory();
            const updated = updateMoodDay(history[day], period, entry);
            if (updated) history[day] = updated;
            else delete history[day];
            await setData(storageKey, history);
            if (day === dateInput.value && period === periodInput.value) renderCheckIn(message);
            renderCalendar();
        }).catch(() => { status.textContent = 'Unable to save this check-in.'; });
    };

    history = await readHistory();
    for (const [period, quarter] of MOOD_QUARTERS) {
        const option = document.createElement('option');
        option.value = period;
        option.textContent = `${quarter.label} · ${quarter.hours}`;
        periodInput.append(option);
    }
    periodInput.onchange = () => {
        details.open = false;
        renderCheckIn();
    };
    for (const [level, mood] of MOOD_OPTIONS) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.level = level;
        const emoji = document.createElement('span');
        emoji.textContent = mood.emoji;
        emoji.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.textContent = mood.label;
        button.append(emoji, label);
        button.onclick = () => {
            const quarter = MOOD_QUARTERS.get(periodInput.value);
            saveMood(level, quarter ? `${mood.label} logged for ${quarter.label.toLowerCase()}.` : `${mood.label} logged.`);
        };
        options.append(button);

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
        renderReadout();
    };
    const moveMonth = offset => {
        displayedMonth = new Date(displayedMonth.getFullYear(), displayedMonth.getMonth() + offset, 1);
        selectedDay = getLocalDateString(displayedMonth);
        renderCalendar();
    };
    el('mood-prev').onclick = () => moveMonth(-1);
    nextMonth.onclick = () => moveMonth(1);
    el('mood-form').onsubmit = event => {
        event.preventDefault();
        const level = moodCheckIn(history[dateInput.value], periodInput.value)?.level;
        if (MOOD_OPTIONS.has(level)) saveMood(level, 'Details saved.');
    };
    el('mood-remove').onclick = () => {
        if (!confirm('Remove this mood check-in and its details?')) return;
        details.open = false;
        saveMood(null, 'Check-in removed.');
    };
    dateInput.addEventListener('change', selectLogDate);
    selectLogDate();
}
