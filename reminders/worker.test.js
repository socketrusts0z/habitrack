import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { randomBytes, generateKeyPairSync } from 'node:crypto';
import { due, pendingMessages, validate } from './schedule.js';
import worker, { tick } from './worker.js';

const monday = new Date('2026-01-05T02:30:00Z');
function preferences() {
    return {
        zone: 'Asia/Kolkata', date: '2026-01-05', private: false, remaining: 32,
        smart: {}, quiet: ['22:30', '06:30'],
        habits: [{ name: 'Swim', id: 'a'.repeat(64), times: ['08:00', '19:00'], days: [1, 3],
            skip: true, done: false, streak: 7 }]
    };
}

test('local time, multiple slots, weekdays, completion, midnight and daytime quiet periods', () => {
    const prefs = preferences();
    assert.ok(validate(prefs));
    assert.equal(due(prefs, monday)[0].title, 'Swim');
    assert.equal(due(prefs, new Date('2026-01-05T13:30Z')).length, 1);
    assert.equal(due(prefs, new Date('2026-01-06T02:30Z')).length, 0);
    prefs.habits[0].done = true;
    assert.equal(due(prefs, monday).length, 0);
    assert.equal(due(prefs, new Date('2026-01-07T02:30Z')).length, 1);
    prefs.habits[0].skip = false;
    assert.equal(due(prefs, monday).length, 1);
    prefs.quiet = ['22:00', '08:01'];
    assert.equal(due(prefs, monday).length, 0);
    prefs.quiet = ['08:00', '09:00'];
    assert.equal(due(prefs, monday).length, 0);
    prefs.zone = 'Invalid/Zone';
    assert.equal(validate(prefs), false);
});

test('smart reminders suppress completed goals and hide private details', () => {
    const prefs = preferences();
    prefs.smart = {morning:'08:00', evening:'08:00', streak:'08:00', protein:'08:00'};
    assert.equal(due(prefs, monday).length, 5);
    prefs.private = true;
    for (const message of due(prefs, monday)) {
        assert.equal(message.title, 'HabiTrack');
        assert.doesNotMatch(message.body, /Swim|32/);
    }
    prefs.habits[0].done = true;
    prefs.remaining = 0;
    assert.deepEqual(due(prefs, monday), []);
});

function keys() {
    const {privateKey} = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
    const {x,y,d} = privateKey.export({format:'jwk'});
    const point = Buffer.concat([Buffer.from([4]), Buffer.from(x,'base64url'), Buffer.from(y,'base64url')]);
    return {publicKey: point.toString('base64url'), privateKey:d};
}

