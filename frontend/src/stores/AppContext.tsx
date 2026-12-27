import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { BRAND_CONFIG, resolveSiteName } from '../config/brand';
import { api, getStoredToken, setStoredToken } from '../services/api';
import { User } from '../types';

export type AppTheme = 'light' | 'dark' | 'nordic' | 'matcha' | 'rosewood' | 'tokyo';
export type UiMode = 'vip' | 'classic';
export type AmbientEffect = 'none' | 'snow' | 'sakura' | 'apricot' | 'stardust';
type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ArtisticThemeOption {
  id: AppTheme;
  name: string;
  subtitle: string;
  bgSwatch: string;
  accentSwatch: string;
  isDark: boolean;
}

export interface AmbientEffectOption {
  id: AmbientEffect;
  name: string;
  subtitle: string;
  swatch: string;
}

export const ARTISTIC_THEMES: ArtisticThemeOption[] = [
  {
    id: 'light',
    name: 'Sáng Tinh Khôi',
    subtitle: 'Pure Light · Swiss-Tech',
    bgSwatch: '#FAF9F6',
    accentSwatch: '#EA580C',
    isDark: false,
  },
  {
    id: 'dark',
    name: 'Tối Mực Đêm',
    subtitle: 'Obsidian Dark',
    bgSwatch: '#09090B',
    accentSwatch: '#F97316',
    isDark: true,
  },
  {
    id: 'nordic',
    name: 'Sương Mù Bắc Âu',
    subtitle: 'Nordic Mist',
    bgSwatch: '#ECEFF4',
    accentSwatch: '#3B82F6',
    isDark: false,
  },
  {
    id: 'matcha',
    name: 'Giấy Gạo & Trà Xanh',
    subtitle: 'Matcha Editorial',
    bgSwatch: '#F5F5F0',
    accentSwatch: '#2D6A4F',
    isDark: false,
  },
  {
    id: 'rosewood',
    name: 'Hoàng Hôn Cổ Điển',
    subtitle: 'Rosewood & Sepia',
    bgSwatch: '#FBF7F4',
    accentSwatch: '#BE123C',
    isDark: false,
  },
  {
    id: 'tokyo',
    name: 'Đêm Tokyo',
    subtitle: 'Tokyo Midnight',
    bgSwatch: '#1A1B26',
    accentSwatch: '#7AA2F7',
    isDark: true,
  },
];

export const AMBIENT_EFFECTS: AmbientEffectOption[] = [
  {
    id: 'none',
    name: 'Tắt hiệu ứng',
    subtitle: 'Màn hình tĩnh hoàn toàn',
    swatch: '#94A3B8',
  },
  {
    id: 'snow',
    name: 'Tuyết rơi',
    subtitle: 'Hạt tuyết & tinh thể 6 cánh',
    swatch: '#93C5FD',
  },
  {
    id: 'sakura',
    name: 'Hoa đào rơi',
    subtitle: 'Cánh hoa hồng phấn nhẹ nhàng',
    swatch: '#FDA4AF',
  },
  {
    id: 'apricot',
    name: 'Hoa mai vàng',
    subtitle: 'Cánh hoa mai ấm áp ngày Tết',
    swatch: '#FACC15',
  },
  {
    id: 'stardust',
    name: 'Hạt sáng lấm tấm',
    subtitle: 'Đốm sáng dịu trôi chậm rãi',
    swatch: '#FB923C',
  },
];

const VALID_THEMES = new Set<string>(ARTISTIC_THEMES.map((t) => t.id));
const VALID_AMBIENT = new Set<string>(AMBIENT_EFFECTS.map((e) => e.id));
const UI_MODE_CACHE_KEY = 'hkkd_ui_mode_cache';
const DEFAULT_AMBIENT_CACHE_KEY = 'hkkd_default_ambient_effect_cache';
const USER_AMBIENT_OVERRIDE_KEY = 'hkkd_user_ambient_effect';

function normalizeAmbient(raw: string | null | undefined): AmbientEffect {
  return raw && VALID_AMBIENT.has(raw) ? (raw as AmbientEffect) : 'none';
}

export function isThemeDark(theme: AppTheme): boolean {
  return theme === 'dark' || theme === 'tokyo';
}

interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
}

