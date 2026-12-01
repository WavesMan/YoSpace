'use client';

/**
 * 本文件实现统计排行详情弹窗。
 *
 * 文件类型：前端展示组件
 * 用法：
 *   <StatsDetailDialog open={open} title="热门页面" entries={entries} ... />
 *
 * 行为：
 *   - 卡片只展示前 5 项，更多数据在本弹窗中滚动查看。
 *   - 超过 10 项时提供搜索框，过滤后即时展示。
 */

import { useEffect, useMemo, useState } from 'react';
import StatsDialog from './StatsDialog';
import StatsRankRows from './StatsRankRows';
import type { StatEntry } from './types';
import style from './StatsDetailDialog.module.css';

interface StatsDetailDialogProps {
  open: boolean;
  title: string;
  entries: StatEntry[];
  emptyLabel: string;
  searchPlaceholder: string;
  noMatchLabel: string;
  closeLabel: string;
  formatName: (name: string) => string;
  formatCount: (value: number) => string;
  onClose: () => void;
}

/** 排行详情弹窗。 */
export default function StatsDetailDialog({
  open,
  title,
  entries,
  emptyLabel,
  searchPlaceholder,
  noMatchLabel,
  closeLabel,
  formatName,
  formatCount,
  onClose,
}: StatsDetailDialogProps) {
  const [query, setQuery] = useState('');
  const searchable = entries.length > 10;
  const maxCount = entries[0]?.count || 0;

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return entries;
    return entries.filter((entry) => formatName(entry.name).toLowerCase().includes(keyword));
  }, [entries, formatName, query]);

  return (
    <StatsDialog open={open} title={title} closeLabel={closeLabel} onClose={onClose}>
      {searchable ? (
        <div className={style.searchRow}>
          <input
            type="search"
            className={style.search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
          />
        </div>
      ) : null}
      <div className={style.body}>
        {entries.length === 0 ? (
          <p className={style.empty}>{emptyLabel}</p>
        ) : filtered.length === 0 ? (
          <p className={style.empty}>{noMatchLabel}</p>
        ) : (
          <StatsRankRows
            entries={filtered}
            maxCount={maxCount}
            formatName={formatName}
            formatCount={formatCount}
          />
        )}
      </div>
    </StatsDialog>
  );
}