test('device authorization, real push encryption, duplicate claims and expired subscriptions', async t => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    const vapid = keys();
    const env = {
        APP_ORIGIN: 'https://example.org', PAIRING_CODE: 'pair',
        VAPID_PRIVATE: vapid.privateKey, VAPID_PUBLIC: vapid.publicKey, VAPID_SUBJECT: 'https://example.org',
        DB: { prepare(sql) {
            const stmt = db.prepare(sql);
            return {
                all: () => ({results:stmt.all()}),
                bind: (...args) => ({run: () => ({meta:stmt.run(...args)}), first: () => stmt.get(...args)})
            };
        }}
    };
    const data = {
        subscription: {endpoint:'https://web.push.apple.com/test',
            keys:{p256dh:keys().publicKey, auth:randomBytes(16).toString('base64url')}},
        preferences: preferences(), revision: 10
    };
    const token = randomBytes(32).toString('hex');
    async function request(method, code, auth = token) {
        const headers = {Origin:env.APP_ORIGIN, Authorization:'Bearer ' + auth};
        if (code) headers['X-Pairing-Code'] = code;
        const path = method === 'POST' ? '/test' : '/device';
        return (await worker.fetch(new Request('https://example.net' + path,
            {method, headers, body:JSON.stringify(data)}), env)).status;
    }
    assert.equal(await request('PUT'), 401);
    assert.equal(await request('PUT', 'wrong'), 403);
    assert.equal(await request('PUT', 'pair'), 200);
    assert.equal(await request('PUT', null, 'b'.repeat(64)), 401);
    data.revision--;
    assert.equal(await request('PUT'), 409);
    let response = 201;
    const calls = [];
    const responses = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        calls.push({url, options});
        return new Response(null, responses.shift() || {status:response});
    });
    await tick(env, monday);
    await tick(env, monday);
    await tick(env, new Date(+monday + 60000));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.redirect, 'manual');
    const headers = new Headers(calls[0].options.headers);
    assert.match(headers.get('authorization'), /^vapid /);
    assert.equal(headers.get('content-encoding'), 'aes128gcm');
    const recorded = slot => db.prepare('SELECT attempt,outcome,http_status FROM delivery_results WHERE slot=?').get(slot);
    assert.deepEqual({...recorded('2026-01-05-08:00-' + data.preferences.habits[0].id)},
        {attempt:1,outcome:'accepted',http_status:201});

    // Transient upstream failure is retried, then tracked as accepted.
    responses.push({status:503}, {status:201});
    const beforeRetry = calls.length;
    const evening = new Date('2026-01-05T13:30Z');
    await tick(env, evening);
    await tick(env, evening);
    assert.equal(calls.length, beforeRetry + 2);
    assert.deepEqual({...recorded('2026-01-05-19:00-' + data.preferences.habits[0].id)},
        {attempt:2,outcome:'accepted',http_status:201});

    // Honor a Retry-After longer than the inline retry window.
    responses.push({status:429,headers:{'Retry-After':'60'}});
    const beforeRateLimit = calls.length;
    await tick(env, new Date('2026-01-07T02:30Z'));
    assert.equal(calls.length, beforeRateLimit + 1);
    assert.deepEqual({...recorded('2026-01-07-08:00-' + data.preferences.habits[0].id)},
        {attempt:1,outcome:'rejected',http_status:429});
    assert.equal(await request('POST'), 200);
    response = 302;
    const beforeRedirect = calls.length;
    assert.equal(await request('POST'), 502);
    assert.equal(calls.length, beforeRedirect + 1);
    response = 410;
    assert.equal(await request('POST'), 410);
    assert.equal(await request('POST'), 401);
    assert.equal(await request('PUT', 'pair'), 200);
    assert.equal(await request('DELETE'), 200);
    assert.equal(await request('POST'), 401);
});

test('sends one combined deadline alert for its local minute and honors privacy and quiet hours', () => {
    const prefs = preferences();
    prefs.habits = [];
    prefs.board = [{date:'2026-01-05',forDate:'2026-01-05',time:'08:00',deadline:'08:30',count:4,names:['Walk','Read','Call']}];
    assert.ok(validate(prefs));
    const [message] = due(prefs, monday);
    assert.equal(message.title, '8:30 a.m. deadline');
    assert.match(message.body, /Walk, Read, Call and 1 more/);
    assert.equal(message.target, 'board:2026-01-05:08:30');
    prefs.private = true;
    assert.equal(due(prefs, monday)[0].title, 'HabiTrack');
    assert.doesNotMatch(due(prefs, monday)[0].body, /Walk|Read|Call/);
    prefs.quiet = ['07:30','09:00'];
    assert.deepEqual(due(prefs, monday), []);
    prefs.board[0].time = '99:10';
    assert.equal(validate(prefs), false);
});

test('late deadline sync keeps the original claim, respects quiet hours and expires after the deadline', () => {
    const p = preferences();
    p.habits = [];
    const group = {date:p.date, forDate:p.date, time:'08:00', deadline:'08:30', count:1, names:['Read']};
    p.board = [group];
    const after = minutes => pendingMessages(p, new Date(+monday + minutes * 60000));
    const original = after(0)[0].tag;
    assert.equal(after(15)[0].tag, original);
    assert.equal(after(30)[0].tag, original);
    assert.deepEqual(after(31), []);
    p.quiet = ['07:45','08:10'];
    assert.deepEqual(after(15), []);
    p.quiet = ['08:10','08:20'];
    assert.deepEqual(after(15), []);
    p.quiet = null;
    group.time = '08:25';
    assert.deepEqual(after(20), []);
    assert.notEqual(after(25)[0].tag, original);
});

test('a missed habit or smart reminder tick can catch up for two minutes', () => {
    const p = preferences();
    p.smart.morning = '08:00';
    assert.deepEqual(pendingMessages(p, new Date(+monday + 120000)), due(p, monday));
    assert.deepEqual(pendingMessages(p, new Date(+monday + 180000)), []);
    p.habits[0].done = true;
    assert.deepEqual(pendingMessages(p, new Date(+monday + 60000)), []);
});
