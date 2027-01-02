(() => {
    'use strict';
    const settingsKey = 'habitrack_push_settings';
    const deviceKey = 'habitrack_push_device';
    const smartTimes = {
        morning: ['Morning briefing', '08:00'], streak: ['Streak protection', '21:00'],
        protein: ['Protein goal', '20:00'], evening: ['Evening summary', '22:00']
    };
    const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
    const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    function read(key) {
        try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
    }
    const settings = () => read(settingsKey) || { habits: [], smart: {}, private: false, quiet: null };
    const device = () => read(deviceKey);
    const find = name => settings().habits.find(item => item.name === name);
    const enabled = name => Boolean(find(name)?.enabled);
    const status = text => { el('notify-status').textContent = text; };
    const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    async function habitId(name) {
        return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name))));
    }

    let currentName, timer, syncing = false, dirty = false, nextRetry = 5000;
    let lastDay, lastZone;
    function save(prefs) {
        localStorage.setItem(settingsKey, JSON.stringify(prefs));
        scheduleSync();
    }
    function remove(name) {
        const prefs = settings();
        prefs.habits = prefs.habits.filter(item => item.name !== name);
        save(prefs);
    }
    function renderStatus() {
        const paired = Boolean(device());
        el('pair-panel').hidden = paired || !supported;
        el('push-connected').hidden = !paired;
        if (!supported) status('Push unavailable. On iPhone, add HabiTrack to the Home Screen and open it there.');
        else if (Notification.permission === 'denied') status('Notifications blocked. Allow them in device settings.');
        else status(paired ? 'Checking connection…' : 'Off on this device');
    }
    function addTime(value) {
        const row = document.createElement('div');
        row.innerHTML = '<input type="time" aria-label="Reminder time" required><button type="button">Remove</button>';
        row.firstChild.value = value;
        row.lastChild.onclick = () => row.remove();
        el('reminder-times').append(row);
    }
    function edit() {
        currentName = habitToDelete;
        el('custom-context-menu').classList.add('hidden');
        const item = find(currentName);
        el('reminder-name').textContent = currentName;
        el('reminder-enabled').checked = item?.enabled ?? false;
        el('reminder-fields').disabled = !el('reminder-enabled').checked;
        el('skip-done').checked = item?.skip ?? true;
        el('repeat-days').replaceChildren();
        const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        for (const day of [1, 2, 3, 4, 5, 6, 0]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = days[day][0];
            button.dataset.day = day;
            button.setAttribute('aria-label', days[day]);
            button.setAttribute('aria-pressed', item?.days.includes(day) ?? true);
            button.onclick = () => button.setAttribute('aria-pressed', button.getAttribute('aria-pressed') !== 'true');
            el('repeat-days').append(button);
        }
        el('reminder-times').replaceChildren();
        (item?.times.length ? item.times : ['08:00']).forEach(addTime);
        el('reminder-hint').textContent = device() ? zone() : 'To receive alerts, connect this device in Settings → Notifications.';
        el('reminder-sheet').showModal();
    }
    function saveHabit(event) {
        event.preventDefault();
        const days = Array.from(document.querySelectorAll('#repeat-days [aria-pressed=true]'), b => Number(b.dataset.day));
        const times = [...new Set(Array.from(document.querySelectorAll('#reminder-times input'), input => input.value).filter(Boolean))].sort();
        const on = el('reminder-enabled').checked;
        if (on && (!times.length || !days.length)) {
            el('reminder-hint').textContent = 'Choose at least one day and time.';
            return;
        }
        const prefs = settings();
        prefs.habits = prefs.habits.filter(h => h.name !== currentName);
        prefs.habits.push({name: currentName, enabled: on, skip: el('skip-done').checked, times, days});
        save(prefs);
        el('reminder-sheet').close();
        updateWeeklyInsights();
        showToast(on ? 'Schedule saved' : 'Reminder off');
    }

    function setupSmart() {
        const prefs = settings();
        for (const [key, [label, time]] of Object.entries(smartTimes)) {
            const row = document.createElement('label');
            row.innerHTML = '<input type="checkbox">' + label + '<input type="time" required>';
            const toggle = row.firstChild, picker = row.lastChild;
            toggle.id = 'smart-' + key;
            picker.id = 'time-' + key;
            picker.setAttribute('aria-label', label + ' time');
            toggle.checked = Boolean(prefs.smart[key]);
            picker.value = prefs.smart[key] || time;
            toggle.onchange = () => { picker.disabled = !toggle.checked; };
            toggle.onchange();
            el('smart-times').append(row);
        }
        el('private-push').checked = prefs.private;
        const quiet = el('quiet-enabled');
        quiet.checked = Boolean(prefs.quiet);
        if (prefs.quiet) [el('quiet-from').value, el('quiet-to').value] = prefs.quiet;
        quiet.onchange = () => {
            el('quiet-hours').hidden = !quiet.checked;
            el('quiet-from').disabled = el('quiet-to').disabled = !quiet.checked;
        };
        quiet.onchange();
        el('push-zone').textContent = 'Local time · ' + zone();
        el('smart-form').onsubmit = event => {
            event.preventDefault();
            const next = settings();
            next.smart = {};
            for (const key of Object.keys(smartTimes)) {
                if (el('smart-' + key).checked) next.smart[key] = el('time-' + key).value;
            }
            next.private = el('private-push').checked;
            next.quiet = quiet.checked ? [el('quiet-from').value, el('quiet-to').value] : null;
            if (next.quiet && next.quiet[0] === next.quiet[1]) return showToast('Choose different start and end times');
            save(next);
            showToast('Notification preferences saved');
        };
    }

    async function snapshot() {
        const prefs = settings();
        const date = getLocalDateString();
        const [{habits, hidden}, history, protein] = await Promise.all([
            getHabitLists(), getData('habit_history'), getData('protein_intake')
        ]);
        const summary = prefs.smart.morning || prefs.smart.evening || prefs.smart.streak;
        const schedules = new Map(prefs.habits.filter(rule => rule.enabled).map(rule => [rule.name, rule]));
        const visible = habits.filter(name => !hidden.includes(name) && (summary || schedules.has(name)));
        const progress = await Promise.all(visible.map(async name => {
            const schedule = schedules.get(name);
            return {
                id: await habitId(name), name: prefs.private ? '' : name.slice(0, 100),
                times: schedule?.times || [], days: schedule?.days || [0,1,2,3,4,5,6],
                skip: schedule?.skip ?? true,
                done: history.some(entry => entry.habit_name === name && entry.date === date && entry.performed),
                streak: prefs.smart.streak ? getHabitStreaks(history, name).streak : 0
            };
        }));
        const grams = protein.find(item => item.date === date)?.protein_grams || 0;
        const remaining = prefs.smart.protein ? Math.max(0, Math.ceil(proteinGoal - grams)) : 0;
        const board = await window.deadlineBoard.snapshot(history, hidden, date, prefs.private);
        return { habits: progress, date, zone: zone(), smart: prefs.smart, quiet: prefs.quiet, private: prefs.private, remaining, board };
    }

    async function api(connection, path, method, body, code) {
        const headers = {};
        if (connection.token) headers.Authorization = 'Bearer ' + connection.token;
        if (code) headers['X-Pairing-Code'] = code;
        if (body) headers['Content-Type'] = 'application/json';
        const payload = JSON.stringify(body);
        const keepalive = method === 'PUT' && new Blob([payload]).size <= 60 * 1024;
        const result = await fetch(connection.url + path, {
            method, headers, keepalive, body: payload, redirect: 'error', signal: AbortSignal.timeout(15000)
        });
        if (!result.ok) {
            const error = new Error('Reminder service error');
            error.status = result.status;
            throw error;
        }
        return result;
    }

    async function upload(connection, subscription, code) {
        const revision = Date.now();
        const preferences = await snapshot();
        await api(connection, '/device', 'PUT', { subscription, preferences, revision }, code);
    }

    function scheduleSync() {
        if (!device()) return;
        dirty = true;
        clearTimeout(timer);
        timer = setTimeout(sync, document.hidden ? 0 : 150);
    }
    async function sync() {
        const connection = device();
        if (syncing || !connection || !supported) return;
        if (!navigator.onLine) return status('Offline · changes pending');
        syncing = true;
        dirty = false;
        try {
            const registration = await navigator.serviceWorker.ready;
            const subscription = await registration.pushManager.getSubscription();
            if (!subscription || Notification.permission !== 'granted') {
                return status('Push permission or subscription expired. Disconnect and pair again.');
            }
            await upload(connection, subscription);
            nextRetry = 5000;
            if (device()) status('Connected · ' + zone());
        } catch (error) {
            if (!device()) return;
            if ([401, 410].includes(error.status)) status('Connection expired. Disconnect and pair again.');
            else {
                status('Sync pending · retrying automatically');
                timer = setTimeout(sync, nextRetry);
                nextRetry = Math.min(nextRetry * 2, 300000);
            }
        } finally {
            syncing = false;
            if (dirty) scheduleSync();
        }
    }
    async function connect() {
        const code = el('push-code').value.trim();
        let url;
        try {
            const worker = new URL(el('push-url').value.trim());
            if (!worker.hostname.endsWith('.workers.dev') || worker.protocol !== 'https:' || !code) throw Error();
            url = worker.origin;
        } catch { return status('Enter your HTTPS workers.dev URL and pairing code.'); }
        const button = el('push-connect');
        button.disabled = true;
        try {
            if (await Notification.requestPermission() !== 'granted') return status('Allow notifications in device settings to connect.');
            status('Pairing…');
            const {key} = await (await api({url}, '/key', 'GET')).json();
            const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
            const registration = await navigator.serviceWorker.ready;
            // A previous pairing attempt may have used a different Worker.
            const existing = await registration.pushManager.getSubscription();
            const prior = new Uint8Array(existing?.options?.applicationServerKey);
            if (prior.length && !bytes.every((byte, i) => prior[i] === byte)) {
                await existing.unsubscribe();
            }
            const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
            const connection = {url, token: hex(crypto.getRandomValues(new Uint8Array(32)))};
            await upload(connection, subscription, code);
            localStorage.setItem(deviceKey, JSON.stringify(connection));
            el('push-code').value = '';
            renderStatus();
            status('Connected · ' + zone());
            scheduleSync();
        } catch (error) {
            status(error.status === 403 ? 'Check the pairing code and app origin.' : 'Pairing failed. Check the Worker URL and push permissions.');
        } finally { button.disabled = false; }
    }

    async function disconnect() {
        const connection = device();
        if (!connection) return true;
        try {
            await api(connection, '/device', 'DELETE');
            const registration = await navigator.serviceWorker?.getRegistration?.();
            const sub = await registration?.pushManager?.getSubscription();
            if (sub) await sub.unsubscribe();
            localStorage.removeItem(deviceKey);
            clearTimeout(timer);
            renderStatus();
            return true;
        } catch {
            status('Disconnect failed. Check your connection and retry.');
            showToast('Reconnect to finish disconnecting reminders');
            return false;
        }
    }

    async function openTarget(target) {
        document.querySelector('[data-tab="today"]').click();
        if (target.startsWith('board:') && window.deadlineBoard) {
            const [, date, hour, minute] = target.split(':');
            return window.deadlineBoard.openGroup(date, hour + ':' + minute);
        }
        selectDashboardDate(getLocalDateString());
        let node = document.querySelector('.day-hero');
        if (target === 'protein') node = document.querySelector('.protein-card');
        else if (target !== 'today') {
            for (const card of document.querySelectorAll('.habit-toggle-card')) {
                if (await habitId(card.dataset.statKey.slice(6)) === target) { node = card; break; }
            }
        }
        node?.scrollIntoView({ block: 'center' });
        node?.focus({preventScroll: true});
    }

    function start() {
        el('reminder-option').onclick = edit;
        el('reminder-close').onclick = () => el('reminder-sheet').close();
        el('reminder-enabled').onchange = event => { el('reminder-fields').disabled = !event.target.checked; };
        el('add-time').onclick = () => addTime('18:00');
        el('reminder-form').onsubmit = saveHabit;
        setupSmart();
        renderStatus();
        el('push-connect').onclick = connect;
        el('push-disconnect').onclick = disconnect;
        el('push-test').onclick = async () => {
            try {
                await api(device(), '/test', 'POST');
                status('Test sent. Check your notifications.');
            } catch { status('Test failed. Check your connection or pair again.'); }
        };
        const target = new URLSearchParams(location.hash.slice(1)).get('reminder');
        if (target) {
            history.replaceState(null, '', location.pathname + location.search);
            openTarget(target);
        }
        navigator.serviceWorker?.addEventListener('message', event => {
            if (event.data?.reminder) openTarget(event.data.reminder);
        });
        window.addEventListener('online', scheduleSync);
        window.addEventListener('storage', event => {
            if (event.key === deviceKey) {
                renderStatus();
                scheduleSync();
            }
            if (event.key === settingsKey) updateWeeklyInsights();
            if (event.key === 'deadline_board' || event.key === 'habit_history') scheduleSync();
        });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') scheduleSync();
            else if (dirty) {
                clearTimeout(timer);
                sync();
            }
        });
        function refreshClock() {
            if (!device() || (lastDay === getLocalDateString() && lastZone === zone())) return;
            lastDay = getLocalDateString();
            lastZone = zone();
            el('push-zone').textContent = 'Local time · ' + lastZone;
            scheduleSync();
        }
        refreshClock();
        setInterval(refreshClock, 60000);
    }
    function changed(key) {
        if (['habits_list','hidden_habits','habit_history','protein_intake','protein_goal','deadline_board'].includes(key)) scheduleSync();
    }
    window.habitReminders = { start, changed, enabled, remove, disconnect };
})();
