/**
 * 本文件验证统计跨日、归档积压与 Blob 读取失败的回归场景。
 * 用法：node --test scripts/analytics-regression.test.mjs；仅使用内存存储。
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(new URL('../edge-functions/_eo/_shared.js', import.meta.url), 'utf8');
const analytics = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
// 从平台规定的 cloud-functions 目录加载真实入口，目录错误会直接导致测试失败。
const cloudSource = await readFile(new URL('../cloud-functions/stats-archive/index.js', import.meta.url), 'utf8');
const cloud = await import(`data:text/javascript;base64,${Buffer.from(cloudSource.replace(
  "import { getStore } from '@edgeone/pages-blob';", 'const getStore = () => globalThis.testBlobStore;'
)).toString('base64')}`);

/** 创建可分页的内存 KV 与归档后端，验证真实源码的数据流。 */
function createFixture() {
  const values = new Map();
  const days = {};
  const kv = {
    get: async (key) => values.get(key) ?? null,
    put: async (key, value) => { values.set(key, value); },
    delete: async (key) => { values.delete(key); },
    async list({ prefix = '', cursor } = {}) {
      const keys = [...values.keys()].filter((key) => key.startsWith(prefix)).sort();
      const start = cursor ? keys.indexOf(cursor) + 1 : 0;
      const page = keys.slice(start, start + 2);
      return { keys: page.map((key) => ({ key })), complete: start + 2 >= keys.length };
    },
  };
  const backend = {
    kind: 'memory',
    async putDaily(date, daily) { days[date] = daily; return { ok: true }; },
    async getDailyMap(dates) {
      return { days: Object.fromEntries(dates.filter((date) => days[date]).map((date) => [date, days[date]])), errors: {} };
    },
  };
  return { values, days, kv, backend, context: { env: { STATS_KV: kv } } };
}

/** 使用按月稳定的真实访客哈希生成一次访问。 */
async function record(fixture, day, visitor = 'visitor-a') {
  const month = day.slice(0, 7).replace('-', '');
  const identity = await analytics.hashVisitor('test', month, visitor);
  await analytics.recordPageView(fixture.kv, {
    day, month, identity, path: '/blog/a', type: 'post', slug: 'a',
    refHost: 'google.com', country: 'CN', device: 'desktop',
    regionCode: 'CN-GD', regionName: '广东', cityName: '深圳',
  });
}

test('北京时间跨日后归档排行保留，今日清零，月 UV 实时去重', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-04T15:59:59Z') });
  const fixture = createFixture();
  await record(fixture, '2026-12-04');
  const before = await analytics.buildDashboard(fixture.context, 30, { backend: fixture.backend });
  assert.equal(before.today.pv, 1);
  assert.equal(before.monthly.uv, 1, '不依赖归档即可计入本月');
  t.mock.timers.tick(1000);
  await analytics.archivePending(fixture.context, { backend: fixture.backend });
  const after = await analytics.buildDashboard(fixture.context, 30, { backend: fixture.backend });
  assert.equal(after.today.date, '2026-12-05');
  assert.equal(after.today.pv, 0);
  assert.equal(after.topPages[0].count, 1, '归档与仍保留的 KV 不得重复计数');
  assert.equal(after.sources[0].count, 1);
  assert.equal(after.devices[0].count, 1);
  assert.equal(after.cnProvinces[0].cities[0].count, 1);
  assert.equal(after.site.uv, 1);
  await record(fixture, '2026-12-05');
  await record(fixture, '2026-12-05', 'visitor-b');
  const current = await analytics.buildDashboard(fixture.context, 30, { backend: fixture.backend });
  assert.equal(current.monthly.uv, 2, '跨日同访客只计一次');
  assert.equal(current.topPages[0].count, 3);
  assert.equal(current.today.pv, 2);
});

test('首次启用与长期故障后的旧分片分批补齐，写入失败不清理', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T04:00:00Z') });
  const fixture = createFixture();
  for (const day of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-09']) await record(fixture, day);
  const failedBackend = { ...fixture.backend, putDaily: async () => ({ ok: false, error: 'write_failed' }) };
  const failed = await analytics.archivePending(fixture.context, { backend: failedBackend });
  assert.equal(failed.ok, false);
  assert.equal(await fixture.kv.get('meta_archive_date'), null);
  assert.ok([...fixture.values.keys()].some((key) => key.startsWith('d_20261201_')));
  const first = await analytics.archivePending(fixture.context, { backend: fixture.backend });
  assert.deepEqual(first.archived.map((entry) => entry.date), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.equal(first.remaining, 1);
  assert.ok(![...fixture.values.keys()].some((key) => key.startsWith('d_20261201_')));
  await analytics.archivePending(fixture.context, { backend: fixture.backend });
  assert.ok(fixture.days['2026-12-09']);
  assert.equal(Object.keys(fixture.days).length, 4);
  const marker = await fixture.kv.get('meta_archive_date');
  await analytics.archivePending(fixture.context, { date: '2026-12-02', backend: fixture.backend });
  assert.equal(await fixture.kv.get('meta_archive_date'), marker, '补归档不可倒退全局水位');
});

test('桥接失败时保留超过三天的 KV 明细，并暴露不完整状态', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T04:00:00Z') });
  const fixture = createFixture();
  await record(fixture, '2026-12-01');
  const backend = { ...fixture.backend, getDailyMap: async () => null };
  const report = await analytics.buildDashboard(fixture.context, 30, { backend });
  assert.equal(report.topPages[0].count, 1);
  assert.equal(report.historyStatus.complete, false);
  assert.ok(!report.historyStatus.unavailableDates.includes('2026-12-01'));
});

