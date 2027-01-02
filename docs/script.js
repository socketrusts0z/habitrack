let selectedFoods = {}, habitToDelete = null, activeHabitName = null, lastMenuAnchorRect = null, proteinGraphSelectedDate = null;
const EMOJI_OPTIONS = ['💧','🏃','🧘','📖','🥗','😴','🏋️','🧠','📝','🧹','🧑‍💻','🦷','🍵','🚶','🎧','🪴','🎯','🛌','🧴','🧊','🚰','🍎','🌞','🧘‍♂️','🧘‍♀️','🧠'];
const DEFAULT_PROTEIN_GOAL = 150;
let proteinGoal = DEFAULT_PROTEIN_GOAL;
const DEFAULT_FOODS = [{ id: 101, name: 'Egg', protein_per_serving: 6 }, { id: 102, name: 'Whey Protein', protein_per_serving: 25 }];
const el = (id) => document.getElementById(id);
const setAttrs = (node, attrs) => Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));

// Storage: chrome.storage for extension, localStorage for PWA
const isExtensionStorage = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
const getData = (key) => new Promise((res) => {
    if (isExtensionStorage) return chrome.storage.local.get([key], r => res(r[key] ?? []));
    try {
        const raw = localStorage.getItem(key);
        res(raw ? JSON.parse(raw) : []);
    } catch (_) {
        res([]);
    }
});

const setData = (key, val) => new Promise((res) => {
    if (isExtensionStorage) return chrome.storage.local.set({ [key]: val }, res);
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
    window.habitReminders?.changed(key);
    window.deadlineBoard?.changed(key);
    res();
});

const clearAllData = () => new Promise((res) => {
    if (isExtensionStorage) return chrome.storage.local.clear(res);
    localStorage.clear(); res();
});

const exportAllData = () => new Promise((res) => {
    if (isExtensionStorage) return chrome.storage.local.get(null, values => res(Object.fromEntries(Object.entries(values).filter(([key]) => !key.startsWith('habitrack_sync_')))));
    const all = {};
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith('habitrack_sync_') || k.startsWith('habitrack_push_')) continue;
        try { all[k] = JSON.parse(localStorage.getItem(k) || '[]'); } catch { all[k] = []; }
    }
    res(all);
});
async function getStringPreference(key, fallback) {
    const value = await getData(key);
    return typeof value === 'string' && value ? value : fallback;
}

const getLocalDateString = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split('T')[0];
const getHabitLists = async () => {
    const [habits, hidden] = await Promise.all([getData('habits_list'), getData('hidden_habits')]);
    const cleanedHidden = hidden.filter(h => habits.includes(h));
    if (cleanedHidden.length !== hidden.length) await setData('hidden_habits', cleanedHidden);
    return { habits, hidden: cleanedHidden };
};
const getHabitIcons = async () => {
    const icons = await getData('habit_icons');
    return Object.assign(Object.create(null), Array.isArray(icons) ? null : icons);
};
const roundTo2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const formatNumber = (value) => {
    const rounded = roundTo2(value);
    return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(2).replace(/\.?0+$/, '');
};
const formatDateShort = (isoDate) => {
    if (!isoDate) return '';
    const [y, m, d] = isoDate.split('-').map(Number);
    if (!y || !m || !d) return isoDate;
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const sanitizeServings = (value) => Math.max(0, roundTo2(Number(value) || 0));
const getSelectedFoodTotal = () => roundTo2(Object.values(selectedFoods).reduce((sum, food) => sum + ((Number(food.protein_per_serving) || 0) * sanitizeServings(food.servings)), 0));
const normalizeLegacyFoods = (foodsRaw) => {
    if (!foodsRaw || typeof foodsRaw !== 'object') return { foods: {}, changed: false };
    let changed = false;
    const foods = {};
    Object.entries(foodsRaw).forEach(([id, food]) => {
        if (!food || typeof food !== 'object') {
            changed = true;
            return;
        }
        const hasServings = Object.prototype.hasOwnProperty.call(food, 'servings');
        let servings = hasServings ? Number(food.servings) : 1;
        if (!Number.isFinite(servings)) servings = 1;
        servings = roundTo2(servings);
        if (servings < 0) servings = 0;
        if (!hasServings || Number(food.servings) !== servings) changed = true;
        foods[id] = { ...food, servings };
    });
    return { foods, changed };
};

document.addEventListener("DOMContentLoaded", async () => {
    if (navigator.standalone === true) {
        document.documentElement.classList.add('ios-standalone');
        await setupLogoSpacing();
    }
    // Prevent keyboard zoom jumps on iOS
    document.documentElement.style.setProperty('--vh', `${window.innerHeight * 0.01}px`);
    window.addEventListener('resize', () => document.documentElement.style.setProperty('--vh', `${window.innerHeight * 0.01}px`));

    setupThemePicker(await getData('theme_preference'));
    await setupEffects();
    await setupProteinGoal();
    if (el('date')) el('date').value = getLocalDateString();
    updateDailyDateDisplay();
    
    const currentWeekStr = getWeekValue();
    el('snippet-week-picker').value = currentWeekStr;
    el('protein-trend-week-picker').value = currentWeekStr;

    const perfRange = await getData('performance_range');
    if (!perfRange || Array.isArray(perfRange)) await setData('performance_range', 'weekly');
    const habitCreateOpen = await getData('habit_create_open');
    if (habitCreateOpen !== true) {
        el('habit-create-panel').classList.add('habit-create-hidden');
        el('habit-create-toggle').setAttribute('aria-expanded', 'false');
    }
    const snippetCollapsed = await getData('snippet_collapsed');
    if (snippetCollapsed === true) {
        el('snippet-body')?.classList.add('collapsed');
    }

    if ((await getData('food_list')).length === 0) await setData('food_list', DEFAULT_FOODS);
    const proteinRange = await getStringPreference('protein_range', 'last365');
    const habitRange = await getStringPreference('habit_range', 'last365');
    const proteinOrder = await getStringPreference('protein_order', 'asc');
    const habitOrder = await getStringPreference('habit_order', 'asc');
    let proteinTrendRange = await getData('protein_trend_range');
    if (!proteinTrendRange || Array.isArray(proteinTrendRange)) proteinTrendRange = '7';
    await setData('protein_range', proteinRange);
    await setData('habit_range', habitRange);
    await setData('protein_order', proteinOrder);
    await setData('habit_order', habitOrder);
    await setData('protein_trend_range', proteinTrendRange);
    if (el('protein-range')) el('protein-range').value = proteinRange;
    if (el('habit-range')) el('habit-range').value = habitRange;
    if (el('protein-order')) el('protein-order').value = proteinOrder;
    if (el('habit-order')) el('habit-order').value = habitOrder;
    if (el('protein-trend-range')) el('protein-trend-range').value = proteinTrendRange;
    await refreshDashboard();
    setupEventListeners();
    await setupMoodTracking();
    await setupRecipes();
    setupWeekPickerTapSupport();
    await setupMobileTabs();
    setupGridHaptics();
    await window.deadlineBoard?.start();
    window.habitReminders?.start();
    observeChartWidth('protein-trend-svg', renderProteinTrendChart);
});

async function setupProteinGoal() {
    const input = el('protein-goal');
    const isValid = value => Number.isSafeInteger(value) && value > 0;
    const storedGoal = await getData('protein_goal');
    proteinGoal = isValid(storedGoal) ? storedGoal : DEFAULT_PROTEIN_GOAL;
    input.value = proteinGoal;

    window.addEventListener('storage', async event => {
        if (event.key !== 'protein_goal') return;
        const savedGoal = await getData('protein_goal');
        proteinGoal = isValid(savedGoal) ? savedGoal : DEFAULT_PROTEIN_GOAL;
        input.value = proteinGoal;
        renderSelectedFoods();
        window.habitReminders?.changed('protein_goal');
    });

    el('protein-goal-form').onsubmit = async event => {
        event.preventDefault();
        const nextGoal = input.valueAsNumber;
        if (!isValid(nextGoal)) {
            showToast('Enter a positive whole number of grams');
            return;
        }
        proteinGoal = nextGoal;
        await setData('protein_goal', proteinGoal);
        renderSelectedFoods();
        showToast('Protein goal saved');
    };
}

async function refreshDashboard() {
    renderFoods();
    await loadDailySelections(el('date').value);
    await renderGraph();
    await renderHabitTrackers();
    await updateWeeklyInsights();
    await renderProteinTrendChart();
    await loadSnippet();
}

function renderDay(selectedDate, habits, history, completion) {
    const selected = new Date(selectedDate + 'T12:00:00');
    const today = getLocalDateString();
    const recent = addDays(new Date(), -6);
    const start = selectedDate >= getLocalDateString(recent) && selectedDate <= today
        ? recent : addDays(selected, -((selected.getDay() + 6) % 7));
    const visible = new Set(habits);
    const byDate = new Map();
    for (const entry of history) {
        if (!entry.performed || !visible.has(entry.habit_name)) continue;
        if (!byDate.has(entry.date)) byDate.set(entry.date, new Set());
        byDate.get(entry.date).add(entry.habit_name);
    }
    const count = byDate.get(selectedDate)?.size || 0;
    const perfect = count > 0 && count === habits.length;
    const percent = habits.length ? Math.round(count * 100 / habits.length) : 0;
    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const heading = perfect ? 'Perfect day!' : selectedDate === today ? greeting : 'Daily progress';
    el('day-date').textContent = selected.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    el('day-title').textContent = heading;
    el('day-count').textContent = habits.length ? `${count} of ${habits.length} habits complete` : 'Add a habit to start tracking';
    el('day-percent').textContent = percent + '%';
    el('day-arc').style.strokeDashoffset = 100 - percent;
    if (completion?.date === selectedDate && effectsMode() === 'bold') {
        playEffect(el('day-percent'), [{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 360);
        if (perfect) playEffect(el('day-title'), [{ scale: .88 }, { scale: 1.05 }, { scale: 1 }], 540);
    }
    const week = el('day-week');
    const keys = [];
    for (let i = 0; i < 7; i++) {
        const date = addDays(start, i);
        const key = getLocalDateString(date);
        keys.push(key);
        let button = week.children[i];
        if (!button) {
            button = document.createElement('button');
            week.append(button);
        }
        const done = byDate.get(key)?.size || 0;
        button.innerHTML = `<span>${date.toLocaleDateString(undefined, { weekday: 'short' })}</span>${date.getDate()}`;
        button.disabled = key > today;
        button.setAttribute('aria-label', `${date.toDateString()}, ${done} of ${habits.length} habits complete`);
        button.setAttribute('aria-pressed', key === selectedDate);
        button.style.setProperty('--ratio', habits.length ? done / habits.length : 0);
        button.onclick = () => selectDashboardDate(key);
    }
    return keys.map(key => byDate.get(key));
}

async function setupMobileTabs() {
    const buttons = Array.from(document.querySelectorAll('.mobile-tab-btn'));
    const panels = Array.from(document.querySelectorAll('.mobile-tab-section'));
    if (!buttons.length || !panels.length) return;

    const allowedTabs = new Set(buttons.map((btn) => btn.dataset.tab));
    let activeTab = await getData('mobile_active_tab');
    if (activeTab === 'data') {
        activeTab = 'settings';
        await setData('mobile_active_tab', activeTab);
    }
    if (!activeTab || Array.isArray(activeTab) || !allowedTabs.has(activeTab)) {
        activeTab = buttons[0].dataset.tab;
    }

    const mql = window.matchMedia('(max-width: 980px)');
    const applyTab = (tab, persist = true) => {
        const index = buttons.findIndex(button => button.dataset.tab === tab);
        const direction = index - buttons.findIndex(button => button.dataset.tab === activeTab);
        document.documentElement.dataset.tab = tab;
        document.querySelector('.mobile-tabs').style.setProperty('--slot', index);
        activeTab = tab;
        buttons.forEach((btn) => {
            const isActive = btn.dataset.tab === tab;
            btn.classList.toggle('active', isActive);
            if (isActive) btn.setAttribute('aria-current', 'true');
            else btn.removeAttribute('aria-current');
        });

        if (!mql.matches) {
            panels.forEach((panel) => panel.classList.remove('mobile-tab-hidden'));
            return;
        }

        panels.forEach((panel) => {
            panel.classList.toggle('mobile-tab-hidden', panel.dataset.tabPanel !== tab);
        });
        if (persist) {
            window.scrollTo(0, 0);
            if (direction) panels.filter(panel => panel.dataset.tabPanel === tab).forEach((panel, i) => {
                const x = effectsMode() === 'bold' ? Math.sign(direction) * 28 : 0;
                playEffect(panel, [{ opacity: .3, transform: `translateX(${x}px)` }, { opacity: 1, transform: 'none' }], 270, i * 35);
            });
        }
        if (tab === 'trends') renderProteinTrendChart(true);
        if (persist) setData('mobile_active_tab', tab);
    };

    buttons.forEach((btn) => {
        btn.addEventListener('click', () => applyTab(btn.dataset.tab, true));
    });

    if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', () => applyTab(activeTab, false));
    } else if (typeof mql.addListener === 'function') {
        mql.addListener(() => applyTab(activeTab, false));
    }

    applyTab(activeTab, false);
}

async function setupLogoSpacing() {
    const input = el('logo-spacing');
    const output = el('logo-spacing-value');
    const settings = el('logo-spacing-settings');
    const visibility = el('show-logo-spacing');
    const updateVisibility = visible => {
        settings.hidden = !visible;
        if (!visible) settings.open = false;
    };
    const apply = () => {
        const value = input.valueAsNumber;
        document.documentElement.style.setProperty('--logo-spacing', `${value}px`);
        output.value = `${value} px`;
        input.setAttribute('aria-valuetext', `${value} pixels`);
    };
    const save = () => setData('logo_spacing', input.valueAsNumber);

    const [saved, visibilityPreference] = await Promise.all([
        getData('logo_spacing'), getData('logo_spacing_visible')
    ]);
    visibility.checked = visibilityPreference === true;
    updateVisibility(visibility.checked);
    visibility.onchange = () => {
        updateVisibility(visibility.checked);
        return setData('logo_spacing_visible', visibility.checked);
    };
    if (Number.isInteger(saved) && saved >= Number(input.min) && saved <= Number(input.max)) {
        input.value = saved;
    }
    apply();
    input.addEventListener('input', apply);
    input.addEventListener('change', save);
    el('reset-logo-spacing').onclick = () => {
        input.value = input.defaultValue;
        apply();
        return save();
    };
    settings.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !settings.open) return;
        settings.open = false;
        settings.querySelector('summary').focus();
    });
    document.addEventListener('click', event => {
        if (settings.open && !settings.contains(event.target)) settings.open = false;
    });
}

