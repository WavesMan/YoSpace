'use client';

/**
 * 本文件实现每日趋势详情弹窗。
 *
 * 文件类型：前端展示组件
 * 用法：
 *   <StatsTrendDialog open={open} history={history} ... />
 *
 * 说明：趋势卡片只展示最近 14 天，完整 30 天在这里以表格滚动展示。
 */

import StatsDialog from './StatsDialog';
import type { DailyPoint } from './types';
import style from './StatsTrendDialog.module.css';

interface StatsTrendDialogProps {
  open: boolean;
  history: DailyPoint[];
  title: string;
  closeLabel: string;
  emptyLabel: string;
  dateLabel: string;
  pvLabel: string;
  uvLabel: string;
  formatDay: (value: string) => string;
  formatNumber: (value: number) => string;
  onClose: () => void;
}

/** 每日趋势详情弹窗。 */
export default function StatsTrendDialog({
  open,
  history,
  title,
  closeLabel,
  emptyLabel,
  dateLabel,
  pvLabel,
  uvLabel,
  formatDay,
  formatNumber,
  onClose,
}: StatsTrendDialogProps) {
  return (
    <StatsDialog open={open} title={title} closeLabel={closeLabel} onClose={onClose}>
      <div className={style.body}>
        {history.length === 0 ? (
          <p className={style.empty}>{emptyLabel}</p>
        ) : (
          <table className={style.table}>
            <thead>
              <tr>
                <th scope="col" className={style.th}>{dateLabel}</th>
                <th scope="col" className={`${style.th} ${style.number}`}>{pvLabel}</th>
                <th scope="col" className={`${style.th} ${style.number}`}>{uvLabel}</th>
              </tr>
            </thead>
            <tbody>
              {history.map((point) => (
                <tr key={point.date}>
                  <td className={style.td}>{formatDay(point.date)}</td>
                  <td className={`${style.td} ${style.number}`}>{formatNumber(point.pv)}</td>
                  <td className={`${style.td} ${style.number}`}>{formatNumber(point.uv)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </StatsDialog>
  );
}