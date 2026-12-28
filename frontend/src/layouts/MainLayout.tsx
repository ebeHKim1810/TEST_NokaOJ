import React, { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Ban,
  Check,
  ChevronDown,
  Code2,
  FileCode,
  Flower2,
  KeyRound,
  LogOut,
  Menu,
  Shield,
  Snowflake,
  Sparkles,
  Sun,
  Terminal,
  Trophy,
  User as UserIcon,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import {
  AMBIENT_EFFECTS,
  ARTISTIC_THEMES,
  AmbientEffect,
  AppTheme,
  useApp,
} from '../stores/AppContext';
import { ChangePasswordDialog } from '../components/ChangePasswordDialog';
import { AmbientCanvasEffects } from '../components/AmbientCanvasEffects';
import { MiniMusicPlayer } from '../components/MiniMusicPlayer';
import { api } from '../services/api';

function formatShortRole(role?: string): string {
  if (role === 'admin') return 'Admin';
  if (role === 'teacher') return 'GV';
  return 'HS';
}

const AMBIENT_ICONS: Record<AmbientEffect, React.FC<{ className?: string }>> = {
  none: Ban,
  snow: Snowflake,
  sakura: Flower2,
  apricot: Sun,
  stardust: Sparkles,
};

export const MainLayout: React.FC = () => {
  const {
    user,
    isAdmin,
    isStaff,
    theme,
    setTheme,
    uiMode,
    ambientEffect,
    defaultAmbientEffect,
    hasUserAmbientOverride,
    setAmbientEffect,
    resetAmbientToDefault,
    logout,
    siteName,
    allowRegistration,
  } = useApp();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [lastNonNoneEffect, setLastNonNoneEffect] = useState<AmbientEffect>('snow');
  const appearanceRef = useRef<HTMLDivElement | null>(null);

  const activeThemeMeta =
    ARTISTIC_THEMES.find((t) => t.id === theme) || ARTISTIC_THEMES[0];

  useEffect(() => {
    if (ambientEffect !== 'none') {
      setLastNonNoneEffect(ambientEffect);
    }
  }, [ambientEffect]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (appearanceRef.current && !appearanceRef.current.contains(e.target as Node)) {
        setAppearanceOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAppearanceOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const navItems = [
    { to: '/problems', label: 'Bài tập', icon: Code2, end: false },
    { to: '/submissions', label: 'Lịch sử nộp', icon: FileCode, end: false },
    { to: '/contests', label: 'Kỳ thi', icon: Trophy, end: false },
    ...(user || uiMode === 'classic'
      ? [{ to: '/classrooms', label: 'Lớp học', icon: Users, end: false }]
      : []),
    ...(isStaff ? [{ to: '/admin', label: 'Quản trị', icon: Shield, end: true }] : []),
    ...(isAdmin ? [{ to: '/admin/users', label: 'Người dùng', icon: UserCog, end: false }] : []),
  ];

  // Collapse nav into Hamburger cleanly at < lg when 5+ items (Staff/Admin), or < md when <= 4 items (Student/Guest)
  const manyNavItems = navItems.length >= 5;
  const desktopNavVisibility = manyNavItems ? 'hidden lg:flex' : 'hidden md:flex';
  const mobileToggleVisibility = manyNavItems ? 'flex lg:hidden' : 'flex md:hidden';
  const mobileDrawerVisibility = manyNavItems ? 'lg:hidden' : 'md:hidden';
  const navIconVisibility = manyNavItems ? 'hidden xl:block' : 'hidden lg:block';

  const handleLogout = () => {
    logout();
    setMobileMenuOpen(false);
    navigate('/');
  };

  const handleSelectTheme = (nextTheme: AppTheme) => {
    setTheme(nextTheme);
  };

  const handleQuickToggleAmbient = () => {
    if (ambientEffect !== 'none') {
      setAmbientEffect('none');
    } else {
      const target =
        defaultAmbientEffect !== 'none' ? defaultAmbientEffect : lastNonNoneEffect || 'snow';
      setAmbientEffect(target);
    }
  };

  const displayName = user ? (user.full_name || '').trim() || user.username : '';
  const roleShort = user ? formatShortRole(user.roles?.[0]) : '';
  const isClassic = uiMode === 'classic';

  const renderUnifiedAppearancePopover = () => (
    <div ref={appearanceRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setAppearanceOpen((v) => !v)}
        aria-label="Giao diện & Hiệu ứng nền"
        title="Giao diện & Hiệu ứng nền"
        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--text-primary)] transition-all duration-200 active:scale-[0.98] whitespace-nowrap shrink-0"
      >
        <span
          className="relative flex h-5 w-5 items-center justify-center rounded-full border border-black/15 dark:border-white/20 overflow-hidden shrink-0"
          style={{ backgroundColor: activeThemeMeta.bgSwatch }}
        >
          <span
            className="h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: activeThemeMeta.accentSwatch }}
          />
        </span>
        <Sparkles
          className="h-4 w-4 shrink-0 transition-colors"
          style={{
            color: ambientEffect !== 'none' ? 'var(--accent)' : 'var(--text-muted)',
          }}
        />
        <ChevronDown
          className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-200 shrink-0 ${
            appearanceOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {appearanceOpen && (
        <div
          className="animate-scale-in absolute right-0 mt-2 w-[310px] sm:w-[340px] max-h-[82vh] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3 shadow-2xl z-50 space-y-3.5"
          role="dialog"
          aria-label="Cài đặt Giao diện và Hiệu ứng nền"
        >
          {/* Section 1: 6 Artistic Themes */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
              <span>GAM MÀU GIAO DIỆN</span>
              <span>6 BỘ MÀU</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {ARTISTIC_THEMES.map((opt) => {
                const selected = opt.id === theme;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectTheme(opt.id)}
                    className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-all duration-150 ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <span
                      className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-black/15 dark:border-white/20"
                      style={{ backgroundColor: opt.bgSwatch }}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full ring-1 ring-white/60 dark:ring-black/30"
                        style={{ backgroundColor: opt.accentSwatch }}
                      />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[var(--text-primary)] truncate leading-tight">
                        {opt.name}
                      </div>
                      <div className="font-mono text-[9px] text-[var(--text-muted)] truncate">
                        {opt.subtitle.split('·')[0].trim()}
                      </div>
                    </div>
                    {selected && (
                      <Check
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: 'var(--accent)' }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 2: Ambient Falling Effects */}
          <div className="space-y-2 border-t border-[var(--border)] pt-3">
            <div className="flex items-center justify-between gap-2 px-1">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
                HIỆU ỨNG NỀN ĐỘNG
              </span>
              <button
                type="button"
                onClick={handleQuickToggleAmbient}
                className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider transition-colors"
                style={
                  ambientEffect !== 'none'
                    ? {
                        backgroundColor: 'var(--accent-soft)',
                        borderColor: 'var(--accent)',
                        color: 'var(--accent)',
                      }
                    : {
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-muted)',
                      }
                }
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    backgroundColor:
                      ambientEffect !== 'none' ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                />
                {ambientEffect !== 'none' ? 'ĐANG BẬT' : 'ĐANG TẮT'}
              </button>
            </div>

            <div className="space-y-1">
              {AMBIENT_EFFECTS.map((opt) => {
                const Icon = AMBIENT_ICONS[opt.id];
                const selected = ambientEffect === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAmbientEffect(opt.id)}
                    className={`w-full flex items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left transition-all duration-150 ${
                      selected
                        ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/40'
                        : 'hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)]"
                        style={{ color: opt.id === 'none' ? 'var(--text-muted)' : opt.swatch }}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text-primary)] truncate leading-tight">
                          {opt.name}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)] truncate">
                          {opt.subtitle}
                        </div>
                      </div>
                    </div>
                    {selected && (
                      <Check className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
                    )}
                  </button>
                );
              })}
            </div>

            {hasUserAmbientOverride && defaultAmbientEffect !== ambientEffect && (
              <button
                type="button"
                onClick={resetAmbientToDefault}
                className="w-full rounded-lg border border-dashed border-[var(--border-strong)] py-1.5 text-center font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--text-primary)] transition-colors"
              >
                Khôi phục mặc định hệ thống
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );

  const renderRightControls = () => (
    <div className="flex items-center gap-2 lg:gap-2.5 shrink-0">
      {renderUnifiedAppearancePopover()}

      {/* On phones the account controls are in the menu: there is no room for them here. */}
      {user ? (
        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setChangingPassword(true)}
            aria-label={`Đổi mật khẩu tài khoản ${displayName}`}
            title={`${displayName}${user.full_name && user.full_name.trim() !== user.username ? ` (@${user.username})` : ''} · ${user.roles?.[0] || 'student'} · Bấm để đổi mật khẩu`}
            className="flex h-10 items-center gap-2 max-w-[140px] sm:max-w-[180px] lg:max-w-[215px] min-w-0 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 hover:border-[var(--accent)] transition-colors"
          >
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <UserIcon className="h-3.5 w-3.5" />
            </span>
            <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {displayName}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded bg-[var(--bg-surface)] border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {roleShort}
            </span>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="shrink-0 flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:border-rose-900/60 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 transition-all duration-200 active:scale-95"
            title="Đăng xuất"
            aria-label="Đăng xuất"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <Link to="/login" className="noka-btn-secondary h-10 px-3.5 text-sm font-medium whitespace-nowrap">
            Đăng nhập
          </Link>
          {allowRegistration && (
            <Link
              to="/register"
              className={`${isClassic ? 'noka-btn-primary' : 'noka-btn-ink'} h-10 px-3.5 text-sm font-semibold whitespace-nowrap`}
            >
              Đăng ký
            </Link>
          )}
        </div>
      )}

      {/* Responsive Hamburger Menu Trigger */}
      <button
        type="button"
        onClick={() => setMobileMenuOpen((v) => !v)}
        className={`${mobileToggleVisibility} shrink-0 h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-primary)] transition-colors`}
        aria-label="Mở menu điều hướng"
      >
        {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
      </button>
    </div>
  );

  const renderMobileDrawer = () =>
    mobileMenuOpen ? (
      <div
        className={`${mobileDrawerVisibility} border-t border-[var(--border)] bg-[var(--bg-surface)] px-4 py-3 space-y-1.5 animate-fade-in rounded-b-2xl`}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-base font-medium transition-colors whitespace-nowrap ${
                  isActive ? 'font-semibold' : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                }`
              }
              style={({ isActive }) =>
                isActive
                  ? {
                      backgroundColor: 'var(--nav-pill-bg)',
                      color: 'var(--nav-pill-fg)',
                    }
                  : undefined
              }
            >
              <Icon className="h-5 w-5 shrink-0" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}

        {user && (
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setChangingPassword(true);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-base font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <KeyRound className="h-5 w-5 shrink-0" />
            <span>Đổi mật khẩu</span>
          </button>
        )}
        {user && (
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              handleLogout();
            }}
            className="flex sm:hidden w-full min-w-0 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-base font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <LogOut className="h-5 w-5 shrink-0" />
            <span className="truncate">Đăng xuất ({displayName})</span>
          </button>
        )}

        {!user && (
          <div className="flex sm:hidden gap-2 pt-2 border-t border-[var(--border)]">
            <Link
              to="/login"
              onClick={() => setMobileMenuOpen(false)}
              className="noka-btn-secondary flex-1 h-10 text-sm"
            >
              Đăng nhập
            </Link>
            {allowRegistration && (
              <Link
                to="/register"
                onClick={() => setMobileMenuOpen(false)}
                className={`${isClassic ? 'noka-btn-primary' : 'noka-btn-ink'} flex-1 h-10 text-sm`}
              >
                Đăng ký
              </Link>
            )}
          </div>
        )}
      </div>
    ) : null;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
      {/* Global Ultra-Light Canvas Ambient Effects Layer */}
      <AmbientCanvasEffects />

      {/* Floating Zero-Storage Focus Music Player (Bottom-Left) */}
      <MiniMusicPlayer />

      {isClassic ? (
        /* CLASSIC MODE: Zero-Overlap 3-Zone Sticky Header */
        <header
          className="sticky top-0 z-40 border-b border-[var(--border)] backdrop-blur-md transition-colors duration-200"
          style={{ backgroundColor: 'var(--bg-nav)' }}
        >
          <div className="mx-auto max-w-7xl flex items-center justify-between gap-3 lg:gap-4 min-h-[64px] px-4 lg:px-6">
            {/* Zone 1: Left Logo (never shrinks or wraps) */}
            <Link
              to="/"
              onClick={() => setMobileMenuOpen(false)}
              className="shrink-0 flex items-center gap-2.5 whitespace-nowrap text-lg lg:text-xl font-bold tracking-tight text-[var(--text-primary)]"
            >
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg shadow-sm"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Terminal className="h-5 w-5" />
              </span>
              <span>{siteName}</span>
            </Link>

            {/* Zone 2: Center Primary Navigation */}
            <nav className={`${desktopNavVisibility} items-center justify-center gap-1 lg:gap-1.5 xl:gap-2 min-w-0`}>
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onMouseEnter={() => api.prefetchNavRoute(item.to)}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-2.5 xl:px-3 py-2 rounded-lg text-sm xl:text-[15px] transition-colors ${
                        isActive
                          ? 'font-semibold'
                          : 'font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                      }`
                    }
                    style={({ isActive }) =>
                      isActive
                        ? { backgroundColor: 'var(--nav-pill-bg)', color: 'var(--nav-pill-fg)' }
                        : undefined
                    }
                  >
                    <Icon className={`${navIconVisibility} h-[18px] w-[18px] shrink-0`} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>

            {/* Zone 3: Right Unified Appearance Popover & User Account */}
            {renderRightControls()}
          </div>

          {renderMobileDrawer()}
        </header>
      ) : (
        /* VIP PRO MODE: Zero-Overlap 3-Zone Floating Command Navbar */
        <div className="sticky top-3 z-40 px-3 sm:px-6 pointer-events-none">
          <header
            className="pointer-events-auto mx-auto max-w-7xl rounded-2xl border border-[var(--border)] backdrop-blur-xl shadow-[0_8px_30px_rgba(9,9,11,0.06)] dark:shadow-[0_8px_30px_rgba(0,0,0,0.45)] transition-all duration-200"
            style={{ backgroundColor: 'var(--bg-nav)' }}
          >
            <div className="flex items-center justify-between gap-3 lg:gap-4 min-h-[64px] px-4 lg:px-6">
              {/* Zone 1: Left Stamp Logo */}
              <Link
                to="/"
                onClick={() => setMobileMenuOpen(false)}
                className="group shrink-0 flex items-center gap-2.5 whitespace-nowrap"
              >
                <span
                  className="inline-flex items-center gap-2 rounded-xl px-3 py-1.5 font-display text-lg lg:text-xl font-bold tracking-tight whitespace-nowrap transition-transform duration-200 ease-swiss group-hover:scale-[1.02]"
                  style={{
                    backgroundColor: 'var(--nav-pill-bg)',
                    color: 'var(--nav-pill-fg)',
                  }}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{
                      backgroundColor: 'var(--accent)',
                      boxShadow: '0 0 10px var(--accent)',
                    }}
                  />
                  <span>{siteName}</span>
                </span>
              </Link>

              {/* Zone 2: Center Navigation Links */}
              <nav className={`${desktopNavVisibility} items-center justify-center gap-1 lg:gap-1.5 xl:gap-2 min-w-0`}>
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onMouseEnter={() => api.prefetchNavRoute(item.to)}
                      className={({ isActive }) =>
                        `inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-2.5 xl:px-3 py-2 rounded-lg text-sm xl:text-[15px] tracking-tight transition-all duration-200 ease-swiss ${
                          isActive
                            ? 'font-semibold shadow-sm'
                            : 'font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                        }`
                      }
                      style={({ isActive }) =>
                        isActive
                          ? {
                              backgroundColor: 'var(--nav-pill-bg)',
                              color: 'var(--nav-pill-fg)',
                            }
                          : undefined
                      }
                    >
                      <Icon className={`${navIconVisibility} h-[18px] w-[18px] shrink-0`} />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </nav>

              {/* Zone 3: Right Unified Appearance Popover & User Account */}
              {renderRightControls()}
            </div>

            {renderMobileDrawer()}
          </header>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 pt-7 pb-10 animate-fade-in">
        <Suspense
          fallback={
            <div className="py-16 text-center font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
              Đang tải...
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </main>

      {user && changingPassword && <ChangePasswordDialog onClose={() => setChangingPassword(false)} />}

      {/* Architectural Minimalist Footer */}
      {!isClassic && (
        <footer className="border-t border-[var(--border)] bg-[var(--bg-surface)]/70">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
            <div className="flex items-center gap-2">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: 'var(--accent)' }}
              />
              <span className="font-semibold text-[var(--text-primary)]">{siteName}</span>
              <span>// COMPETITIVE PROGRAMMING ENGINE</span>
            </div>
            <span>C++17 · C++20 · PYTHON 3 · REALTIME JUDGE</span>
          </div>
        </footer>
      )}
    </div>
  );
};