function setupThemePicker(preference) {
    const themes = new Map([
        ['light', 'Light'], ['dark', 'Dark'], ['ocean', 'Ocean'],
        ['orchid', 'Orchid'], ['terracotta', 'Terracotta'], ['midnight', 'Midnight']
    ]);
    const dialog = el('theme-dialog');
    const choices = el('theme-previews');
    const trigger = el('theme-picker');
    const apply = theme => {
        document.documentElement.dataset.theme = theme;
        const label = themes.get(theme);
        el('theme-current').textContent = label;
        trigger.setAttribute('aria-label', `Theme · ${label}`);
        for (const button of choices.children) {
            button.setAttribute('aria-pressed', button.value === theme);
        }
        const background = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
        document.querySelector('meta[name="theme-color"]').content = background;
    };

    for (const [theme, label] of themes) {
        const button = document.createElement('button');
        button.type = 'button';
        button.value = theme;
        button.className = 'theme-choice';
        button.innerHTML = `<span class="theme-preview" data-theme="${theme}" aria-hidden="true">
            <span class="theme-preview-card"><span>Read</span><span class="theme-preview-check">✓</span></span>
            <span class="theme-preview-squares"><i></i><i></i><i></i><i></i><i></i><i></i></span>
        </span><span>${label}</span>`;
        button.onclick = () => {
            dialog.close();
            setData('theme_preference', theme);
            if (!document.startViewTransition || effectsMode() !== 'bold') return apply(theme);
            const rect = trigger.getBoundingClientRect();
            document.documentElement.style.setProperty('--origin', `${rect.x + rect.width / 2}px ${rect.y + rect.height / 2}px`);
            document.startViewTransition(() => apply(theme));
        };
        choices.append(button);
    }

    apply(themes.has(preference) ? preference : 'light');
    trigger.onclick = () => {
        dialog.showModal();
        choices.querySelector('[aria-pressed="true"]').focus();
    };
    dialog.addEventListener('close', () => trigger.focus());
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const activeEffects = new Map();

function effectsMode() {
    return reducedMotion.matches ? 'off' : document.documentElement.dataset.effects;
}

async function setupEffects() {
    if (navigator.vibrate) {
        el('vibrate-option').hidden = false;
        const vibrate = el('vibrate');
        vibrate.checked = (await getData('vibrate')) === true;
        vibrate.onchange = () => setData('vibrate', vibrate.checked);
    }
    const setting = el('effects-mode');
    const saved = await getData('effects_mode');
    if (Array.from(setting.options).some(option => option.value === saved)) setting.value = saved;
    const cancelEffects = () => activeEffects.forEach(animation => animation.cancel());
    document.documentElement.dataset.effects = setting.value;
    reducedMotion.addEventListener?.('change', cancelEffects);
    setting.onchange = () => {
        cancelEffects();
        document.documentElement.dataset.effects = setting.value;
        setData('effects_mode', setting.value);
    };
}

function playEffect(element, frames, duration, delay = 0) {
    if (effectsMode() === 'off' || !element?.animate) return null;
    activeEffects.get(element)?.cancel();
    const animation = element.animate(frames, { duration, delay, easing: 'cubic-bezier(.2,.75,.3,1)', fill: 'backwards' });
    activeEffects.set(element, animation);
    const clear = () => {
        if (activeEffects.get(element) === animation) activeEffects.delete(element);
    };
    animation.finished.then(clear, clear);
    return animation;
}

function playHabitCompletion(card, checkmark, allDone) {
    const mode = effectsMode();
    if (mode === 'off') return;
    const bold = mode === 'bold';
    playEffect(checkmark, bold ? [
        { transform: 'scale(.45) rotate(-26deg)', clipPath: 'inset(0 100% 0 0)' },
        { transform: 'scale(1.95) rotate(8deg)', clipPath: 'inset(0)', offset: .38 },
        { transform: 'scale(.88)', clipPath: 'inset(0)', offset: .72 },
        { transform: 'scale(1)', clipPath: 'inset(0)' }
    ] : [{ transform: 'scale(.75)' }, { transform: 'scale(1.23)' }, { transform: 'scale(1)' }], bold ? 470 : 220);
    if (bold) {
        playEffect(checkmark.querySelector('path'), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], 330);
        const wave = document.createElement('span');
        wave.className = 'color-wave';
        card.prepend(wave);
        const splash = playEffect(wave, [
            { clipPath: 'circle(0% at calc(100% - 28px) 28px)', opacity: .4 },
            { clipPath: 'circle(145% at calc(100% - 28px) 28px)', opacity: 0 }
        ], 610);
        if (splash) splash.finished.then(() => wave.remove(), () => wave.remove());
        else wave.remove();
    }
    if (bold) playEffect(card, [
        { transform: 'scale(.96)' },
        { transform: 'translateY(-5px) scale(1.06)', boxShadow: '0 0 0 4px var(--primary)', offset: .35 },
        { transform: 'none', boxShadow: 'var(--shadow)' }
    ], 500);
    if (!allDone || !bold) return;

    const pulseFrames = [
        { opacity: .92, transform: 'scale(.98)' },
        { opacity: 0, transform: 'scale(1.12)' }
    ];
    const cards = Array.from(card.parentElement.children);
    cards.forEach((target, index) => {
        target.querySelector('.habit-finish-ripple')?.remove();
        const ripple = document.createElement('span');
        ripple.className = 'habit-finish-ripple';
        ripple.setAttribute('aria-hidden', 'true');
        target.append(ripple);
        const animation = playEffect(ripple, pulseFrames, 660, Math.min(400, Math.abs(index - cards.indexOf(card)) * 65));
        animation?.finished.then(() => ripple.remove(), () => ripple.remove());
        if (!animation) ripple.remove();
    });

    card.querySelector('.habit-confetti')?.remove();
    const burst = document.createElement('span');
    burst.className = 'habit-confetti';
    burst.setAttribute('aria-hidden', 'true');
    card.append(burst);
    const particles = Array.from({ length: 14 }, (_, index) => {
        const piece = document.createElement('i');
        burst.append(piece);
        const angle = index * Math.PI * 2 / 14;
        const x = Math.round(Math.cos(angle) * (50 + index % 3 * 18));
        const y = Math.round(Math.sin(angle) * 55);
        return playEffect(piece, [
            { opacity: 1, transform: 'translate(0,0) scale(.5)' },
            { opacity: 1, transform: `translate(${x}px,${y - 22}px) rotate(110deg)`, offset: .46 },
            { opacity: 0, transform: `translate(${x * 1.2}px,${y + 40}px) rotate(310deg) scale(.6)` }
        ], 820)?.finished;
    });
    Promise.allSettled(particles).then(() => burst.remove());
}

