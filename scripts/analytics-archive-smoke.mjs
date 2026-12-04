/**
 * 本文件验证边缘归档流程：日聚合合并、桥接请求体、月 HLL 与恢复字段。
 *
 * 文件类型：Node 冒烟测试脚本
 * 用法：node scripts/analytics-archive-smoke.mjs
 *
 * 说明：
 *   - 使用内存 KV、注入的假后端与 mock fetch，不访问真实 KV、Cloud Function 或 Blob。
 *   - 通过 data URL 导入边缘函数真实源码，避免复制归档逻辑。
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../edge-functions/_eo/_shared.js', import.meta.url), 'utf8');
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const analytics = await import(moduleUrl);

const { archivePending } = analytics;
const date = analytics.addDays(analytics.formatDate(new Date()), -1);

/** 最小内存 KV，实现归档流程会用到的 get/put/delete/list。 */
class MemoryKv {
  constructor() {
    this.values = new Map();
  }

  async get(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }

  async put(key, value) {
    this.values.set(key, value);
  }

  async delete(key) {
    this.values.delete(key);
  }

  async list({ prefix = '', limit = 256, cursor } = {}) {
    const keys = [...this.values.keys()].filter((key) => key.startsWith(prefix)).sort();
    const start = cursor ? Math.max(keys.indexOf(cursor) + 1, 0) : 0;
    const page = keys.slice(start, start + limit);
    return { keys: page.map((key) => ({ key })), complete: start + limit >= keys.length };
  }
}

const kv = new MemoryKv();
await kv.put(
  `d_${date.replace(/-/g, '')}_0`,
  JSON.stringify({
    pv: 3,
    paths: { '/blog/a': 2, '/': 1 },
    refs: { 'google.com': 2, direct: 1 },
    countries: { CN: 3 },
    devices: { mobile: 2, desktop: 1 },
    uv: ['0011223344556677', '8899aabbccddeeff'],
  })
);
await kv.put('post_abcd', '5');
globalThis.STATS_KV = kv;

const writes = [];
const fakeBlob = {
  kind: 'blob-bridge',
  async putDaily(date, daily, snapshot) {
    writes.push({ date, daily, snapshot });
    return { ok: true, backend: 'blob', date };
  },
  async getDailyMap() {
    return {};
  },
};

const context = { env: {} };

const report = await archivePending(context, { date, backend: fakeBlob });
assert.equal(report.ok, true);
assert.equal(report.backend, 'blob-bridge');
assert.equal(report.archived[0].date, date);
assert.equal(writes.length, 1);

assert.equal(await kv.get('meta_archive_date'), date);
const monthKey = `hll_month_${date.slice(0, 7).replace('-', '')}_0`;
assert.ok(await kv.get(monthKey), '归档后应更新月 HLL');

const { daily, snapshot } = writes[0];
assert.equal(daily.pv, 3);
assert.equal(daily.uv, 2);
assert.deepEqual(daily.paths, { '/blog/a': 2, '/': 1 });
assert.equal(snapshot.schemaVersion, 1);
assert.equal(snapshot.daily.pv, 3);
assert.equal(snapshot.posts.post_abcd, '5');
assert.equal(snapshot.kv.post_abcd, '5');
assert.ok(snapshot.kv[monthKey], '当前快照应包含可恢复的月 HLL');

const unavailable = await archivePending(context, { date: '2026-12-02' });
assert.equal(unavailable.ok, false);
assert.equal(unavailable.error, 'archive_token_missing', '未配置令牌时应返回明确错误');

// 默认 HTTP 客户端：验证桥接 URL、令牌头与请求体
const bridgeRequests = [];
globalThis.fetch = async (url, init = {}) => {
  bridgeRequests.push({ url: String(url), method: init.method || 'GET', headers: init.headers, body: init.body });
  return {
    ok: true,
    status: 200,
    json: async () => ({ ok: true, backend: 'blob', date }),
  };
};
const bridgeContext = {
  env: { STATS_ARCHIVE_TOKEN: 'test-token' },
  request: { url: 'https://example.com/' },
};
const bridgeReport = await archivePending(bridgeContext, { date });
assert.equal(bridgeReport.ok, true);
assert.equal(bridgeRequests.length, 1);
assert.equal(bridgeRequests[0].url, 'https://example.com/stats-archive');
assert.equal(bridgeRequests[0].method, 'POST');
assert.equal(bridgeRequests[0].headers['x-stats-token'], 'test-token');
const bridgeBody = JSON.parse(bridgeRequests[0].body);
assert.equal(bridgeBody.date, date);
assert.equal(bridgeBody.daily.pv, 3);
assert.equal(bridgeBody.snapshot.daily.pv, 3);

console.log('analytics archive smoke: ok');
