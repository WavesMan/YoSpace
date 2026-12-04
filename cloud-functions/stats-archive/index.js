/**
 * 本文件实现统计归档桥接云函数，路由为 GET|POST /stats-archive。
 *
 * 文件类型：Cloud Function（Node 运行时，必须位于 cloud-functions/ 目录）
 * 用法：
 *   - POST：边缘函数把已聚合好的日快照写入 Blob。
 *   - GET：统计面板按日期范围读取 Blob 中的日文档。
 *
 * 说明：
 *   - Blob SDK 只能在 Cloud Functions 运行，Edge Functions 不加载它。
 *   - 所有请求必须携带 STATS_ARCHIVE_TOKEN；令牌只从请求头读取。
 *   - 键布局：daily/YYYY-MM-DD.json、backups/YYYY-MM-DD.json、current.json。
 */

import { getStore } from '@edgeone/pages-blob';

const STORE_NAME = 'stats';
const BACKUP_KEEP_DAYS = 3;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_RANGE_DAYS = 31;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

function addDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 创建 Blob store；凭证缺失或 SDK 不可用时返回 null。 */
function createStore(env) {
  const name = String(env?.STATS_BLOB_STORE || STORE_NAME).trim() || STORE_NAME;
  try {
    return getStore({ name, consistency: 'strong' });
  } catch (error) {
    console.error('analytics bridge: blob store init failed', error?.message || 'unknown');
    return null;
  }
}

/** 写入一份日归档；按 daily → backups → current 顺序，失败时返回失败阶段。 */
async function archiveDaily(store, date, daily, snapshot) {
  const writes = [
    ['daily', `daily/${date}.json`, daily],
    ['backup', `backups/${date}.json`, snapshot],
    ['current', 'current.json', snapshot],
  ];
  for (const [stage, key, value] of writes) {
    try {
      await store.setJSON(key, value);
    } catch (error) {
      return { ok: false, stage, error: 'blob_request_failed', detail: error?.message || 'unknown' };
    }
  }
  try {
    await store.delete(`backups/${addDays(date, -BACKUP_KEEP_DAYS)}.json`);
  } catch {
    // 备份轮转失败不影响当日归档结果
  }
  return { ok: true, backend: 'blob', date };
}

/** 读取日期范围内的日文档；缺失的日期直接省略。 */
async function readDailyRange(store, dates) {
  const errors = {};
  const entries = await Promise.all(
    dates.map(async (date) => {
      try {
        const value = await store.get(`daily/${date}.json`, { type: 'json' });
        if (!value) return null;
        if (!Number.isFinite(value.pv) || !Number.isFinite(value.uv)) {
          errors[date] = 'invalid_daily_document';
          return null;
        }
        // 仅返回聚合维度，快照中的 KV/HLL 和访客标识不进入公开面板。
        return [date, {
          pv: value.pv, uv: value.uv,
          paths: value.paths || {}, refs: value.refs || {},
          countries: value.countries || {}, devices: value.devices || {},
          provinces: value.provinces || {}, cities: value.cities || {},
          regionNames: value.regionNames || {},
        }];
      } catch (error) {
        errors[date] = 'blob_read_failed';
        console.error('统计归档读取失败', { stage: 'daily_read', date, name: error?.name || 'Error' });
        return null;
      }
    })
  );
  return { days: Object.fromEntries(entries.filter(Boolean)), errors };
}

async function handlePost(request, env, store) {
  let payload;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return jsonResponse({ ok: false, error: 'payload_too_large' }, 413);
    payload = JSON.parse(text);
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const date = payload?.date;
  const daily = payload?.daily;
  const snapshot = payload?.snapshot;
  if (!DATE_PATTERN.test(date || '')) return jsonResponse({ ok: false, error: 'invalid_date' }, 400);
  if (!daily || typeof daily !== 'object' || !snapshot || typeof snapshot !== 'object') {
    return jsonResponse({ ok: false, error: 'invalid_payload' }, 400);
  }

  const result = await archiveDaily(store, date, daily, snapshot);
  return jsonResponse(result, result.ok ? 200 : 502);
}

async function handleGet(request, store) {
  const url = new URL(request.url);
  const from = url.searchParams.get('from') || '';
  const to = url.searchParams.get('to') || '';
  if (!DATE_PATTERN.test(from) || !DATE_PATTERN.test(to) || from > to) {
    return jsonResponse({ ok: false, error: 'invalid_range' }, 400);
  }

  const dates = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    dates.push(date);
    if (dates.length > MAX_RANGE_DAYS) return jsonResponse({ ok: false, error: 'range_too_large' }, 400);
  }

  const result = await readDailyRange(store, dates);
  return jsonResponse({ ok: true, backend: 'blob', ...result });
}

/** 校验令牌并分发请求。 */
export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET' && request.method !== 'POST') {
    return new Response(null, { status: 405 });
  }

  const expected = env?.STATS_ARCHIVE_TOKEN;
  if (!expected) return jsonResponse({ message: 'Archive token is not configured' }, 503);

  const provided = request.headers.get('x-stats-token') || new URL(request.url).searchParams.get('token') || '';
  if (!safeEqual(provided, expected)) return jsonResponse({ message: 'Forbidden' }, 401);

  const store = createStore(env);
  if (!store) return jsonResponse({ ok: false, error: 'blob_unavailable' }, 503);

  return request.method === 'POST' ? handlePost(request, env, store) : handleGet(request, store);
}

export default onRequest;
