/**
 * 本文件实现统计面板聚合查询边缘函数，路由为 GET /_eo/dashboard。
 *
 * 文件类型：Edge Function 入口
 * 用法：
 *   const data = await fetch('/_eo/dashboard').then((res) => res.json());
 *
 * 返回：
 *   - 今日 PV/UV，最近 30 天热门页面、来源、国家、设备
 *   - 最近 30 天趋势与历史读取完整性
 *   - 累计与本月 UV（HLL 估算）
 *   - 文章阅读量（按 slug 哈希）
 *
 * 隐私：只返回聚合数据，不含单个访客、IP 或完整 User-Agent。
 */

import { buildDashboard, jsonResponse } from './_shared.js';

const CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=300';

/** 返回统计面板数据。 */
export const onRequest = async (context) => {
  if (context.request.method !== 'GET') return new Response(null, { status: 405 });

  const report = await buildDashboard(context, 30);
  if (!report.ok) {
    console.error('analytics: dashboard unavailable', report.error || 'unknown');
    return jsonResponse(
      { message: 'Statistics are not available', reason: report.error || 'unknown' },
      { status: 503, cache: 'no-store' }
    );
  }
  return jsonResponse(report, { cache: CACHE_CONTROL });
};

export default onRequest;
