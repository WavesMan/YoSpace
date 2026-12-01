/**
 * 本文件提供本地开发用的访问统计 mock 服务。
 *
 * 文件类型：Node 开发工具
 * 用法：
 *   node scripts/analytics-mock-server.mjs
 *
 * 说明：
 *   - 仅监听 127.0.0.1，数据保存在内存中，重启即清空。
 *   - 与线上保持相同的 /_eo/track、/_eo/site-stats、/_eo/post-stats 路径。
 *   - 需要配合 NEXT_PUBLIC_ANALYTICS_DEV=true 与 next.config.ts 的开发代理使用。
 */

import { randomUUID, createHash } from 'node:crypto';
import { createServer } from 'node:http';

const HOST = '127.0.0.1';
const PORT = Number(process.env.ANALYTICS_MOCK_PORT || 8788);
const MAX_BODY_BYTES = 4096;

// 本地 mock 不应因单个异常请求退出，记录后继续服务
process.on('unhandledRejection', (error) => {
  console.error('[analytics-mock] unhandled rejection', error);
});
process.on('uncaughtException', (error) => {
  console.error('[analytics-mock] uncaught exception', error);
});

/** 在 YYYY-MM-DD 上加减天数。 */
function shiftDate(dateString, days) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 返回按数量倒序的聚合条目。 */
function topEntries(map, limit = 10) {
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((left, right) => right.count - left.count)
    .slice(0, limit);
}

const todayDate = new Date().toISOString().slice(0, 10);
const allVisitors = new Set(Array.from({ length: 1200 }, (_, index) => `seed-visitor-${index}`));
const todayVisitors = new Set(Array.from({ length: 180 }, (_, index) => `seed-today-${index}`));

const postSlugs = [
  'Usage',
  'blog-features',
  'markdown-test',
  'recommend-only',
  'series-demo-1',
  'series-demo-2',
  'test-pagination-01',
  'test-pagination-02',
  'test-pagination-03',
  'test-pagination-04',
  'test-pagination-05',
  'test-pagination-06',
  'welcome',
];
const postCounts = new Map(postSlugs.map((slug, index) => [slug, Math.max(1, 60 - index * 4)]));

const pathSeed = [
  ['/', 18],
  ['/blog', 16],
  ['/blog/Usage', 28],
  ['/blog/recommend-only', 22],
  ...Array.from({ length: 36 }, (_, index) => [
    `/blog/demo-${String(index + 1).padStart(2, '0')}`,
    Math.max(1, 15 - Math.floor(index / 3)),
  ]),
];
const pathCounts = new Map(pathSeed);

const refSeed = [
  'direct',
  'google.com',
  'github.com',
  'bing.com',
  'baidu.com',
  'x.com',
  'weibo.com',
  'zhihu.com',
  'juejin.cn',
  'csdn.net',
  'stackoverflow.com',
  'reddit.com',
  'news.ycombinator.com',
  'medium.com',
  'dev.to',
  'youtube.com',
  'facebook.com',
  'linkedin.com',
  'internal',
  'unknown',
];
const refCounts = new Map(refSeed.map((name, index) => [name, Math.max(1, 40 - index * 2)]));

const foreignCountrySeed = [
  'US',
  'JP',
  'DE',
  'GB',
  'FR',
  'SG',
  'KR',
  'CA',
  'AU',
  'NL',
  'IN',
  'BR',
  'RU',
  'IT',
  'ES',
  'SE',
  'CH',
  'MY',
  'TH',
  'VN',
];
const countryCounts = new Map([
  ['CN', 200],
  ...foreignCountrySeed.map((code, index) => [code, Math.max(1, 30 - index)]),
]);

const provinceSeed = [
  ['CN-GD', 'Guangdong', 42],
  ['CN-ZJ', 'Zhejiang', 35],
  ['CN-JS', 'Jiangsu', 30],
  ['CN-BJ', 'Beijing', 28],
  ['CN-SH', 'Shanghai', 25],
  ['CN-SC', 'Sichuan', 22],
  ['CN-HB', 'Hubei', 20],
  ['CN-HN', 'Hunan', 18],
  ['CN-SD', 'Shandong', 17],
  ['CN-FJ', 'Fujian', 15],
  ['CN-AH', 'Anhui', 13],
  ['CN-HA', 'Henan', 12],
  ['CN-HE', 'Hebei', 10],
  ['CN-LN', 'Liaoning', 9],
  ['CN-SX', 'Shanxi', 8],
  ['CN-SN', 'Shaanxi', 7],
  ['CN-CQ', 'Chongqing', 6],
  ['CN-TJ', 'Tianjin', 5],
  ['CN-YN', 'Yunnan', 4],
  ['CN-GX', 'Guangxi', 3],
];
const provinceCounts = new Map(provinceSeed.map(([code, , count]) => [code, count]));
const regionNames = new Map(provinceSeed.map(([code, name]) => [code, name]));
const citySeed = {
  'CN-GD': [['Shenzhen', 18], ['Guangzhou', 14], ['Dongguan', 10]],
  'CN-ZJ': [['Hangzhou', 16], ['Ningbo', 11]],
  'CN-JS': [['Nanjing', 13], ['Suzhou', 10]],
  'CN-BJ': [['Beijing', 28]],
  'CN-SH': [['Shanghai', 25]],
  'CN-SC': [['Chengdu', 15], ['Mianyang', 7]],
  'CN-HB': [['Wuhan', 14], ['Yichang', 6]],
  'CN-HN': [['Changsha', 12], ['Zhuzhou', 6]],
  'CN-SD': [['Jinan', 9], ['Qingdao', 8]],
  'CN-FJ': [['Fuzhou', 8], ['Xiamen', 7]],
};
const cityCounts = new Map();
for (const [code, cities] of Object.entries(citySeed)) {
  for (const [city, count] of cities) cityCounts.set(`${code}|${city}`, count);
}

