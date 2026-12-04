/**
 * 本文件实现站点访问采集边缘函数，路由为 POST /_eo/track。
 *
 * 文件类型：Edge Function 入口
 * 用法：
 *   await fetch('/_eo/track', {
 *     method: 'POST',
 *     body: JSON.stringify({ p: '/blog/example', t: 'post', s: 'example' }),
 *   });
 *
 * 行为：
 *   - 立即返回 204，KV 写入放在 waitUntil 中，不阻塞页面。
 *   - 仅记录聚合数据：路径、来源域名、国家、设备、日 UV 与文章阅读量。
 *   - 不保存原始 IP、完整 User-Agent 或可还原的个人信息。
 */

import {
  ARCHIVE_CHECK_INTERVAL_MS,
  DEFAULT_SALT,
  archivePending,
  formatDate,
  getKv,
  hashVisitor,
  isBot,
  normalizePath,
  readJson,
  recordPageView,
  resolveDevice,
  resolveRefererHost,
  resolveVisitor,
} from './_shared.js';

let lastArchiveCheckAt = 0;

/**
 * 处理页面访问上报。
 *
 * 错误策略：
 *   - 结构错误返回 400，方法错误返回 405；
 *   - KV 绑定缺失或写入失败时静默降级为 204，避免统计故障影响站点可用性。
 */
export const onRequest = async (context) => {
  const { request, env, waitUntil } = context;
  if (request.method !== 'POST') return new Response(null, { status: 405 });

  let payload;
  try {
    payload = await readJson(request, 4096);
  } catch {
    return new Response(null, { status: 400 });
  }

  const path = normalizePath(payload?.p);
  if (!path) return new Response(null, { status: 400 });

  const type = typeof payload?.t === 'string' ? payload.t.slice(0, 32) : 'other';
  const slug = type === 'post' && typeof payload?.s === 'string' ? payload.s.slice(0, 200) : '';
  const userAgent = request.headers.get('user-agent') || '';
  if (isBot(userAgent)) return new Response(null, { status: 204 });

  const kv = getKv(context);
  if (!kv) {
    console.error('analytics: STATS_KV binding is missing');
    return new Response(null, { status: 204 });
  }

  const visitor = resolveVisitor(request);
  const day = formatDate(new Date());
  const month = day.slice(0, 7).replace('-', '');
  const identity = await hashVisitor(env?.STATS_SALT_SECRET || DEFAULT_SALT, month, visitor.vid);
  const eo = context.eo || request.eo || {};
  const geo = eo.geo || {};
  const input = {
    day,
    month,
    identity,
    path,
    type,
    slug,
    refHost: resolveRefererHost(request.headers.get('referer') || '', new URL(request.url).host),
    country: typeof geo.countryCodeAlpha2 === 'string' ? geo.countryCodeAlpha2.toUpperCase() : 'unknown',
    regionCode: typeof geo.regionCode === 'string' ? geo.regionCode.toUpperCase() : '',
    regionName: typeof geo.regionName === 'string' ? geo.regionName : '',
    cityName: typeof geo.cityName === 'string' ? geo.cityName : '',
    device: resolveDevice(userAgent),
  };

  const recordTask = recordPageView(kv, input).catch((error) => {
    console.error('analytics: record failed', error?.message || 'unknown');
  });
  if (typeof waitUntil === 'function') waitUntil(recordTask);
  else await recordTask;

  const now = Date.now();
  if (now - lastArchiveCheckAt > ARCHIVE_CHECK_INTERVAL_MS) {
    lastArchiveCheckAt = now;
    const archiveTask = archivePending(context).then((report) => {
      if (!report.ok) {
        const failed = report.archived?.find((item) => !item.ok);
        console.error('统计归档失败', { date: failed?.date, stage: failed?.stage, error: report.error || failed?.error });
      }
    }).catch((error) => {
      console.error('analytics: archive check failed', error?.message || 'unknown');
    });
    if (typeof waitUntil === 'function') waitUntil(archiveTask);
    else await archiveTask;
  }

  return new Response(null, {
    status: 204,
    headers: visitor.setCookie ? { 'set-cookie': visitor.setCookie } : undefined,
  });
};

export default onRequest;
