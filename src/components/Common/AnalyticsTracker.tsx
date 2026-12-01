'use client';

/**
 * 本文件实现全站页面访问上报。
 *
 * 文件类型：前端客户端组件
 * 用法：在根布局中挂载一次：
 *   <AnalyticsTracker />
 *
 * 设计说明：
 *   - 监听 usePathname 的真实变化，而不是监听 RSC 预取请求，
 *     避免把 Next.js 的预取流量算成 PV。
 *   - 使用 sendBeacon 在页面切换时异步上报，不阻塞导航。
 *   - 排除开发环境、预渲染、Do Not Track 与内部路径。
 */

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { isTrackablePath, resolvePageView } from '@/utils/analytics/pageView';

const ENDPOINT = '/_eo/track';
const DEDUPE_WINDOW_MS = 1500;

/** 判断当前环境是否允许上报。 */
function canTrack(): boolean {
  if (process.env.NEXT_PUBLIC_ANALYTICS_ENABLED === 'false') return false;
  if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_ANALYTICS_DEV !== 'true') return false;
  if (typeof window === 'undefined') return false;
  if ((document.visibilityState as string) === 'prerender') return false;
  if (window.navigator.doNotTrack === '1' || window.navigator.doNotTrack === 'yes') return false;
  return true;
}

/** 上报一次页面访问，失败时静默忽略，不影响页面功能。 */
function sendPageView(payload: string): void {
  const body = new Blob([payload], { type: 'application/json' });
  try {
    if (typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(ENDPOINT, body)) return;
  } catch {
    // sendBeacon 在部分浏览器会因请求体类型抛错，继续走 fetch 回退
  }
  void fetch(ENDPOINT, {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json' },
    keepalive: true,
  }).catch(() => {});
}

const AnalyticsTracker = () => {
  const pathname = usePathname();
  const lastSentRef = useRef<{ path: string; at: number } | null>(null);

  useEffect(() => {
    if (!pathname || !canTrack() || !isTrackablePath(pathname)) return;

    const now = Date.now();
    const last = lastSentRef.current;
    if (last && last.path === pathname && now - last.at < DEDUPE_WINDOW_MS) return;
    lastSentRef.current = { path: pathname, at: now };

    const page = resolvePageView(pathname);
    sendPageView(JSON.stringify({ p: pathname, t: page.type, s: page.slug }));
  }, [pathname]);

  return null;
};

export default AnalyticsTracker;