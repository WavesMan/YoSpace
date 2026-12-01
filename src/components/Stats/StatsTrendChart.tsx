'use client';

/**
 * 本文件实现访问趋势双曲线图。
 *
 * 文件类型：前端图表组件
 * 用法：
 *   <StatsTrendChart history={history} title="访问趋势" pvLabel="PV" uvLabel="UV" ... />
 *
 * 设计说明：
 *   - 单一 Y 轴，PV 与 UV 使用同一计数刻度，避免双轴误读。
 *   - 两条曲线使用经过校验的分类色；悬浮与键盘焦点都会显示同一日期的两条数据。
 *   - 图例展示最新值；完整数据同时提供屏幕阅读器可读的数据表。
 */

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { DailyPoint } from './types';
import style from './StatsTrendChart.module.css';

interface StatsTrendChartProps {
  history: DailyPoint[];
  title: string;
  pvLabel: string;
  uvLabel: string;
  emptyLabel: string;
  dateLabel: string;
  formatDay: (value: string) => string;
  formatNumber: (value: number) => string;
  height?: number;
}

interface ChartPoint {
  x: number;
  y: number;
}

/** 把最大值向上取整到 4 的倍数，保证 4 条刻度都是整数。 */
function niceMax(value: number): number {
  const safe = Number.isFinite(value) && value > 0 ? value : 1;
  return Math.max(4, Math.ceil(safe / 4) * 4);
}

/** 用 Catmull-Rom 转三次贝塞尔生成平滑曲线。 */
function smoothPath(points: ChartPoint[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  let path = `M ${points[0].x} ${points[0].y}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const previous = points[index - 1] || points[index];
    const current = points[index];
    const next = points[index + 1];
    const after = points[index + 2] || next;
    const cp1x = current.x + (next.x - previous.x) / 6;
    const cp1y = current.y + (next.y - previous.y) / 6;
    const cp2x = next.x - (after.x - current.x) / 6;
    const cp2y = next.y - (after.y - current.y) / 6;
    path += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)} ${cp2x.toFixed(2)} ${cp2y.toFixed(2)} ${next.x.toFixed(2)} ${next.y.toFixed(2)}`;
  }
  return path;
}