interface AppContextValue {
  siteName: string;
  allowRegistration: boolean;
  uiMode: UiMode;
  setUiMode: (mode: UiMode) => void;
  ambientEffect: AmbientEffect;
  defaultAmbientEffect: AmbientEffect;
  hasUserAmbientOverride: boolean;
  setAmbientEffect: (effect: AmbientEffect) => void;
  resetAmbientToDefault: () => void;
  setDefaultAmbientEffect: (effect: AmbientEffect) => void;
  refreshPublicConfig: () => Promise<void>;
  theme: AppTheme;
  isDarkTheme: boolean;
  setTheme: (theme: AppTheme) => void;
  toggleTheme: () => void;
  user: User | null;
  loadingAuth: boolean;
  isAdmin: boolean;
  isStaff: boolean;
  loginWithToken: (token: string, user: User) => void;
  logout: () => void;
  refreshUser: () => Promise<void>;
  toast: (message: string, type?: ToastType) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [siteName, setSiteName] = useState(BRAND_CONFIG.defaultSiteName);
  const [allowRegistration, setAllowRegistration] = useState(true);
  const [uiMode, setUiModeState] = useState<UiMode>(() => {
    const cached = localStorage.getItem(UI_MODE_CACHE_KEY);
    return cached === 'classic' ? 'classic' : 'vip';
  });
  const [defaultAmbientEffect, setDefaultAmbientState] = useState<AmbientEffect>(() =>
    normalizeAmbient(localStorage.getItem(DEFAULT_AMBIENT_CACHE_KEY))
  );
  const [userAmbientOverride, setUserAmbientOverride] = useState<AmbientEffect | null>(() => {
    const saved = localStorage.getItem(USER_AMBIENT_OVERRIDE_KEY);
    return saved && VALID_AMBIENT.has(saved) ? (saved as AmbientEffect) : null;
  });
  const [theme, setThemeState] = useState<AppTheme>(() => {
    const saved = localStorage.getItem('noka_theme');
    return saved && VALID_THEMES.has(saved) ? (saved as AppTheme) : 'light';
  });
  const [user, setUser] = useState<User | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const isDarkTheme = isThemeDark(theme);
  const ambientEffect: AmbientEffect = userAmbientOverride ?? defaultAmbientEffect;

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    if (isDarkTheme) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('noka_theme', theme);
  }, [theme, isDarkTheme]);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-ui-mode', uiMode);
    localStorage.setItem(UI_MODE_CACHE_KEY, uiMode);
  }, [uiMode]);

  const setTheme = useCallback((next: AppTheme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (isThemeDark(prev) ? 'light' : 'dark'));
  }, []);

  const setUiMode = useCallback((next: UiMode) => {
    setUiModeState(next);
    localStorage.setItem(UI_MODE_CACHE_KEY, next);
  }, []);

  const setAmbientEffect = useCallback((next: AmbientEffect) => {
    setUserAmbientOverride(next);
    localStorage.setItem(USER_AMBIENT_OVERRIDE_KEY, next);
  }, []);

  const resetAmbientToDefault = useCallback(() => {
    setUserAmbientOverride(null);
    localStorage.removeItem(USER_AMBIENT_OVERRIDE_KEY);
  }, []);

  const setDefaultAmbientEffect = useCallback((next: AmbientEffect) => {
    setDefaultAmbientState(next);
    localStorage.setItem(DEFAULT_AMBIENT_CACHE_KEY, next);
    // Clear Admin's personal override so the newly saved global default previews immediately
    setUserAmbientOverride(null);
    localStorage.removeItem(USER_AMBIENT_OVERRIDE_KEY);
  }, []);

  const toast = useCallback((message: string, type: ToastType = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const refreshUser = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setUser(null);
      setLoadingAuth(false);
      return;
    }
    try {
      const me = await api.me();
      setUser(me);
    } catch {
      setStoredToken(null);
      setUser(null);
    } finally {
      setLoadingAuth(false);
    }
  }, []);

  const refreshPublicConfig = useCallback(async () => {
    try {
      // Single endpoint returns site_name, allow_registration, ui_mode & ambient_effect
      // (avoids redundant parallel request + extra CORS preflight on Railway Free).
      const cfg = await api.getPublicConfig().catch(() => null);
      if (cfg?.site_name) {
        const resolvedSiteName = resolveSiteName(cfg.site_name);
        setSiteName(resolvedSiteName);
        document.title = resolvedSiteName;
      }
      if (cfg && typeof cfg.allow_registration === 'boolean') {
        setAllowRegistration(cfg.allow_registration);
      }
      let serverMode = cfg?.ui_mode;
      let serverEffect = cfg?.ambient_effect;
      if (!serverMode || !serverEffect) {
        const uiThemeRes = await api.getUiTheme().catch(() => null);
        serverMode = serverMode || uiThemeRes?.ui_mode;
        serverEffect = serverEffect || uiThemeRes?.ambient_effect;
      }
      if (serverMode === 'classic' || serverMode === 'vip') {
        setUiModeState(serverMode);
        localStorage.setItem(UI_MODE_CACHE_KEY, serverMode);
      }
      if (serverEffect && VALID_AMBIENT.has(serverEffect)) {
        const normalized = serverEffect as AmbientEffect;
        setDefaultAmbientState(normalized);
        localStorage.setItem(DEFAULT_AMBIENT_CACHE_KEY, normalized);
      }
    } catch {
      // keep existing config
    }
  }, []);

  useEffect(() => {
    // Only send needed boot calls (refreshPublicConfig warms Backend + Neon DB in 1 round-trip).
    refreshPublicConfig();
    refreshUser();
  }, [refreshPublicConfig, refreshUser]);

  const loginWithToken = useCallback((token: string, u: User) => {
    setStoredToken(token);
    setUser(u);
  }, []);

  const logout = useCallback(() => {
    setStoredToken(null);
    setUser(null);
    toast('Đã đăng xuất.', 'info');
  }, [toast]);

  const isAdmin = Boolean(user?.roles?.includes('admin'));
  const isStaff = Boolean(user?.roles?.includes('admin') || user?.roles?.includes('teacher'));

  const toastColors: Record<ToastType, string> = {
    success: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/90 dark:text-emerald-200',
    error: 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/90 dark:text-rose-200',
    warning: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/90 dark:text-amber-200',
    info: 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]',
  };

  return (
    <AppContext.Provider
      value={{
        siteName,
        allowRegistration,
        uiMode,
        setUiMode,
        ambientEffect,
        defaultAmbientEffect,
        hasUserAmbientOverride: userAmbientOverride !== null,
        setAmbientEffect,
        resetAmbientToDefault,
        setDefaultAmbientEffect,
        refreshPublicConfig,
        theme,
        isDarkTheme,
        setTheme,
        toggleTheme,
        user,
        loadingAuth,
        isAdmin,
        isStaff,
        loginWithToken,
        logout,
        refreshUser,
        toast,
      }}
    >
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`animate-scale-in flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm shadow-lg ${toastColors[t.type]}`}
          >
            <span>{t.message}</span>
            <button
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
