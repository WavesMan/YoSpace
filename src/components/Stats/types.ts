/**
 * 本文件定义统计面板与弹窗共用的数据类型。
 *
 * 文件类型：前端类型模块
 */

/** 排行条目：名称、聚合数量与可选跳转地址。 */
export interface StatEntry {
  name: string;
  count: number;
  href?: string;
}

/** 每日趋势点。 */
export interface DailyPoint {
  date: string;
  pv: number;
  uv: number;
}

/** 城市条目。 */
export interface CityEntry {
  name: string;
  count: number;
}

/** 中国省级行政区条目，附带城市明细。 */
export interface ProvinceEntry {
  code: string;
  name: string;
  count: number;
  cities: CityEntry[];
}