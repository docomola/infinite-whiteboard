/**
 * 万象工坊：顶栏（第一排菜单栏）扩展插槽。
 *
 * 脑图模式的结构按钮（思维导图 / 逻辑图 / 组织图）与笔记本模式的视图按钮（编辑 / 预览）
 * 不在画布上悬浮，而是通过 Portal 放进顶栏第一排的 `.wb-topbar__extra` 插槽里，
 * 与 文件 / 编辑 / 页面 / 视图 / 设置 / 帮助 菜单在同一行。
 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import type { ReactNode } from "react";

let slotEl: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** 顶栏插槽挂载 / 卸载时调用（作为 ref 回调）。 */
export const setTopbarExtraSlot = (el: HTMLElement | null): void => {
  if (slotEl === el) {
    return;
  }
  slotEl = el;
  listeners.forEach((fn) => fn());
};

export const getTopbarExtraSlot = (): HTMLElement | null => slotEl;

export const subscribeTopbarExtraSlot = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** 取得当前顶栏插槽元素（随插槽挂载 / 卸载更新）。 */
export const useTopbarExtraSlot = (): HTMLElement | null => {
  const [el, setEl] = useState<HTMLElement | null>(() => slotEl);
  useEffect(() => {
    setEl(slotEl);
    return subscribeTopbarExtraSlot(() => setEl(slotEl));
  }, []);
  return el;
};

/** 把模式专属按钮渲染到顶栏第一排（插槽未挂载时不渲染）。 */
export const TopbarExtra = ({ children }: { children: ReactNode }) => {
  const slot = useTopbarExtraSlot();
  if (!slot) {
    return null;
  }
  return createPortal(children, slot);
};