const deviceCounts = new Map([
  ['mobile', 190],
  ['desktop', 110],
  ['tablet', 20],
]);
let pageViews = 320;
const dailyHistory = Array.from({ length: 29 }, (_, index) => ({
  date: shiftDate(todayDate, -(29 - index)),
  pv: 40 + ((index * 13) % 50),
  uv: 20 + ((index * 7) % 30),
}));

/** 读取请求体并限制大小，避免本地服务被异常请求拖垮。 */
function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('payload_too_large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

/** 返回 JSON 响应。 */
function sendJson(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

/** 从 Cookie 头读取 vid。 */
function readVisitorId(cookieHeader) {
  const match = /(?:^|;\s*)vid=([^;]+)/.exec(cookieHeader || '');
  return match ? match[1] : '';
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || `${HOST}:${PORT}`}`);

  if (request.method === 'POST' && url.pathname === '/_eo/track') {
    let payload;
    try {
      payload = JSON.parse((await readBody(request)) || '{}');
    } catch {
      response.writeHead(400);
      response.end();
      return;
    }

    const existing = readVisitorId(request.headers.cookie);
    const visitorId = existing || randomUUID();
    allVisitors.add(visitorId);
    todayVisitors.add(visitorId);
    pageViews += 1;

    const path = typeof payload.p === 'string' ? payload.p : '/';
    pathCounts.set(path, (pathCounts.get(path) || 0) + 1);
    if (payload.t === 'post' && typeof payload.s === 'string') {
      postCounts.set(payload.s, (postCounts.get(payload.s) || 0) + 1);
    }

    let refHost = 'direct';
    try {
      const referer = request.headers.referer;
      refHost = referer ? new URL(referer).host : 'direct';
      if (refHost === request.headers.host) refHost = 'internal';
    } catch {
      refHost = 'unknown';
    }
    refCounts.set(refHost, (refCounts.get(refHost) || 0) + 1);
    countryCounts.set('CN', (countryCounts.get('CN') || 0) + 1);
    provinceCounts.set('CN-GD', (provinceCounts.get('CN-GD') || 0) + 1);
    cityCounts.set('CN-GD|Shenzhen', (cityCounts.get('CN-GD|Shenzhen') || 0) + 1);

    const userAgent = request.headers['user-agent'] || '';
    const device = /ipad|tablet/i.test(userAgent)
      ? 'tablet'
      : /mobile|android|iphone/i.test(userAgent)
        ? 'mobile'
        : 'desktop';
    deviceCounts.set(device, (deviceCounts.get(device) || 0) + 1);

    const headers = existing
      ? undefined
      : { 'set-cookie': `vid=${visitorId}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax` };
    response.writeHead(204, headers);
    response.end();
    console.log(
      `[analytics-mock] ${payload.t || 'other'} ${path} uv=${allVisitors.size} pv=${pageViews}`
    );
    return;
  }

  if (request.method === 'GET' && url.pathname === '/_eo/site-stats') {
    sendJson(response, 200, { uv: allVisitors.size });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/_eo/post-stats') {
    const slug = url.searchParams.get('slug') || '';
    sendJson(response, 200, { pv: postCounts.get(slug) || 0 });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/_eo/dashboard') {
    const posts = {};
    for (const [slug, count] of postCounts) {
      const hash = createHash('sha256').update(slug).digest('hex').slice(0, 16);
      posts[hash] = count;
    }
    const cnProvinces = [...provinceCounts.entries()]
      .map(([code, count]) => ({
        code,
        name: regionNames.get(code) || code,
        count,
        cities: [...cityCounts.entries()]
          .filter(([key]) => key.startsWith(`${code}|`))
          .map(([key, cityCount]) => ({ name: key.slice(code.length + 1), count: cityCount }))
          .sort((left, right) => right.count - left.count),
      }))
      .sort((left, right) => right.count - left.count);
    const foreignCountries = new Map(
      [...countryCounts.entries()].filter(([code]) => code !== 'CN')
    );
    sendJson(response, 200, {
      ok: true,
      generatedAt: new Date().toISOString(),
      today: {
        date: todayDate,
        pv: pageViews,
        uv: todayVisitors.size,
        paths: Object.fromEntries(pathCounts),
        refs: Object.fromEntries(refCounts),
        countries: Object.fromEntries(countryCounts),
        devices: Object.fromEntries(deviceCounts),
      },
      history: [...dailyHistory, { date: todayDate, pv: pageViews, uv: todayVisitors.size }],
      site: { uv: allVisitors.size },
      monthly: { month: todayDate.slice(0, 7).replace('-', ''), uv: allVisitors.size },
      posts,
      topPages: topEntries(pathCounts, 50),
      sources: topEntries(refCounts, 50),
      countries: topEntries(foreignCountries, 50),
      devices: topEntries(deviceCounts, 5),
      cnProvinces,
    });
    return;
  }

  sendJson(response, 404, { message: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`[analytics-mock] listening on http://${HOST}:${PORT}`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);