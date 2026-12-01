/**
 * 本文件实现统计归档边缘函数，路由为 GET|POST /_eo/archive?token=。
 *
 * 文件类型：Edge Function 入口
 * 用法：
 *   curl "https://<站点域名>/_eo/archive?token=<STATS_ARCHIVE_TOKEN>"
 *   curl "https://<站点域名>/_eo/archive?token=<STATS_ARCHIVE_TOKEN>&date=2026-12-01"
 *
 * 行为：
 *   - 正常运行时由 /_eo/track 的首次访问自动触发，本接口用于手动补归档与验证。
 *   - 归档成功后才更新 meta_archive_date 并清理过期 KV 分片。
 */

import { archivePending, jsonResponse, safeEqual } from './_shared.js';

/** 校验归档令牌并执行归档。 */
export const onRequest = async (context) => {
  if (context.request.method !== 'GET' && context.request.method !== 'POST') {
    return new Response(null, { status: 405 });
  }

  const expected = context.env?.STATS_ARCHIVE_TOKEN;
  if (!expected) {
    return jsonResponse({ message: 'Archive token is not configured' }, { status: 503 });
  }

  const url = new URL(context.request.url);
  const provided = context.request.headers.get('x-stats-token') || url.searchParams.get('token') || '';
  if (!safeEqual(provided, expected)) {
    return jsonResponse({ message: 'Forbidden' }, { status: 401 });
  }

  const date = url.searchParams.get('date') || '';
  const report = await archivePending(context, {
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
  });
  if (!report.ok) console.error('analytics: archive failed', report.error || 'unknown');
  return jsonResponse(report, { cache: 'no-store' });
};

export default onRequest;