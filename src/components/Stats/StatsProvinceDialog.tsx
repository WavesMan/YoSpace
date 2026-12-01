'use client';

/**
 * 本文件实现国内省份统计弹窗。
 *
 * 文件类型：前端展示组件
 * 用法：
 *   <StatsProvinceDialog open={open} title="国内省份" provinces={provinces} ... />
 *
 * 行为：
 *   - 第一层展示省级行政区，超过 10 项时提供搜索。
 *   - 点击「城市」进入第二层，查看该省 EO 返回的城市明细；可返回省份列表。
 */

import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '@/context/I18nContext';
import StatsDialog from './StatsDialog';
import StatsRankRows from './StatsRankRows';
import { provinceLabel } from './provinces';
import type { ProvinceEntry } from './types';
import style from './StatsProvinceDialog.module.css';

interface StatsProvinceDialogProps {
  open: boolean;
  title: string;
  provinces: ProvinceEntry[];
  formatCount: (value: number) => string;
  onClose: () => void;
}

/** 国内省份与城市明细弹窗。 */
export default function StatsProvinceDialog({
  open,
  title,
  provinces,
  formatCount,
  onClose,
}: StatsProvinceDialogProps) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState('');
  const [selectedCode, setSelectedCode] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setSelectedCode(null);
    }
  }, [open]);

  const selected = useMemo(
    () => provinces.find((province) => province.code === selectedCode) || null,
    [provinces, selectedCode]
  );

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return provinces;
    return provinces.filter((province) =>
      provinceLabel(province.code, province.name, locale).toLowerCase().includes(keyword)
    );
  }, [locale, provinces, query]);

  const maxCount = provinces[0]?.count || 0;
  const dialogTitle = selected
    ? `${provinceLabel(selected.code, selected.name, locale)} · ${t('Stats.Cities')}`
    : title;

  return (
    <StatsDialog open={open} title={dialogTitle} closeLabel={t('Stats.Close')} onClose={onClose}>
      {selected ? (
        <div className={style.body}>
          <button type="button" className={style.back} onClick={() => setSelectedCode(null)}>
            ← {t('Stats.BackToProvinces')}
          </button>
          {selected.cities.length === 0 ? (
            <p className={style.empty}>{t('Stats.Empty')}</p>
          ) : (
            <StatsRankRows
              entries={selected.cities.map((city) => ({ name: city.name, count: city.count }))}
              maxCount={selected.cities[0]?.count || 0}
              formatName={(name) => (!name || name === 'unknown' ? t('Stats.UnknownCity') : name)}
              formatCount={formatCount}
            />
          )}
        </div>
      ) : (
        <>
          {provinces.length > 10 ? (
            <div className={style.searchRow}>
              <input
                type="search"
                className={style.search}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('Stats.SearchPlaceholder')}
                aria-label={t('Stats.SearchPlaceholder')}
              />
            </div>
          ) : null}
          <div className={style.body}>
            {provinces.length === 0 ? (
              <p className={style.empty}>{t('Stats.Empty')}</p>
            ) : filtered.length === 0 ? (
              <p className={style.empty}>{t('Stats.NoMatch')}</p>
            ) : (
              <ol className={style.list}>
                {filtered.map((province, index) => {
                  const label = provinceLabel(province.code, province.name, locale);
                  const width = maxCount > 0 ? Math.max(2, (province.count / maxCount) * 100) : 0;
                  return (
                    <li key={province.code} className={style.item}>
                      <span className={style.bar} style={{ width: `${width}%` }} aria-hidden="true" />
                      <span className={style.index}>{index + 1}</span>
                      <span className={style.name} title={label}>{label}</span>
                      <span className={style.count}>{formatCount(province.count)}</span>
                      {province.cities.length > 0 ? (
                        <button
                          type="button"
                          className={style.cityButton}
                          onClick={() => setSelectedCode(province.code)}
                        >
                          {t('Stats.ViewCities')}
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </>
      )}
    </StatsDialog>
  );
}