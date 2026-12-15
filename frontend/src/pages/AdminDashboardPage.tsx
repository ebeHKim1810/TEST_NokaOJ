import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Database,
  Flower2,
  HardDrive,
  KeyRound,
  Layout,
  Plus,
  RefreshCw,
  Save,
  Search,
  Snowflake,
  Sparkles,
  Sun,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { AMBIENT_EFFECTS, AmbientEffect, UiMode, useApp } from '../stores/AppContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EditUserModal } from '../components/EditUserModal';
import { PasswordInput } from '../components/PasswordInput';
import { AdminStorageStats, Role, User } from '../types';

type AdminTab = 'overview' | 'users' | 'settings' | 'audit';

interface AdminDashboardPageProps {
  initialTab?: AdminTab;
}

const ROLE_BADGE_STYLES: Record<string, string> = {
  admin: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300',
  teacher: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
  student: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
};

const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  teacher: 'Teacher',
  student: 'Student',
};

function formatCreatedAt(value?: string): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatStorageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 0.01) return `${mb.toFixed(2)} MB`;
  const kb = bytes / 1024;
  if (kb >= 0.01) return `${kb.toFixed(1)} KB`;
  return `${bytes} B`;
}

function getStorageBarColor(percent: number): string {
  if (percent > 80) return 'bg-rose-500 dark:bg-rose-400';
  if (percent >= 60) return 'bg-amber-500 dark:bg-amber-400';
  return 'bg-emerald-500 dark:bg-emerald-400';
}