function playProteinLog(source, grams, reachedGoal) {
    const mode = effectsMode();
    if (mode === 'off' || grams <= 0) return;
    const meter = el('protein-meter-percent').closest('.protein-meter');
    const total = el('protein-total-amount');
    playEffect(total, mode === 'bold' ? [
        { transform: 'translateY(7px) scale(.9)', opacity: .55 },
        { transform: 'translateY(-2px) scale(1.13)' },
        { transform: 'none', opacity: 1 }
    ] : [{ opacity: .6 }, { opacity: 1 }], mode === 'bold' ? 370 : 180);
    if (mode !== 'bold') return;

    const from = source.getBoundingClientRect();
    const to = meter.getBoundingClientRect();
    const targetX = to.x + to.width / 2;
    const targetY = Math.max(22, to.y + to.height / 2);
    const x = from.x + from.width / 2;
    const y = from.y + from.height / 2;
    const amount = document.createElement('span');
    amount.className = 'protein-flying-amount';
    amount.setAttribute('aria-hidden', 'true');
    amount.textContent = `+${formatNumber(grams)}g`;
    amount.style.left = `${x}px`;
    amount.style.top = `${y}px`;
    document.body.append(amount);
    const flight = playEffect(amount, [
        { transform: 'translate(-50%, -50%) scale(.85)' },
        { transform: `translate(-50%, -50%) translate(${(targetX - x) * .45}px, ${(targetY - y) * .45 - 16}px) scale(1.18)`, offset: .45 },
        { transform: `translate(-50%, -50%) translate(${targetX - x}px,${targetY - y}px) scale(.55)`, opacity: 0 }
    ], 550);
    flight?.finished.then(() => amount.remove(), () => amount.remove());
    if (!flight) amount.remove();
    if (!reachedGoal) return;
    const halo = document.createElement('span');
    halo.className = 'protein-goal-halo';
    halo.setAttribute('aria-hidden', 'true');
    meter.append(halo);
    const pulse = playEffect(halo, [
        { opacity: 0, transform: 'translate(-50%, -50%) scale(.82)' },
        { opacity: .95, transform: 'translate(-50%, -50%) scale(1)', offset: .28 },
        { opacity: 0, transform: 'translate(-50%, -50%) scale(1.37)' }
    ], 680, 320);
    pulse?.finished.then(() => halo.remove(), () => halo.remove());
    if (!pulse) halo.remove();
}

function importLocalBackup(data) {
    for (const [key, value] of Object.entries(data)) {
        if (!key.startsWith('habitrack_push_')) localStorage.setItem(key, JSON.stringify(value));
    }
}

function setupEventListeners() {
    document.addEventListener('click', (e) => {
        if (!el('custom-context-menu').contains(e.target)) el('custom-context-menu').classList.add('hidden');
        if (!el('emoji-picker').contains(e.target)) el('emoji-picker').classList.add('hidden');
    });

    el('date').addEventListener('change', async () => {
        const date = el('date');
        if (!date.value) date.value = getLocalDateString();
        updateDailyDateDisplay();
        await Promise.all([loadDailySelections(date.value), updateWeeklyInsights(), renderGraph()]);
    });
    el('jump-to-today')?.addEventListener('click', () => {
        selectDashboardDate(getLocalDateString());
    });
    el('performance-range-toggle').onclick = (e) => {
        e.stopPropagation();
        el('performance-range-menu').classList.toggle('hidden');
    };
    el('habit-create-toggle').onclick = async (e) => {
        e.stopPropagation();
        const panel = el('habit-create-panel');
        const isHidden = panel.classList.toggle('habit-create-hidden');
        e.currentTarget.setAttribute('aria-expanded', !isHidden);
        if (!isHidden) el('new-habit-name').focus();
        await setData('habit_create_open', !isHidden);
    };
    document.addEventListener('click', () => {
        el('performance-range-menu')?.classList.add('hidden');
    });
    document.querySelectorAll('.summary-menu-item').forEach(b => {
        b.onclick = async (e) => {
            e.stopPropagation();
            await setData('performance_range', b.dataset.range);
            el('performance-range-menu').classList.add('hidden');
            el('performance-range-toggle').focus();
            await updateWeeklyInsights(null, true);
        };
    });
    el('protein-trend-range').onchange = async (e) => {
        await setData('protein_trend_range', e.target.value);
        await renderProteinTrendChart(true);
    };
    el('protein-range').onchange = async (e) => { await setData('protein_range', e.target.value); renderGraph(); };
    el('habit-range').onchange = async (e) => { await setData('habit_range', e.target.value); renderHabitTrackers(); };
    el('protein-order').onchange = async (e) => { await setData('protein_order', e.target.value); renderGraph(); };
    el('habit-order').onchange = async (e) => { await setData('habit_order', e.target.value); renderHabitTrackers(); };
    el('protein-trend-week-picker').onchange = () => renderProteinTrendChart(true);

    const submitBtn = el('submit');
    if (submitBtn) {
        submitBtn.onclick = async () => {
            await autosaveProteinEntry(true);
        };
    }

    el('snippet-week-picker').onchange = loadSnippet;

    el('save-snippet').onclick = async () => {
        const week = el('snippet-week-picker').value, content = el('snippet-input').value;
        const snips = (await getData('weekly_snippets')).filter(s => s.week !== week);
        snips.push({ week, content });
        await setData('weekly_snippets', snips);
        el('snippet-preview-container').innerHTML = parseMarkdown(content);
        toggleSnippet(true); 
        showToast('Saved');
    };

    el('toggle-snippet-preview').onclick = () => {
        const isCurrentlyEditing = !el('snippet-editor-container').classList.contains('hidden');
        if (isCurrentlyEditing) {
            el('snippet-preview-container').innerHTML = parseMarkdown(el('snippet-input').value);
            toggleSnippet(true);
        } else {
            toggleSnippet(false);
        }
    };
    el('toggle-snippet-collapse').onclick = async () => {
        const body = el('snippet-body');
        const isCollapsed = body.classList.toggle('collapsed');
        await setData('snippet_collapsed', isCollapsed);
    };

    el('food-search').oninput = (e) => {
        const term = e.target.value.toLowerCase();
        let count = 0;
        document.querySelectorAll('.food-box').forEach(b => {
            const m = b.getAttribute('data-name').toLowerCase().includes(term);
            b.style.display = m ? 'flex' : 'none';
            if (m) count++;
        });
        document.querySelectorAll('.food-section').forEach((section) => {
            const visibleInSection = section.querySelector('.food-box[style*="display: flex"], .food-box:not([style*="display: none"])');
            section.style.display = visibleInSection ? 'flex' : 'none';
        });
        el('add-food-form').classList.toggle('hidden', count > 0 || term === "");
    };

    el('save-new-food').onclick = async () => {
        const name = el('food-search').value.trim(), prot = parseInt(el('new-food-protein').value);
        if (name && !isNaN(prot)) {
            const foods = await getData('food_list');
            foods.push({ id: Date.now(), name, protein_per_serving: prot });
            await setData('food_list', foods);
            el('food-search').value = ''; el('new-food-protein').value = '';
            el('add-food-form').classList.add('hidden');
            renderFoods(); showToast('Added');
        }
    };

    let creatingHabit = false;
    const createHabit = async (input) => {
        const name = input.value.trim();
        if (!name || creatingHabit) return;
        creatingHabit = true;
        try {
            const habits = await getData('habits_list');
            if (habits.includes(name)) {
                showToast('That habit already exists');
                return;
            }
            await setData('habits_list', [...habits, name]);
            if (input.value.trim() === name) input.value = '';
            await Promise.all([renderHabitTrackers(), updateWeeklyInsights()]);
            showToast('Created');
        } finally {
            creatingHabit = false;
        }
    };

    for (const [inputId, buttonId] of [['new-habit-name', 'create-habit'], ['splash-habit-name', 'splash-create-btn']]) {
        const input = el(inputId);
        el(buttonId).onclick = () => createHabit(input);
        input.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' || event.isComposing) return;
            event.preventDefault();
            createHabit(input);
        });
    }
    el('splash-import-btn').onclick = () => el('splash-import-file')?.click();
    el('splash-import-file').onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
            const text = await file.text();
            const parsed = JSON.parse(text);
            if (isExtensionStorage) await chrome.storage.local.set(parsed);
            else importLocalBackup(parsed);
            location.reload();
        } catch { alert("Invalid JSON file"); }
    };

    el('deadline-option').onclick = () => {
        el('custom-context-menu').classList.add('hidden');
        window.deadlineBoard.editHabit(habitToDelete);
    };

    el('set-default-option').onclick = async () => {
        if (habitToDelete) {
            await setData('default_habit', habitToDelete);
            showToast(`Default: ${habitToDelete}`);
            el('custom-context-menu').classList.add('hidden');
        }
    };

    el('set-icon-option').onclick = async (e) => {
        e.stopPropagation();
        if (!habitToDelete) return;
        const menu = el('custom-context-menu');
        const picker = el('emoji-picker');
        const r = lastMenuAnchorRect || menu.getBoundingClientRect();
        await renderEmojiPicker(habitToDelete);
        picker.classList.remove('hidden');
        picker.style.visibility = 'hidden';

        const margin = 8;
        const pickerRect = picker.getBoundingClientRect();
        const viewportLeft = window.scrollX + margin;
        const viewportRight = window.scrollX + window.innerWidth - margin;
        const viewportTop = window.scrollY + margin;
        const viewportBottom = window.scrollY + window.innerHeight - margin;

        let left = r.left + window.scrollX;
        let top = r.bottom + window.scrollY + 6;

        if (left + pickerRect.width > viewportRight) left = viewportRight - pickerRect.width;
        if (left < viewportLeft) left = viewportLeft;

        if (top + pickerRect.height > viewportBottom) {
            top = r.top + window.scrollY - pickerRect.height - 6;
        }
        if (top < viewportTop) top = viewportTop;

        picker.style.left = `${left}px`;
        picker.style.top = `${top}px`;
        picker.style.visibility = '';
        el('custom-context-menu').classList.add('hidden');
    };

    el('hide-option').onclick = async () => {
        if (!habitToDelete) return;
        const hidden = await getData('hidden_habits');
        if (!hidden.includes(habitToDelete)) {
            hidden.push(habitToDelete);
            await setData('hidden_habits', hidden);
            showToast(`Hidden: ${habitToDelete}`);
            renderHabitTrackers(); updateWeeklyInsights();
        }
        el('custom-context-menu').classList.add('hidden');
    };

    el('delete-option').onclick = async () => {
        const name = habitToDelete;
        if (!name || !confirm(`Delete "${name}"?`)) return;
        el('custom-context-menu').classList.add('hidden');
        habitToDelete = null;
        const [{ habits, hidden }, history, icons, defaultHabit] = await Promise.all([
            getHabitLists(), getData('habit_history'), getHabitIcons(), getData('default_habit')
        ]);
        const card = Array.from(el('habit-success-rates').children).find(item => item.dataset.statKey === `habit:${name}`);
        const exit = playEffect(card, [{ opacity: 1 }, { opacity: 0, transform: 'scale(.8)' }], 170);
        await exit?.finished.catch(() => {});
        window.habitReminders?.remove(name);
        await window.deadlineBoard?.removeHabit(name);
        delete icons[name];
        await setData('habits_list', habits.filter(habit => habit !== name));
        await Promise.all([
            setData('habit_history', history.filter(entry => entry.habit_name !== name)),
            setData('hidden_habits', hidden.filter(habit => habit !== name)),
            setData('habit_icons', icons)
        ]);
        if (defaultHabit === name) await setData('default_habit', '');
        await Promise.all([renderHabitTrackers(), updateWeeklyInsights()]);
    };

    el('import-btn').onclick = async () => {
        try {
            const parsed = JSON.parse(el('import-json').value);
            if (isExtensionStorage) await chrome.storage.local.set(parsed);
            else importLocalBackup(parsed);
            location.reload();
        } catch { alert("Invalid JSON"); }
    };
    el('import-file').onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
            const text = await file.text();
            const parsed = JSON.parse(text);
            if (isExtensionStorage) await chrome.storage.local.set(parsed);
            else importLocalBackup(parsed);
            location.reload();
        } catch { alert("Invalid JSON file"); }
    };

    el('export-btn').onclick = async () => {
        const data = await exportAllData();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        a.download = `backup-${getLocalDateString()}.json`; a.click();
    };

    el('clear-all-btn').onclick = async () => {
        if (!confirm('Clear all?')) return;
        if (window.habitReminders && !await window.habitReminders.disconnect()) return;
        await clearAllData();
        location.reload();
    };
}

