'use client';

/**
 * 本文件提供统计面板的通用弹窗外壳。
 *
 * 文件类型：前端展示组件
 * 用法：
 *   <StatsDialog open={open} title="标题" closeLabel="关闭" onClose={close}>
 *     <div>弹窗内容</div>
 *   </StatsDialog>
 *
 * 行为：
 *   - 使用原生 <dialog> 的 showModal，自带焦点圈定与 Escape 关闭。
 *   - 点击遮罩关闭；关闭后焦点由浏览器归还触发元素。
 *   - 打开时锁定背景滚动，关闭后恢复。
 */

import { useEffect, useId, useRef, type ReactNode } from 'react';
import style from './StatsDialog.module.css';

interface StatsDialogProps {
  open: boolean;
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}

/** 统计弹窗外壳。 */
export default function StatsDialog({
  open,
  title,
  closeLabel,
  onClose,
  children,
}: StatsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => onClose();
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      className={style.dialog}
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <div className={style.panel}>
        <header className={style.header}>
          <h2 id={titleId} className={style.title}>{title}</h2>
          <button type="button" className={style.close} onClick={onClose} aria-label={closeLabel}>
            ×
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}