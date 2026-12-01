'use client';

/**
 * 本文件实现访问统计面板。
 *
 * 文件类型：前端客户端组件
 * 用法：由 /stats 页面渲染，并传入本地文章列表：
 *   <StatsDashboard posts={[{ slug, title }]} />
 *
 * 数据来源：
 *   - /_eo/dashboard 返回今日、历史趋势、来源、地区、设备与文章阅读量聚合结果。
 *   - 文章阅读量按 slug 的 SHA-256 前 16 位匹配，与边缘函数写入的 post_<hash> 一致。
 *   - 国内省份与国外国家拆分展示；省份可进入第二层查看城市明细。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useI18n } from '@/context/I18nContext';
import { sha256Hex } from '@/utils/analytics/hash';
import StatsDetailDialog from './StatsDetailDialog';
import StatsProvinceDialog from './StatsProvinceDialog';
import StatsRankRows from './StatsRankRows';
import StatsTrendDialog from './StatsTrendDialog';
import { provinceLabel } from './provinces';
import type { DailyPoint, ProvinceEntry, StatEntry } from './types';
import style from './StatsDashboard.module.css';

interface DashboardData {
  ok: boolean;
  generatedAt: string;
  today: {
    date: string;
    pv: number;
    uv: number;
    paths: Record<string, number>;
    refs: Record<string, number>;
    countries: Record<string, number>;
    devices: Record<string, number>;
  };
  history: DailyPoint[];
  site: { uv: number };
  monthly: { month: string; uv: number };
  posts: Record<string, number>;
  topPages: StatEntry[];
  sources: StatEntry[];
  countries: StatEntry[];
  devices: StatEntry[];
  cnProvinces: ProvinceEntry[];
}

interface PostSummary {
  slug: string;
  title: string;
}

interface StatsDashboardProps {
  posts: PostSummary[];
}

type LoadStatus = 'loading' | 'ready' | 'error';

/** 统计卡片。 */
function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <article className={style.statCard}>
      <span className={style.statLabel}>{label}</span>
      <strong className={style.statValue}>{value}</strong>
    </article>
  );
}

/** 排行卡片：前 5 项 + 查看全部弹窗。 */
function RankList({
  title,
  entries,
  emptyLabel,
  formatName,
  formatCount,
  viewAllTemplate,
  searchPlaceholder,
  noMatchLabel,
  closeLabel,
}: {
  title: string;
  entries: StatEntry[];
  emptyLabel: string;
  formatName: (name: string) => string;
  formatCount: (value: number) => string;
  viewAllTemplate: string;
  searchPlaceholder: string;
  noMatchLabel: string;
  closeLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const visible = entries.slice(0, 5);
  const maxCount = entries[0]?.count || 0;

  return (
    <section className={style.card}>
      <h2 className={style.cardTitle}>{title}</h2>
      {entries.length === 0 ? (
        <p className={style.empty}>{emptyLabel}</p>
      ) : (
        <>
          <StatsRankRows
            entries={visible}
            maxCount={maxCount}
            formatName={formatName}
            formatCount={formatCount}
          />
          {entries.length > 5 ? (
            <button type="button" className={style.viewAll} onClick={() => setOpen(true)}>
              {viewAllTemplate.replace('{count}', formatCount(entries.length))}
            </button>
          ) : null}
        </>
      )}
      <StatsDetailDialog
        open={open}
        title={title}
        entries={entries}
        emptyLabel={emptyLabel}
        searchPlaceholder={searchPlaceholder}
        noMatchLabel={noMatchLabel}
        closeLabel={closeLabel}
        formatName={formatName}
        formatCount={formatCount}
        onClose={() => setOpen(false)}
      />
    </section>
  );
}

/** 国内省份卡片：前 5 个省份 + 省份/城市两级弹窗。 */
function ProvinceCard({
  title,
  entries,
  emptyLabel,
  formatCount,
  viewAllTemplate,
}: {
  title: string;
  entries: ProvinceEntry[];
  emptyLabel: string;
  formatCount: (value: number) => string;
  viewAllTemplate: string;
}) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const visible = entries.slice(0, 5);
  const maxCount = entries[0]?.count || 0;
  const nameMap = useMemo(
    () => Object.fromEntries(entries.map((province) => [province.code, province.name])),
    [entries]
  );
  const formatName = useCallback(
    (code: string) => provinceLabel(code, nameMap[code] || code, locale),
    [locale, nameMap]
  );

  return (
    <section className={style.card}>
      <h2 className={style.cardTitle}>{title}</h2>
      {entries.length === 0 ? (
        <p className={style.empty}>{emptyLabel}</p>
      ) : (
        <>
          <StatsRankRows
            entries={visible.map((province) => ({ name: province.code, count: province.count }))}
            maxCount={maxCount}
            formatName={formatName}
            formatCount={formatCount}
          />
          {entries.length > 5 ? (
            <button type="button" className={style.viewAll} onClick={() => setOpen(true)}>
              {viewAllTemplate.replace('{count}', formatCount(entries.length))}
            </button>
          ) : null}
        </>
      )}
      <StatsProvinceDialog
        open={open}
        title={title}
        provinces={entries}
        formatCount={formatCount}
        onClose={() => setOpen(false)}
      />
    </section>
  );
}

