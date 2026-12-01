/**
 * 本文件测试页面访问路径识别逻辑。
 *
 * 文件类型：Vitest 单元测试
 * 用法：pnpm test src/utils/analytics/pageView.test.ts
 */

import { describe, expect, it } from 'vitest';
import { interpolateCount, isTrackablePath, resolvePageView } from './pageView';

describe('resolvePageView', () => {
  it('识别首页与列表页', () => {
    expect(resolvePageView('/')).toEqual({ type: 'home' });
    expect(resolvePageView('/blog')).toEqual({ type: 'blog-list' });
    expect(resolvePageView('/tags')).toEqual({ type: 'tag-list' });
    expect(resolvePageView('/categories')).toEqual({ type: 'category-list' });
  });

  it('识别文章详情并保留 slug', () => {
    expect(resolvePageView('/blog/hello-world')).toEqual({ type: 'post', slug: 'hello-world' });
    expect(resolvePageView('/blog/hello-world/')).toEqual({ type: 'post', slug: 'hello-world' });
    expect(resolvePageView('/blog/%E4%B8%AD%E6%96%87')).toEqual({ type: 'post', slug: '中文' });
  });

  it('识别标签、分类、归档、友链、搜索与订阅', () => {
    expect(resolvePageView('/tag/nextjs')).toEqual({ type: 'tag', slug: 'nextjs' });
    expect(resolvePageView('/category/database')).toEqual({ type: 'category', slug: 'database' });
    expect(resolvePageView('/archive')).toEqual({ type: 'archive' });
    expect(resolvePageView('/links')).toEqual({ type: 'links' });
    expect(resolvePageView('/search')).toEqual({ type: 'search' });
    expect(resolvePageView('/subscribe')).toEqual({ type: 'subscribe' });
  });

  it('未知路径归为 other', () => {
    expect(resolvePageView('/unknown')).toEqual({ type: 'other' });
    expect(resolvePageView('')).toEqual({ type: 'home' });
  });

  it('多段文章路径不误判为文章', () => {
    expect(resolvePageView('/blog/a/b')).toEqual({ type: 'blog-list' });
  });
});

describe('isTrackablePath', () => {
  it('排除错误页与内部资源', () => {
    expect(isTrackablePath('/400')).toBe(false);
    expect(isTrackablePath('/401')).toBe(false);
    expect(isTrackablePath('/403')).toBe(false);
    expect(isTrackablePath('/_next/static/chunk.js')).toBe(false);
    expect(isTrackablePath('/_eo/track')).toBe(false);
    expect(isTrackablePath('/api/blog/list')).toBe(false);
  });

  it('放行公开页面', () => {
    expect(isTrackablePath('/')).toBe(true);
    expect(isTrackablePath('/blog/hello')).toBe(true);
    expect(isTrackablePath('/search')).toBe(true);
  });
});

describe('interpolateCount', () => {
  it('按中文格式插值', () => {
    expect(interpolateCount('本站有 {count} 人来访过', 12345, 'zh-CN')).toBe('本站有 12,345 人来访过');
  });

  it('按英文格式插值', () => {
    expect(interpolateCount('{count} views', 12345, 'en-US')).toBe('12,345 views');
  });
});