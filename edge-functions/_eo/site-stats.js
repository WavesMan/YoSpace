/**
 * 本文件实现站点累计 UV 查询边缘函数，路由为 GET /_eo/site-stats。
 *
 * 文件类型：Edge Function 入口
 * 用法：
 *   const { uv } = await fetch('/_eo/site-stats').then((res) => res.json());
 *
 * 返回：
 *   - uv：HLL 估算的累计独立访客数，误差约 0.8%。
 */

import {
  SHARD_COUNT,
  createHllRegisters,
  decodeHll,
  estimateHll,
  getKv,
  jsonResponse,
  mergeHll,
} from './_shared.js';

const CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=300';

/** 合并全部分片的 HLL 寄存器并返回估算值。 */
export const onRequest = async (context) => {
  if (context.request.method !== 'GET') return new Response(null, { status: 405 });

  const kv = getKv(context);
  if (!kv) {
    console.error('analytics: STATS_KV binding is missing');
    return jsonResponse({ message: 'Statistics are not available', reason: 'kv_missing' }, {
      status: 503,
      cache: 'no-store',
    });
  }

  const values = await Promise.all(
    Array.from({ length: SHARD_COUNT }, (_, shard) => kv.get(`hll_all_${shard}`))
  );
  const registers = createHllRegisters();
  for (const value of values) {
    if (value) mergeHll(registers, decodeHll(value));
  }
  return jsonResponse({ uv: estimateHll(registers) }, { cache: CACHE_CONTROL });
};

export default onRequest;