/**
 * Runtime smoke tests for the reporting and management endpoints.
 * Runs against Wrangler dev and LOCAL D1 only, with generated merchants and fake cash.
 */
import assert from 'node:assert/strict';

const host = process.env.STOREFRONT_TEST_URL ?? 'http://127.0.0.1:8787';
if (!['http://127.0.0.1:8787', 'http://localhost:8787'].includes(host)) throw Error('Refusing to test a non-local API');
const trace = crypto.randomUUID().slice(0, 8);

async function req(method, path, body, session = {}, expected = 200, idempotencyKey) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (session.cookie) headers.Cookie = session.cookie;
  if (session.csrf) headers['X-CSRF-Token'] = session.csrf;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch(host + '/api/v1' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await res.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw Error(method + ' ' + path + ' returned non-JSON ' + res.status + ': ' + raw.slice(0, 300)); }
  if (expected != null) assert.equal(res.status, expected, method + ' ' + path + ': ' + JSON.stringify(data));
  return { data, headers: res.headers };
}
const login = (r) => {
  assert.ok(r.data.data?.csrfToken, 'csrfToken expected');
  return { cookie: r.headers.get('set-cookie').split(';')[0], csrf: r.data.data.csrfToken, ...r.data.data };
};
const register = async (name) => login(await req('POST', '/auth/register', {
  email: name + '-' + trace + '@storefront.test', password: 'passphrase-for-tests-12345',
  organizationName: 'Reports ' + name + ' ' + trace, storeName: 'Main', currency: 'INR',
}, undefined, 201));

const owner = await register('owner');
owner.userId = (await req('GET', '/auth/me', undefined, owner)).data.data.id;
const other = await register('other');

// A category, two products with stock, one sold at 18% tax-exclusive and one left unsold.
const cat = await req('POST', '/categories', { name: 'Toys' }, owner, 201);
const categoryId = cat.data.data.id;
const mk = async (name, sku, priceMinor, costMinor, stock) => {
  const r = await req('POST', '/products', { name, sku: sku + trace, priceMinor, costMinor, currency: 'INR', categoryId }, owner, 201);
  const variantId = r.data.data.variantId;
  if (stock) await req('POST', '/inventory/adjustments', { storeId: owner.storeId, variantId, delta: stock, reason: 'Opening inventory' }, owner, 201);
  return variantId;
};
const robot = await mk('Robot', 'ROBOT-', 50000, 30000, 10);
const puzzle = await mk('Puzzle', 'PUZZLE-', 20000, 12000, 4);
await req('POST', '/inventory/adjustments', { storeId: owner.storeId, variantId: puzzle, delta: -4, reason: 'damaged' }, owner, 201);

const shift = (await req('POST', '/register-sessions/open', { registerId: owner.registerId, openingCashMinor: 10000 }, owner, 201)).data.data;
const sell = async (variantId, quantity, amount, method = 'cash') => {
  const key = crypto.randomUUID();
  return (await req('POST', '/checkout', {
    registerSessionId: shift.id, idempotencyKey: key, lines: [{ variantId, quantity }],
    tender: method === 'cash' ? { method, amountMinor: amount } : { method, amountMinor: amount, attestedByCashier: true, reference: 'T' + trace },
  }, owner, 201, key)).data.data;
};
const first = await sell(robot, 2, 100000);
await sell(robot, 1, 50000, 'external_card');

// ---- summary still works through the moved handler ----
const summary = (await req('GET', '/reports/summary?storeId=' + owner.storeId, undefined, owner)).data.data;
assert.equal(summary.orderCount, 2);
assert.equal(summary.grossSalesMinor, 150000);
assert.ok(Array.isArray(summary.byDay) && summary.byDay[0].orderCount === 2, 'byDay carries orderCount');
await req('GET', '/reports/summary?storeId=' + owner.storeId, undefined, other, 404);

// ---- categories ----
const cats = (await req('GET', '/reports/categories?storeId=' + owner.storeId, undefined, owner)).data.data;
assert.equal(cats.length, 1);
assert.equal(cats[0].categoryName, 'Toys');
assert.equal(cats[0].units, 3);
assert.equal(cats[0].grossSalesMinor, 150000);
assert.equal(cats[0].shareBps, 10000);
assert.equal(cats[0].cogsMinor, 90000);

// ---- taxes ----
const taxes = (await req('GET', '/reports/taxes?storeId=' + owner.storeId, undefined, owner)).data.data;
assert.ok(Array.isArray(taxes.rows));
assert.equal(typeof taxes.totalNetTaxMinor, 'number');

// ---- customers: walk-in only so far ----
const custs = (await req('GET', '/reports/customers?storeId=' + owner.storeId, undefined, owner)).data.data;
assert.equal(custs.walkIn.orderCount, 2);
assert.equal(custs.rows.length, 0);

// ---- stock health: puzzle is out, robot has 7 left and is selling ----
const health = (await req('GET', '/reports/stock-health?storeId=' + owner.storeId + '&days=30', undefined, owner)).data.data;
assert.equal(health.out.items, 1, 'puzzle is out of stock');
assert.equal(health.healthy.items, 1, 'robot is healthy');
const puzzleRow = health.rows.find((r) => r.variantId === puzzle);
assert.equal(puzzleRow.status, 'out');
assert.equal(puzzleRow.daysOfCover, null);
await req('GET', '/reports/stock-health?storeId=' + owner.storeId, undefined, other, 404);

