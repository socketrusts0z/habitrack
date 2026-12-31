const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../docs/sw.js'), 'utf8');
const home = 'https://example.com/habitrack/';

test('the installed PWA bypasses the HTTP cache for updates and can still reopen offline', async () => {
    const handlers = {};
    let installRequests;
    let lastCachedPage;
    let offline = false;
    const freshPage = new Response('current dashboard');
    const cache = {
        addAll(requests) { installRequests = requests; },
        put(url, response) {
            assert.equal(url.href, home + 'index.html');
            lastCachedPage = response;
        },
        match(url) {
            assert.equal(url.href, home + 'index.html');
            return lastCachedPage;
        }
    };
    vm.runInNewContext(source, {
        Request,
        URL,
        Response,
        caches: { open: async () => cache },
        self: {
            registration: { scope: home },
            location: new URL(home),
            addEventListener(type, handler) { handlers[type] = handler; },
            skipWaiting() {}
        },
        async fetch(request, options) {
            assert.equal(request.url, home);
            assert.equal(options.cache, 'reload');
            if (offline) throw new TypeError('Offline');
            return freshPage;
        }
    });

    let install;
    handlers.install({ waitUntil(promise) { install = promise; } });
    await install;
    assert.ok(installRequests.every(request => request.cache === 'reload'));
    assert.ok(installRequests.some(request => request.url === home + 'index.html'));
    assert.ok(installRequests.some(request => request.url.startsWith(home + 'mood.js?v=')));

    const openDashboard = () => {
        let response;
        handlers.fetch({
            request: { url: home, method: 'GET', mode: 'navigate' },
            respondWith(promise) { response = promise; }
        });
        return response;
    };
    assert.equal(await openDashboard(), freshPage);
    offline = true;
    assert.equal(await (await openDashboard()).text(), 'current dashboard');
});

test('push notifications focus an existing dashboard or deep link from a closed app', async () => {
    const handlers = {};
    const opened = [], sent = [];
    let windows = [], notification;
    const self = {
        addEventListener(name, handler) { handlers[name] = handler; },
        registration: {
            scope: home,
            showNotification(title, options) { notification = {title, ...options, close() {}}; }
        },
        clients: {
            async matchAll() { return windows; },
            async openWindow(url) { opened.push(url); }
        }
    };
    vm.runInNewContext(source, {self, URL});
    let pending;
    const waitUntil = promise => { pending = promise; };
    handlers.push({waitUntil, data:{json:() => ({title:'Check in', body:'Today', tag:'run', target:'protein'})}});
    await pending;
    assert.equal(notification.title, 'Check in');
    handlers.notificationclick({notification, waitUntil});
    await pending;
    assert.deepEqual(opened, [home + '#reminder=protein']);
    windows = [{url:home + 'index.html', async focus() {}, postMessage(data) { sent.push(data.reminder); }}];
    handlers.notificationclick({notification, waitUntil});
    await pending;
    assert.deepEqual(sent, ['protein']);
    assert.equal(opened.length, 1);
});
