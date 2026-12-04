/**
 * 本文件提供站点访问统计边缘函数共用的纯函数与外部依赖封装。
 *
 * 文件类型：Edge Function 共享库
 * 用法：
 *   import { recordPageView, archivePending } from './_shared.js';
 *
 * 依赖方向：
 *   - KV：通过 STATS_KV 绑定读取与写入；绑定缺失时调用方应降级为空统计。
 *   - 归档：Edge Functions 不能加载 Blob SDK，通过 Cloud Function /stats-archive 桥接 Blob。
 */

export const SHARD_COUNT = 8;
export const PATH_BUCKET_LIMIT = 200;
export const REF_BUCKET_LIMIT = 50;
export const COUNTRY_BUCKET_LIMIT = 100;
export const DEVICE_BUCKET_LIMIT = 3;
export const PROVINCE_BUCKET_LIMIT = 40;
export const CITY_BUCKET_LIMIT = 200;
export const KV_RETENTION_DAYS = 3;
export const ARCHIVE_BATCH_DAYS = 3;
export const ARCHIVE_CHECK_INTERVAL_MS = 10 * 60 * 1000;
export const DEFAULT_SALT = 'yo-space-analytics-v1';

const HLL_P = 14;
const HLL_M = 1 << HLL_P;
const HLL_BYTES = HLL_M / 2;
const HLL_ALPHA = 0.7213 / (1 + 1.079 / HLL_M);
const BOT_PATTERN = /bot|crawler|spider|slurp|bingpreview|headless|phantom|python-requests|curl|wget|facebookexternalhit|preview/i;

/**
 * 返回指定时区下的 YYYY-MM-DD 日期。
 *
 * 参数：
 *   - date：待格式化的时间点
 *   - timeZone：IANA 时区，统计按 Asia/Shanghai 划分自然日
 */