/** 访问趋势双曲线图。 */
export default function StatsTrendChart({
  history,
  title,
  pvLabel,
  uvLabel,
  emptyLabel,
  dateLabel,
  formatDay,
  formatNumber,
  height = 240,
}: StatsTrendChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [width, setWidth] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const chartHeight = height;
  const rawId = useId().replace(/:/g, '');
  const gradientId = `trend-gradient-${rawId}`;
  const clipId = `trend-clip-${rawId}`;

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => setWidth(Math.max(280, element.clientWidth));
    update();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const latest = history[history.length - 1];
  const maxValue = useMemo(
    () => niceMax(Math.max(1, ...history.flatMap((point) => [point.pv, point.uv]))),
    [history]
  );

  const margin = { top: 14, right: 16, bottom: 28, left: 48 };
  const plotWidth = Math.max(120, width - margin.left - margin.right);
  const plotHeight = Math.max(80, chartHeight - margin.top - margin.bottom);
  const xFor = (index: number) =>
    margin.left + (history.length <= 1 ? plotWidth / 2 : (index / (history.length - 1)) * plotWidth);
  const yFor = (value: number) =>
    margin.top + plotHeight - (Math.min(Math.max(value, 0), maxValue) / maxValue) * plotHeight;

  const pvPoints = history.map((point, index) => ({ x: xFor(index), y: yFor(point.pv) }));
  const uvPoints = history.map((point, index) => ({ x: xFor(index), y: yFor(point.uv) }));
  const pvPath = smoothPath(pvPoints);
  const uvPath = smoothPath(uvPoints);
  const bottom = margin.top + plotHeight;
  const areaPath = pvPoints.length > 0
    ? `${pvPath} L ${pvPoints[pvPoints.length - 1].x.toFixed(2)} ${bottom.toFixed(2)} L ${pvPoints[0].x.toFixed(2)} ${bottom.toFixed(2)} Z`
    : '';
  const yTicks = [0, 1, 2, 3, 4].map((index) => Math.round((maxValue / 4) * index));
  const labelStep = Math.max(1, Math.ceil(history.length / 6));
  const xLabels = history
    .map((point, index) => ({ index, label: formatDay(point.date) }))
    .filter(({ index }) => index % labelStep === 0 || index === history.length - 1);

  const hoverPoint = hoverIndex !== null ? history[hoverIndex] : null;
  const tooltipLeft = hoverIndex !== null
    ? Math.min(Math.max(margin.left + xFor(hoverIndex), 84), Math.max(84, width - 84))
    : 0;

  /** 根据指针位置吸附到最近日期。 */
  const handlePointerMove = (event: PointerEvent<SVGRectElement>) => {
    const svg = svgRef.current;
    if (!svg || history.length === 0) return;
    const rect = svg.getBoundingClientRect();
    const relativeX = event.clientX - rect.left - margin.left;
    const ratio = plotWidth <= 0 ? 0 : relativeX / plotWidth;
    const index = Math.round(ratio * (history.length - 1));
    setHoverIndex(Math.min(history.length - 1, Math.max(0, index)));
  };

  /** 键盘左右移动读数，Escape 关闭读数。 */
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (history.length === 0) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      setHoverIndex((current) => {
        const base = current ?? history.length - 1;
        return Math.min(history.length - 1, Math.max(0, base + (event.key === 'ArrowRight' ? 1 : -1)));
      });
    } else if (event.key === 'Escape') {
      setHoverIndex(null);
    }
  };

  return (
    <div className={style.root}>
      <div className={style.legend} aria-hidden="true">
        <span className={style.legendItem}>
          <span className={style.legendLinePv} />
          {pvLabel}
          {latest ? <strong className={style.legendValue}>{formatNumber(latest.pv)}</strong> : null}
        </span>
        <span className={style.legendItem}>
          <span className={style.legendLineUv} />
          {uvLabel}
          {latest ? <strong className={style.legendValue}>{formatNumber(latest.uv)}</strong> : null}
        </span>
      </div>

      {history.length === 0 ? (
        <p className={style.empty}>{emptyLabel}</p>
      ) : (
        <div
          ref={containerRef}
          className={style.chartBox}
          style={{ height: chartHeight }}
          tabIndex={0}
          role="img"
          aria-label={title}
          onKeyDown={handleKeyDown}
          onFocus={() => setHoverIndex(history.length - 1)}
          onBlur={() => setHoverIndex(null)}
        >
          {width > 0 ? (
            <svg
              ref={svgRef}
              className={style.svg}
              width={width}
              height={chartHeight}
              viewBox={`0 0 ${width} ${chartHeight}`}
              aria-hidden="true"
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" style={{ stopColor: 'var(--chart-pv)', stopOpacity: 0.16 }} />
                  <stop offset="100%" style={{ stopColor: 'var(--chart-pv)', stopOpacity: 0.01 }} />
                </linearGradient>
                <clipPath id={clipId}>
                  <rect x={margin.left} y={margin.top} width={plotWidth} height={plotHeight} />
                </clipPath>
              </defs>

              {yTicks.map((tick) => (
                <g key={tick}>
                  <line
                    x1={margin.left}
                    x2={margin.left + plotWidth}
                    y1={yFor(tick)}
                    y2={yFor(tick)}
                    className={style.gridLine}
                  />
                  <text x={margin.left - 8} y={yFor(tick) + 3} textAnchor="end" className={style.axisText}>
                    {formatNumber(tick)}
                  </text>
                </g>
              ))}
              <line
                x1={margin.left}
                x2={margin.left + plotWidth}
                y1={bottom}
                y2={bottom}
                className={style.axisLine}
              />
              {xLabels.map(({ index, label }) => (
                <text
                  key={`${index}-${label}`}
                  x={xFor(index)}
                  y={chartHeight - 8}
                  textAnchor={index === 0 ? 'start' : index === history.length - 1 ? 'end' : 'middle'}
                  className={style.axisText}
                >
                  {label}
                </text>
              ))}

              <g clipPath={`url(#${clipId})`}>
                <path d={areaPath} fill={`url(#${gradientId})`} />
                <path d={pvPath} className={style.pvLine} />
                <path d={uvPath} className={style.uvLine} />
              </g>

              {hoverIndex !== null ? (
                <g>
                  <line
                    x1={xFor(hoverIndex)}
                    x2={xFor(hoverIndex)}
                    y1={margin.top}
                    y2={bottom}
                    className={style.crosshair}
                  />
                  <circle cx={pvPoints[hoverIndex].x} cy={pvPoints[hoverIndex].y} r="4" className={style.pvDot} />
                  <circle cx={uvPoints[hoverIndex].x} cy={uvPoints[hoverIndex].y} r="4" className={style.uvDot} />
                </g>
              ) : null}

              <rect
                x={margin.left}
                y={margin.top}
                width={plotWidth}
                height={plotHeight}
                fill="transparent"
                onPointerMove={handlePointerMove}
                onPointerLeave={() => setHoverIndex(null)}
              />
            </svg>
          ) : null}

          {hoverPoint ? (
            <div className={style.tooltip} style={{ left: `${tooltipLeft}px` }}>
              <div className={style.tooltipDate}>{formatDay(hoverPoint.date)}</div>
              <div className={style.tooltipRow}>
                <span className={style.tooltipKeyPv} />
                <strong>{formatNumber(hoverPoint.pv)}</strong>
                <span>{pvLabel}</span>
              </div>
              <div className={style.tooltipRow}>
                <span className={style.tooltipKeyUv} />
                <strong>{formatNumber(hoverPoint.uv)}</strong>
                <span>{uvLabel}</span>
              </div>
            </div>
          ) : null}
        </div>
      )}

      <table className={style.srOnly}>
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{dateLabel}</th>
            <th scope="col">{pvLabel}</th>
            <th scope="col">{uvLabel}</th>
          </tr>
        </thead>
        <tbody>
          {history.map((point) => (
            <tr key={point.date}>
              <td>{formatDay(point.date)}</td>
              <td>{formatNumber(point.pv)}</td>
              <td>{formatNumber(point.uv)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}