// ---- registers: open now, closed later ----
let regs = (await req('GET', '/reports/registers?storeId=' + owner.storeId, undefined, owner)).data.data;
assert.equal(regs.openCount, 1);
await req('POST', '/register-sessions/' + shift.id + '/close', { closingCashMinor: 159000, notes: 'Short by 1000' }, owner, 200);
regs = (await req('GET', '/reports/registers?storeId=' + owner.storeId, undefined, owner)).data.data;
assert.equal(regs.sessionCount, 1);
assert.equal(regs.openCount, 0);
assert.equal(typeof regs.sessions[0].varianceMinor, 'number');

// ---- orders: server-side filters ----
const byCard = (await req('GET', '/orders?storeId=' + owner.storeId + '&method=external_card', undefined, owner)).data.data;
assert.equal(byCard.length, 1);
const big = (await req('GET', '/orders?storeId=' + owner.storeId + '&minMinor=80000', undefined, owner)).data.data;
assert.equal(big.length, 1);
assert.equal(big[0].id, first.id);
const mine = (await req('GET', '/orders?storeId=' + owner.storeId + '&cashierId=' + owner.userId, undefined, owner)).data.data;
assert.equal(mine.length, 2);
const nobody = (await req('GET', '/orders?storeId=' + owner.storeId + '&cashierId=' + crypto.randomUUID(), undefined, owner)).data.data;
assert.equal(nobody.length, 0);
await req('GET', '/orders?minMinor=10&maxMinor=5', undefined, owner, 422);

// ---- saved views: per user, upsert by name, capped ----
const view = await req('POST', '/saved-views', { scope: 'orders', name: 'Card sales', filters: { method: 'external_card', q: '' } }, owner, 201);
assert.ok(view.data.data.id);
await req('POST', '/saved-views', { scope: 'orders', name: 'Card sales', filters: { method: 'cash' } }, owner, 201);
let views = (await req('GET', '/saved-views?scope=orders', undefined, owner)).data.data;
assert.equal(views.length, 1);
assert.equal(views[0].filters.method, 'cash');
assert.equal((await req('GET', '/saved-views?scope=orders', undefined, other)).data.data.length, 0, 'views are private');
await req('GET', '/saved-views?scope=bogus', undefined, owner, 422);
await req('DELETE', '/saved-views/' + views[0].id, undefined, other, 200);
assert.equal((await req('GET', '/saved-views?scope=orders', undefined, owner)).data.data.length, 1, 'another user cannot delete it');
await req('DELETE', '/saved-views/' + views[0].id, undefined, owner, 200);
assert.equal((await req('GET', '/saved-views?scope=orders', undefined, owner)).data.data.length, 0);

// ---- report schedules: owner only, validated, tenant scoped ----
const sched = await req('POST', '/report-schedules', { recipientEmail: 'owner-' + trace + '@storefront.test', frequency: 'weekly', weekday: 1, sendHour: 7 }, owner, 201);
assert.equal(sched.data.data.frequency, 'weekly');
await req('POST', '/report-schedules', { recipientEmail: 'not-an-email', frequency: 'daily' }, owner, 422);
await req('POST', '/report-schedules', { recipientEmail: 'a@b.test', frequency: 'weekly' }, owner, 422);
assert.equal((await req('GET', '/report-schedules', undefined, other)).data.data.length, 0);
await req('PATCH', '/report-schedules/' + sched.data.data.id, { enabled: false }, other, 404);
const off = await req('PATCH', '/report-schedules/' + sched.data.data.id, { enabled: false }, owner, 200);
assert.equal(off.data.data.enabled, false);
await req('DELETE', '/report-schedules/' + sched.data.data.id, undefined, owner, 200);
assert.equal((await req('GET', '/report-schedules', undefined, owner)).data.data.length, 0);

// ---- emailed digest: only when the Worker was started with --test-scheduled and a (dummy) mail provider ----
// The send itself cannot succeed offline, but a failure must be a mail failure: it proves the digest was built from real data first.
if (process.env.STOREFRONT_TEST_SCHEDULED === '1') {
  const daily = await req('POST', '/report-schedules', { recipientEmail: 'digest-' + trace + '@storefront.test', frequency: 'daily', sendHour: 0 }, owner, 201);
  const fired = await fetch(host + '/cdn-cgi/handler/scheduled?cron=*/15+*+*+*+*');
  assert.equal(fired.status, 200, 'scheduled handler should run');
  const row = (await req('GET', '/report-schedules', undefined, owner)).data.data.find((x) => x.id === daily.data.data.id);
  assert.ok(row.lastRunAt, 'the schedule should have been picked up');
  assert.ok(row.lastStatus === 'sent' || /MAIL|EMAIL|SEND|fetch|provider/i.test(row.lastStatus ?? ''), 'unexpected digest status: ' + row.lastStatus);
  assert.ok(!/SQLITE|D1_ERROR/i.test(row.lastStatus ?? ''), 'digest query failed: ' + row.lastStatus);
  console.log('Digest run status:', row.lastStatus);
  await req('DELETE', '/report-schedules/' + daily.data.data.id, undefined, owner, 200);
}

console.log('Reporting smoke tests passed.');
