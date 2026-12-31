import { buildPushPayload } from '@block65/webcrypto-web-push';
import { due, validate } from './schedule.js';

function validSubscription(sub) {
    try {
        const url = new URL(sub.endpoint);
        const supported = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
        return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
            (supported.includes(url.hostname) || url.hostname.endsWith('.notify.windows.com') ||
             url.hostname.endsWith('.push.apple.com')) &&
            /^B[\w-]{86}$/.test(sub.keys.p256dh) && /^[\w-]{22}$/.test(sub.keys.auth);
    } catch { return false; }
}

async function deviceId(token) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

async function deliver(env, row, message) {
    const sub = JSON.parse(row.subscription);
    const payload = await buildPushPayload({ data: message, options: { ttl: 300 } }, sub, {
        subject: env.VAPID_SUBJECT, privateKey: env.VAPID_PRIVATE, publicKey: env.VAPID_PUBLIC
    });
    // Keep the request on the validated push endpoint. Workers support manual redirects.
    const result = await fetch(sub.endpoint, { ...payload, redirect: 'manual' });
    if ([404, 410].includes(result.status)) {
        await env.DB.prepare('DELETE FROM devices WHERE id=? AND subscription=?')
            .bind(row.id, row.subscription).run();
    }
    return result.status;
}

export async function tick(env, date) {
    const db = env.DB;
    await db.prepare('DELETE FROM deliveries WHERE created < ?').bind(date.getTime() - 172800000).run();
    const { results } = await db.prepare('SELECT * FROM devices').all();
    for (const row of results) {
        const messages = due(JSON.parse(row.preferences), date);
        for (const message of messages) {
            // Claim a local wall-clock slot once, including during a DST fallback.
            const claim = await db.prepare(`INSERT OR IGNORE INTO deliveries(device,slot,created)
                SELECT id,?,? FROM devices WHERE id=? AND revision=?`)
                .bind(message.tag, date.getTime(), row.id, row.revision).run();
            if (!claim.meta.changes) continue;
            try {
                const status = await deliver(env, row, message);
                if (status >= 300) console.warn('Push rejected', status);
            } catch { console.warn('Push delivery failed'); }
        }
    }
}

async function handle(request, env) {
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && path === '/key') return { key: env.VAPID_PUBLIC };
    const token = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!token) return 401;
    const id = await deviceId(token);
    const db = env.DB;
    if (path === '/device' && request.method === 'DELETE') {
        await db.prepare('DELETE FROM devices WHERE id=?').bind(id).run();
        return 200;
    }
    if (path === '/test' && request.method === 'POST') {
        const row = await db.prepare('SELECT * FROM devices WHERE id=?').bind(id).first();
        if (!row) return 401;
        const status = await deliver(env, row, {
            title: 'HabiTrack', body: 'Your reminders are connected.', target: 'today', tag: 'test'
        });
        if (status === 404 || status === 410) return 410;
        return status < 300 ? 200 : 502;
    }
    if (request.method !== 'PUT' || path !== '/device') return 404;
    const pairing = request.headers.get('X-Pairing-Code');
    if (pairing && (!env.PAIRING_CODE || pairing !== env.PAIRING_CODE)) return 403;
    const raw = await request.text();
    if (raw.length > 100000) return 413;
    let data;
    try { data = JSON.parse(raw); } catch { return 400; }
    const { preferences, subscription, revision } = data || {};
    if (!validate(preferences) || !Number.isSafeInteger(revision) || !validSubscription(subscription)) return 400;
    const sub = JSON.stringify({ endpoint: subscription.endpoint,
        keys: { auth: subscription.keys.auth, p256dh: subscription.keys.p256dh } });
    const prefs = JSON.stringify(preferences);
    if (pairing) {
        await db.prepare('INSERT OR REPLACE INTO devices(id,subscription,preferences,revision) VALUES(?,?,?,?)')
            .bind(id, sub, prefs, revision).run();
    } else {
        const result = await db.prepare('UPDATE devices SET subscription=?, preferences=?, revision=? WHERE id=? AND revision<=?')
            .bind(sub, prefs, revision, id, revision).run();
        if (!result.meta.changes) {
            return await db.prepare('SELECT id FROM devices WHERE id=?').bind(id).first() ? 409 : 401;
        }
    }
    return 200;
}

export default {
    async fetch(request, env) {
        if (request.headers.get('Origin') !== env.APP_ORIGIN) return new Response(null, {status: 403});
        const headers = {
            'Access-Control-Allow-Origin': env.APP_ORIGIN,
            'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Pairing-Code',
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
            'Cache-Control': 'no-store'
        };
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
        try {
            const result = await handle(request, env);
            return typeof result === 'number' ? new Response(null, {status: result, headers}) :
                Response.json(result, {headers});
        } catch { return new Response(null, {status: 500, headers}); }
    },
    scheduled(event, env, ctx) {
        ctx.waitUntil(tick(env, new Date(event.scheduledTime)));
    }
};