function setupWeekPickerTapSupport() {
    ['protein-trend-week-picker', 'snippet-week-picker'].forEach((id) => {
        const input = el(id);
        if (!input) return;
        input.style.cursor = 'pointer';
        const openPicker = (e) => {
            try {
                if (typeof input.showPicker === 'function') {
                    input.showPicker();
                } else {
                    // iOS Safari fallback: explicit focus + click from a user gesture.
                    input.focus({ preventScroll: true });
                    input.click();
                }
                if (e && typeof e.preventDefault === 'function') e.preventDefault();
            } catch (_) {}
        };
        const openIfIconZone = (clientX, e) => {
            const rect = input.getBoundingClientRect();
            const tapFromRight = rect.right - clientX;
            if (tapFromRight <= 40) openPicker(e);
        };
        input.addEventListener('click', openPicker);
        input.addEventListener('pointerup', (e) => openIfIconZone(e.clientX, e));
        input.addEventListener('touchend', (e) => {
            const touch = e.changedTouches && e.changedTouches[0];
            if (!touch) return;
            openIfIconZone(touch.clientX, e);
        }, { passive: false });
        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            openPicker(e);
        });
    });
}

function selectDashboardDate(date) {
    const input = el('date');
    input.value = date;
    input.dispatchEvent(new Event('change', { bubbles: true }));
}

function updateDailyDateDisplay() {
    const input = el('date');
    const label = el('daily-date-display');
    if (!input || !label) return;
    const value = input.value || getLocalDateString();
    const parts = value.split('-');
    label.textContent = parts.length === 3 ? `${parts[1]}/${parts[2]}` : value;
    updateTodayTabLabel(value);
}

function updateTodayTabLabel(selectedDate) {
    const todayTab = document.querySelector('.mobile-tab-btn[data-tab="today"]');
    if (!todayTab) return;
    const date = selectedDate || el('date')?.value || getLocalDateString();
    const today = getLocalDateString();
    if (date === today) {
        todayTab.querySelector("span").textContent = 'Today';
        return;
    }
    const parts = date.split('-');
    todayTab.querySelector("span").textContent = parts.length === 3 ? `${parts[1]}/${parts[2]}` : 'Today';
}

function renderProteinDayReadout(date, grams) {
    const readout = el('protein-day-readout');
    if (!readout) return;
    if (!date) {
        readout.textContent = 'Selected: none';
        return;
    }
    readout.textContent = `Selected: ${formatDateShort(date)} • ${formatNumber(grams)}g`;
}

let pendingProteinSave = Promise.resolve();

async function autosaveProteinEntry(showToastMessage = false) {
    const date = el('date')?.value;
    if (!date) return;
    const entry = {
        date,
        protein_grams: getSelectedFoodTotal(),
        foods: Object.fromEntries(Object.entries(selectedFoods).map(([id, food]) => [id, { ...food }]))
    };
    const save = pendingProteinSave.then(async () => {
        const list = (await getData('protein_intake')).filter(item => item.date !== date);
        list.push(entry);
        await setData('protein_intake', list);
    });
    pendingProteinSave = save.catch(() => {});
    await save;
    await renderGraph();
    await renderProteinTrendChart();
    await updateWeeklyInsights();
    if (showToastMessage) showToast('Saved');
}


function setupGridHaptics() {
    const getGrid = (t) => t && t.closest && t.closest('.graph-day, .habit-day');
    const clearTap = (el) => el && el.classList.remove('grid-tap');
    document.addEventListener('pointerdown', (e) => {
        const el = getGrid(e.target);
        if (!el) return;
        el.classList.add('grid-tap');
    }, true);
    document.addEventListener('pointerup', (e) => {
        const el = getGrid(e.target);
        if (!el) return;
        setTimeout(() => clearTap(el), 160);
    }, true);
    document.addEventListener('pointerleave', (e) => clearTap(getGrid(e.target)), true);
    document.addEventListener('pointercancel', (e) => clearTap(getGrid(e.target)), true);
}

async function buildMonthlyCardData() {
    const days = 30;
    const today = new Date();
    const last30 = Array.from({length: days}, (_, i) => getLocalDateString(addDays(today, -i)));
    const startDate = last30[last30.length - 1];
    const endDate = last30[0];
    const [pD, hD, lists] = await Promise.all([
        getData('protein_intake'),
        getData('habit_history'),
        getHabitLists()
    ]);
    const hiddenSet = new Set(lists.hidden);
    const visibleHabits = lists.habits.filter(h => !hiddenSet.has(h));
    const totalProtein = pD.filter(d => last30.includes(d.date)).reduce((a, b) => a + b.protein_grams, 0);
    const avgProtein = totalProtein / days;
    let totalCompletions = 0;
    let activeHabits = 0;
    let bestStreak = 0;
    for (const h of visibleHabits) {
        const done = hD.filter(d => d.habit_name === h && last30.includes(d.date) && d.performed).length;
        totalCompletions += done;
        if (done > 0) activeHabits++;
        const { pb: streak } = getHabitStreaks(hD, h);
        if (streak > bestStreak) bestStreak = streak;
    }
    const totalPossible = visibleHabits.length * days;
    const completionRate = totalPossible ? (totalCompletions / totalPossible) : 0;
    const daily = last30.slice().reverse().map(date => {
        const done = hD.filter(d => d.date === date && d.performed && visibleHabits.includes(d.habit_name)).length;
        const possible = visibleHabits.length || 0;
        const rate = possible ? (done / possible) : 0;
        const level = rate === 0 ? 0 : rate < 0.34 ? 1 : rate < 0.67 ? 2 : 3;
        return { date, rate, level };
    });
    return {
        startDate,
        endDate,
        avgProtein: Math.round(avgProtein),
        totalCompletions,
        completionRate: Math.round(completionRate * 100),
        habitsTracked: visibleHabits.length,
        activeHabits,
        bestStreak,
        daily
    };
}

async function renderMonthlyCardImage(data) {
    const w = 1080, h = 1350;
    const canvas = document.createElement('canvas');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#eef2ff');
    bg.addColorStop(0.5, '#fef3c7');
    bg.addColorStop(1, '#ecfccb');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const cardX = 60, cardY = 60, cardW = w - 120, cardH = h - 120;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.15)';
    drawRoundedRect(ctx, cardX + 8, cardY + 10, cardW, cardH, 28);
    ctx.fillStyle = '#ffffff';
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28);

    const titleX = 120, titleY = 170;
    const accent = ctx.createLinearGradient(titleX, 0, titleX + 400, 0);
    accent.addColorStop(0, '#2563eb');
    accent.addColorStop(0.5, '#7c3aed');
    accent.addColorStop(1, '#db2777');
    ctx.fillStyle = accent;
    ctx.font = '800 56px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
    ctx.fillText('Monthly Summary', titleX, titleY);
    ctx.font = '500 26px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
    ctx.fillStyle = '#475569';
    ctx.fillText(`${data.startDate} to ${data.endDate}`, titleX, titleY + 40);

    const bar = ctx.createLinearGradient(120, 0, w - 120, 0);
    bar.addColorStop(0, '#22c55e');
    bar.addColorStop(0.5, '#38bdf8');
    bar.addColorStop(1, '#a855f7');
    ctx.fillStyle = bar;
    ctx.fillRect(120, 250, w - 240, 8);

    const rows = [
        ['Avg Protein', `${data.avgProtein}g`],
        ['Completion Rate', `${data.completionRate}%`],
        ['Total Completions', `${data.totalCompletions}`],
        ['Habits Tracked', `${data.habitsTracked}`],
        ['Active Habits', `${data.activeHabits}`],
        ['Best Streak', `${data.bestStreak} days`]
    ];

    let y = 330;
    rows.forEach(([label, value], i) => {
        const isAlt = i % 2 === 0;
        if (isAlt) {
            ctx.fillStyle = '#f8fafc';
            drawRoundedRect(ctx, 120, y - 42, w - 240, 78, 12);
        }
        ctx.fillStyle = '#0f172a';
        ctx.font = '600 30px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
        ctx.fillText(label, 150, y);
        ctx.font = '800 34px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
        ctx.fillStyle = '#0ea5e9';
        const textWidth = ctx.measureText(value).width;
        ctx.fillText(value, w - 150 - textWidth, y);
        y += 90;
    });

    const graphTop = y + 20;
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 26px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
    ctx.fillText('Habit Consistency (Last 30 Days)', 120, graphTop);
    const gridX = 120, gridY = graphTop + 20, cell = 24, gap = 8;
    const levels = ['#e2e8f0', '#a7f3d0', '#34d399', '#16a34a'];
    data.daily.forEach((d, i) => {
        const col = i % 10;
        const row = Math.floor(i / 10);
        const x = gridX + col * (cell + gap);
        const yPos = gridY + row * (cell + gap);
        ctx.fillStyle = levels[d.level];
        drawRoundedRect(ctx, x, yPos, cell, cell, 6);
    });

    ctx.fillStyle = '#64748b';
    ctx.font = '500 20px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
    ctx.fillText('Anonymized stats • Habit Dashboard', 120, h - 120);

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return canvas.toDataURL('image/png');
    return URL.createObjectURL(blob);
}

function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();
}