test('Blob 历史返回全部聚合字段，并区分缺失与读取失败', async () => {
  const daily = { pv: 3, uv: 2, paths: { '/blog/a': 3 }, refs: { direct: 3 }, devices: { desktop: 3 },
    countries: { CN: 3 }, provinces: { 'CN-GD': 3 }, cities: { 'CN-GD|深圳': 3 }, regionNames: { 'CN-GD': '广东' } };
  globalThis.testBlobStore = {
    async get(key) {
      if (key.includes('2026-12-01')) return { ...daily, privateField: '不得返回' };
      if (key.includes('2026-12-02')) throw new Error('模拟读取失败');
      return null;
    },
  };
  try {
    const response = await cloud.onRequest({
      request: new Request('https://example.com/stats-archive?from=2026-12-01&to=2026-12-03', { headers: { 'x-stats-token': 'test' } }),
      env: { STATS_ARCHIVE_TOKEN: 'test' },
    });
    const result = await response.json();
    assert.deepEqual(result.days['2026-12-01'], daily);
    assert.equal(result.errors['2026-12-02'], 'blob_read_failed');
    assert.equal(result.errors['2026-12-03'], undefined);
    assert.equal(result.days['2026-12-03'], undefined);
  } finally { delete globalThis.testBlobStore; }
});

test('月初切换后月 UV 只包含新月份，升级前今日 KV 也可合入', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T15:59:59Z') });
  const fixture = createFixture();
  await record(fixture, '2026-12-31');
  t.mock.timers.tick(1000);
  const emptyMonth = await analytics.buildDashboard(fixture.context, 30, { backend: fixture.backend });
  assert.equal(emptyMonth.monthly.month, '202701');
  assert.equal(emptyMonth.monthly.uv, 0);
  await record(fixture, '2027-01-01');
  for (const key of fixture.values.keys()) if (key.startsWith('hll_month_202701_')) fixture.values.delete(key);
  const migrated = await analytics.buildDashboard(fixture.context, 30, { backend: fixture.backend });
  assert.equal(migrated.monthly.uv, 1, '升级前的今日访客不必等待下一次上报');
});

test('边缘函数通过真实 Cloud Function 协议读取历史维度与失败日期', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-05T04:00:00Z') });
  const fixture = createFixture();
  const saved = new Map();
  globalThis.testBlobStore = {
    async setJSON(key, value) { saved.set(key, value); },
    async get(key) {
      if (key.includes('2026-12-03')) throw new Error('模拟上游失败');
      return saved.get(key) ?? null;
    },
    async delete(key) { saved.delete(key); },
  };
  t.mock.method(globalThis, 'fetch', async (url, init) => cloud.onRequest({
    request: new Request(url, init), env: { STATS_ARCHIVE_TOKEN: 'test' },
  }));
  try {
    await record(fixture, '2026-12-04');
    const context = { env: { STATS_KV: fixture.kv, STATS_ARCHIVE_TOKEN: 'test' }, request: new Request('https://example.com/') };
    const archived = await analytics.archivePending(context);
    assert.equal(archived.ok, true);
    assert.ok(saved.has('daily/2026-12-04.json'));
    const report = await analytics.buildDashboard(context, 3);
    assert.equal(report.topPages[0].count, 1);
    assert.equal(report.sources[0].name, 'google.com');
    assert.equal(report.cnProvinces[0].cities[0].name, '深圳');
    assert.deepEqual(report.historyStatus, { complete: false, unavailableDates: ['2026-12-03'] });
  } finally { delete globalThis.testBlobStore; }
});

test('桥接写入失败保留原失败阶段，HTTP 错误不得被成功正文掩盖', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-05T04:00:00Z') });
  const fixture = createFixture();
  await record(fixture, '2026-12-04');
  const context = { env: { STATS_KV: fixture.kv, STATS_ARCHIVE_TOKEN: 'test' }, request: new Request('https://example.com/') };
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    ok: false, stage: 'backup', error: 'blob_request_failed',
  }), { status: 502 }));
  const failed = await analytics.archivePending(context);
  assert.equal(failed.archived[0].stage, 'backup');
  assert.equal(await fixture.kv.get('meta_archive_date'), null);
  request.mock.mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 500 }));
  const invalid = await analytics.archivePending(context);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.archived[0].error, 'archive_bridge_http_500');
});
