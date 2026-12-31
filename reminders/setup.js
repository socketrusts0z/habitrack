import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

function run(args, capture = false) {
    return execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args],
        { encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
}
const config = JSON.parse(readFileSync('wrangler.example.json', 'utf8'));
const db = config.d1_databases[0];
const lookup = () => JSON.parse(run(['d1', 'list', '--json'], true)).find(entry => entry.name === db.database_name);
let existing = lookup();
if (!existing) {
    run(['d1', 'create', db.database_name, '--no-update-config']);
    existing = lookup();
}
if (!existing) throw Error('Database unavailable. Run setup again after D1 finishes provisioning.');
db.database_id = existing.uuid;
writeFileSync('wrangler.jsonc', JSON.stringify(config, null, 2));
run(['d1', 'execute', db.database_name, '--remote', '--file=schema.sql', '--yes']);
const file = '.dev.vars.keys.json';
if (!existsSync(file)) {
    const keys = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign','verify']);
    const pub = await crypto.subtle.exportKey('raw', keys.publicKey);
    const priv = await crypto.subtle.exportKey('jwk', keys.privateKey);
    writeFileSync(file, JSON.stringify({
        PAIRING_CODE: randomBytes(24).toString('base64url'),
        VAPID_PRIVATE: priv.d, VAPID_PUBLIC: Buffer.from(pub).toString('base64url')
    }), { mode: 0o600, flag: 'wx' });
}
run(['deploy', '--secrets-file', file]);
console.log('Enter the workers.dev URL above in HabiTrack Settings → Notifications.');
console.log('Private pairing code:', JSON.parse(readFileSync(file, 'utf8')).PAIRING_CODE);
