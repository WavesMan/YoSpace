/**
 * 本文件验证统计面板聚合接口：今日 KV、Blob 历史、省份/城市与文章排行。
 *
 * 文件类型：Node 冒烟测试脚本
 * 用法：node scripts/analytics-dashboard-smoke.mjs
 *
 * 说明：使用内存 KV 与注入的假 Blob 后端，不访问真实 KV、Blob 或网络。
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../edge-functions/_eo/_shared.js', import.meta.url), 'utf8');
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const analytics = await import(moduleUrl);

const {
  addHllHash,
  buildDashboard,
  createHllRegisters,
  encodeHll,
  formatDate,
  sha256Bytes,
} = analytics;

/** 最小内存 KV。 */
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

  async list({ prefix = '', limit = 256 } = {}) {
    const keys = [...this.values.keys()].filter((key) => key.startsWith(prefix)).sort();
    return { keys: keys.slice(0, limit).map((key) => ({ key })), complete: true };
  }
}

const today = formatDate(new Date());
const todayKey = today.replace(/-/g, '');
const kv = new MemoryKv();
await kv.put(
  `d_${todayKey}_0`,
  JSON.stringify({
    pv: 5,
    paths: { '/blog/a': 3, '/': 2 },
    refs: { direct: 2, 'google.com': 3 },
    countries: { CN: 3, US: 2 },
    devices: { mobile: 4, desktop: 1 },
    provinces: { 'CN-GD': 3 },
    cities: { 'CN-GD|Shenzhen': 2 },
    regionNames: { 'CN-GD': 'Guangdong' },
    uv: ['0011223344556677'],
  })
);
await kv.put('post_abcd', '7');

const registers = createHllRegisters();
addHllHash(registers, (await sha256Bytes('visitor-a')).subarray(0, 8));
await kv.put('hll_all_0', encodeHll(registers));
globalThis.STATS_KV = kv;

const context = { env: {} };

const fakeBlob = {
  kind: 'blob',
  async getJson(key) {
    return /^daily\/\d{4}-\d{2}-\d{2}\.json$/.test(key) ? { pv: 10, uv: 5 } : null;
  },
  async putJson() {
    return { ok: true, status: 200 };
  },
  async delete() {
    return { ok: true, status: 200 };
  },
};

const report = await buildDashboard(context, 30, { backend: fakeBlob });
assert.equal(report.ok, true);
assert.equal(report.history.length, 30);
assert.equal(report.today.pv, 5);
assert.equal(report.today.uv, 1);
assert.ok(report.site.uv >= 1);
assert.equal(report.posts.abcd, 7);
assert.equal(report.topPages[0].name, '/blog/a');
assert.equal(report.cnProvinces[0].code, 'CN-GD');
assert.equal(report.cnProvinces[0].name, 'Guangdong');
assert.equal(report.cnProvinces[0].cities[0].name, 'Shenzhen');
assert.ok(report.countries.every((entry) => entry.name !== 'CN'), '国外国家列表应排除 CN');
assert.ok(report.countries.some((entry) => entry.name === 'US'));

console.log('analytics dashboard smoke: ok');