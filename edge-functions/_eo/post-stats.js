/**
 * 本文件实现单篇文章阅读量查询边缘函数，路由为 GET /_eo/post-stats?slug=。
 *
 * 文件类型：Edge Function 入口
 * 用法：
 *   const { pv } = await fetch(`/_eo/post-stats?slug=${encodeURIComponent(slug)}`).then((res) => res.json());
 *
 * 返回：
 *   - pv：该 slug 的累计阅读量；中英文同 slug 文章共享同一计数。
 */

import { getKv, jsonResponse, sha256Hex } from './_shared.js';

const CACHE_CONTROL = 'public, s-maxage=60';

/** 读取文章累计阅读量。 */
export const onRequest = async (context) => {
  if (context.request.method !== 'GET') return new Response(null, { status: 405 });

  const slug = new URL(context.request.url).searchParams.get('slug') || '';
  if (!slug || slug.length > 200) {
    return jsonResponse({ message: 'Invalid slug' }, { status: 400 });
  }

  const kv = getKv(context);
  if (!kv) {
    console.error('analytics: STATS_KV binding is missing');
    return jsonResponse({ message: 'Statistics are not available', reason: 'kv_missing' }, {
      status: 503,
      cache: 'no-store',
    });
  }

  const key = `post_${(await sha256Hex(slug)).slice(0, 16)}`;
  const value = await kv.get(key);
  return jsonResponse({ pv: Number(value) || 0 }, { cache: CACHE_CONTROL });
};

export default onRequest;