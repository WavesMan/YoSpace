/**
 * 本文件验证边缘归档流程：日聚合合并、Blob 键布局、三份备份轮转与恢复字段。
 *
 * 文件类型：Node 冒烟测试脚本
 * 用法：node scripts/analytics-archive-smoke.mjs
 *
 * 说明：
 *   - 使用内存 KV 与注入的假 Blob 后端，不访问真实 KV、Blob 或网络。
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

const writes = [];
const fakeBlob = {
  kind: 'blob',
  async putJson(key, body) {
    writes.push({ op: 'put', key, body });
    return { ok: true, status: 200 };
  },
  async getJson() {
    return null;
  },
  async delete(key) {
    writes.push({ op: 'delete', key });
    return { ok: true, status: 200 };
  },
};

const context = { env: {} };

const report = await archivePending(context, { date: '2026-12-01', backend: fakeBlob });
assert.equal(report.ok, true);
assert.equal(report.backend, 'blob');
assert.equal(report.archived[0].date, '2026-12-01');

for (const key of ['daily/2026-12-01.json', 'backups/2026-12-01.json', 'current.json']) {
  assert.ok(
    writes.some((item) => item.op === 'put' && item.key === key),
    `应按逻辑键写入 ${key}`
  );
}
assert.ok(
  writes.some((item) => item.op === 'delete' && item.key === 'backups/2026-11-28.json'),
  '应删除 3 天前的备份'
);

assert.equal(await kv.get('meta_archive_date'), '2026-12-01');
assert.ok(await kv.get('hll_month_202612_0'), '归档后应更新月 HLL');

const daily = JSON.parse(writes.find((item) => item.key === 'daily/2026-12-01.json').body);
assert.equal(daily.pv, 3);
assert.equal(daily.uv, 2);
assert.deepEqual(daily.paths, { '/blog/a': 2, '/': 1 });

const current = JSON.parse(writes.find((item) => item.key === 'current.json').body);
assert.equal(current.schemaVersion, 1);
assert.equal(current.daily.pv, 3);
assert.equal(current.posts.post_abcd, '5');
assert.equal(current.kv.post_abcd, '5');
assert.ok(current.kv.hll_month_202612_0, '当前快照应包含可恢复的月 HLL');

const unavailable = await archivePending(context, { date: '2026-12-02' });
assert.equal(unavailable.ok, false);
assert.equal(unavailable.error, 'blob_unavailable', '未注入后端且 SDK 不可用时应返回明确错误');

console.log('analytics archive smoke: ok');