function toggleSnippet(toPreview) {
    if (toPreview) {
        el('snippet-editor-container').classList.add('hidden');
        el('snippet-preview-container').classList.remove('hidden');
        el('toggle-snippet-preview').textContent = 'Edit';
    } else {
        el('snippet-editor-container').classList.remove('hidden');
        el('snippet-preview-container').classList.add('hidden');
        el('toggle-snippet-preview').textContent = 'Preview';
    }
}

function observeChartWidth(id, renderChart) {
    const container = el(id).parentElement;
    let previousWidth = container.clientWidth;
    new ResizeObserver(() => {
        const width = container.clientWidth;
        if (width > 0 && width !== previousWidth) renderChart();
        previousWidth = width;
    }).observe(container);
}

async function renderProteinTrendChart(animateChange = false) {
    const svg = el('protein-trend-svg');
    const rangeEl = el('protein-trend-range');
    const weekEl = el('protein-trend-week-picker');
    if (!svg || !rangeEl || !weekEl) return;

    let range = parseInt(rangeEl.value, 10);
    if (!Number.isFinite(range) || range < 2) range = 7;
    const weekVal = weekEl.value;
    const data = await getData('protein_intake');
    svg.innerHTML = '';

    const w = svg.parentElement.clientWidth;
    const h = 180;
    const pL = 40, pB = 30, pT = 20, pR = 20;
    const cW = w - pL - pR, cH = h - pT - pB;
    const pts = [];

    const endDate = getWeekEnd(weekVal);

    for (let i = range - 1; i >= 0; i--) {
        const d = new Date(endDate);
        d.setDate(d.getDate() - i);
        const s = getLocalDateString(d);
        const entry = data.find(x => x.date === s);
        pts.push({ date: s, val: Number(entry?.protein_grams) || 0, label: `${d.getMonth() + 1}/${d.getDate()}` });
    }

    const previousStart = getLocalDateString(addDays(endDate, 1 - 2 * range));
    const previous = data.filter(entry => entry.date >= previousStart && entry.date < pts[0].date);
    const avg = pts.reduce((sum, pt) => sum + pt.val, 0) / range;
    const delta = Math.round(avg - previous.reduce((sum, entry) => sum + Number(entry.protein_grams), 0) / range);
    const comparison = previous.length ? ` · ${delta > 0 ? '+' : ''}${delta}g vs prior ${range} days` : '';
    el('trend-summary').textContent = `${Math.round(avg)}g daily average${comparison}`;
    const maxV = Math.max(...pts.map(p => p.val), 150);
    const step = maxV > 200 ? 50 : 25;
    const getX = (i) => pL + (i * cW / (range - 1));
    const getY = (v) => (h - pB) - (v * cH / maxV);

    for (let v = 0; v <= maxV; v += step) {
        const y = getY(v);
        const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        setAttrs(line, { x1: pL, y1: y, x2: w - pR, y2: y, stroke: "var(--border)", "stroke-dasharray": "2,2", opacity: 0.5 });
        svg.appendChild(line);
        const txt = document.createElementNS("http://www.w3.org/2000/svg", "text");
        setAttrs(txt, { x: pL - 5, y: y + 3, "text-anchor": "end", "font-size": "10px", fill: "var(--text-muted)" });
        txt.textContent = `${v}g`;
        svg.appendChild(txt);
    }

    pts.forEach((pt, i) => {
        if (range > 14 && i % Math.ceil(range / 7) !== 0 && i !== pts.length - 1) return;
        const txt = document.createElementNS("http://www.w3.org/2000/svg", "text");
        setAttrs(txt, { x: getX(i), y: h - 10, "text-anchor": "middle", "font-size": "10px", fill: "var(--text-muted)" });
        txt.textContent = pt.label;
        svg.appendChild(txt);
    });

    let pathD = `M ${getX(0)} ${getY(pts[0].val)}`;
    for (let i = 0; i < pts.length - 1; i++) {
        const x1 = getX(i), y1 = getY(pts[i].val), x2 = getX(i + 1), y2 = getY(pts[i + 1].val);
        const cx = (x1 + x2) / 2;
        pathD += ` C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
    }
    const area = document.createElementNS(svg.namespaceURI, 'path');
    setAttrs(area, { d: `${pathD} L${getX(range - 1)} ${h - pB} H${pL} Z`, fill: 'url(#trend-fill)' });
    svg.insertAdjacentHTML('afterbegin', '<defs><linearGradient id="trend-fill" x2="0" y2="1"><stop stop-color="var(--primary)" stop-opacity=".28"/><stop offset="1" stop-color="var(--primary)" stop-opacity="0"/></linearGradient></defs>');
    svg.append(area);
    const path = document.createElementNS(svg.namespaceURI, "path");
    setAttrs(path, { d: pathD, fill: "none", stroke: "var(--primary)", "stroke-width": "2.5" });
    svg.appendChild(path);
    if (animateChange === true) {
        const bold = effectsMode() === 'bold';
        playEffect(path, bold ? [
            { clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }
        ] : [{ opacity: 0 }, { opacity: 1 }], bold ? 630 : 200);
    }

    const tip = document.createElementNS(svg.namespaceURI, 'g');
    tip.innerHTML = '<rect width="114" height="28" rx="9" fill="var(--text-main)"/><text x="57" y="18" text-anchor="middle" font-size="12" fill="var(--card-bg)"/>';
    tip.style.pointerEvents = 'none';
    tip.style.display = 'none';
    svg.onpointermove = e => {
        const x = e.clientX - svg.getBoundingClientRect().left;
        const i = Math.max(0, Math.min(range - 1, Math.round((x - pL) * (range - 1) / cW)));
        const pt = pts[i];
        tip.setAttribute('transform', `translate(${Math.max(0, Math.min(w - 114, getX(i) - 57))},${Math.max(0, getY(pt.val) - 35)})`);
        tip.lastChild.textContent = `${pt.label} · ${formatNumber(pt.val)}g`;
        tip.style.display = '';
    };
    svg.onpointerleave = () => { tip.style.display = 'none'; };
    pts.forEach((pt, i) => {
        const circ = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        setAttrs(circ, { cx: getX(i), cy: getY(pt.val), r: 4, fill: "var(--primary)" });
        circ.style.cursor = "pointer";
        circ.onclick = () => selectDashboardDate(pt.date);
        const t = document.createElementNS("http://www.w3.org/2000/svg", "title");
        t.textContent = `${pt.date}: ${formatNumber(pt.val)}g`;
        circ.appendChild(t);
        svg.appendChild(circ);
    });
    svg.append(tip);
}

async function updateWeeklyInsights(completion = null, animateRange = false) {
    const range = (await getData('performance_range')) || 'weekly';
    const cont = el('habit-success-rates');
    if (!cont) return;
    const { label, days, dates } = getPerformanceRange(range);
    const selectedDate = el('date')?.value || getLocalDateString();
    const shortDate = selectedDate.split('-').length === 3 ? `${selectedDate.split('-')[1]}/${selectedDate.split('-')[2]}` : selectedDate;
    const isToday = selectedDate === getLocalDateString();
    el('performance-title').textContent = label;
    const [pD, hD, lists, icons] = await Promise.all([
        getData('protein_intake'),
        getData('habit_history'),
        getHabitLists(),
        getHabitIcons()
    ]);
    const existingCards = new Map(Array.from(cont.children, (card) => [card.dataset.statKey, card]));
    const layoutChanged = existingCards.size !== lists.habits.length - lists.hidden.length + 1;
    const positions = layoutChanged && effectsMode() === 'bold'
        ? new Map(Array.from(cont.children, card => [card, card.getBoundingClientRect()])) : null;
    const previousValues = animateRange && effectsMode() !== 'off'
        ? new Map(Array.from(existingCards, ([key, card]) => [key, card.querySelector('.stat-value')?.textContent]))
        : new Map();
    const hiddenSet = new Set(lists.hidden);
    const hL = lists.habits.filter(h => !hiddenSet.has(h));
    const week = renderDay(selectedDate, hL, hD, completion);
    const avgP = pD.filter(d => dates.includes(d.date)).reduce((a, b) => a + b.protein_grams, 0) / days;
    updateStatCard(cont, existingCards, "Avg Protein", `${Math.round(avgP)}g`);
    for (const h of hL) {
        const done = hD.filter(d => d.habit_name === h && dates.includes(d.date) && d.performed).length;
        const doneForSelectedDate = !!hD.find(d => d.habit_name === h && d.date === selectedDate && d.performed);
        const { streak, pb } = getHabitStreaks(hD, h);
        const emoji = icons[h] ? `${icons[h]} ` : '';
        updateStatCard(
            cont,
            existingCards,
            h,
            `${Math.round((done / days) * 100)}%`,
            streak,
            pb,
            `${emoji}${h}`,
            { week, icon: icons[h], habitName: h, isDone: doneForSelectedDate, selectedDate, shortDate, isToday }
        );
    }
    existingCards.forEach(card => card.remove());
    for (const card of cont.children) {
        if (positions?.has(card)) {
            const before = positions.get(card);
            const after = card.getBoundingClientRect();
            const dx = before.left - after.left, dy = before.top - after.top;
            if (dx || dy) playEffect(card, [{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], 320);
        }
        const value = card.querySelector('.stat-value');
        const previous = previousValues.get(card.dataset.statKey);
        if (previous === undefined || !value || previous === value.textContent) continue;
        if (effectsMode() === 'subtle') {
            playEffect(value, [{ opacity: .45 }, { opacity: 1 }], 180);
            continue;
        }
        if (effectsMode() !== 'bold') continue;
        const reel = document.createElement('span');
        reel.className = 'stat-roll-window';
        const oldValue = document.createElement('span');
        oldValue.className = 'stat-roll-old stat-value';
        oldValue.setAttribute('aria-hidden', 'true');
        oldValue.textContent = previous;
        value.replaceWith(reel);
        reel.append(value, oldValue);
        playEffect(oldValue, [{ transform: 'none' }, { transform: 'translateY(-110%)' }], 340);
        playEffect(value, [{ transform: 'translateY(110%)' }, { transform: 'none' }], 340);
        const roll = activeEffects.get(value);
        const cleanup = () => {
            if (reel.isConnected) reel.replaceWith(value);
        };
        roll?.finished.then(cleanup, cleanup);
        if (!roll) cleanup();
    }
    if (completion?.date !== selectedDate) return false;
    const card = Array.from(cont.children).find(node => node.dataset.statKey === `habit:${completion.habitName}`);
    const checkmark = card?.querySelector('.stat-status-dot.done');
    if (!checkmark) return false;
    const doneNames = new Set(hD.filter(item => item.date === selectedDate && item.performed).map(item => item.habit_name));
    const allDone = isToday && hL.every(name => doneNames.has(name));
    if (el('vibrate').checked) navigator.vibrate?.(allDone ? [30, 50, 30] : 18);
    playHabitCompletion(card, checkmark, allDone);
    return allDone;
}

function getPerformanceRange(range) {
    const today = new Date();
    if (range === 'calendar') {
        const start = new Date(today.getFullYear(), today.getMonth(), 1);
        const dates = [];
        const d = new Date(start);
        while (d <= today) {
            dates.push(getLocalDateString(d));
            d.setDate(d.getDate() + 1);
        }
        return { label: 'Calendar Month', days: dates.length || 1, dates };
    }
    if (range === 'yearly') {
        const start = new Date(today.getFullYear(), 0, 1);
        const dates = [];
        const d = new Date(start);
        while (d <= today) {
            dates.push(getLocalDateString(d));
            d.setDate(d.getDate() + 1);
        }
        return { label: 'Yearly', days: dates.length || 1, dates };
    }
    if (range === 'last30') {
        const dates = Array.from({length: 30}, (_, i) => getLocalDateString(addDays(today, -i)));
        return { label: 'Last 30 Days', days: 30, dates };
    }
    const dates = Array.from({length: 7}, (_, i) => getLocalDateString(addDays(today, -i)));
    return { label: 'Weekly', days: 7, dates };
}

function getHabitStreaks(history, name, today = new Date()) {
    const dates = [...new Set(history.filter(entry => entry.habit_name === name && entry.performed)
        .map(entry => entry.date))].sort();
    const todayKey = getLocalDateString(today);
    const yesterdayKey = getLocalDateString(addDays(today, -1));
    let pb = 0, consecutive = 0, streak = 0, previousDate;
    for (const date of dates) {
        consecutive = Date.parse(date) - Date.parse(previousDate) === 864e5 ? consecutive + 1 : 1;
        pb = Math.max(pb, consecutive);
        if (date === todayKey || date === yesterdayKey) streak = consecutive;
        previousDate = date;
    }
    return { streak, pb };
}

async function writeHabitCompletion(habitName, date, done, details) {
    const history = await getData('habit_history');
    const entry = history.find(item => item.habit_name === habitName && item.date === date);
    const previous = entry ? { ...entry } : null;
    const now = Date.now();
    const log = details ?? {
        completed_at: done ? entry?.performed ? entry.completed_at ?? null : date === getLocalDateString() ? now : null : null,
        logged_at: done ? entry?.performed ? entry.logged_at ?? now : now : null,
        manual_completion: Boolean(done && entry?.performed && entry.manual_completion)
    };
    const updated = { ...log, habit_name: habitName, date, performed: Number(done) };
    if (entry) Object.assign(entry, updated);
    else if (done) history.push(updated);
    await setData('habit_history', history);
    return previous;
}

async function toggleHabitForDate(habitName, date, nextDone, shortDate, restore) {
    const previous = await writeHabitCompletion(habitName, date, nextDone, restore);
    const wasDone = Boolean(previous?.performed);
    await renderHabitTrackers();
    const allDone = await updateWeeklyInsights(nextDone && !wasDone ? {habitName, date} : null);
    const message = allDone ? '✓ All habits done!' : `${habitName} • ${nextDone ? 'Done' : 'Pending'} (${shortDate})`;
    showToast(message, async () => {
        const { habits } = await getHabitLists();
        if (habits.includes(habitName)) await toggleHabitForDate(habitName, date, wasDone, shortDate, previous);
    });
}

function openHabitContextMenu(habitName, anchorEl) {
    habitToDelete = habitName;
    const menu = el('custom-context-menu');
    if (!menu || !anchorEl) return;
    menu.classList.remove('hidden');
    const r = anchorEl.getBoundingClientRect();
    lastMenuAnchorRect = r;
    const nav = document.querySelector('.mobile-tabs').getBoundingClientRect();
    const bottom = Math.min(window.innerHeight, nav.height ? nav.top : window.innerHeight) - 8;
    menu.style.maxHeight = Math.max(88, bottom - 8) + 'px';
    menu.scrollTop = 0;
    const {width, height} = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right, window.innerWidth - 8) - width);
    const top = r.bottom + 6 + height <= bottom ? r.bottom + 6 : Math.max(8, Math.min(r.top - 6 - height, bottom - height));
    menu.style.left = left + window.scrollX + 'px';
    menu.style.top = top + window.scrollY + 'px';
    menu.querySelector('button').focus({preventScroll: true});
    menu.onkeydown = event => {
        if (event.key === 'Escape') {
            menu.classList.add('hidden');
            anchorEl.focus({preventScroll: true});
        }
    };
}

function updateStatCard(cont, existingCards, title, val, streak = 0, pb = 0, displayTitle = null, toggleMeta = null) {
    const key = `${toggleMeta ? 'habit' : 'metric'}:${title}`;
    let c = existingCards.get(key);
    existingCards.delete(key);
    if (!c) {
        c = document.createElement('div');
        c.className = 'stat-card';
        c.dataset.statKey = key;
        cont.appendChild(c);
    }
    const label = displayTitle || title;
    c.classList.toggle('has-reminder', Boolean(toggleMeta && window.habitReminders?.enabled(title)));
    const previousStreak = c.querySelector('.stat-streak')?.textContent;
    const icon = toggleMeta?.icon || Array.from(title)[0]?.toUpperCase() || '✓';
    const hue = Array.from(title).reduce((hash, char) => (hash * 31 + char.codePointAt(0)) % 360, 0);
    c.style.setProperty('--accent', toggleMeta ? `hsl(${hue} 65% 55%)` : 'var(--primary)');
    const track = toggleMeta ? toggleMeta.week.map(day =>
        `<i class="${day?.has(title) ? 'filled' : ''}"></i>`).join('') : '';
    c.innerHTML = `
        <div class="stat-label-row">
            <span class="habit-symbol" aria-hidden="true">${toggleMeta ? escapeHtml(icon) : '<svg viewBox="0 0 24 24"><path d="M3 17l6-7 5 4 7-9m-7 0h7v7"/></svg>'}</span>
            ${toggleMeta ? `<div class="stat-label-actions">
                <button type="button" class="stat-menu-btn" aria-label="Habit menu">⋮</button>
                <span class="stat-status-dot ${toggleMeta.isDone ? 'done' : ''}" aria-hidden="true">
                    <svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10" pathLength="1"/></svg>
                </span></div>` : ''}
        </div>
        <span class="stat-label">${escapeHtml(title)}</span>
        <div class="stat-main">
            <span class="stat-value">${val}</span>
            ${streak ? `<span class="stat-streak">🔥 ${streak}</span>` : ''}
            ${pb ? `<span class="stat-pb">Best ${pb}</span>` : ''}
        </div>
        ${track ? `<div class="week-bars" title="Completion for the seven days shown above" aria-hidden="true">${track}</div>` : ''}`;
    const badge = c.querySelector('.stat-streak');
    if (badge && previousStreak !== badge.textContent && previousStreak && effectsMode() === 'bold') {
        playEffect(badge, [{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 330);
    }
    if (!toggleMeta) {
        c.classList.remove('habit-toggle-card');
        c.classList.remove('habit-toggle-done');
        c.removeAttribute('role');
        c.removeAttribute('tabindex');
        c.removeAttribute('aria-label');
        c.removeAttribute('aria-pressed');
        c.onclick = null;
        c.onkeydown = null;
        return;
    }
    c.classList.add('habit-toggle-card');
    c.classList.toggle('habit-toggle-done', !!toggleMeta.isDone);
    c.setAttribute('role', 'button');
    c.setAttribute('tabindex', '0');
    c.setAttribute('aria-pressed', toggleMeta.isDone ? 'true' : 'false');
    c.setAttribute('aria-label', `${label}. ${toggleMeta.isDone ? 'Done' : 'Pending'} for ${toggleMeta.isToday ? 'today' : toggleMeta.shortDate}.`);
    const onToggle = () => toggleHabitForDate(toggleMeta.habitName, toggleMeta.selectedDate, !toggleMeta.isDone, toggleMeta.shortDate);
    c.onclick = onToggle;
    const menuBtn = c.querySelector('.stat-menu-btn');
    if (menuBtn) {
        menuBtn.onclick = (e) => {
            e.stopPropagation();
            openHabitContextMenu(toggleMeta.habitName, menuBtn);
        };
        menuBtn.onkeydown = (e) => e.stopPropagation();
    }
    c.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggle();
        }
    };
}

async function renderGraph() {
    const data = await getData('protein_intake'), g = el('graph');
    if (!g) return; g.innerHTML = '';
    const rangeKey = (await getData('protein_range')) || 'last365';
    const orderKey = (await getData('protein_order')) || 'asc';
    const { dates } = getDisplayRange(rangeKey);
    const displayDates = orderKey === 'desc' ? dates.slice().reverse() : dates;
    const proteinByDate = new Map(data.map((entry) => [entry.date, Number(entry.protein_grams) || 0]));
    const selectedDateInput = el('date')?.value || getLocalDateString();
    const visibleDates = new Set(displayDates);
    if (visibleDates.has(selectedDateInput)) {
        proteinGraphSelectedDate = selectedDateInput;
    } else if (!proteinGraphSelectedDate || !visibleDates.has(proteinGraphSelectedDate)) {
        proteinGraphSelectedDate = visibleDates.has(selectedDateInput) ? selectedDateInput : displayDates[displayDates.length - 1];
    }
    for (let i = 0; i < displayDates.length; i++) {
        const s = displayDates[i];
        const v = proteinByDate.get(s) || 0;
        const lvl = v === 0 ? 0 : v < 50 ? 1 : v < 100 ? 2 : v < 150 ? 3 : 4;
        const day = document.createElement('div');
        day.className = `graph-day level-${lvl}`;
        if (s === proteinGraphSelectedDate) day.classList.add('graph-day-selected');
        day.title = `${s}: ${formatNumber(v)}g`;
        day.setAttribute('role', 'button');
        day.setAttribute('tabindex', '0');
        day.onclick = () => {
            proteinGraphSelectedDate = s;
            selectDashboardDate(s);
        };
        day.onkeydown = (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                day.click();
            }
        };
        g.appendChild(day);
    }
    renderProteinDayReadout(proteinGraphSelectedDate, proteinByDate.get(proteinGraphSelectedDate) || 0);
}

async function renderHabitTrackers() {
    const [{ habits, hidden }, icons] = await Promise.all([getHabitLists(), getHabitIcons()]);
    const hiddenSet = new Set(hidden);
    const visibleHabits = habits.filter(h => !hiddenSet.has(h));
    const nav = el('habit-navigation'), cont = el('habit-grid-container'), hiddenWrap = el('hidden-habits');
    const board = await getData('deadline_board');
    el('splash-screen').classList.toggle('hidden', habits.length > 0 || Boolean(board?.items?.length));
    const visibleGridIds = new Set(visibleHabits.map(name => `habit-${name}`));
    Array.from(cont.children).forEach(grid => {
        if (!visibleGridIds.has(grid.id)) grid.remove();
    });
    nav.replaceChildren();
    visibleHabits.forEach(h => {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'habit-nav-item'; btn.dataset.habit = h;
        const emoji = icons[h] ? `<span class="habit-emoji">${escapeHtml(icons[h])}</span>` : '';
        btn.innerHTML = `<span class="habit-label">${emoji}<span class="habit-name">${escapeHtml(h)}</span></span>`;
        btn.onclick = () => showHabitGrid(h);
        nav.appendChild(btn);
        if (!el(`habit-${h}`)) {
            const g = document.createElement('div'); g.id = `habit-${h}`; g.className = 'habit-grid-instance hidden';
            cont.appendChild(g);
        }
        renderHabitGraph(h);
    });
    if (hiddenWrap) {
        hiddenWrap.innerHTML = '';
        if (hidden.length) {
            hiddenWrap.classList.remove('hidden');
            const label = document.createElement('span'); label.textContent = 'Hidden:';
            hiddenWrap.appendChild(label);
            hidden.forEach(h => {
                const pill = document.createElement('button'); pill.type = 'button'; pill.className = 'hidden-habit-pill'; pill.textContent = h;
                if (icons[h]) pill.textContent = `${icons[h]} ${h}`;
                pill.title = `Show ${h}`;
                pill.onclick = async () => {
                    const nextHidden = (await getData('hidden_habits')).filter(x => x !== h);
                    await setData('hidden_habits', nextHidden);
                    showToast(`Shown: ${h}`);
                    renderHabitTrackers(); updateWeeklyInsights();
                };
                hiddenWrap.appendChild(pill);
            });
        } else {
            hiddenWrap.classList.add('hidden');
        }
    }
    const def = await getData('default_habit');
    if (!visibleHabits.length) {
        cont.innerHTML = '';
        activeHabitName = null;
        return;
    }
    showHabitGrid(activeHabitName && visibleHabits.includes(activeHabitName) ? activeHabitName : (visibleHabits.includes(def) ? def : visibleHabits[0]));
}

async function renderHabitGraph(name) {
    const hist = await getData('habit_history'), g = el(`habit-${name}`);
    if (!g) return;
    const rangeKey = (await getData('habit_range')) || 'last365';
    const orderKey = (await getData('habit_order')) || 'asc';
    const { dates } = getDisplayRange(rangeKey);
    const displayDates = orderKey === 'desc' ? dates.slice().reverse() : dates;
    g.innerHTML = '';
    for (let i = 0; i < displayDates.length; i++) {
        const s = displayDates[i];
        const done = hist.find(x => x.habit_name === name && x.date === s)?.performed;
        const day = document.createElement('div');
        day.onclick = async () => {
            const latest = await getData('habit_history');
            const entry = latest.find(item => item.habit_name === name && item.date === s);
            const performed = !entry?.performed;
            await writeHabitCompletion(name, s, performed);
            renderHabitGraph(name);
            const allDone = await updateWeeklyInsights(performed ? {habitName: name, date: s} : null);
            showToast(allDone ? '✓ All habits done!' : `${name} • ${s}`);
        };
        day.className = `habit-day ${done ? 'level-3' : 'level-0'}`; day.title = s;
        g.appendChild(day);
    }
}

function getDisplayRange(range) {
    const today = new Date();
    if (range === 'year') {
        const start = new Date(today.getFullYear(), 0, 1);
        const dates = [];
        const d = new Date(start);
        while (d <= today) { dates.push(getLocalDateString(d)); d.setDate(d.getDate() + 1); }
        return { dates };
    }
    if (range === 'month') {
        const start = new Date(today.getFullYear(), today.getMonth(), 1);
        const dates = [];
        const d = new Date(start);
        while (d <= today) { dates.push(getLocalDateString(d)); d.setDate(d.getDate() + 1); }
        return { dates };
    }
    if (range === 'week') {
        const dates = Array.from({ length: 7 }, (_, i) => getLocalDateString(addDays(today, -i))).reverse();
        return { dates };
    }
    const dates = Array.from({ length: 365 }, (_, i) => getLocalDateString(addDays(today, -i))).reverse();
    return { dates };
}

async function renderFoods() {
    const [foods, usageRaw] = await Promise.all([getData('food_list'), getData('food_usage_counts')]);
    const gal = el('food-gallery');
    if (!gal) return;
    const usage = usageRaw && !Array.isArray(usageRaw) ? usageRaw : {};
    gal.innerHTML = '';

    const quick = el('protein-quick-add');
    quick.replaceChildren();
    quick.hidden = true;

    const quickFoods = foods
        .filter((f) => (usage[f.id] || 0) > 0)
        .sort((a, b) => (usage[b.id] || 0) - (usage[a.id] || 0))
        .slice(0, 3);

    const onAddFood = async (food, source) => {
        const before = getSelectedFoodTotal();
        selectedFoods[food.id] = { ...food, servings: (selectedFoods[food.id]?.servings || 0) + 1 };
        const wasUsed = (usage[food.id] || 0) > 0;
        usage[food.id] = (usage[food.id] || 0) + 1;
        renderSelectedFoods();
        const after = getSelectedFoodTotal();
        playProteinLog(source, after - before, before < proteinGoal && after >= proteinGoal);
        await Promise.all([setData('food_usage_counts', usage), autosaveProteinEntry()]);
        if (!wasUsed) renderFoods();
    };

    const createFoodBox = (food) => {
        const box = document.createElement('div');
        box.className = 'food-box';
        box.setAttribute('data-name', food.name);
        box.innerHTML = `<span class="delete-food-btn">&times;</span><div class="food-name" title="${escapeHtml(food.name)}">${escapeHtml(food.name)}</div><div class="food-protein-badge">${escapeHtml(food.protein_per_serving)}g</div>`;
        box.onclick = async (e) => {
            if (e.target.className === 'delete-food-btn') {
                if (confirm("Delete?")) {
                    const fl = (await getData('food_list')).filter(x => x.id !== food.id);
                    await setData('food_list', fl);
                    delete usage[food.id];
                    await setData('food_usage_counts', usage);
                    renderFoods();
                }
                return;
            }
            await onAddFood(food, box);
        };
        return box;
    };

    if (quickFoods.length) {
        quick.hidden = false;
        quick.innerHTML = '<h3>Quick add</h3>';
        const buttons = document.createElement('div');
        buttons.className = 'protein-quick-buttons';
        for (const food of quickFoods) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = `+ ${food.name} · ${formatNumber(food.protein_per_serving)}g`;
            button.setAttribute('aria-label', `Add one serving of ${food.name} (${formatNumber(food.protein_per_serving)} grams of protein)`);
            button.onclick = () => onAddFood(food, button);
            buttons.append(button);
        }
        quick.append(buttons);
    }

    const allSection = document.createElement('section');
    allSection.className = 'food-section';
    allSection.innerHTML = '<div class="food-section-title">All Foods</div>';
    const allGrid = document.createElement('div');
    allGrid.className = 'food-grid-inner';
    foods.forEach((food) => allGrid.appendChild(createFoodBox(food)));
    allSection.appendChild(allGrid);
    gal.appendChild(allSection);
    el('food-search').dispatchEvent(new Event('input'));
}

function renderSelectedFoods() {
    const list = el('selected-foods-list'); list.innerHTML = '';
    let total = 0;
    Object.keys(selectedFoods).forEach(id => {
        const f = selectedFoods[id];
        const servings = sanitizeServings(f.servings);
        if (!servings) {
            delete selectedFoods[id];
            return;
        }
        f.servings = servings;
        total += servings * (Number(f.protein_per_serving) || 0);
        const li = document.createElement('li');
        li.innerHTML = `<span class="selected-food-label"></span><div class="selected-food-controls"><button type="button" class="selected-food-step" data-step="-0.25" aria-label="Decrease servings">-</button><span class="selected-food-serving-value" aria-label="Servings">${formatNumber(servings)}</span><button type="button" class="selected-food-step" data-step="0.25" aria-label="Increase servings">+</button><button type="button" class="selected-food-remove" aria-label="Remove food">×</button></div>`;
        li.querySelector('.selected-food-label').textContent = f.name;
        li.querySelectorAll('.selected-food-step').forEach((btn) => {
            btn.addEventListener('click', () => {
                const delta = Number(btn.dataset.step) || 0;
                const next = roundTo2(Math.max(0.25, servings + delta));
                selectedFoods[id].servings = next;
                renderSelectedFoods();
                autosaveProteinEntry().catch(() => {});
            });
        });
        li.querySelector('.selected-food-remove').onclick = () => {
            delete selectedFoods[id];
            renderSelectedFoods();
            autosaveProteinEntry().catch(() => {});
        };
        if (f.kind === 'recipe' && Array.isArray(f.ingredients)) {
            li.classList.add('logged-recipe');
            const header = document.createElement('div');
            header.className = 'logged-recipe-heading';
            while (li.firstChild) header.append(li.firstChild);
            const ingredients = document.createElement('ul');
            ingredients.className = 'logged-recipe-ingredients';
            for (const item of f.ingredients) {
                const row = document.createElement('li');
                const name = document.createElement('span');
                name.textContent = item.name;
                const amount = document.createElement('span');
                amount.textContent = `${formatNumber(roundTo2(item.servings * servings))} servings · ${formatNumber(roundTo2(item.servings * servings * item.protein_per_serving))}g`;
                row.append(name, amount);
                ingredients.append(row);
            }
            header.querySelector('.selected-food-serving-value').setAttribute('aria-label', 'Recipe servings');
            header.querySelector('.selected-food-remove').setAttribute('aria-label', 'Remove recipe');
            li.append(header, ingredients);
        }
        list.appendChild(li);
    });
    total = roundTo2(total);
    el('protein-total-amount').textContent = `${formatNumber(total)}g`;
    el('protein-goal-label').textContent = `/ ${formatNumber(proteinGoal)}g goal`;
    el('protein-remaining').textContent = total >= proteinGoal ? 'Goal reached' : `${formatNumber(proteinGoal - total)}g to go`;
    const pct = Math.min((total / proteinGoal) * 100, 100);
    const ring = el('protein-ring-progress');
    const percentEl = el('protein-meter-percent');
    if (ring) {
        const r = 56;
        const circ = 2 * Math.PI * r;
        ring.style.strokeDasharray = `${circ}`;
        ring.style.strokeDashoffset = `${circ * (1 - pct / 100)}`;
    }
    if (percentEl) percentEl.textContent = `${Math.round(pct)}%`;
}

async function loadDailySelections(date) {
    await pendingProteinSave;
    const proteinIntake = await getData('protein_intake');
    if (el('date').value !== date) return;
    const entry = proteinIntake.find(x => x.date === date);
    if (entry) {
        const { foods, changed } = normalizeLegacyFoods(entry.foods);
        selectedFoods = foods;
        if (changed) {
            const updated = proteinIntake.filter(x => x.date !== date);
            updated.push({ ...entry, foods });
            await setData('protein_intake', updated);
        }
    } else {
        selectedFoods = {};
    }
    renderSelectedFoods();
}

function showHabitGrid(name) {
    activeHabitName = name;
    document.querySelectorAll('.habit-grid-instance').forEach(g => g.classList.toggle('hidden', g.id !== `habit-${name}`));
    document.querySelectorAll('.habit-nav-item').forEach(item => {
        const active = item.dataset.habit === name;
        item.classList.toggle('active', active);
        item.setAttribute('aria-pressed', active);
    });
}


function showToast(m, undo) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = m;
    if (undo) {
        const button = document.createElement('button');
        button.textContent = 'Undo';
        button.onclick = () => { t.remove(); undo(); };
        t.append(button);
    }
    el('toast-container').replaceChildren(t);
    setTimeout(() => t.remove(), undo ? 4500 : 2500);
}

async function loadSnippet() {
    const snips = await getData('weekly_snippets'), entry = snips.find(s => s.week === el('snippet-week-picker').value);
    el('snippet-input').value = entry?.content || '';
    el('snippet-preview-container').innerHTML = parseMarkdown(entry?.content);
    toggleSnippet(Boolean(entry?.content));
}

function addDays(date, days) {
    const result = new Date(date);
    result.setDate(result.getDate() + days);
    return result;
}

function getWeekValue(date = new Date()) {
    const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
    const year = thursday.getUTCFullYear();
    const week = Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * 864e5)) + 1;
    return `${year}-W${String(week).padStart(2, '0')}`;
}

function getWeekEnd(value) {
    if (!value) return new Date();
    const [year, week] = value.split('-W').map(Number);
    const january4 = new Date(year, 0, 4);
    return addDays(january4, 7 * week - (january4.getDay() || 7));
}

function escapeHtml(value) {
    return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function parseMarkdown(t) {
    if (!t) return '<p style="color:var(--text-muted)">No content.</p>';
    return escapeHtml(t).split('\n').map(l => {
        l = l.trim(); if (!l) return '<br>';
        if (l.startsWith('### ')) return `<h3>${l.slice(4)}</h3>`;
        if (l.startsWith('## ')) return `<h2>${l.slice(3)}</h2>`;
        if (l.startsWith('# ')) return `<h1>${l.slice(2)}</h1>`;
        if (l.startsWith('* ') || l.startsWith('- ')) return `<li>${l.slice(2)}</li>`;
        return `<span>${l.replace(/\*\*(.*)\*\*/g, '<b>$1</b>').replace(/\*(.*)\*/g, '<i>$1</i>')}</span><br>`;
    }).join('');
}

async function renderEmojiPicker(habitName) {
    const picker = el('emoji-picker');
    picker.innerHTML = '';
    EMOJI_OPTIONS.forEach(e => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = e;
        b.onclick = async () => {
            const icons = await getHabitIcons();
            icons[habitName] = e;
            await setData('habit_icons', icons);
            picker.classList.add('hidden');
            renderHabitTrackers(); updateWeeklyInsights();
        };
        picker.appendChild(b);
    });
    const customWrap = document.createElement('div');
    customWrap.className = 'emoji-picker-custom';
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Custom emoji';
    const save = document.createElement('button');
    save.type = 'button';
    save.textContent = 'Set';
    const applyCustomEmoji = async () => {
        const val = input.value.trim();
        if (!val) return;
        const emoji = extractSingleEmoji(val);
        if (!emoji) { showToast('Please enter a single emoji'); return; }
        const icons = await getHabitIcons();
        icons[habitName] = emoji;
        await setData('habit_icons', icons);
        picker.classList.add('hidden');
        renderHabitTrackers(); updateWeeklyInsights();
    };
    save.onclick = applyCustomEmoji;
    input.onkeydown = (e) => { if (e.key === 'Enter') applyCustomEmoji(); };
    customWrap.appendChild(input);
    customWrap.appendChild(save);
    picker.appendChild(customWrap);
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.textContent = '×';
    clear.title = 'Clear icon';
    clear.onclick = async () => {
        const icons = await getHabitIcons();
        delete icons[habitName];
        await setData('habit_icons', icons);
        picker.classList.add('hidden');
        renderHabitTrackers(); updateWeeklyInsights();
    };
    picker.appendChild(clear);
}

function extractSingleEmoji(input) {
    const seg = ('Segmenter' in Intl) ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    const graphemes = seg ? Array.from(seg.segment(input), s => s.segment) : Array.from(input);
    if (graphemes.length < 1) return null;
    const candidate = graphemes[0];
    const emojiRegex = /\p{Extended_Pictographic}/u;
    return emojiRegex.test(candidate) ? candidate : null;
}

async function setupRecipes() {
    const form = el('recipe-form');
    const fields = el('recipe-ingredients');
    const status = el('recipe-status');
    let editing = null;
    let catalog = [];
    const recipes = async () => {
        const data = await getData('food_recipes');
        return Array.isArray(data) ? data : [];
    };
    function button(label, action) {
        const control = document.createElement('button');
        control.type = 'button';
        control.textContent = label;
        control.onclick = action;
        return control;
    }
    function addIngredient(ingredient = null) {
        const row = document.createElement('div');
        row.className = 'recipe-row';
        const picker = document.createElement('select');
        picker.setAttribute('aria-label', 'Food');
        const placeholder = new Option('Choose food', '');
        placeholder.disabled = true;
        picker.add(placeholder);
        for (const food of catalog) picker.add(new Option(food.name, String(food.id)));
        if (ingredient && !catalog.some(food => String(food.id) === String(ingredient.id))) {
            picker.add(new Option(ingredient.name, String(ingredient.id)));
        }
        picker.value = ingredient ? String(ingredient.id) : '';
        picker.required = true;
        const servings = document.createElement('input');
        Object.assign(servings, {type: 'number', min: '0.01', step: '0.01', required: true, value: ingredient?.servings ?? 1});
        servings.setAttribute('aria-label', 'Servings');
        row.append(picker, servings, button('Remove', () => row.remove()));
        fields.append(row);
    }
    async function edit(recipe = null) {
        editing = recipe;
        catalog = await getData('food_list');
        el('recipe-name').value = recipe?.name ?? '';
        fields.replaceChildren();
        for (const ingredient of recipe?.ingredients ?? [null]) addIngredient(ingredient);
        form.classList.remove('hidden');
        el('recipe-name').focus();
    }
    async function logRecipe(recipe, control) {
        if (control.disabled) return;
        control.disabled = true;
        try {
            const before = getSelectedFoodTotal();
            const key = 'recipe:' + recipe.id;
            const existing = selectedFoods[key];
            selectedFoods[key] = existing
                ? {...existing, servings: roundTo2(existing.servings + 1)}
                : {id: key, name: recipe.name, kind: 'recipe',
                    ingredients: recipe.ingredients.map(item => ({...item})),
                    protein_per_serving: roundTo2(recipe.ingredients.reduce((sum, item) => sum + item.servings * item.protein_per_serving, 0)),
                    servings: 1};
            renderSelectedFoods();
            const after = getSelectedFoodTotal();
            playProteinLog(control, after - before, before < proteinGoal && after >= proteinGoal);
            await autosaveProteinEntry();
            status.textContent = `Logged ${recipe.name}. You can adjust servings below.`;
        } finally {
            control.disabled = false;
        }
    }
    async function render() {
        const list = el('recipe-list');
        list.replaceChildren();
        const saved = await recipes();
        if (!saved.length) list.textContent = 'Save foods you often log together.';
        for (const recipe of saved) {
            const row = document.createElement('div');
            row.className = 'recipe-saved';
            const heading = document.createElement('div');
            heading.className = 'recipe-card-heading';
            const name = button('', () => logRecipe(recipe, name));
            name.className = 'recipe-log-main';
            name.setAttribute('aria-label', `Add ${recipe.name} to food log`);
            const grams = recipe.ingredients.reduce((sum, item) => sum + item.servings * item.protein_per_serving, 0);
            name.textContent = `${recipe.name} · ${formatNumber(roundTo2(grams))}g`;
            row.onclick = event => {
                if (!event.target.closest('button, details, a, input, select')) logRecipe(recipe, name);
            };
            heading.append(name, button('Edit', () => edit(recipe)), button('Delete', async () => {
                if (!confirm(`Delete the saved recipe “${recipe.name}”?`)) return;
                await setData('food_recipes', (await recipes()).filter(item => item.id !== recipe.id));
                if (editing?.id === recipe.id) form.classList.add('hidden');
                await render();
            }));
            const ingredients = document.createElement('details');
            ingredients.className = 'recipe-card-ingredients';
            const summary = document.createElement('summary');
            summary.textContent = `${recipe.ingredients.length} ingredients`;
            const items = document.createElement('ul');
            for (const ingredient of recipe.ingredients) {
                const item = document.createElement('li');
                const label = document.createElement('span');
                label.textContent = ingredient.name;
                const amount = document.createElement('span');
                amount.textContent = `${formatNumber(ingredient.servings)} servings · ${formatNumber(roundTo2(ingredient.servings * ingredient.protein_per_serving))}g`;
                item.append(label, amount);
                items.append(item);
            }
            ingredients.append(summary, items);
            row.append(heading, ingredients);
            list.append(row);
        }
    }
    el('recipe-new').onclick = () => edit();
    el('recipe-add').onclick = () => addIngredient();
    el('recipe-cancel').onclick = () => form.classList.add('hidden');
    form.onsubmit = async event => {
        event.preventDefault();
        const name = el('recipe-name').value.trim();
        const ingredients = [];
        const seen = new Set();
        for (const row of fields.children) {
            const id = row.querySelector('select').value;
            const food = [...catalog, ...(editing?.ingredients ?? [])].find(item => String(item.id) === id);
            const servings = Number(row.querySelector('input').value);
            if (!food || !Number.isFinite(servings) || servings <= 0 || seen.has(id)) {
                status.textContent = 'Choose a different food for each row and enter a positive serving amount.';
                return;
            }
            seen.add(id);
            ingredients.push({id: food.id, name: food.name, protein_per_serving: Number(food.protein_per_serving) || 0, servings});
        }
        if (!name || !ingredients.length) {
            status.textContent = 'Enter a name and add at least one ingredient.';
            return;
        }
        const saved = await recipes();
        const recipe = {id: editing?.id ?? crypto.randomUUID(), name, ingredients};
        await setData('food_recipes', [...saved.filter(item => item.id !== recipe.id), recipe]);
        form.classList.add('hidden');
        status.textContent = `Saved ${name}.`;
        await render();
    };
    await render();
}
