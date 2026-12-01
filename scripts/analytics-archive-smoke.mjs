/**
 * 本文件验证边缘归档流程：日聚合合并、COS 对象写入、三份备份轮转与恢复字段。
 *
 * 文件类型：Node 冒烟测试脚本
 * 用法：node scripts/analytics-archive-smoke.mjs
 *
 * 说明：
 *   - 使用内存 KV 与 mock fetch，不访问真实 KV、COS 或网络。
 *   - 通过 data URL 导入边缘函数真实源码，避免复制归档逻辑。
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../edge-functions/_eo/_shared.js', import.meta.url), 'utf8');
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const analytics = await import(moduleUrl);

const { archivePending } = analytics;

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
  'd_20261201_0',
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

const requests = [];
globalThis.fetch = async (url, init = {}) => {
  requests.push({
    url: String(url),
    method: init.method || 'GET',
    authorization: init.headers?.Authorization || '',
    body: init.body,
  });
  return { ok: true, status: 200, headers: { get: () => '' } };
};

const context = {
  env: {
    COS_BUCKET: 'examplebucket-1250000000',
    COS_REGION: 'ap-guangzhou',
    COS_SECRET_ID: 'test-secret-id',
    COS_SECRET_KEY: 'test-secret-key',
  },
};

const report = await archivePending(context, { date: '2026-12-01' });
assert.equal(report.ok, true);
assert.equal(report.archived[0].date, '2026-12-01');

const putTargets = requests.filter((item) => item.method === 'PUT').map((item) => item.url);
assert.ok(putTargets.some((url) => url.endsWith('/stats/daily/2026-12-01.json')));
assert.ok(putTargets.some((url) => url.endsWith('/stats/backups/2026-12-01.json')));
assert.ok(putTargets.some((url) => url.endsWith('/stats/current.json')));

const deleteTargets = requests.filter((item) => item.method === 'DELETE').map((item) => item.url);
assert.ok(
  deleteTargets.some((url) => url.endsWith('/stats/backups/2026-11-28.json')),
  '应删除 3 天前的备份'
);
assert.ok(
  requests.every((item) => item.authorization.includes('q-signature=')),
  '每个 COS 请求都应带签名'
);

assert.equal(await kv.get('meta_archive_date'), '2026-12-01');
assert.ok(await kv.get('hll_month_202612_0'), '归档后应更新月 HLL');

const dailyRequest = requests.find((item) => item.url.endsWith('/stats/daily/2026-12-01.json'));
const daily = JSON.parse(dailyRequest.body);
assert.equal(daily.pv, 3);
assert.equal(daily.uv, 2);
assert.deepEqual(daily.paths, { '/blog/a': 2, '/': 1 });

const currentRequest = requests.find((item) => item.url.endsWith('/stats/current.json'));
const current = JSON.parse(currentRequest.body);
assert.equal(current.schemaVersion, 1);
assert.equal(current.daily.pv, 3);
assert.equal(current.posts.post_abcd, '5');
assert.equal(current.kv.post_abcd, '5');
assert.ok(current.kv.hll_month_202612_0, '当前快照应包含可恢复的月 HLL');

console.log('analytics archive smoke: ok');