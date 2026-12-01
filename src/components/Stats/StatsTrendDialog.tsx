'use client';

/**
 * 本文件实现每日趋势详情弹窗。
 *
 * 文件类型：前端展示组件
 * 用法：
 *   <StatsTrendDialog open={open} history={history} ... />
 *
 * 说明：趋势卡片只展示最近 14 天，完整 30 天在弹窗内以双曲线图展示，
 * 悬浮或键盘左右移动可读取同一天的 PV 与 UV。
 */

import StatsDialog from './StatsDialog';
import StatsTrendChart from './StatsTrendChart';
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
        <StatsTrendChart
          history={history}
          title={title}
          pvLabel={pvLabel}
          uvLabel={uvLabel}
          emptyLabel={emptyLabel}
          dateLabel={dateLabel}
          formatDay={formatDay}
          formatNumber={formatNumber}
          height={280}
        />
      </div>
    </StatsDialog>
  );
}