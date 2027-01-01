import { THEME } from "@excalidraw/excalidraw";
import { useEffect, useLayoutEffect, useState } from "react";

import type { Theme } from "@excalidraw/element/types";

import { STORAGE_KEYS } from "./app_constants";

/**
 * 定制：首次进入（或从旧版本升级后首次进入）默认使用暗色模式。
 * 用单独的标记位记录「已应用过默认暗色」，之后仍尊重用户在「设置 → 主题」里的选择。
 */
export const WB_THEME_DARK_DEFAULT_KEY = "wb-theme-default-dark";

const getDarkThemeMediaQuery = (): MediaQueryList | undefined =>
  window.matchMedia?.("(prefers-color-scheme: dark)");

const getInitialAppTheme = (): Theme | "system" => {
  try {
    const migrated = localStorage.getItem(WB_THEME_DARK_DEFAULT_KEY);
    if (!migrated) {
      return THEME.DARK;
    }
    const stored = localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_THEME);
    return (stored as Theme | "system" | null) || THEME.DARK;
  } catch {
    return THEME.DARK;
  }
};

/**
 * 定制：同步浏览器图标与 theme-color，跟随深浅色主题
 * （暗色主题用白色标记 favicon，浅色主题用黑色标记 favicon）
 */
export const syncThemeAssets = (theme: Theme) => {
  try {
    const dark = theme === THEME.DARK;
    document
      .querySelectorAll<HTMLLinkElement>("link[data-wb-favicon]")
      .forEach((link) => {
        const size = link.getAttribute("data-wb-favicon");
        if (size) {
          link.href = `/favicon-${size}${dark ? "-dark" : ""}.png`;
        }
      });
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (meta) {
      meta.content = dark ? "#16161a" : "#f6f6f9";
    }
  } catch {
    // ignore
  }
};

export const useHandleAppTheme = () => {
  const [appTheme, setAppTheme] = useState<Theme | "system">(getInitialAppTheme);
  const [editorTheme, setEditorTheme] = useState<Theme>(THEME.DARK);

  useEffect(() => {
    const mediaQuery = getDarkThemeMediaQuery();

    const handleChange = (e: MediaQueryListEvent) => {
      const nextTheme = e.matches ? THEME.DARK : THEME.LIGHT;
      setEditorTheme(nextTheme);
      syncThemeAssets(nextTheme);
    };

    if (appTheme === "system") {
      mediaQuery?.addEventListener("change", handleChange);
    }

    return () => {
      mediaQuery?.removeEventListener("change", handleChange);
    };
  }, [appTheme]);

  useLayoutEffect(() => {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_THEME, appTheme);
    localStorage.setItem(WB_THEME_DARK_DEFAULT_KEY, "1");

    if (appTheme === "system") {
      const nextTheme = getDarkThemeMediaQuery()?.matches
        ? THEME.DARK
        : THEME.LIGHT;
      setEditorTheme(nextTheme);
      syncThemeAssets(nextTheme);
    } else {
      setEditorTheme(appTheme);
      syncThemeAssets(appTheme);
    }
  }, [appTheme]);

  return { editorTheme, appTheme, setAppTheme };
};
