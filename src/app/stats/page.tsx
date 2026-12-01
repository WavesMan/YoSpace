import type { Metadata } from 'next';
import StatsDashboard from '@/components/Stats/StatsDashboard';
import { getLocalPostsList } from '@/utils/content/local';
import { seoConfig } from '@/utils/seo';

export const metadata: Metadata = {
  title: `访问统计 · ${seoConfig.siteName}`,
  description: '站点访问 PV/UV、来源与文章阅读量统计。',
  robots: { index: false, follow: false },
};

/**
 * 统计面板页。
 *
 * 服务端读取本地文章标题，客户端再按 slug 哈希匹配阅读量；
 * 面板数据全部来自 /_eo/dashboard 的聚合结果。
 */
export default async function StatsPage() {
  const [zhPosts, enPosts] = await Promise.all([
    getLocalPostsList(0, 1000, 'zh-CN'),
    getLocalPostsList(0, 1000, 'en'),
  ]);

  const titles = new Map<string, string>();
  for (const post of enPosts.items) titles.set(post.slug, post.title);
  for (const post of zhPosts.items) titles.set(post.slug, post.title);
  const posts = Array.from(titles, ([slug, title]) => ({ slug, title }));

  return <StatsDashboard posts={posts} />;
}