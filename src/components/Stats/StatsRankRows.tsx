'use client';

/**
 * 本文件渲染统计面板与详情弹窗共用的排行行。
 *
 * 文件类型：前端展示组件
 * 用法：
 *   <StatsRankRows
 *     entries={entries}
 *     maxCount={entries[0]?.count || 0}
 *     formatName={formatName}
 *     formatCount={formatCount}
 *   />
 */

import type { StatEntry } from './types';
import style from './StatsRankRows.module.css';

interface StatsRankRowsProps {
  entries: StatEntry[];
  maxCount: number;
  formatName: (name: string) => string;
  formatCount: (value: number) => string;
}

/** 排行列表，带相对占比条。 */
export default function StatsRankRows({
  entries,
  maxCount,
  formatName,
  formatCount,
}: StatsRankRowsProps) {
  return (
    <ol className={style.list}>
      {entries.map((entry, index) => {
        const width = maxCount > 0 ? Math.max(2, (entry.count / maxCount) * 100) : 0;
        const name = formatName(entry.name);
        return (
          <li key={`${entry.name}-${index}`} className={style.item}>
            <span className={style.bar} style={{ width: `${width}%` }} aria-hidden="true" />
            <span className={style.index}>{index + 1}</span>
            <span className={style.name} title={name}>{name}</span>
            <span className={style.count}>{formatCount(entry.count)}</span>
          </li>
        );
      })}
    </ol>
  );
}