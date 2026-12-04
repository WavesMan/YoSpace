/** 本文件验证历史读取部分失败时的提示，以及刷新恢复后提示消失。 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import StatsDashboard from './StatsDashboard';

vi.mock('@/context/I18nContext', async () => {
  const { default: translations } = await import('@/locales/zh_CN.json');
  const t = (key: string) => translations.Stats[key.replace('Stats.', '') as keyof typeof translations.Stats] || key;
  return { useI18n: () => ({ locale: 'zh-CN', t }) };
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('历史读取失败显示不完整提示，刷新恢复保留排行并移除提示', async () => {
  const report = {
    ok: true, generatedAt: '2026-12-05T04:00:00Z',
    today: { date: '2026-12-05', pv: 0, uv: 0 },
    site: { uv: 2 }, monthly: { month: '202612', uv: 2 }, posts: {},
    history: [{ date: '2026-12-04', pv: 3, uv: 2 }],
    topPages: [{ name: '/blog/yesterday', count: 3 }], sources: [], devices: [], countries: [], cnProvinces: [],
    range: { from: '2026-11-06', to: '2026-12-05', days: 30, timeZone: 'Asia/Shanghai' },
    historyStatus: { complete: false, unavailableDates: ['2026-12-03'] },
  };
  const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => report })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...report, historyStatus: { complete: true, unavailableDates: [] } }) });
  vi.stubGlobal('fetch', fetch);
  render(<StatsDashboard posts={[]} />);
  expect(await screen.findByText(/部分历史统计暂时无法读取/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /\/blog\/yesterday/ })).toBeInTheDocument();
  expect(screen.getByText(/2026-11-06 至 2026-12-05/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(screen.queryByText(/部分历史统计暂时无法读取/)).not.toBeInTheDocument());
  expect(screen.getByRole('link', { name: /\/blog\/yesterday/ })).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(2);
});
