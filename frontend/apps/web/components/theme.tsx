"use client";

import { Moon, Sun } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useI18n } from "./locale";
import { Button } from "./ui/button";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";

export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "zomeli-theme";

export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t;}}catch(e){}})();`;

type ThemeContextValue = {
  theme: Theme;
  setTheme: (next: Theme) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  theme: "dark",
  setTheme: () => {},
  toggleTheme: () => {},
});

function readStoredTheme(): Theme {
  if (typeof document !== "undefined" && document.documentElement.dataset.theme === "light") {
    return "light";
  }
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("dark");

  const applyTheme = useCallback((next: Theme) => {
    setThemeState(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, []);

  useEffect(() => {
    const initial = readStoredTheme();
    setThemeState(initial);
    document.documentElement.dataset.theme = initial;

    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      const next: Theme = event.newValue === "light" ? "light" : "dark";
      setThemeState(next);
      document.documentElement.dataset.theme = next;
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const toggleTheme = useCallback(() => {
    applyTheme(theme === "light" ? "dark" : "light");
  }, [applyTheme, theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme: applyTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const { t } = useI18n();
  const isLight = theme === "light";
  const label = isLight ? t("theme.switchToDark") : t("theme.switchToLight");

  return (
    <Button
      type="button"
      variant="ghost"
      className={className ?? "theme-toggle shrink-0 px-2"}
      onClick={toggleTheme}
      tooltip={label}
      aria-label={label}
      aria-pressed={isLight}
    >
      <Sun size={16} aria-hidden="true" className="theme-icon-sun" />
      <Moon size={16} aria-hidden="true" className="theme-icon-moon" />
    </Button>
  );
}

export function ThemeSwitcher() {
  const { theme, setTheme } = useTheme();
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-canvas px-3 py-2 text-[13px]">
      <span className="text-text">{t("theme.appearance")}</span>
      <ToggleGroup
        type="single"
        aria-label={t("theme.appearance")}
        value={theme}
        onValueChange={value => { if (value === "dark" || value === "light") setTheme(value); }}
        className="flex items-center gap-1 rounded-md border border-line-soft bg-surface p-0.5"
      >
        <ToggleGroupItem value="dark" asChild>
          <Button
            type="button"
            variant="ghost"
            className={`min-h-7 px-2.5 py-1 text-xs ${theme === "dark" ? "bg-elevated text-ink" : "text-muted"}`}
          >
            <Moon size={13} aria-hidden="true" /> {t("theme.dark")}
          </Button>
        </ToggleGroupItem>
        <ToggleGroupItem value="light" asChild>
          <Button
            type="button"
            variant="ghost"
            className={`min-h-7 px-2.5 py-1 text-xs ${theme === "light" ? "bg-elevated text-ink" : "text-muted"}`}
          >
            <Sun size={13} aria-hidden="true" /> {t("theme.light")}
          </Button>
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}
