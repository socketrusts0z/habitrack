const MOOD_OPTIONS = new Map([
    [1, { emoji: '😞', label: 'Very low' }],
    [2, { emoji: '🙁', label: 'Low' }],
    [3, { emoji: '😐', label: 'Okay' }],
    [4, { emoji: '🙂', label: 'Good' }],
    [5, { emoji: '😄', label: 'Great' }]
]);

async function setupMoodTracking() {
    const storageKey = 'mood_history';
    const dateInput = el('date');
    const options = el('mood-options');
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
        const entry = history[day];
        const future = day > getLocalDateString();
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
        const entry = history[selectedDay];
        el('mood-day-title').textContent = `${dateFormat.format(localDate(selectedDay))} · ${moodLabel(entry)}`;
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
        for (let index = 0; index < offset; index++) calendar.append(document.createElement('span'));
        for (let number = 1; number <= lastDay; number++) {
            const date = new Date(year, month, number);
            const day = getLocalDateString(date);
            const entry = history[day];
            const mood = MOOD_OPTIONS.get(entry?.level);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'mood-day';
            button.dataset.date = day;
            button.setAttribute('aria-label', `${dateFormat.format(date)}, ${mood?.label ?? 'No check-in'}`);
            if (day === today) button.setAttribute('aria-current', 'date');
            const numeral = document.createElement('span');
            numeral.textContent = number;
            button.append(numeral);
            if (mood) {
                button.dataset.level = entry.level;
                const emoji = document.createElement('span');
                emoji.textContent = mood.emoji;
                emoji.setAttribute('aria-hidden', 'true');
                button.append(emoji);
            }
            calendar.append(button);
        }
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
        if (!day || day > getLocalDateString()) return;
        const entry = { level, tag: tag.value.trim(), note: note.value.trim() };
        // Queue writes so quick taps preserve the final choice and edits on other dates.
        pending = pending.then(async () => {
            history = await readHistory();
            if (level === null) delete history[day];
            else history[day] = entry;
            await setData(storageKey, history);
            if (day === dateInput.value) renderCheckIn(message);
            renderCalendar();
        }).catch(() => { status.textContent = 'Unable to save this check-in.'; });
    };

    history = await readHistory();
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
        button.onclick = () => saveMood(level, `${mood.label} logged.`);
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
        const level = history[dateInput.value]?.level;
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
