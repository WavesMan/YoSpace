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
 *
 * 说明：条目带有 href 时渲染为新标签页链接，并在名称后显示 ↗ 提示。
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
            {entry.href ? (
              <a
                className={`${style.name} ${style.link}`}
                href={entry.href}
                target="_blank"
                rel="noopener noreferrer"
                title={name}
              >
                <span className={style.nameText}>{name}</span>
                <span className={style.newTabIcon} aria-hidden="true">↗</span>
              </a>
            ) : (
              <span className={style.name} title={name}>
                <span className={style.nameText}>{name}</span>
              </span>
            )}
            <span className={style.count}>{formatCount(entry.count)}</span>
          </li>
        );
      })}
    </ol>
  );
}