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

import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const HOST = '127.0.0.1';
const PORT = Number(process.env.ANALYTICS_MOCK_PORT || 8788);
const MAX_BODY_BYTES = 4096;

const visitors = new Set();
const postCounts = new Map();
const pathCounts = new Map();
let pageViews = 0;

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
    visitors.add(visitorId);
    pageViews += 1;

    const path = typeof payload.p === 'string' ? payload.p : '/';
    pathCounts.set(path, (pathCounts.get(path) || 0) + 1);
    if (payload.t === 'post' && typeof payload.s === 'string') {
      postCounts.set(payload.s, (postCounts.get(payload.s) || 0) + 1);
    }

    const headers = existing
      ? undefined
      : { 'set-cookie': `vid=${visitorId}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax` };
    response.writeHead(204, headers);
    response.end();
    console.log(
      `[analytics-mock] ${payload.t || 'other'} ${path} uv=${visitors.size} pv=${pageViews}`
    );
    return;
  }

  if (request.method === 'GET' && url.pathname === '/_eo/site-stats') {
    sendJson(response, 200, { uv: visitors.size });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/_eo/post-stats') {
    const slug = url.searchParams.get('slug') || '';
    sendJson(response, 200, { pv: postCounts.get(slug) || 0 });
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