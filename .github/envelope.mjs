// Ce petit module est public. Il ne contient ni clé, ni adresse du catalogue.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';

export function keyFor(secret, kind) {
  const key = Buffer.from(secret, 'base64');
  if (key.length !== 32) throw new Error('Clé de synchronisation absente ou incorrecte.');
  return Buffer.from(hkdfSync('sha256', key, '', 'webflix-v1/' + kind, 32));
}

export function seal(value, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const content = gzipSync(JSON.stringify(value));
  return Buffer.concat([iv, cipher.update(content), cipher.final(), cipher.getAuthTag()]);
}

export function open(bytes, key) {
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(-16));
  const content = Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]);
  return JSON.parse(gunzipSync(content));
}

function execute(action, folder) {
  const secret = process.env.WEBFLIX_UPDATE_KEY;
  const dataKey = keyFor(secret, 'updates');
  const previous = open(readFileSync('updates.bin'), dataKey);
  if (action === 'prepare') {
    const files = open(readFileSync('.github/worker.bin'), keyFor(secret, 'worker'));
    for (const [name, content] of Object.entries(files)) {
      if (!/^(tools|data)\/[a-zA-Z0-9_-]+\.(swift|py|json)$/.test(name)) throw new Error('Nom incorrect.');
      const path = join(folder, name);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, content, { mode: 0o600, flag: 'wx' });
    }
    writeFileSync(join(folder, 'state.json'), JSON.stringify(previous), { mode: 0o600, flag: 'wx' });
    if (existsSync('.github/batch.bin')) {
      const batch = open(readFileSync('.github/batch.bin'), keyFor(secret, 'batch'));
      writeFileSync(join(folder, 'data/batch.json'), JSON.stringify(batch), { mode: 0o600, flag: 'wx' });
    }
  } else if (action === 'publish') {
    const next = JSON.parse(readFileSync(join(folder, 'next.json'), 'utf8'));
    if (next.turn !== (previous.turn ?? 0) + 1 || !next.checked || !next.listings || !next.embeds ||
        Object.keys(next.listings).length < Object.keys(previous.listings ?? {}).length ||
        Object.keys(next.embeds).length < Object.keys(previous.embeds ?? {}).length) {
      throw new Error('Mise à jour incomplète.');
    }
    writeFileSync('updates.bin', seal(next, dataKey));
  } else throw new Error('Opération inconnue.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    execute(process.argv[2], process.argv[3]);
  } catch {
    console.error('Synchronisation interrompue. Vérifier la clé et les données de mise à jour.');
    process.exitCode = 1;
  }
}
