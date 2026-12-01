/**
 * 本文件验证边缘统计共享库的 HLL、日期与路径处理逻辑。
 *
 * 文件类型：Node 冒烟测试脚本
 * 用法：node scripts/analytics-smoke.mjs
 *
 * 说明：
 *   - 边缘函数使用 ESM 的 .js 文件，Node 默认按 CJS 解析，因此通过 data URL 导入真实源码。
 *   - 只验证纯函数，不访问 KV、Blob 或网络。
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../edge-functions/_eo/_shared.js', import.meta.url), 'utf8');
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const analytics = await import(moduleUrl);

const {
  addDays,
  addHllHash,
  createHllRegisters,
  decodeHll,
  encodeHll,
  estimateHll,
  formatDate,
  mergeHll,
  normalizePath,
  resolveDevice,
  resolveRefererHost,
  safeEqual,
  sha256Bytes,
} = analytics;

assert.equal(formatDate(new Date('2026-12-02T16:00:00Z'), 'Asia/Shanghai'), '2026-12-03');
assert.equal(addDays('2026-03-01', -1), '2026-02-28');
assert.equal(addDays('2024-03-01', -1), '2024-02-29');
assert.equal(normalizePath('/blog/a?x=1#y'), '/blog/a');
assert.equal(normalizePath('https://example.com'), '');
assert.equal(resolveRefererHost('https://example.com/a', 'waveyo.cn'), 'example.com');
assert.equal(resolveRefererHost('https://waveyo.cn/a', 'waveyo.cn'), 'internal');
assert.equal(resolveRefererHost('', 'waveyo.cn'), 'direct');
assert.equal(resolveDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'), 'mobile');
assert.equal(resolveDevice('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'tablet');
assert.equal(resolveDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'desktop');
assert.equal(safeEqual('archive-token', 'archive-token'), true);
assert.equal(safeEqual('archive-token', 'archive-tokeN'), false);
assert.equal(safeEqual('archive-token', 'archive'), false);

/** 向 HLL 写入一段确定性的访客哈希。 */
async function addRange(registers, start, end) {
  for (let index = start; index < end; index += 1) {
    const digest = await sha256Bytes(`visitor-${index}`);
    addHllHash(registers, digest.subarray(0, 8));
  }
}

const registers = createHllRegisters();
await addRange(registers, 0, 5000);
const estimate = estimateHll(registers);
assert.ok(
  Math.abs(estimate - 5000) / 5000 < 0.05,
  `HLL 估算偏差过大：${estimate}`
);

const duplicate = estimateHll(registers);
for (let index = 0; index < 100; index += 1) {
  const digest = await sha256Bytes('visitor-0');
  addHllHash(registers, digest.subarray(0, 8));
}
assert.equal(estimateHll(registers), duplicate, '重复访客不应改变 HLL 估算');

const left = createHllRegisters();
const right = createHllRegisters();
await addRange(left, 0, 2500);
await addRange(right, 2500, 5000);
mergeHll(left, right);
const merged = estimateHll(left);
assert.ok(
  Math.abs(merged - 5000) / 5000 < 0.05,
  `HLL 合并估算偏差过大：${merged}`
);

const roundtrip = decodeHll(encodeHll(registers));
assert.deepEqual(roundtrip, registers, 'HLL base64 编解码应保持寄存器一致');

console.log(`analytics smoke: ok (HLL estimate=${estimate}, merged=${merged})`);