function getStorageBadgeColor(percent: number): string {
  if (percent > 80) return 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300';
  if (percent >= 60) return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300';
  return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300';
}

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({
  initialTab = 'overview',
}) => {
  const {
    user: currentUser,
    loadingAuth,
    isAdmin,
    isStaff,
    uiMode,
    setUiMode,
    defaultAmbientEffect,
    setDefaultAmbientEffect,
    toast,
    refreshPublicConfig,
    refreshUser,
  } = useApp();
  const navigate = useNavigate();
  const location = useLocation();

  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [stats, setStats] = useState<any>(null);
  const [storageStats, setStorageStats] = useState<AdminStorageStats | null>(null);
  const [loadingStorage, setLoadingStorage] = useState(false);
  const [refreshingStorage, setRefreshingStorage] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | Role>('all');
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [selectedUiMode, setSelectedUiMode] = useState<UiMode>(uiMode);
  const [selectedAmbientEffect, setSelectedAmbientEffect] =
    useState<AmbientEffect>(defaultAmbientEffect);
  const [savingUiMode, setSavingUiMode] = useState(false);
  const [logs, setLogs] = useState<any[]>([]);
  const [auditTotal, setAuditTotal] = useState<number>(0);
  const [selectedAuditIds, setSelectedAuditIds] = useState<number[]>([]);
  const [showAuditCleanupModal, setShowAuditCleanupModal] = useState(false);
  const [auditDeleteMode, setAuditDeleteMode] = useState<'all' | 'older_than' | 'selected'>('all');
  const [auditOlderDays, setAuditOlderDays] = useState<number>(30);
  const [auditConfirmInput, setAuditConfirmInput] = useState('');
  const [deletingAudit, setDeletingAudit] = useState(false);
  const [newUser, setNewUser] = useState({
    username: '',
    email: '',
    full_name: '',
    password: '',
    role: 'student',
  });
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [togglingReg, setTogglingReg] = useState(false);
  const [editTarget, setEditTarget] = useState<User | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);

  useEffect(() => {
    if (location.pathname === '/admin/users') {
      setTab('users');
      return;
    }
    const navStateTab = (location.state as { tab?: AdminTab } | null)?.tab;
    if (navStateTab) {
      setTab(navStateTab);
    } else if (initialTab) {
      setTab(initialTab);
    }
  }, [initialTab, location.pathname, location.state]);

  const loadStorageStats = useCallback(
    async (forceRefresh = false) => {
      if (!isAdmin) return;
      if (forceRefresh) setRefreshingStorage(true);
      else setLoadingStorage(true);
      try {
        const res: AdminStorageStats = await api.getAdminStorageStats(forceRefresh);
        setStorageStats(res);
        if (forceRefresh) {
          toast('Đã làm mới số liệu dung lượng lưu trữ.', 'success');
        }
      } catch (err: any) {
        if (forceRefresh) {
          toast(err?.message || 'Không thể tải số liệu dung lượng lưu trữ.', 'error');
        }
      } finally {
        setLoadingStorage(false);
        setRefreshingStorage(false);
      }
    },
    [isAdmin, toast]
  );

  const load = useCallback(() => {
    if (!isStaff) return;
    api.getAdminStats().then(setStats).catch(() => {});
    if (isAdmin) {
      loadStorageStats(false);
    }
    setLoadingUsers(true);
    setUsersError('');
    const fetchUsers = isAdmin
      ? api.listAdminUsers('', 1000).catch(() => api.listUsers('', 1000))
      : api.listUsers('', 1000);
    fetchUsers
      .then((r) => {
        const items = Array.isArray(r) ? r : (r?.items || []);
        setUsers(items);
      })
      .catch((err: any) => {
        setUsersError(err?.message || 'Không thể tải danh sách người dùng.');
      })
      .finally(() => setLoadingUsers(false));
    if (isAdmin) {
      api
        .getAdminSettings()
        .then((r) => {
          const kv = r.settings || {};
          setSettings(kv);
          if (kv.ui_mode === 'classic' || kv.ui_mode === 'vip') {
            setSelectedUiMode(kv.ui_mode);
          }
          if (
            kv.ambient_effect === 'none' ||
            kv.ambient_effect === 'snow' ||
            kv.ambient_effect === 'sakura' ||
            kv.ambient_effect === 'apricot' ||
            kv.ambient_effect === 'stardust'
          ) {
            setSelectedAmbientEffect(kv.ambient_effect);
          }
        })
        .catch(() => {});
      api
        .listAuditLogs()
        .then((r) => {
          const rows = r.items || [];
          setLogs(rows);
          setAuditTotal(typeof r.total === 'number' ? r.total : rows.length);
        })
        .catch(() => {});
    }
  }, [isAdmin, isStaff]);

  useEffect(() => {
    load();
  }, [load]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && !(u.roles || []).includes(roleFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        (u.full_name || '').toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, roleFilter]);

  const loadAuditLogs = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const r = await api.listAuditLogs();
      const rows = r.items || [];
      setLogs(rows);
      setAuditTotal(typeof r.total === 'number' ? r.total : rows.length);
    } catch {
      // Ignore transient error
    }
  }, [isAdmin]);

  const toggleSelectAuditRow = (id: number) => {
    setSelectedAuditIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAllAuditRows = () => {
    if (logs.length === 0) return;
    const allIds = logs.map((l) => Number(l.id));
    if (selectedAuditIds.length === allIds.length) {
      setSelectedAuditIds([]);
    } else {
      setSelectedAuditIds(allIds);
    }
  };

  const openAuditCleanupModal = () => {
    setAuditDeleteMode(selectedAuditIds.length > 0 ? 'selected' : 'all');
    setAuditConfirmInput('');
    setShowAuditCleanupModal(true);
  };

  const handleConfirmDeleteAuditLogs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (auditConfirmInput.trim() !== 'XOA AUDIT LOG') {
      toast('Vui lòng gõ chính xác "XOA AUDIT LOG" để xác nhận.', 'error');
      return;
    }
    if (auditDeleteMode === 'selected' && selectedAuditIds.length === 0) {
      toast('Chưa có dòng Audit Log nào được chọn.', 'error');
      return;
    }
    setDeletingAudit(true);
    try {
      const payload =
        auditDeleteMode === 'all'
          ? { confirm_text: auditConfirmInput.trim(), delete_all: true }
          : auditDeleteMode === 'selected'
          ? { confirm_text: auditConfirmInput.trim(), ids: selectedAuditIds }
          : {
              confirm_text: auditConfirmInput.trim(),
              older_than_days: Math.max(0, Math.trunc(Number(auditOlderDays) || 0)),
            };
      const res = await api.deleteAuditLogs(payload);
      toast(
        `Đã xóa vĩnh viễn ${res.deleted_count} bản ghi Audit Log khỏi Database (còn lại ${res.remaining_count}).`,
        'success'
      );
      setShowAuditCleanupModal(false);
      setAuditConfirmInput('');
      setSelectedAuditIds([]);
      await loadAuditLogs();
      await loadStorageStats(true);
    } catch (err: any) {
      toast(err?.message || 'Không thể xóa Audit Log.', 'error');
    } finally {
      setDeletingAudit(false);
    }
  };

  const handleSelectTab = (nextTab: AdminTab) => {
    setTab(nextTab);
    if (nextTab === 'users' && isAdmin && location.pathname !== '/admin/users') {
      navigate('/admin/users');
    } else if (nextTab !== 'users' && location.pathname === '/admin/users') {
      navigate('/admin', { state: { tab: nextTab } });
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createUser({
        username: newUser.username.trim(),
        email: newUser.email.trim(),
        full_name: newUser.full_name.trim(),
        password: newUser.password,
        roles: [newUser.role],
      });
      toast(`Đã tạo tài khoản ${newUser.username.trim()}.`, 'success');
      setNewUser({ username: '', email: '', full_name: '', password: '', role: 'student' });
      load();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const handleToggleUserActive = async (u: User) => {
    setBusyUserId(u.id);
    try {
      const nextActive = !u.is_active;
      await api.updateUser(u.id, { is_active: nextActive });
      toast(
        nextActive ? `Đã kích hoạt lại tài khoản ${u.username}.` : `Đã khóa tài khoản ${u.username}.`,
        'success'
      );
      load();
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleUserSaved = async (updatedUser: User, passwordChanged: boolean) => {
    const isSelf = Boolean(currentUser && Number(currentUser.id) === Number(updatedUser.id));
    setEditTarget(null);
    toast(
      passwordChanged
        ? `Đã cập nhật tài khoản ${updatedUser.username} và đặt lại mật khẩu mới.`
        : `Đã cập nhật thông tin tài khoản ${updatedUser.username}.`,
      'success'
    );
    load();
    if (isSelf) {
      await refreshUser();
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteTarget) return;
    setBusyUserId(deleteTarget.id);
    try {
      await api.deleteUser(deleteTarget.id);
      toast(`Đã xóa tài khoản ${deleteTarget.username}.`, 'success');
      setDeleteTarget(null);
      load();
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const allowRegEnabled = (settings.allow_registration ?? 'true').toLowerCase() === 'true';

  const handleToggleRegistration = async () => {
    setTogglingReg(true);
    const nextVal = allowRegEnabled ? 'false' : 'true';
    try {
      await api.updateAdminSettings({ ...settings, allow_registration: nextVal });
      setSettings((prev) => ({ ...prev, allow_registration: nextVal }));
      await refreshPublicConfig();
      toast(
        nextVal === 'true'
          ? 'Đã bật cho phép người dùng tự đăng ký tài khoản mới.'
          : 'Đã tắt chức năng tự đăng ký tài khoản mới.',
        'success'
      );
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setTogglingReg(false);
    }
  };

  const handleSaveUiMode = async (
    modeToSave: UiMode = selectedUiMode,
    effectToSave: AmbientEffect = selectedAmbientEffect
  ) => {
    setSavingUiMode(true);
    try {
      try {
        await api.updateUiTheme({
          ui_mode: modeToSave,
          ambient_effect: effectToSave,
        });
      } catch {
        // Fallback to general /admin/settings endpoint when previewing against an older backend
        await api.updateAdminSettings({
          ...settings,
          ui_mode: modeToSave,
          ambient_effect: effectToSave,
        });
      }
      setSelectedUiMode(modeToSave);
      setSelectedAmbientEffect(effectToSave);
      setUiMode(modeToSave);
      setDefaultAmbientEffect(effectToSave);
      setSettings((prev) => ({
        ...prev,
        ui_mode: modeToSave,
        ambient_effect: effectToSave,
      }));
      await refreshPublicConfig();
      const effectName =
        AMBIENT_EFFECTS.find((e) => e.id === effectToSave)?.name || effectToSave;
      toast(
        `Đã lưu giao diện ${modeToSave === 'vip' ? 'VIP Pro' : 'Tiêu chuẩn (Main)'} · Hiệu ứng mặc định: ${effectName}.`,
        'success'
      );
    } catch (err: any) {
      toast(err.message || 'Không thể lưu cấu hình giao diện hệ thống.', 'error');
    } finally {
      setSavingUiMode(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const nextSettings = {
        ...settings,
        ui_mode: selectedUiMode,
        ambient_effect: selectedAmbientEffect,
      };
      await api.updateAdminSettings(nextSettings);
      setUiMode(selectedUiMode);
      setDefaultAmbientEffect(selectedAmbientEffect);
      await refreshPublicConfig();
      toast('Đã cập nhật cấu hình hệ thống.', 'success');
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const ambientIconMap: Record<AmbientEffect, React.FC<{ className?: string }>> = {
    none: Ban,
    snow: Snowflake,
    sakura: Flower2,
    apricot: Sun,
    stardust: Sparkles,
  };

  const renderGlobalUiSettingsCard = () => (
    <div className="noka-section p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
            Chế độ Giao diện & Hiệu ứng Nền Hệ thống
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Áp dụng mặc định cho toàn bộ người dùng truy cập trang web.
          </p>
        </div>
        <span
          className="rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider"
          style={{
            backgroundColor: 'var(--accent-soft)',
            borderColor: 'var(--accent)',
            color: 'var(--accent)',
          }}
        >
          {uiMode === 'vip' ? 'VIP PRO' : 'TIÊU CHUẨN (MAIN)'}
        </span>
      </div>

      {/* 1. Global UI Mode */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setSelectedUiMode('vip')}
          className="rounded-xl border p-4 text-left transition-all duration-200"
          style={
            selectedUiMode === 'vip'
              ? {
                  borderColor: 'var(--accent)',
                  backgroundColor: 'var(--accent-soft)',
                  boxShadow: '0 0 0 1px var(--accent)',
                }
              : { borderColor: 'var(--border)', backgroundColor: 'var(--bg-surface)' }
          }
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
              <span className="font-display text-sm font-bold text-[var(--text-primary)]">
                Giao diện VIP Pro (Hiện đại / Bento & Đa gam màu)
              </span>
            </div>
            {selectedUiMode === 'vip' && (
              <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
            )}
          </div>
          <p className="mt-1.5 text-xs text-[var(--text-muted)] leading-relaxed">
            Phong cách Swiss-Tech sắc sảo: Floating Command Navbar, Trang chủ Bento Grid 12 cột, 6 gam màu nghệ thuật & Pro Studio Workspace.
          </p>
        </button>

        <button
          type="button"
          onClick={() => setSelectedUiMode('classic')}
          className="rounded-xl border p-4 text-left transition-all duration-200"
          style={
            selectedUiMode === 'classic'
              ? {
                  borderColor: 'var(--accent)',
                  backgroundColor: 'var(--accent-soft)',
                  boxShadow: '0 0 0 1px var(--accent)',
                }
              : { borderColor: 'var(--border)', backgroundColor: 'var(--bg-surface)' }
          }
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layout className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <span className="font-display text-sm font-bold text-[var(--text-primary)]">
                Giao diện Tiêu chuẩn (Giao diện gốc như Main)
              </span>
            </div>
            {selectedUiMode === 'classic' && (
              <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
            )}
          </div>
          <p className="mt-1.5 text-xs text-[var(--text-muted)] leading-relaxed">
            Bố cục truyền thống gọn nhẹ, màu xanh học thuật tiêu chuẩn tương tự nhánh main trước khi nâng cấp.
          </p>
        </button>
      </div>

      {/* 2. Default Ambient Falling Effect */}
      <div className="space-y-2.5 border-t border-[var(--border)] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Hiệu ứng nền mặc định (Ambient Effects)
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Bật đồng loạt cho cả lớp vào các dịp đặc biệt (học sinh vẫn có thể tự tắt/đổi riêng trên máy cá nhân).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {AMBIENT_EFFECTS.map((opt) => {
            const Icon = ambientIconMap[opt.id];
            const active = selectedAmbientEffect === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelectedAmbientEffect(opt.id)}
                className="flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left transition-all duration-150"
                style={
                  active
                    ? {
                        borderColor: 'var(--accent)',
                        backgroundColor: 'var(--accent-soft)',
                        boxShadow: '0 0 0 1px var(--accent)',
                      }
                    : { borderColor: 'var(--border)', backgroundColor: 'var(--bg-surface)' }
                }
              >
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)]"
                  style={{ color: opt.id === 'none' ? 'var(--text-muted)' : opt.swatch }}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="text-xs font-semibold text-[var(--text-primary)] leading-tight">
                  {opt.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex justify-end pt-1">
        <button
          type="button"
          disabled={savingUiMode}
          onClick={() => handleSaveUiMode(selectedUiMode, selectedAmbientEffect)}
          className="noka-btn-primary text-xs font-semibold"
        >
          <Save className="h-3.5 w-3.5" />
          {savingUiMode ? 'Đang áp dụng...' : 'Lưu cài đặt giao diện & hiệu ứng'}
        </button>
      </div>
    </div>
  );

  if (!loadingAuth && !isStaff) {
    return (
      <div className="mx-auto max-w-md py-12">
        <div className="noka-section p-6 text-center space-y-3">
          <h1 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Không có quyền truy cập
          </h1>
          <p className="text-xs text-zinc-500">
            Chỉ Quản trị viên hoặc Giáo viên mới có quyền truy cập trang quản trị hệ thống.
          </p>
          <Link to="/" className="noka-btn-primary inline-flex">
            Quay về Trang chủ
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b-2 border-zinc-950 dark:border-zinc-800 pb-4">
        <div className="space-y-1">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-widest text-stone-500 dark:text-zinc-400">
            CONSOLE // ADMINISTRATION
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-zinc-950 dark:text-stone-50">
            {tab === 'users' ? 'Quản lý người dùng' : 'Quản trị hệ thống'}
          </h1>
        </div>
        <Link to="/admin/problems/new" className="noka-btn-primary font-mono text-xs uppercase tracking-wider font-semibold">
          <Plus className="h-3.5 w-3.5" /> Tạo bài tập mới
        </Link>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-stone-200 dark:border-zinc-800">
        {[
          { id: 'overview' as AdminTab, label: 'Tổng quan' },
          { id: 'users' as AdminTab, label: `Quản lý người dùng (${users.length})` },
          ...(isAdmin
            ? [
                { id: 'settings' as AdminTab, label: 'Cấu hình hệ thống' },
                { id: 'audit' as AdminTab, label: 'Audit Logs' },
              ]
            : []),
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => handleSelectTab(t.id)}
            className="px-3.5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors duration-200"
            style={
              tab === t.id
                ? { borderColor: 'var(--accent)', color: 'var(--text-primary)', fontWeight: 600 }
                : { borderColor: 'transparent', color: 'var(--text-muted)' }
            }
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-4">
          {isAdmin && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Thống kê dung lượng lưu trữ thực tế
                </h2>
                <button
                  type="button"
                  disabled={loadingStorage || refreshingStorage}
                  onClick={() => loadStorageStats(true)}
                  className="noka-btn-secondary text-xs py-1"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingStorage ? 'animate-spin' : ''}`} />
                  {refreshingStorage ? 'Đang đo...' : 'Làm mới số liệu'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Card 1: Neon PostgreSQL */}
                <div className="noka-section p-5 space-y-3.5 transition-all duration-200 ease-swiss hover:border-zinc-950/30 dark:hover:border-zinc-600">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-950 dark:bg-orange-600 text-white shrink-0">
                        <Database className="h-4.5 w-4.5" />
                      </span>
                      <div>
                        <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          Bộ nhớ Database (Neon PostgreSQL)
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          Tổng hạn mức: {storageStats ? formatStorageSize(storageStats.database.limit_bytes) : '1.00 GB'}
                        </div>
                      </div>
                    </div>
                    {storageStats && (
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-xs font-semibold ${getStorageBadgeColor(
                          storageStats.database.percent_used
                        )}`}
                      >
                        {storageStats.database.percent_used.toFixed(2)}%
                      </span>
                    )}
                  </div>

                  {loadingStorage && !storageStats ? (
                    <div className="py-3 text-xs text-zinc-500">Đang đo dung lượng Neon PostgreSQL...</div>
                  ) : storageStats?.database.error ? (
                    <div className="rounded border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-300">
                      Không thể đo dung lượng DB: {storageStats.database.error}
                    </div>
                  ) : storageStats ? (
                    <>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${getStorageBarColor(
                            storageStats.database.percent_used
                          )}`}
                          style={{ width: `${Math.min(100, Math.max(storageStats.database.used_bytes > 0 ? 1.5 : 0, storageStats.database.percent_used))}%` }}
                        />
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <div className="text-[11px] text-zinc-500">Đã dùng</div>
                          <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                            {formatStorageSize(storageStats.database.used_bytes)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-zinc-500">Còn lại</div>
                          <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                            {formatStorageSize(storageStats.database.remaining_bytes)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-zinc-500">Hạn mức</div>
                          <div className="font-mono font-semibold text-zinc-700 dark:text-zinc-300">
                            {formatStorageSize(storageStats.database.limit_bytes)}
                          </div>
                        </div>
                      </div>
                    </>
                  ) : null}
                </div>

                {/* Card 2: Cloudflare R2 */}
                <div className="noka-section p-5 space-y-3.5 transition-all duration-200 ease-swiss hover:border-zinc-950/30 dark:hover:border-zinc-600">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-600 text-white shrink-0">
                        <HardDrive className="h-4.5 w-4.5" />
                      </span>
                      <div>
                        <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          Kho lưu trữ File & Testcase (Cloudflare R2)
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          Tổng hạn mức: {storageStats ? formatStorageSize(storageStats.r2.limit_bytes) : '10.00 GB'}
                          {storageStats?.r2.total_objects !== undefined && (
                            <>
                              {' '}·{' '}
                              <span className="font-mono font-medium text-zinc-700 dark:text-zinc-300">
                                {storageStats.r2.total_objects.toLocaleString()} file
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    {storageStats && (
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-xs font-semibold ${getStorageBadgeColor(
                          storageStats.r2.percent_used
                        )}`}
                      >
                        {storageStats.r2.percent_used.toFixed(2)}%
                      </span>
                    )}
                  </div>

                  {loadingStorage && !storageStats ? (
                    <div className="py-3 text-xs text-zinc-500">Đang quét bucket Cloudflare R2...</div>
                  ) : storageStats?.r2.error ? (
                    <div className="rounded border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-300">
                      Không thể đo dung lượng R2: {storageStats.r2.error}
                    </div>
                  ) : storageStats ? (
                    <>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${getStorageBarColor(
                            storageStats.r2.percent_used
                          )}`}
                          style={{ width: `${Math.min(100, Math.max(storageStats.r2.used_bytes > 0 ? 1.5 : 0, storageStats.r2.percent_used))}%` }}
                        />
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <div className="text-[11px] text-zinc-500">Đã dùng</div>
                          <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                            {formatStorageSize(storageStats.r2.used_bytes)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-zinc-500">Còn lại</div>
                          <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                            {formatStorageSize(storageStats.r2.remaining_bytes)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-zinc-500">Tổng số file</div>
                          <div className="font-mono font-semibold text-zinc-700 dark:text-zinc-300">
                            {(storageStats.r2.total_objects ?? 0).toLocaleString()}
                          </div>
                        </div>
                      </div>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          )}

          {isAdmin && renderGlobalUiSettingsCard()}

          {stats && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { label: 'Người dùng', value: stats.users_count },
                { label: 'Bài tập', value: stats.problems_count },
                { label: 'Bài nộp', value: stats.submissions_count },
                { label: 'Kỳ thi', value: stats.contests_count },
                { label: 'Lớp học', value: stats.classrooms_count },
              ].map((m) => (
                <div key={m.label} className="noka-section p-4 transition-all duration-200 ease-out hover:border-slate-300 dark:hover:border-slate-700">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{m.label}</div>
                  <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100">{m.value}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-4">
          {isAdmin && (
            <div className="noka-section p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-medium">
                  <span>Cho phép người dùng tự đăng ký tài khoản mới</span>
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      allowRegEnabled
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                        : 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300'
                    }`}
                  >
                    {allowRegEnabled ? 'Đang bật' : 'Đang tắt'}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {allowRegEnabled
                    ? 'Người dùng mới có thể tự tạo tài khoản qua trang Đăng ký.'
                    : 'Đã khóa tự đăng ký để tránh spam; chỉ Admin/Giáo viên mới tạo được tài khoản.'}
                </p>
              </div>
              <button
                type="button"
                disabled={togglingReg}
                onClick={handleToggleRegistration}
                className={allowRegEnabled ? 'noka-btn-secondary text-xs' : 'noka-btn-primary text-xs'}
              >
                {togglingReg
                  ? 'Đang cập nhật...'
                  : allowRegEnabled
                  ? 'Tắt đăng ký công khai'
                  : 'Bật đăng ký công khai'}
              </button>
            </div>
          )}

          <form onSubmit={handleCreateUser} className="noka-section p-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5">
            <input
              required
              minLength={3}
              value={newUser.username}
              onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
              placeholder="Username"
              className="noka-input text-xs"
            />
            <input
              required
              type="email"
              value={newUser.email}
              onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
              placeholder="Email"
              className="noka-input text-xs"
            />
            <input
              value={newUser.full_name}
              onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
              placeholder="Tên hiển thị"
              className="noka-input text-xs"
            />
            <PasswordInput
              required
              minLength={6}
              autoComplete="new-password"
              value={newUser.password}
              onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
              placeholder="Mật khẩu (≥ 6 ký tự)"
              className="noka-input text-xs"
            />
            <select
              value={newUser.role}
              onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
              className="noka-input text-xs"
            >
              <option value="student">Student</option>
              {isAdmin && <option value="teacher">Teacher</option>}
              {isAdmin && <option value="admin">Admin</option>}
            </select>
            <button type="submit" className="noka-btn-primary text-xs">
              <UserPlus className="h-3.5 w-3.5" /> Tạo tài khoản
            </button>
          </form>

          {/* Instant search & role filter bar */}
          <div className="noka-section p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Tìm kiếm tức thì theo tên hiển thị, tên đăng nhập hoặc email..."
                className="noka-input !pl-9 !pr-8 text-xs"
              />
              {userSearch && (
                <button
                  type="button"
                  onClick={() => setUserSearch('')}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as 'all' | Role)}
                className="noka-input !w-auto text-xs"
                aria-label="Lọc theo vai trò"
              >
                <option value="all">Tất cả vai trò</option>
                <option value="admin">Admin</option>
                <option value="teacher">Teacher</option>
                <option value="student">Student</option>
              </select>
              <span className="text-xs text-zinc-500 whitespace-nowrap">
                Hiển thị <strong className="text-zinc-800 dark:text-zinc-200">{filteredUsers.length}</strong> / {users.length}
              </span>
            </div>
          </div>

          {usersError && (
            <div className="rounded-md border border-[#E59CB4] bg-[#FDF0F4] dark:bg-[#E59CB4]/10 px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#9B3558] dark:text-[#F1B4C8]">
              <span>Lỗi tải danh sách người dùng: {usersError}</span>
              <button type="button" onClick={load} className="noka-btn-secondary text-xs shrink-0">
                Thử lại
              </button>
            </div>
          )}

          <div className="noka-section overflow-x-auto">
            <table className="noka-table text-xs">
              <thead>
                <tr>
                  <th>Tên hiển thị</th>
                  <th>Tên đăng nhập</th>
                  <th>Email</th>
                  <th>Vai trò</th>
                  <th>Trạng thái</th>
                  <th>Ngày tạo</th>
                  {isAdmin && <th className="text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody>
                {(loadingAuth || loadingUsers) && users.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 7 : 6} className="py-8 text-center text-zinc-500">
                      Đang tải danh sách người dùng...
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 7 : 6} className="py-8 text-center text-zinc-500">
                      {userSearch.trim()
                        ? `Không tìm thấy tài khoản nào phù hợp với từ khóa "${userSearch.trim()}".`
                        : 'Không có tài khoản nào phù hợp với bộ lọc hiện tại.'}
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const isSelf = Boolean(currentUser && Number(currentUser.id) === Number(u.id));
                    const roles = u.roles && u.roles.length > 0 ? u.roles : [u.role || 'student'];
                    return (
                      <tr key={u.id} className={!u.is_active ? 'opacity-65' : ''}>
                        <td className="font-medium text-zinc-900 dark:text-zinc-100">
                          {u.full_name || '—'}
                        </td>
                        <td className="font-mono font-medium">
                          <span>{u.username}</span>
                          {isSelf && (
                            <span className="ml-1.5 rounded bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 font-sans text-[10px] font-normal text-zinc-500">
                              Bạn
                            </span>
                          )}
                        </td>
                        <td className="text-zinc-500">{u.email}</td>
                        <td>
                          <div className="flex flex-wrap gap-1">
                            {roles.map((r) => (
                              <span
                                key={r}
                                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                                  ROLE_BADGE_STYLES[r] || ROLE_BADGE_STYLES.student
                                }`}
                              >
                                {ROLE_LABELS[r] || r}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          {u.is_active ? (
                            <span className="rounded bg-emerald-100 dark:bg-emerald-900/40 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                              Hoạt động
                            </span>
                          ) : (
                            <span className="rounded bg-rose-100 dark:bg-rose-900/40 px-2 py-0.5 text-[11px] font-medium text-rose-800 dark:text-rose-300">
                              Đã khóa
                            </span>
                          )}
                        </td>
                        <td className="font-mono text-zinc-500 whitespace-nowrap">
                          {formatCreatedAt(u.created_at)}
                        </td>
                        {isAdmin && (
                          <td className="text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={busyUserId === u.id}
                                onClick={() => setEditTarget(u)}
                                className="inline-flex items-center gap-1 rounded-md border border-orange-500/35 bg-orange-500/10 px-2 py-1 font-mono text-[11px] font-medium text-orange-700 dark:text-orange-300 hover:bg-orange-500/20 transition-colors disabled:opacity-50 whitespace-nowrap"
                                title="Chỉnh sửa thông tin hoặc đặt lại mật khẩu"
                              >
                                <KeyRound className="h-3 w-3" /> Chỉnh sửa / Đổi mật khẩu
                              </button>
                              {!isSelf && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyUserId === u.id}
                                    onClick={() => handleToggleUserActive(u)}
                                    className="inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-700 px-2 py-1 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap"
                                    title={u.is_active ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}
                                  >
                                    {u.is_active ? (
                                      <>
                                        <UserX className="h-3 w-3 text-amber-600 dark:text-amber-400" /> Khóa
                                      </>
                                    ) : (
                                      <>
                                        <UserCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" /> Mở khóa
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyUserId === u.id}
                                    onClick={() => setDeleteTarget(u)}
                                    className="inline-flex items-center gap-1 rounded border border-rose-200 dark:border-rose-900/60 px-2 py-1 text-[11px] font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                                    title="Xóa vĩnh viễn tài khoản"
                                  >
                                    <Trash2 className="h-3 w-3" /> Xóa
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'settings' && isAdmin && (
        <div className="space-y-5 max-w-3xl">
          {renderGlobalUiSettingsCard()}

          <form onSubmit={handleSaveSettings} className="noka-section p-5 space-y-4">
            <div>
              <label className="noka-label">
                Tên hệ thống (Centralized Branding)
              </label>
              <input
                value={settings.site_name || ''}
                onChange={(e) => setSettings({ ...settings, site_name: e.target.value })}
                className="noka-input"
              />
            </div>
            <div>
              <label className="noka-label">
                Cho phép tự đăng ký (tránh spam)
              </label>
              <select
                value={settings.allow_registration || 'true'}
                onChange={(e) => setSettings({ ...settings, allow_registration: e.target.value })}
                className="noka-input"
              >
                <option value="true">Cho phép</option>
                <option value="false">Tắt đăng ký công khai</option>
              </select>
            </div>
            <button type="submit" className="noka-btn-primary">
              <Save className="h-4 w-4" /> Lưu cấu hình
            </button>
          </form>
        </div>
      )}

      {tab === 'audit' && isAdmin && (
        <div className="space-y-3">
          <div className="noka-section p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  Nhật ký thao tác hệ thống (Audit Logs)
                </h2>
                <span className="rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
                  {auditTotal.toLocaleString('vi-VN')} bản ghi trong DB
                </span>
                {selectedAuditIds.length > 0 && (
                  <span className="rounded-md border border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/35 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                    Đang chọn {selectedAuditIds.length} dòng
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                Hiển thị tối đa 100 bản ghi mới nhất. Dọn dẹp log cũ giúp giải phóng trực tiếp dung lượng Neon PostgreSQL.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadAuditLogs()}
                className="noka-btn-secondary py-1.5 px-3 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Tải lại
              </button>
              <button
                type="button"
                onClick={openAuditCleanupModal}
                disabled={auditTotal === 0 && logs.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 active:scale-[0.98] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-all disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa Audit Log / Dọn dẹp Database
              </button>
            </div>
          </div>

          <div className="noka-section overflow-x-auto">
            <table className="noka-table text-xs">
              <thead>
                <tr>
                  <th className="w-10">
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả Audit Log đang hiển thị"
                      checked={logs.length > 0 && selectedAuditIds.length === logs.length}
                      onChange={toggleSelectAllAuditRows}
                      className="rounded border-stone-300 dark:border-zinc-700 accent-rose-600"
                    />
                  </th>
                  <th>Thời gian</th>
                  <th>User</th>
                  <th>Hành động</th>
                  <th>Đối tượng</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-[var(--text-muted)]">
                      Bảng Audit Log đang trống.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => {
                    const rowId = Number(l.id);
                    const checked = selectedAuditIds.includes(rowId);
                    return (
                      <tr key={l.id} className={checked ? 'bg-rose-50/50 dark:bg-rose-950/20' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectAuditRow(rowId)}
                            className="rounded border-stone-300 dark:border-zinc-700 accent-rose-600"
                          />
                        </td>
                        <td className="font-mono text-zinc-500">{new Date(l.created_at).toLocaleString()}</td>
                        <td className="font-medium">{l.username || 'system'}</td>
                        <td className="font-mono">{l.action}</td>
                        <td className="font-mono text-zinc-500">
                          {l.entity_type} #{l.entity_id}
                        </td>
                        <td className="font-mono text-zinc-500">{l.ip_address}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showAuditCleanupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 backdrop-blur-[2px] p-4">
          <div className="animate-scale-in w-full max-w-lg rounded-2xl border border-rose-300/60 dark:border-rose-900/60 bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-600 text-white shrink-0">
                  <AlertTriangle className="h-4.5 w-4.5" />
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                    Xóa vĩnh viễn Audit Log khỏi Database
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Hành động này không thể hoàn tác. Dữ liệu sẽ bị xóa trực tiếp khỏi Neon PostgreSQL.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingAudit}
                onClick={() => setShowAuditCleanupModal(false)}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmDeleteAuditLogs} className="space-y-4">
              <div className="space-y-2">
                <label className="noka-label">Phạm vi dọn dẹp</label>
                <div className="grid grid-cols-1 gap-2">
                  <label
                    className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition-colors ${
                      auditDeleteMode === 'all'
                        ? 'border-rose-500 bg-rose-50/60 dark:bg-rose-950/25'
                        : 'border-[var(--border)] bg-[var(--bg-subtle)]/40'
                    }`}
                  >
                    <input
                      type="radio"
                      name="auditDeleteMode"
                      checked={auditDeleteMode === 'all'}
                      onChange={() => setAuditDeleteMode('all')}
                      className="mt-0.5 accent-rose-600"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-[var(--text-primary)]">
                        Xóa toàn bộ bảng Audit Log ({auditTotal.toLocaleString('vi-VN')} bản ghi)
                      </div>
                      <div className="text-[var(--text-muted)]">
                        Xóa sạch 100% lịch sử nhật ký thao tác để giải phóng tối đa bộ nhớ Neon DB.
                      </div>
                    </div>
                  </label>

                  <label
                    className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition-colors ${
                      auditDeleteMode === 'older_than'
                        ? 'border-rose-500 bg-rose-50/60 dark:bg-rose-950/25'
                        : 'border-[var(--border)] bg-[var(--bg-subtle)]/40'
                    }`}
                  >
                    <input
                      type="radio"
                      name="auditDeleteMode"
                      checked={auditDeleteMode === 'older_than'}
                      onChange={() => setAuditDeleteMode('older_than')}
                      className="mt-0.5 accent-rose-600"
                    />
                    <div className="text-xs flex-1 space-y-2">
                      <div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          Xóa các bản ghi cũ hơn X ngày
                        </div>
                        <div className="text-[var(--text-muted)]">
                          Giữ lại nhật ký gần đây, chỉ xóa log đã cũ để tối ưu dung lượng.
                        </div>
                      </div>
                      {auditDeleteMode === 'older_than' && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {[7, 30, 90].map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => setAuditOlderDays(d)}
                              className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                                auditOlderDays === d
                                  ? 'border-rose-500 bg-rose-600 text-white'
                                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                              }`}
                            >
                              &gt; {d} ngày
                            </button>
                          ))}
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              max={36500}
                              value={auditOlderDays}
                              onChange={(e) => setAuditOlderDays(Number(e.target.value))}
                              className="noka-input w-20 py-1 px-2 font-mono text-xs"
                            />
                            <span className="text-[11px] text-[var(--text-muted)]">ngày</span>
                          </div>
                        </div>
                      )}
                    </div>
                  </label>

                  <label
                    className={`flex items-start gap-2.5 rounded-xl border p-3 transition-colors ${
                      selectedAuditIds.length === 0
                        ? 'opacity-50 cursor-not-allowed border-[var(--border)] bg-[var(--bg-subtle)]/30'
                        : auditDeleteMode === 'selected'
                        ? 'cursor-pointer border-rose-500 bg-rose-50/60 dark:bg-rose-950/25'
                        : 'cursor-pointer border-[var(--border)] bg-[var(--bg-subtle)]/40'
                    }`}
                  >
                    <input
                      type="radio"
                      name="auditDeleteMode"
                      disabled={selectedAuditIds.length === 0}
                      checked={auditDeleteMode === 'selected'}
                      onChange={() => setAuditDeleteMode('selected')}
                      className="mt-0.5 accent-rose-600"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-[var(--text-primary)]">
                        Xóa các dòng đang tích chọn ({selectedAuditIds.length} dòng)
                      </div>
                      <div className="text-[var(--text-muted)]">
                        {selectedAuditIds.length === 0
                          ? 'Hãy tích chọn các dòng trong bảng trước nếu muốn dùng chế độ này.'
                          : 'Chỉ xóa vĩnh viễn các bản ghi bạn đã đánh dấu trong bảng.'}
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              <div className="rounded-xl border border-rose-300/70 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 p-3.5 space-y-2">
                <label className="block text-xs font-semibold text-rose-900 dark:text-rose-200">
                  Nhập chính xác cụm từ{' '}
                  <code className="rounded bg-rose-200/80 dark:bg-rose-900/80 px-1.5 py-0.5 font-mono text-rose-950 dark:text-rose-100">
                    XOA AUDIT LOG
                  </code>{' '}
                  để xác nhận xóa vĩnh viễn:
                </label>
                <input
                  type="text"
                  autoFocus
                  value={auditConfirmInput}
                  onChange={(e) => setAuditConfirmInput(e.target.value)}
                  placeholder="XOA AUDIT LOG"
                  className="noka-input font-mono text-sm tracking-wider"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingAudit}
                  onClick={() => setShowAuditCleanupModal(false)}
                  className="noka-btn-secondary text-xs"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={deletingAudit || auditConfirmInput.trim() !== 'XOA AUDIT LOG'}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {deletingAudit ? 'Đang xóa khỏi Database...' : 'Xóa vĩnh viễn khỏi Database'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <EditUserModal
        user={editTarget}
        isSelf={Boolean(editTarget && currentUser && Number(currentUser.id) === Number(editTarget.id))}
        onClose={() => setEditTarget(null)}
        onSaved={handleUserSaved}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Xóa tài khoản?"
        description={`Bạn có chắc muốn xóa vĩnh viễn tài khoản "${deleteTarget?.username || ''}" (${deleteTarget?.full_name || deleteTarget?.email || ''})? Toàn bộ bài nộp và đăng ký lớp học/kỳ thi của tài khoản này cũng sẽ bị xóa.`}
        confirmLabel="Xóa tài khoản"
        danger
        onConfirm={handleConfirmDeleteUser}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
