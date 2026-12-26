// Sets the password of the cloud account without the old one: the first time, or when it is forgotten.
// Being signed in to Cloudflare (`npx wrangler login`) is the proof that you own it. All devices, and Claude, have to sign in again.
//   npm run password          the live database
//   npm run password:local    the database of `npm run dev:worker`
import { spawnSync } from 'node:child_process';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// Keep these three as in src/utils/password.ts
const MIN_LENGTH = 10;
const ITERATIONS = 10_000;
const normalize = (password) => password.normalize('NFC').trim();

/** Reads one line without showing it: a star per letter. */
function askHidden(question) {
  const { stdin, stdout } = process;
  return new Promise((resolve) => {
    let text = '';
    const onData = (chunk) => {
      for (const letter of chunk) {
        if (letter === '\u0003') process.exit(1); // Ctrl+C
        if (letter === '\r' || letter === '\n') {
          stdin.off('data', onData).setRawMode(false).pause();
          stdout.write('\n');
          resolve(text);
          return;
        }
        if (letter === '\b' || letter === '\u007f') {
          if (text) stdout.write('\b \b');
          text = [...text].slice(0, -1).join('');
        } else if (letter >= ' ') {
          text += letter;
          stdout.write('*');
        }
      }
    };
    stdout.write(question);
    stdin.setRawMode(true).setEncoding('utf8').on('data', onData).resume();
  });
}

let first;
let second;
if (process.stdin.isTTY) {
  for (;;) {
    first = normalize(await askHidden(`Yeni şifre (en az ${MIN_LENGTH} karakter): `));
    if (first.length < MIN_LENGTH) {
      console.log('Çok kısa, tekrar deneyin.');
      continue;
    }
    second = normalize(await askHidden('Yeni şifre, tekrar: '));
    if (first === second) break;
    console.log('İki şifre aynı değil, tekrar deneyin.');
  }
} else {
  // Piped: one line
  for await (const line of createInterface({ input: process.stdin })) {
    first = normalize(line);
    break;
  }
  if (!first || first.length < MIN_LENGTH) {
    console.error(`Şifre en az ${MIN_LENGTH} karakter olmalı.`);
    process.exit(1);
  }
}

const salt = randomBytes(16).toString('hex');
const hash = pbkdf2Sync(first, salt, ITERATIONS, 32, 'sha256').toString('hex');
console.log('Kaydediliyor...');
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const sql = `INSERT INTO owner_password (id, salt, hash, iterations) VALUES (1, '${salt}', '${hash}', ${ITERATIONS})
  ON CONFLICT (id) DO UPDATE SET salt = excluded.salt, hash = excluded.hash, iterations = excluded.iterations;
  DELETE FROM sessions; DELETE FROM login_attempts;
  DELETE FROM connector_grants; DELETE FROM connector_codes;`.replace(/\s+/g, ' ');
const result = spawnSync(
  process.execPath,
  [wrangler, 'd1', 'execute', 'monexa-db', ...process.argv.slice(2), '--command', sql],
  { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
);
if (result.status !== 0) {
  console.error(result.stdout, result.stderr);
  console.error('Şifre kaydedilemedi.');
  process.exit(1);
}
console.log('Tamam. Monexa\'yı açıp bu şifreyle giriş yapın. Claude bağlantısı da kesildi; isterseniz yeniden bağlayın.');