export function formatDate(date = new Date(), timeZone = 'Asia/Shanghai') {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

/**
 * 在 YYYY-MM-DD 日期上加减天数，按 UTC 计算避免夏令时偏移。
 */
export function addDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 读取请求体 JSON，并限制体积，避免异常请求占用边缘函数 CPU。 */
export async function readJson(request, maxBytes = 8192) {
  const text = await request.text();
  if (text.length > maxBytes) throw new Error('payload_too_large');
  return JSON.parse(text);
}

/** 归一化页面路径：去掉 query 与 hash，限制长度，只接受站内路径。 */
export function normalizePath(value) {
  if (typeof value !== 'string' || !value.startsWith('/')) return '';
  const path = value.split('?')[0].split('#')[0];
  return path.startsWith('/') ? path.slice(0, 512) : '';
}

/** 判断 User-Agent 是否为爬虫或预览请求，避免污染访问统计。 */
export function isBot(userAgent) {
  return BOT_PATTERN.test(userAgent || '');
}

/** 从 Cookie 头中读取指定名称的值。 */
export function readCookie(cookieHeader, name) {
  if (!cookieHeader) return '';
  const pattern = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`);
  const match = cookieHeader.match(pattern);
  return match ? match[1] : '';
}

/** 常量时间比较字符串，避免令牌比较泄露长度与前缀信息。 */
export function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

/** 生成随机访客 ID，优先使用 Web Crypto。 */
export function createVisitorId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return bytesToHex(bytes);
}

/**
 * 解析访客 Cookie；首次访问时生成 vid 并返回 Set-Cookie 头。
 *
 * 返回：
 *   - vid：访客标识
 *   - setCookie：需要下发的 Set-Cookie 值，已存在时为空字符串
 */
export function resolveVisitor(request) {
  const existing = readCookie(request.headers.get('cookie') || '', 'vid');
  if (/^[0-9a-f-]{32,36}$/i.test(existing)) return { vid: existing, setCookie: '' };
  const vid = createVisitorId();
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return {
    vid,
    setCookie: `vid=${vid}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`,
  };
}

/**
 * 计算访客哈希：月内稳定、跨月轮换，避免长期关联同一访客。
 *
 * 返回：
 *   - hashBytes：前 8 字节，用于 HLL 与日 UV 去重
 *   - uid：16 位十六进制字符串，作为日 UV 集合元素
 *   - shard：0..7 的分片号
 */
export async function hashVisitor(salt, month, vid) {
  const digest = await sha256Bytes(`${salt}:${month}:${vid}`);
  const hashBytes = digest.subarray(0, 8);
  return {
    hashBytes,
    uid: bytesToHex(hashBytes),
    shard: hashBytes[0] % SHARD_COUNT,
  };
}

/** 计算 SHA-256 摘要的十六进制字符串。 */
export async function sha256Hex(text) {
  return bytesToHex(await sha256Bytes(text));
}

/** 计算 SHA-256 摘要字节。 */
export async function sha256Bytes(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return new Uint8Array(digest);
}

/** 字节数组转十六进制字符串。 */
export function bytesToHex(bytes) {
  let result = '';
  for (const byte of bytes) result += byte.toString(16).padStart(2, '0');
  return result;
}

/** 十六进制字符串转字节数组。 */
export function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0) return new Uint8Array();
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    const value = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (!Number.isFinite(value)) return new Uint8Array();
    bytes[i] = value;
  }
  return bytes;
}

/**
 * 解析 Referer，只保留来源域名。
 *
 * 同站来源归一为 internal，空来源归一为 direct，解析失败归一为 unknown。
 */
export function resolveRefererHost(referer, siteHost) {
  if (!referer) return 'direct';
  try {
    const host = new URL(referer).host;
    if (!host) return 'unknown';
    return host === siteHost ? 'internal' : host;
  } catch {
    return 'unknown';
  }
}

/** 按 User-Agent 粗略划分设备类型，用于聚合展示。 */
export function resolveDevice(userAgent) {
  const value = userAgent || '';
  if (/ipad|tablet|playbook|silk/i.test(value)) return 'tablet';
  if (/mobile|android|iphone|ipod|windows phone/i.test(value)) return 'mobile';
  return 'desktop';
}

/** 返回空的日聚合文档。 */
export function emptyDailyDoc() {
  return {
    pv: 0,
    paths: {},
    refs: {},
    countries: {},
    devices: {},
    provinces: {},
    cities: {},
    regionNames: {},
    uv: [],
  };
}

/** 解析 KV 中的日聚合文档，结构异常时回退为空文档。 */
export function parseDailyDoc(raw) {
  if (!raw) return emptyDailyDoc();
  try {
    const value = JSON.parse(raw);
    return {
      pv: Number.isFinite(Number(value.pv)) ? Number(value.pv) : 0,
      paths: isRecord(value.paths) ? value.paths : {},
      refs: isRecord(value.refs) ? value.refs : {},
      countries: isRecord(value.countries) ? value.countries : {},
      devices: isRecord(value.devices) ? value.devices : {},
      provinces: isRecord(value.provinces) ? value.provinces : {},
      cities: isRecord(value.cities) ? value.cities : {},
      regionNames: isRecord(value.regionNames) ? value.regionNames : {},
      uv: Array.isArray(value.uv) ? value.uv.filter((item) => typeof item === 'string') : [],
    };
  } catch {
    return emptyDailyDoc();
  }
}

/** 在有限的桶中自增，超出上限的键统一归入 _other，避免文档无限增长。 */
export function incrementBucket(map, key, limit) {
  const safeKey = typeof key === 'string' && key ? key : 'unknown';
  const target = map[safeKey] === undefined && Object.keys(map).length >= limit ? '_other' : safeKey;
  map[target] = (Number(map[target]) || 0) + 1;
}

/** 读取 KV 绑定；绑定名固定为 STATS_KV。 */
export function getKv(context) {
  const binding =
    globalThis.STATS_KV ||
    context?.env?.STATS_KV ||
    context?.bindings?.STATS_KV ||
    context?.STATS_KV;
  if (!binding || typeof binding.get !== 'function' || typeof binding.put !== 'function') return null;
  return binding;
}

/** 返回统一 JSON 响应。 */
export function jsonResponse(data, init = {}) {
  return new Response(JSON.stringify(data), {
    status: init.status || 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': init.cache || 'no-store',
    },
  });
}

// =============================================================================
// HLL：固定 8KB 寄存器，累计 UV 误差约 0.8%
// =============================================================================

/** 创建空的 HLL 寄存器数组。 */
export function createHllRegisters() {
  return new Uint8Array(HLL_BYTES);
}

/** 把访客哈希写入 HLL 寄存器。 */
export function addHllHash(registers, hashBytes) {
  if (!registers || hashBytes.length < 3) return;
  const index = ((hashBytes[1] << 6) | (hashBytes[2] >> 2)) & (HLL_M - 1);
  let rank = 1;
  for (let bit = 22; bit < 64; bit += 1) {
    const byte = hashBytes[bit >> 3];
    const value = (byte >> (7 - (bit & 7))) & 1;
    if (value === 1) break;
    rank += 1;
  }
  const current = getRegister(registers, index);
  if (rank > current) setRegister(registers, index, Math.min(rank, 63));
}

/** 合并两个 HLL 寄存器，逐寄存器取最大值。 */
export function mergeHll(target, source) {
  if (!target || !source) return target;
  for (let i = 0; i < HLL_BYTES; i += 1) {
    const high = Math.max(target[i] >> 4, source[i] >> 4);
    const low = Math.max(target[i] & 0x0f, source[i] & 0x0f);
    target[i] = (high << 4) | low;
  }
  return target;
}

/** 估算 HLL 基数，并做小范围线性计数修正。 */
export function estimateHll(registers) {
  let sum = 0;
  let zeros = 0;
  for (let i = 0; i < HLL_M; i += 1) {
    const register = getRegister(registers, i);
    sum += 2 ** -register;
    if (register === 0) zeros += 1;
  }
  let estimate = (HLL_ALPHA * HLL_M * HLL_M) / sum;
  if (estimate <= 2.5 * HLL_M && zeros > 0) {
    estimate = HLL_M * Math.log(HLL_M / zeros);
  }
  return Math.round(estimate);
}

/** 编码 HLL 寄存器为 base64，便于存入 KV。 */
export function encodeHll(registers) {
  return bytesToBase64(registers || createHllRegisters());
}

/** 从 KV 值解码 HLL 寄存器，空值或异常结构回退为空寄存器。 */
export function decodeHll(raw) {
  if (!raw) return createHllRegisters();
  const bytes = base64ToBytes(raw);
  return bytes.length === HLL_BYTES ? bytes : createHllRegisters();
}

function getRegister(registers, index) {
  const byte = registers[index >> 1];
  return (index & 1) === 0 ? byte & 0x0f : byte >> 4;
}

function setRegister(registers, index, value) {
  const byteIndex = index >> 1;
  if ((index & 1) === 0) {
    registers[byteIndex] = (registers[byteIndex] & 0xf0) | (value & 0x0f);
  } else {
    registers[byteIndex] = (registers[byteIndex] & 0x0f) | ((value & 0x0f) << 4);
  }
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return new Uint8Array();
  }
}

// =============================================================================
// 采集与归档
// =============================================================================

/**
 * 记录一次页面访问：更新日聚合、累计 UV 与文章阅读量。
 *
 * 所有写入都是 KV 读改写，跨边缘节点的并发可能少量少计；
 * 对个人博客的访问统计可接受，精确账本需要独立数据库。
 */
export async function recordPageView(kv, input) {
  const dayKey = `d_${input.day.replace(/-/g, '')}_${input.identity.shard}`;
  const tasks = [
    updateDailyDoc(kv, dayKey, input),
    updateHll(kv, `hll_all_${input.identity.shard}`, input.identity.hashBytes),
    updateHll(kv, `hll_month_${input.month}_${input.identity.shard}`, input.identity.hashBytes),
  ];
  if (input.type === 'post' && input.slug) {
    tasks.push(updatePostCounter(kv, input.slug));
  }
  await Promise.all(tasks);
}

/**
 * 从 KV 分页发现尚未归档的完整自然日，每次最多处理三个日期。
 *
 * 由首次访问触发，不依赖定时任务；归档成功后更新 meta_archive_date，
 * 并保留最近 KV_RETENTION_DAYS 天的日分片。
 */
export async function archivePending(context, options = {}) {
  const kv = getKv(context);
  if (!kv) return { ok: false, error: 'kv_missing' };

  const backend = options.backend || createHttpArchive(context);
  if (!backend) return { ok: false, error: 'archive_token_missing' };

  const today = formatDate(new Date());
  if (options.date) {
    if (options.date >= today) return { ok: false, error: 'archive_date_not_finished' };
    const result = await archiveDate(kv, options.date, backend);
    return { ok: result.ok, backend: backend.kind, archived: [result] };
  }

  const yesterday = addDays(today, -1);
  const last = await kv.get('meta_archive_date');
  const cutoff = addDays(today, -KV_RETENTION_DAYS);
  // 从实际分片发现积压，避免首次启用或故障超过三天后跳过旧数据。
  const pending = (await listDailyDates(kv)).filter(
    (date) => date <= yesterday && (!last || date > last || date <= cutoff)
  );
  const archived = [];
  for (const date of pending.slice(0, ARCHIVE_BATCH_DAYS)) {
    const result = await archiveDate(kv, date, backend);
    archived.push(result);
    if (!result.ok) break;
  }
  return {
    ok: archived.every((item) => item.ok), backend: backend.kind, archived,
    remaining: pending.length - archived.filter((item) => item.ok).length,
  };
}

/**
 * 汇总统计面板所需数据。
 *
 * 今日数据来自 KV，历史日数据来自 Blob；排行按查询日期范围合并，
 * historyStatus 标明无法恢复的读取失败日期。只返回聚合结果，
 * 不包含单个访客、IP 或 User-Agent。
 */
export async function buildDashboard(context, days = 14, options = {}) {
  const kv = getKv(context);
  if (!kv) return { ok: false, error: 'kv_missing' };

  const today = formatDate(new Date());
  const month = today.slice(0, 7).replace('-', '');
  const todayRaw = await readDailyFromKv(kv, today);
  const hllAll = await readHllGroup(kv, 'hll_all');
  const hllMonth = await readHllGroup(kv, `hll_month_${month}`);
  // 兼容升级前已经采集、但尚未进入月 HLL 的今日访客。
  for (const visitors of todayRaw.uvByShard) {
    for (const uid of visitors) addHllHash(hllMonth.registers, hexToBytes(uid));
  }
  const postCounters = await listPostCounters(kv);
  const archive = options.backend || createHttpArchive(context);

  const posts = {};
  for (const [key, value] of Object.entries(postCounters)) {
    if (key.startsWith('post_')) posts[key.slice(5)] = Number(value) || 0;
  }

  const dayCount = Math.max(1, Math.min(Number(days) || 14, 30));
  const dates = Array.from({ length: dayCount }, (_, index) => addDays(today, -(dayCount - 1 - index)));
  const historicalDates = dates.filter((date) => date !== today);
  const archived = archive ? await archive.getDailyMap(historicalDates) : null;
  const totals = emptyDailyDoc();
  const unavailableDates = [];
  const history = [];
  const dailyDocs = await Promise.all(dates.map(async (date) => {
    let daily = date === today ? todayRaw : archived?.days?.[date];
    if (!daily) {
      // KV 尚未清理的积压日期也可读，不再限制为最近三天。
      const recent = await readDailyFromKv(kv, date);
      if (recent.pv > 0) daily = recent;
    }
    return daily;
  }));
  for (const [index, date] of dates.entries()) {
    const daily = dailyDocs[index];
    if (!daily) {
      if (!archived || archived.errors?.[date]) unavailableDates.push(date);
      continue;
    }
    history.push({ date, pv: Number(daily.pv) || 0, uv: Number(daily.uv) || 0 });
    for (const field of ['paths', 'refs', 'countries', 'devices', 'provinces', 'cities']) {
      mergeCountMap(totals[field], daily[field] || {});
    }
    Object.assign(totals.regionNames, daily.regionNames || {});
  }

  const cnProvinces = Object.entries(totals.provinces)
    .map(([code, count]) => ({
      code,
      name: totals.regionNames[code] || code,
      count: Number(count) || 0,
      cities: Object.entries(totals.cities)
        .filter(([key]) => key.startsWith(`${code}|`))
        .map(([key, cityCount]) => ({
          name: key.slice(code.length + 1),
          count: Number(cityCount) || 0,
        }))
        .sort((left, right) => right.count - left.count)
        .slice(0, 50),
    }))
    .sort((left, right) => right.count - left.count)
    .slice(0, 50);
  const foreignCountries = topEntries(
    Object.fromEntries(
      Object.entries(totals.countries).filter(([code]) => code !== 'CN')
    ),
    50
  );

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    today: {
      date: today,
      pv: todayRaw.pv,
      uv: todayRaw.uv,
      paths: todayRaw.paths,
      refs: todayRaw.refs,
      countries: todayRaw.countries,
      devices: todayRaw.devices,
    },
    history,
    range: { from: dates[0], to: today, days: dayCount, timeZone: 'Asia/Shanghai' },
    historyStatus: { complete: unavailableDates.length === 0, unavailableDates },
    site: { uv: estimateHll(hllAll.registers) },
    monthly: { month, uv: estimateHll(hllMonth.registers) },
    posts,
    topPages: topEntries(totals.paths, 50),
    sources: topEntries(totals.refs, 50),
    countries: foreignCountries,
    devices: topEntries(totals.devices, 5),
    cnProvinces,
  };
}

async function readDailyFromKv(kv, date) {
  const base = date.replace(/-/g, '');
  const docs = await Promise.all(
    Array.from({ length: SHARD_COUNT }, (_, shard) => kv.get(`d_${base}_${shard}`))
  );
  return mergeDailyDocs(docs);
}

function topEntries(map, limit) {
  return Object.entries(map || {})
    .map(([name, count]) => ({ name, count: Number(count) || 0 }))
    .sort((left, right) => right.count - left.count)
    .slice(0, limit);
}

async function updateDailyDoc(kv, key, input) {
  const doc = parseDailyDoc(await kv.get(key));
  doc.pv += 1;
  incrementBucket(doc.paths, input.path, PATH_BUCKET_LIMIT);
  incrementBucket(doc.refs, input.refHost, REF_BUCKET_LIMIT);
  incrementBucket(doc.countries, input.country, COUNTRY_BUCKET_LIMIT);
  incrementBucket(doc.devices, input.device, DEVICE_BUCKET_LIMIT);

  // 国内访客额外记录省级行政区与城市，用于面板的两级下钻
  if (input.country === 'CN') {
    const regionKey = input.regionCode || input.regionName;
    if (regionKey) {
      incrementBucket(doc.provinces, regionKey, PROVINCE_BUCKET_LIMIT);
      if (input.regionName) doc.regionNames[regionKey] = input.regionName;
      if (input.cityName) {
        incrementBucket(doc.cities, `${regionKey}|${input.cityName}`, CITY_BUCKET_LIMIT);
      }
    }
  }

  if (!doc.uv.includes(input.identity.uid)) doc.uv.push(input.identity.uid);
  await kv.put(key, JSON.stringify(doc));
}

async function updateHll(kv, key, hashBytes) {
  const registers = decodeHll(await kv.get(key));
  addHllHash(registers, hashBytes);
  await kv.put(key, encodeHll(registers));
}

async function updatePostCounter(kv, slug) {
  const key = `post_${(await sha256Hex(slug)).slice(0, 16)}`;
  const count = Number(await kv.get(key)) || 0;
  await kv.put(key, String(count + 1));
}

async function archiveDate(kv, date, backend) {
  const base = date.replace(/-/g, '');
  const docs = await Promise.all(
    Array.from({ length: SHARD_COUNT }, (_, shard) => kv.get(`d_${base}_${shard}`))
  );
  if (docs.every((raw) => !raw)) {
    return { date, ok: true, backend: backend.kind, skipped: true };
  }

  const merged = mergeDailyDocs(docs);
  const month = date.slice(0, 7).replace('-', '');
  // 先写入月 HLL，再做快照；HLL 合并幂等，归档失败后重跑不会放大
  await updateMonthlyHll(kv, month, merged.uvByShard);
  const hllAll = await readHllGroup(kv, 'hll_all');
  const hllMonth = await readHllGroup(kv, `hll_month_${month}`);
  const posts = await listPostCounters(kv);

  const daily = {
    date,
    pv: merged.pv,
    uv: merged.uv,
    paths: merged.paths,
    refs: merged.refs,
    countries: merged.countries,
    devices: merged.devices,
    provinces: merged.provinces,
    cities: merged.cities,
    regionNames: merged.regionNames,
  };
  const snapshot = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    date,
    site: { uv: estimateHll(hllAll.registers) },
    monthly: { month, uv: estimateHll(hllMonth.registers) },
    daily,
    posts,
    kv: {
      ...Object.fromEntries(hllAll.raw.map((value, index) => [`hll_all_${index}`, value]).filter(([, value]) => value)),
      ...Object.fromEntries(
        hllMonth.raw
          .map((value, index) => [`hll_month_${month}_${index}`, value])
          .filter(([, value]) => value)
      ),
      ...posts,
    },
  };

  const result = await backend.putDaily(date, daily, snapshot);
  if (!result.ok) {
    return {
      date,
      ok: false,
      backend: backend.kind,
      stage: result.stage,
      error: result.error,
      detail: result.detail,
    };
  }
  const last = await kv.get('meta_archive_date');
  if (!last || date > last) await kv.put('meta_archive_date', date);
  // 仅删除本次确认写入成功的旧日期，绝不凭全局水位删除其他日期。
  if (date <= addDays(formatDate(new Date()), -KV_RETENTION_DAYS)) {
    await Promise.all(Array.from({ length: SHARD_COUNT }, (_, shard) => kv.delete(`d_${base}_${shard}`)));
  }
  return { date, ok: true, backend: backend.kind };
}

function mergeDailyDocs(docs) {
  const result = {
    pv: 0,
    uv: 0,
    paths: {},
    refs: {},
    countries: {},
    devices: {},
    provinces: {},
    cities: {},
    regionNames: {},
    uvByShard: [],
  };
  for (const raw of docs) {
    const doc = parseDailyDoc(raw);
    result.pv += doc.pv;
    result.uv += doc.uv.length;
    mergeCountMap(result.paths, doc.paths);
    mergeCountMap(result.refs, doc.refs);
    mergeCountMap(result.countries, doc.countries);
    mergeCountMap(result.devices, doc.devices);
    mergeCountMap(result.provinces, doc.provinces);
    mergeCountMap(result.cities, doc.cities);
    Object.assign(result.regionNames, doc.regionNames);
    result.uvByShard.push(doc.uv);
  }
  return result;
}

function mergeCountMap(target, source) {
  for (const [key, value] of Object.entries(source)) {
    const count = Number(value);
    if (Number.isFinite(count)) target[key] = (Number(target[key]) || 0) + count;
  }
}

async function updateMonthlyHll(kv, month, uvByShard) {
  await Promise.all(
    uvByShard.map(async (uv, shard) => {
      if (!Array.isArray(uv) || uv.length === 0) return;
      const key = `hll_month_${month}_${shard}`;
      const registers = decodeHll(await kv.get(key));
      for (const uid of uv) {
        const bytes = hexToBytes(uid);
        if (bytes.length >= 3) addHllHash(registers, bytes);
      }
      await kv.put(key, encodeHll(registers));
    })
  );
}

async function readHllGroup(kv, prefix) {
  const values = await Promise.all(
    Array.from({ length: SHARD_COUNT }, (_, shard) => kv.get(`${prefix}_${shard}`))
  );
  const raw = values.map((value) => value || null);
  const registers = createHllRegisters();
  for (const value of raw) {
    if (value) mergeHll(registers, decodeHll(value));
  }
  return { raw, registers };
}

async function listPostCounters(kv) {
  const posts = {};
  let cursor;
  for (let page = 0; page < 20; page += 1) {
    const options = { prefix: 'post_', limit: 256 };
    if (cursor) options.cursor = cursor;
    const result = await kv.list(options);
    const keys = Array.isArray(result?.keys) ? result.keys : [];
    for (const item of keys) {
      const key = typeof item === 'string' ? item : item?.key;
      if (!key) continue;
      const value = await kv.get(key);
      if (value != null) posts[key] = value;
    }
    if (result?.complete || keys.length === 0) break;
    const last = keys[keys.length - 1];
    cursor = result?.cursor || (typeof last === 'string' ? last : last?.key);
    if (!cursor) break;
  }
  return posts;
}

/** 分页列举实际日分片，不依赖归档水位推断数据是否存在。 */
async function listDailyDates(kv) {
  const dates = new Set();
  let cursor;
  while (true) {
    const result = await kv.list({ prefix: 'd_', limit: 256, ...(cursor ? { cursor } : {}) });
    const keys = result?.keys || [];
    for (const item of keys) {
      const match = (typeof item === 'string' ? item : item.key)?.match(/^d_(\d{4})(\d{2})(\d{2})_[0-7]$/);
      if (match) dates.add(`${match[1]}-${match[2]}-${match[3]}`);
    }
    if (result?.complete || keys.length === 0) break;
    const last = keys[keys.length - 1];
    cursor = result.cursor || (typeof last === 'string' ? last : last.key);
  }
  return [...dates].sort();
}

// =============================================================================
// 归档：通过 Cloud Function 桥接 Blob
// =============================================================================

/**
 * 创建归档 HTTP 客户端。
 *
 * Edge Functions 不能加载 Blob SDK，因此把日快照 POST 给 Cloud Function；
 * 历史数据也由 Cloud Function 一次返回。未配置令牌时返回 null。
 */
function createHttpArchive(context) {
  const token = context?.env?.STATS_ARCHIVE_TOKEN;
  if (!token) return null;
  const base = new URL(
    context?.env?.STATS_ARCHIVE_URL || '/stats-archive',
    context?.request?.url || 'https://localhost/'
  );

  return {
    kind: 'blob-bridge',
    async putDaily(date, daily, snapshot) {
      try {
        const response = await fetch(base, {
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-stats-token': token,
          },
          body: JSON.stringify({ date, daily, snapshot }),
        });
        const result = await response.json().catch(() => null);
        if (result && typeof result.ok === 'boolean' && (!result.ok || response.ok)) return result;
        return { ok: false, error: `archive_bridge_http_${response.status}` };
      } catch (error) {
        return { ok: false, error: 'archive_bridge_request_failed', detail: error?.message || 'unknown' };
      }
    },
    async getDailyMap(dates) {
      if (!Array.isArray(dates) || dates.length === 0) return null;
      const url = new URL(base);
      url.searchParams.set('from', dates[0]);
      url.searchParams.set('to', dates[dates.length - 1]);
      try {
        const response = await fetch(url, {
          headers: { 'x-stats-token': token },
          cache: 'no-store',
        });
        if (!response.ok) return null;
        const result = await response.json().catch(() => null);
        return result?.ok && result.days ? { days: result.days, errors: result.errors || {} } : null;
      } catch {
        return null;
      }
    },
  };
}

// =============================================================================
// 通用结构判断
// =============================================================================

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// 共享库本身不是公开接口；若被路由命中，明确返回 404
export const onRequest = () => new Response('Not found', { status: 404 });
export default onRequest;
