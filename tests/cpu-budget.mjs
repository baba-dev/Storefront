/**
 * CPU budget gate for Cloudflare Workers Free (10 ms CPU per request).
 *
 * 1. Static guards (no server): no slow KDF loops in the Worker, bundle size stays small (startup CPU).
 * 2. Runtime: with `wrangler dev --local` running (see ci.yml), drive each hot endpoint N times and divide the
 *    CPU consumed by the workerd process(es) (/proc utime+stime) by N. Local workerd also spends CPU on the
 *    Miniflare proxy and the in-process D1 simulator, which Cloudflare does not bill to your Worker, so a no-op
 *    request (anonymous 401) is measured first and subtracted. The remaining "net" CPU is a conservative
 *    estimate; the gate fails above CPU_BUDGET_MS (default 8 ms, i.e. 2 ms of headroom under the 10 ms limit).
 *
 * Linux only (reads /proc). Never point at anything but local Wrangler.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { derivePasswordKey } from '../apps/web/src/lib/passwordKdf.ts';

const host = process.env.STOREFRONT_TEST_URL ?? 'http://127.0.0.1:8787';
if (!['http://127.0.0.1:8787', 'http://localhost:8787'].includes(host)) throw Error('Refusing to test a non-local API');
const BUDGET_MS = Number(process.env.CPU_BUDGET_MS ?? 8);
const MAX_BUNDLE_BYTES = Number(process.env.MAX_BUNDLE_BYTES ?? 1_400_000);
const root = new URL('..', import.meta.url).pathname;
const failures = [];

// ---------------------------------------------------------------- static guards
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
}
for (const file of walk(join(root, 'apps/api/src'))) {
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    const m = /iterations\s*[:=]\s*(\d[\d_]*)|iters\s*=\s*(\d[\d_]*)/.exec(line);
    const n = m ? Number((m[1] ?? m[2]).replaceAll('_', '')) : 0;
    if (n >= 50_000 && !line.includes('cpu-budget-allow'))
      failures.push(`${relative(root, file)}:${i + 1} KDF with ${n} iterations in the Worker (Free CPU limit is 10 ms). Stretch in the browser instead, or mark a development-only path with "cpu-budget-allow".`);
  });
}
if (process.env.WORKER_BUNDLE) {
  const size = statSync(process.env.WORKER_BUNDLE).size;
  console.log(`worker bundle: ${(size / 1024).toFixed(0)} KiB (max ${(MAX_BUNDLE_BYTES / 1024).toFixed(0)} KiB)`);
  if (size > MAX_BUNDLE_BYTES) failures.push(`Worker bundle ${size} bytes exceeds ${MAX_BUNDLE_BYTES}; large bundles cost startup CPU on every cold isolate.`);
}

// ---------------------------------------------------------------- runtime measurement
const CLK_TCK = Number(execFileSync('getconf', ['CLK_TCK']).toString().trim());
function workerdCpuMs() {
  let ticks = 0;
  for (const pid of readdirSync('/proc').filter((p) => /^\d+$/.test(p))) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const comm = stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')'));
      if (!comm.includes('workerd')) continue;
      const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      ticks += Number(f[11]) + Number(f[12]); // utime + stime
    } catch { /* process exited */ }
  }
  return ticks * 1000 / CLK_TCK;
}
async function req(method, path, body, session = {}, expected = 200) {
  const headers = { Accept: 'application/json', 'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}` }; // distinct client IPs keep the auth throttle out of the measurement
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (session.cookie) headers.Cookie = session.cookie;
  if (session.csrf) headers['X-CSRF-Token'] = session.csrf;
  const res = await fetch(host + (path.startsWith('/api') ? '' : '/api/v1') + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  assert.equal(res.status, expected, `${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return { res, json: text ? JSON.parse(text) : null };
}
const asSession = ({ res, json }) => ({ cookie: res.headers.get('set-cookie').split(';')[0], csrf: json.data.csrfToken });

const trace = crypto.randomUUID().slice(0, 8);
const email = `cpu-${trace}@storefront.test`;
const passwordKey = await derivePasswordKey(email, 'cpu-budget-passphrase-12345'); // browser-side work, not counted
const results = [];
const BASELINE_NAME = 'baseline: GET /auth/me (anonymous 401)';
let baseline = 0;
async function scenario(name, n, run, { warmup = 3 } = {}) {
  for (let i = 0; i < warmup; i++) await run(-1 - i);
  await new Promise((r) => setTimeout(r, 250));
  const before = workerdCpuMs();
  for (let i = 0; i < n; i++) await run(i);
  await new Promise((r) => setTimeout(r, 250));
  const gross = (workerdCpuMs() - before) / n;
  const per = Math.max(0, gross - baseline);
  results.push({ name, n, gross, per });
  if (name !== BASELINE_NAME && per > BUDGET_MS) failures.push(`${name}: ~${per.toFixed(2)} ms net CPU/request exceeds budget ${BUDGET_MS} ms (Cloudflare Free limit is 10 ms).`);
}

await req('GET', '/api/health');
if (workerdCpuMs() === 0) throw Error('Could not find a workerd process in /proc; is wrangler dev running locally on this machine?');

await scenario(BASELINE_NAME, 200, () => req('GET', '/auth/me', undefined, {}, 401), { warmup: 20 });
baseline = results[0].gross;
await scenario('GET /api/health', 100, () => req('GET', '/api/health'));

let owner;
await scenario('POST /auth/register (key credential)', 20, async (i) => {
  const e = i < 0 ? `warm${-i}-${email}` : i === 0 ? email : `r${i}-${email}`;
  const out = await req('POST', '/auth/register', { email: e, passwordKey, organizationName: 'CPU Fixture ' + trace, storeName: 'Main', currency: 'INR' }, undefined, 201);
  if (e === email) owner = asSession(out);
}, { warmup: 5 });
assert.ok(owner, 'registration did not return a session');
await scenario('POST /auth/login (key credential)', 20, () => req('POST', '/auth/login', { email, passwordKey }), { warmup: 5 });
await scenario('GET /auth/me (authenticated)', 50, () => req('GET', '/auth/me', undefined, owner));
await scenario('GET /products', 50, () => req('GET', '/products', undefined, owner));
await scenario('POST /products (write)', 20, (i) => req('POST', '/products', { name: 'CPU Lamp ' + i, sku: `CPU-${trace}-${i}`, priceMinor: 49900, currency: 'INR' }, owner, 201));

console.log('\nNet CPU per request on local workerd, baseline ' + baseline.toFixed(2) + ' ms subtracted (budget ' + BUDGET_MS + ' ms; Cloudflare Free hard limit 10 ms)');
for (const r of results) console.log(`  ${r.per <= BUDGET_MS ? 'ok  ' : 'FAIL'} ${r.name.padEnd(44)} net ${r.per.toFixed(2).padStart(6)} ms  (gross ${r.gross.toFixed(2)}, n=${r.n})`);
if (failures.length) {
  console.error('\nCPU budget violations:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.log('\nCPU budget OK');
