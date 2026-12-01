/**
 * 本文件提供前端页面访问统计的路径识别逻辑。
 *
 * 文件类型：前端纯函数模块
 * 用法：
 *   const page = resolvePageView('/blog/hello');
 *   // { type: 'post', slug: 'hello' }
 *
 * 设计说明：
 *   - 只识别公开页面，错误页、API 与静态资源不参与统计。
 *   - 文章 slug 与内容文件名保持一致，中英文文章共享同一 slug 计数。
 */

export type PageViewType =
  | 'home'
  | 'blog-list'
  | 'post'
  | 'tag-list'
  | 'tag'
  | 'category-list'
  | 'category'
  | 'archive'
  | 'links'
  | 'search'
  | 'subscribe'
  | 'other';

export interface PageViewDescriptor {
  type: PageViewType;
  slug?: string;
}

const ERROR_PATHS = new Set(['/400', '/401', '/403']);

/**
 * 判断路径是否应该上报。
 *
 * 排除错误页、Next.js 内部资源、API 与边缘函数路径，避免无效访问污染统计。
 */
export function isTrackablePath(pathname: string): boolean {
  if (!pathname || !pathname.startsWith('/')) return false;
  const path = pathname.split('?')[0].split('#')[0];
  if (ERROR_PATHS.has(path)) return false;
  if (path.startsWith('/_next/') || path.startsWith('/_eo/') || path.startsWith('/api/')) return false;
  return true;
}

/** 从 /blog/、/tag/、/category/ 等前缀中提取单段 slug。 */
function readSlug(path: string, prefix: string): string | undefined {
  if (!path.startsWith(prefix)) return undefined;
  const raw = path.slice(prefix.length).replace(/\/+$/, '');
  if (!raw || raw.includes('/')) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * 把路径解析为页面类型与文章 slug。
 *
 * 未知路径统一归为 other，保证新增页面不会因为缺少映射而丢失 PV。
 */
export function resolvePageView(pathname: string): PageViewDescriptor {
  const path = (pathname || '/').split('?')[0].split('#')[0] || '/';

  if (path === '/') return { type: 'home' };
  if (path === '/blog') return { type: 'blog-list' };
  if (path.startsWith('/blog/')) {
    const slug = readSlug(path, '/blog/');
    return slug ? { type: 'post', slug } : { type: 'blog-list' };
  }
  if (path === '/tags') return { type: 'tag-list' };
  if (path.startsWith('/tag/')) {
    const slug = readSlug(path, '/tag/');
    return slug ? { type: 'tag', slug } : { type: 'tag-list' };
  }
  if (path === '/categories') return { type: 'category-list' };
  if (path.startsWith('/category/')) {
    const slug = readSlug(path, '/category/');
    return slug ? { type: 'category', slug } : { type: 'category-list' };
  }
  if (path === '/archive') return { type: 'archive' };
  if (path === '/links') return { type: 'links' };
  if (path === '/search') return { type: 'search' };
  if (path === '/subscribe') return { type: 'subscribe' };
  return { type: 'other' };
}

/**
 * 按当前语言格式化计数并替换模板中的 {count}。
 *
 * i18n 的 t() 只负责取文案，不处理插值；这里统一数字分组格式，
 * 避免 Footer 与文章页各自实现导致格式不一致。
 */
export function interpolateCount(template: string, count: number, locale: string): string {
  const formatted = new Intl.NumberFormat(locale === 'zh-CN' ? 'zh-CN' : 'en-US').format(count);
  return template.replace('{count}', formatted);
}