/**
 * 本文件验证 Footer 在拿到聚合 UV 后能正确展示访问人数。
 *
 * 文件类型：Vitest 组件测试
 * 用法：pnpm exec vitest run src/components/Common/Footer/Footer.test.tsx
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@/context/I18nContext';
import Footer from './Footer';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('Footer', () => {
  it('展示服务端返回的累计访客数', async () => {
    vi.stubEnv('NEXT_PUBLIC_ANALYTICS_DEV', 'true');
    localStorage.setItem('locale', 'zh-CN');
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ uv: 12345 }),
      })
    );

    render(
      <I18nProvider initialLocale="zh-CN">
        <Footer />
      </I18nProvider>
    );

    expect(await screen.findByText('本站有 12,345 人来访过')).toBeInTheDocument();
  });
});