/** 访问统计面板。 */
export default function StatsDashboard({ posts }: StatsDashboardProps) {
  const { t, locale } = useI18n();
  const [data, setData] = useState<DashboardData | null>(null);
  const [postRows, setPostRows] = useState<StatEntry[]>([]);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [trendOpen, setTrendOpen] = useState(false);

  const formatNumber = useCallback(
    (value: number) => new Intl.NumberFormat(locale).format(value),
    [locale]
  );

  const regionNames = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: 'region' });
    } catch {
      return null;
    }
  }, [locale]);

  const formatCountry = useCallback(
    (code: string) => {
      if (!code || code === 'unknown') return t('Stats.Unknown');
      return regionNames?.of(code) || code;
    },
    [regionNames, t]
  );

  const formatSource = useCallback(
    (name: string) => {
      if (name === 'direct') return t('Stats.Direct');
      if (name === 'internal') return t('Stats.Internal');
      if (!name || name === 'unknown') return t('Stats.Unknown');
      return name;
    },
    [t]
  );

  const formatDevice = useCallback(
    (name: string) => {
      const labels: Record<string, string> = {
        mobile: t('Stats.DeviceMobile'),
        tablet: t('Stats.DeviceTablet'),
        desktop: t('Stats.DeviceDesktop'),
      };
      return labels[name] || t('Stats.Unknown');
    },
    [t]
  );

  const formatDay = useCallback(
    (value: string) => {
      const date = new Date(`${value}T00:00:00`);
      if (Number.isNaN(date.getTime())) return value;
      return date.toLocaleDateString(locale, { month: 'numeric', day: 'numeric' });
    },
    [locale]
  );

  const formatTime = useCallback(
    (value: string) => {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '-';
      return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    },
    [locale]
  );

  const load = useCallback(
    async (isRefresh = false) => {
      if (!isRefresh) setStatus('loading');
      setIsRefreshing(true);
      setRefreshError(false);
      try {
        const response = await fetch('/_eo/dashboard', { cache: 'no-store' });
        if (!response.ok) throw new Error(`dashboard ${response.status}`);
        const next = (await response.json()) as DashboardData;

        let rows: StatEntry[] = [];
        try {
          const matched = await Promise.all(
            posts.map(async (post) => {
              const hash = (await sha256Hex(post.slug)).slice(0, 16);
              return { name: post.title, count: Number(next.posts?.[hash]) || 0 };
            })
          );
          rows = matched
            .filter((row) => row.count > 0)
            .sort((left, right) => right.count - left.count)
            .slice(0, 50);
        } catch {
          rows = [];
        }

        setData(next);
        setPostRows(rows);
        setStatus('ready');
      } catch {
        if (isRefresh) setRefreshError(true);
        else setStatus('error');
      } finally {
        setIsRefreshing(false);
      }
    },
    [posts]
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (status === 'error') {
    return (
      <div className={style.page}>
        <div className={style.errorBox} role="alert">
          <h1 className={style.title}>{t('Stats.Title')}</h1>
          <p className={style.subtitle}>{t('Stats.Error')}</p>
          <button type="button" className={style.refresh} onClick={() => void load()}>
            {t('Stats.Retry')}
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className={style.page} aria-busy="true">
        <header className={style.header}>
          <div>
            <h1 className={style.title}>{t('Stats.Title')}</h1>
            <p className={style.subtitle}>{t('Stats.Loading')}</p>
          </div>
        </header>
        <div className={style.cards}>
          {[0, 1, 2, 3].map((item) => <div key={item} className={style.skeletonCard} />)}
        </div>
        <div className={style.skeletonBlock} />
        <div className={style.grid}>
          <div className={style.skeletonBlock} />
          <div className={style.skeletonBlock} />
        </div>
      </div>
    );
  }

  const visibleHistory = data.history.slice(-14);
  const maxTrend = Math.max(1, ...visibleHistory.map((point) => Math.max(point.pv, point.uv)));
  const barHeight = (value: number) => `${value <= 0 ? 0 : Math.max(3, (value / maxTrend) * 100)}%`;
  const foreignCountries = (data.countries || []).filter((entry) => entry.name !== 'CN');

  return (
    <div className={style.page} aria-busy={isRefreshing}>
      <header className={style.header}>
        <div>
          <h1 className={style.title}>{t('Stats.Title')}</h1>
          <p className={style.subtitle}>{t('Stats.Subtitle')}</p>
        </div>
        <div className={style.headerActions}>
          <span className={style.updated}>
            {t('Stats.UpdatedAt').replace('{time}', formatTime(data.generatedAt))}
          </span>
          <button
            type="button"
            className={style.refresh}
            onClick={() => void load(true)}
            disabled={isRefreshing}
          >
            {isRefreshing ? t('Stats.Refreshing') : t('Stats.Refresh')}
          </button>
        </div>
      </header>

      {refreshError ? <p className={style.refreshError} role="status">{t('Stats.RefreshError')}</p> : null}

      <div className={style.cards}>
        <StatCard label={t('Stats.TotalVisitors')} value={formatNumber(data.site.uv)} />
        <StatCard label={t('Stats.TodayPV')} value={formatNumber(data.today.pv)} />
        <StatCard label={t('Stats.TodayUV')} value={formatNumber(data.today.uv)} />
        <StatCard label={t('Stats.MonthUV')} value={formatNumber(data.monthly.uv)} />
      </div>

      <section className={`${style.card} ${style.trendCard}`}>
        <div className={style.cardHeader}>
          <h2 className={style.cardTitle}>{t('Stats.TrendTitle')}</h2>
          <div className={style.legend}>
            <span className={style.legendItem}><i className={style.dotPv} />{t('Stats.PV')}</span>
            <span className={style.legendItem}><i className={style.dotUv} />{t('Stats.UV')}</span>
          </div>
        </div>
        {visibleHistory.length === 0 ? (
          <p className={style.empty}>{t('Stats.Empty')}</p>
        ) : (
          <div className={style.trend} role="img" aria-label={t('Stats.TrendTitle')}>
            {visibleHistory.map((point) => (
              <div
                key={point.date}
                className={style.trendColumn}
                title={`${point.date} · PV ${formatNumber(point.pv)} · UV ${formatNumber(point.uv)}`}
              >
                <div className={style.trendBars}>
                  <span className={style.barPv} style={{ height: barHeight(point.pv) }} />
                  <span className={style.barUv} style={{ height: barHeight(point.uv) }} />
                </div>
                <span className={style.trendLabel}>{formatDay(point.date)}</span>
              </div>
            ))}
          </div>
        )}
        {data.history.length > 14 ? (
          <button type="button" className={style.viewAll} onClick={() => setTrendOpen(true)}>
            {t('Stats.TrendAll').replace('{count}', formatNumber(data.history.length))}
          </button>
        ) : null}
        <StatsTrendDialog
          open={trendOpen}
          history={data.history}
          title={t('Stats.TrendTitle')}
          closeLabel={t('Stats.Close')}
          emptyLabel={t('Stats.Empty')}
          dateLabel={t('Stats.Date')}
          pvLabel={t('Stats.PV')}
          uvLabel={t('Stats.UV')}
          formatDay={formatDay}
          formatNumber={formatNumber}
          onClose={() => setTrendOpen(false)}
        />
      </section>

      <div className={style.grid}>
        <RankList
          title={t('Stats.TopPages')}
          entries={data.topPages}
          emptyLabel={t('Stats.Empty')}
          formatName={(name) => name}
          formatCount={formatNumber}
          viewAllTemplate={t('Stats.ViewAll')}
          searchPlaceholder={t('Stats.SearchPlaceholder')}
          noMatchLabel={t('Stats.NoMatch')}
          closeLabel={t('Stats.Close')}
        />
        <RankList
          title={t('Stats.Sources')}
          entries={data.sources}
          emptyLabel={t('Stats.Empty')}
          formatName={formatSource}
          formatCount={formatNumber}
          viewAllTemplate={t('Stats.ViewAll')}
          searchPlaceholder={t('Stats.SearchPlaceholder')}
          noMatchLabel={t('Stats.NoMatch')}
          closeLabel={t('Stats.Close')}
        />
        <RankList
          title={t('Stats.Devices')}
          entries={data.devices}
          emptyLabel={t('Stats.Empty')}
          formatName={formatDevice}
          formatCount={formatNumber}
          viewAllTemplate={t('Stats.ViewAll')}
          searchPlaceholder={t('Stats.SearchPlaceholder')}
          noMatchLabel={t('Stats.NoMatch')}
          closeLabel={t('Stats.Close')}
        />
        <RankList
          title={t('Stats.TopPosts')}
          entries={postRows}
          emptyLabel={t('Stats.Empty')}
          formatName={(name) => name}
          formatCount={formatNumber}
          viewAllTemplate={t('Stats.ViewAll')}
          searchPlaceholder={t('Stats.SearchPlaceholder')}
          noMatchLabel={t('Stats.NoMatch')}
          closeLabel={t('Stats.Close')}
        />
        <ProvinceCard
          title={t('Stats.CnProvinces')}
          entries={data.cnProvinces || []}
          emptyLabel={t('Stats.Empty')}
          formatCount={formatNumber}
          viewAllTemplate={t('Stats.ViewAll')}
        />
        <RankList
          title={t('Stats.ForeignCountries')}
          entries={foreignCountries}
          emptyLabel={t('Stats.Empty')}
          formatName={formatCountry}
          formatCount={formatNumber}
          viewAllTemplate={t('Stats.ViewAll')}
          searchPlaceholder={t('Stats.SearchPlaceholder')}
          noMatchLabel={t('Stats.NoMatch')}
          closeLabel={t('Stats.Close')}
        />
      </div>
    </div>
  );
}