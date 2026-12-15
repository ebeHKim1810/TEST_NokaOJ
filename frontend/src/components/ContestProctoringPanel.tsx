import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Clock,
  FileDown,
  FileSpreadsheet,
  FileText,
  KeyRound,
  MonitorSmartphone,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { useApp } from '../stores/AppContext';
import { PasswordInput } from './PasswordInput';
import {
  formatAwayDuration,
  StudentBehaviorTimelineDrawer,
} from './StudentBehaviorTimelineDrawer';
import { ProctoringSummaryItem, ProctoringSummaryResponse } from '../types';

type QuickFilter = 'all' | 'tab_switch' | 'multi_device' | 'offline' | 'anomalies';
type SortMode = 'away_desc' | 'tab_desc' | 'alerts_desc' | 'rank_asc';

interface ContestProctoringPanelProps {
  contestId: number;
}

export const ContestProctoringPanel: React.FC<ContestProctoringPanelProps> = ({ contestId }) => {
  const { toast } = useApp();
  const [data, setData] = useState<ProctoringSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<QuickFilter>('all');
  const [sortBy, setSortBy] = useState<SortMode>('away_desc');
  const [timelineUserId, setTimelineUserId] = useState<number | null>(null);

  const [exportingFormat, setExportingFormat] = useState<'xlsx' | 'csv' | 'pdf' | null>(null);

  // Delete logs modal state
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteVerifyMode, setDeleteVerifyMode] = useState<'password' | 'code'>('password');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deletingLogs, setDeletingLogs] = useState(false);

  const loadSummary = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError('');
      try {
        const res: ProctoringSummaryResponse = await api.getContestProctoringSummary(contestId);
        setData(res);
      } catch (err: any) {
        setError(err?.message || 'Không thể tải thống kê giám sát kỳ thi.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [contestId]
  );

  useEffect(() => {
    void loadSummary(false);
  }, [loadSummary]);

  const filteredItems = useMemo<ProctoringSummaryItem[]>(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const list = data.items.filter((item) => {
      if (filter === 'tab_switch' && item.tab_switch_count <= 0) return false;
      if (filter === 'multi_device' && item.multi_device_count <= 0) return false;
      if (filter === 'offline' && item.network_offline_count <= 0) return false;
      if (
        filter === 'anomalies' &&
        item.tab_switch_count === 0 &&
        item.window_blur_count === 0 &&
        item.exit_fullscreen_count === 0 &&
        item.network_offline_count === 0 &&
        item.multi_device_count === 0 &&
        item.external_paste_count === 0
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.display_name.toLowerCase().includes(q) ||
        item.username.toLowerCase().includes(q) ||
        item.full_name.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'away_desc') {
        return (
          b.total_away_seconds - a.total_away_seconds ||
          b.tab_switch_count - a.tab_switch_count ||
          a.rank - b.rank
        );
      }
      if (sortBy === 'tab_desc') {
        return (
          b.tab_switch_count - a.tab_switch_count ||
          b.total_away_seconds - a.total_away_seconds ||
          a.rank - b.rank
        );
      }
      if (sortBy === 'alerts_desc') {
        const aAlerts = a.multi_device_count * 5 + a.external_paste_count * 3 + a.exit_fullscreen_count;
        const bAlerts = b.multi_device_count * 5 + b.external_paste_count * 3 + b.exit_fullscreen_count;
        return bAlerts - aAlerts || b.total_away_seconds - a.total_away_seconds || a.rank - b.rank;
      }
      return (a.rank || 999999) - (b.rank || 999999) || a.username.localeCompare(b.username);
    });
    return sorted;
  }, [data, search, filter, sortBy]);

  const handleExport = async (format: 'xlsx' | 'csv' | 'pdf') => {
    setExportingFormat(format);
    try {
      const filename = await api.downloadContestProctoringReport(contestId, format);
      toast(`Đã xuất báo cáo: ${filename}`, 'success');
    } catch (err: any) {
      toast(err?.message || `Không thể xuất file .${format}`, 'error');
    } finally {
      setExportingFormat(null);
    }
  };

  const openDeleteModal = () => {
    setDeleteError('');
    setDeletePassword('');
    setDeleteConfirmText('');
    setDeleteVerifyMode('password');
    setShowDeleteModal(true);
  };

  const expectedCode = data?.delete_confirm_code || `XOA-GIAM-SAT-${contestId}`;
  const canSubmitDelete =
    deleteVerifyMode === 'password'
      ? deletePassword.trim().length > 0
      : deleteConfirmText.trim() === expectedCode;

  const handleConfirmDeleteLogs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmitDelete) return;
    setDeleteError('');
    setDeletingLogs(true);
    try {
      const payload =
        deleteVerifyMode === 'password'
          ? { password: deletePassword }
          : { confirm_text: deleteConfirmText.trim() };
      const res = await api.deleteContestProctoringLogs(contestId, payload);
      toast(
        `Đã xóa vĩnh viễn ${res.deleted_count} bản ghi giám sát của kỳ thi khỏi Neon PostgreSQL.`,
        'success'
      );
      setShowDeleteModal(false);
      setDeletePassword('');
      setDeleteConfirmText('');
      await loadSummary(true);
    } catch (err: any) {
      setDeleteError(err?.message || 'Xác thực không hợp lệ hoặc không thể xóa dữ liệu giám sát.');
    } finally {
      setDeletingLogs(false);
    }
  };

  if (loading) {
    return (
      <div className="noka-section p-10 text-center font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
        ĐANG TẢI DỮ LIỆU GIÁM SÁT KỲ THI...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="noka-section p-6 text-center space-y-3">
        <p className="text-sm text-rose-600 dark:text-rose-400">{error || 'Không có dữ liệu.'}</p>
        <button type="button" onClick={() => void loadSummary(false)} className="noka-btn-secondary text-xs">
          Thử lại
        </button>
      </div>
    );
  }

  const { totals } = data;

  return (
    <div className="space-y-4">
      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="noka-section p-4 space-y-1">
          <div className="flex items-center justify-between text-[var(--text-muted)]">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider">
              Thí sinh / Sự kiện log
            </span>
            <ShieldAlert className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <div className="font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums">
            {totals.total_participants}{' '}
            <span className="text-xs font-normal text-[var(--text-muted)]">
              / {totals.total_log_count.toLocaleString('vi-VN')} log
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            Tổng TG rời trang: {formatAwayDuration(totals.total_away_seconds_all)}
          </div>
        </div>

        <div className="noka-section p-4 space-y-1">
          <div className="flex items-center justify-between text-[var(--text-muted)]">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider">
              HS có Chuyển tab
            </span>
            <ArrowRightLeft className="h-4 w-4 text-orange-500" />
          </div>
          <div className="font-mono text-xl font-bold text-orange-600 dark:text-orange-400 tabular-nums">
            {totals.flagged_tab_switch_users}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            Mất focus: {totals.flagged_blur_users} · Thoát FullScr: {totals.flagged_fullscreen_users}
          </div>
        </div>

        <div className="noka-section p-4 space-y-1">
          <div className="flex items-center justify-between text-[var(--text-muted)]">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider">
              Đa thiết bị / Dán ngoài
            </span>
            <MonitorSmartphone className="h-4 w-4 text-rose-500" />
          </div>
          <div className="font-mono text-xl font-bold text-rose-600 dark:text-rose-400 tabular-nums">
            {totals.flagged_multi_device_users}{' '}
            <span className="text-xs font-normal text-[var(--text-muted)]">
              / {totals.flagged_external_paste_users} dán ngoài
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            Phát hiện trùng phiên / copy nguồn ngoài
          </div>
        </div>

        <div className="noka-section p-4 space-y-1">
          <div className="flex items-center justify-between text-[var(--text-muted)]">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider">
              Mất kết nối mạng
            </span>
            <WifiOff className="h-4 w-4 text-amber-500" />
          </div>
          <div className="font-mono text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
            {totals.flagged_offline_users}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            Thí sinh từng mất mạng trong giờ thi
          </div>
        </div>
      </div>

      {/* Export Bar + Refresh + Delete Logs Action */}
      <div className="noka-section p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mr-1">
            Xuất Báo cáo:
          </span>
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => void handleExport('xlsx')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 transition-colors disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {exportingFormat === 'xlsx' ? 'Đang xuất Excel...' : 'Xuất Excel (.xlsx)'}
          </button>
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => void handleExport('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:border-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors disabled:opacity-50"
          >
            <FileDown className="h-3.5 w-3.5" />
            {exportingFormat === 'csv' ? 'Đang xuất CSV...' : 'Xuất CSV (.csv)'}
          </button>
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => void handleExport('pdf')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-orange-500/40 bg-orange-500/10 hover:bg-orange-500/20 px-3 py-1.5 text-xs font-semibold text-orange-700 dark:text-orange-300 transition-colors disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5" />
            {exportingFormat === 'pdf' ? 'Đang tạo PDF...' : 'Xuất PDF (.pdf)'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadSummary(true)}
            className="noka-btn-secondary py-1.5 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
          {data.can_delete_logs && (
            <button
              type="button"
              onClick={openDeleteModal}
              disabled={totals.total_log_count === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 active:scale-[0.98] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-all disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Xóa dữ liệu giám sát kỳ thi
            </button>
          )}
        </div>
      </div>

      {/* Filters & Sort Controls */}
      <div className="noka-section p-3.5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm thí sinh theo họ tên hoặc username..."
              className="noka-input pl-9 py-1.5 text-xs"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--text-muted)] whitespace-nowrap">Sắp xếp:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortMode)}
              className="noka-input py-1.5 px-2.5 text-xs w-auto"
            >
              <option value="away_desc">Tổng thời gian rời trang (giảm dần)</option>
              <option value="tab_desc">Số lần chuyển tab (giảm dần)</option>
              <option value="alerts_desc">Cảnh báo đa thiết bị / dán ngoài</option>
              <option value="rank_asc">Hạng bảng điểm (tăng dần)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `Tất cả thí sinh (${data.items.length})` },
              { id: 'tab_switch', label: `Có chuyển tab > 0 (${totals.flagged_tab_switch_users})` },
              { id: 'multi_device', label: `Cảnh báo đa thiết bị (${totals.flagged_multi_device_users})` },
              { id: 'offline', label: `Có mất kết nối (${totals.flagged_offline_users})` },
              { id: 'anomalies', label: 'Có bất kỳ sự kiện giám sát nào' },
            ] as Array<{ id: QuickFilter; label: string }>
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilter(pill.id)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                filter === pill.id
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Mode A: Summary Table */}
      <div className="noka-section overflow-x-auto">
        <table className="noka-table text-xs">
          <thead>
            <tr>
              <th>Thí sinh</th>
              <th className="text-center">Chuyển tab</th>
              <th className="text-center">Mất focus</th>
              <th className="text-center">Thoát FullScr</th>
              <th className="text-right">Tổng TG rời trang</th>
              <th className="text-center">Mất mạng</th>
              <th className="text-center">Thiết bị / Dán ngoài</th>
              <th className="text-right">Nộp bài · Điểm / Pen</th>
              <th className="text-right">Minh chứng</th>
            </tr>
          </thead>
          <tbody>
            {filteredItems.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-sm text-[var(--text-muted)]">
                  Không tìm thấy thí sinh nào khớp với bộ lọc hiện tại.
                </td>
              </tr>
            ) : (
              filteredItems.map((item) => {
                const hasCritical = item.multi_device_count > 0 || item.external_paste_count > 0;
                return (
                  <tr
                    key={item.user_id}
                    className={
                      hasCritical
                        ? 'bg-rose-50/55 dark:bg-rose-950/20'
                        : item.tab_switch_count >= 3
                        ? 'bg-orange-50/45 dark:bg-orange-950/15'
                        : ''
                    }
                  >
                    <td>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-[var(--text-muted)] w-6 shrink-0">
                          #{item.rank || '—'}
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--text-primary)] leading-tight">
                            {item.display_name}
                          </div>
                          <div className="font-mono text-[11px] text-[var(--text-muted)]">
                            @{item.username}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="text-center font-mono">
                      <span
                        className={
                          item.tab_switch_count > 0
                            ? 'inline-flex min-w-[26px] justify-center rounded-md border border-orange-500/35 bg-orange-500/10 px-1.5 py-0.5 font-bold text-orange-700 dark:text-orange-300'
                            : 'text-[var(--text-muted)]'
                        }
                      >
                        {item.tab_switch_count}
                      </span>
                    </td>

                    <td className="text-center font-mono">
                      <span
                        className={
                          item.window_blur_count > 0
                            ? 'inline-flex min-w-[26px] justify-center rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-semibold text-amber-800 dark:text-amber-300'
                            : 'text-[var(--text-muted)]'
                        }
                      >
                        {item.window_blur_count}
                      </span>
                    </td>

                    <td className="text-center font-mono">
                      <span
                        className={
                          item.exit_fullscreen_count > 0
                            ? 'inline-flex min-w-[26px] justify-center rounded-md border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 font-semibold text-rose-700 dark:text-rose-300'
                            : 'text-[var(--text-muted)]'
                        }
                      >
                        {item.exit_fullscreen_count}
                      </span>
                    </td>

                    <td className="text-right font-mono whitespace-nowrap">
                      <span
                        className={
                          item.total_away_seconds >= 60
                            ? 'font-bold text-rose-600 dark:text-rose-400'
                            : item.total_away_seconds > 0
                            ? 'font-semibold text-orange-600 dark:text-orange-400'
                            : 'text-[var(--text-muted)]'
                        }
                      >
                        {formatAwayDuration(item.total_away_seconds)}
                      </span>
                    </td>

                    <td className="text-center font-mono">
                      <span
                        className={
                          item.network_offline_count > 0
                            ? 'inline-flex min-w-[26px] justify-center rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-semibold text-amber-800 dark:text-amber-300'
                            : 'text-[var(--text-muted)]'
                        }
                      >
                        {item.network_offline_count}
                      </span>
                    </td>

                    <td className="text-center whitespace-nowrap">
                      {item.multi_device_count === 0 && item.external_paste_count === 0 ? (
                        <span className="font-mono text-[var(--text-muted)]">—</span>
                      ) : (
                        <div className="inline-flex flex-wrap items-center justify-center gap-1 font-mono text-[10px]">
                          {item.multi_device_count > 0 && (
                            <span
                              title="Cảnh báo đăng nhập trên nhiều thiết bị / nhiều tab"
                              className="rounded border border-red-500/45 bg-red-500/15 px-1.5 py-0.5 font-bold text-red-700 dark:text-red-300"
                            >
                              ĐTB: {item.multi_device_count}
                            </span>
                          )}
                          {item.external_paste_count > 0 && (
                            <span
                              title="Số lần bị chặn dán nội dung từ bên ngoài"
                              className="rounded border border-purple-500/40 bg-purple-500/15 px-1.5 py-0.5 font-bold text-purple-700 dark:text-purple-300"
                            >
                              Dán ngoài: {item.external_paste_count}
                            </span>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="text-right font-mono whitespace-nowrap">
                      <div className="font-semibold text-[var(--text-primary)]">
                        {item.total_score}đ{' '}
                        <span className="font-normal text-[var(--text-muted)]">
                          ({item.solved_count} AC · {item.total_penalty}m)
                        </span>
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        {item.submission_count} lần nộp
                      </div>
                    </td>

                    <td className="text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setTimelineUserId(item.user_id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:border-[var(--accent)] hover:text-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] transition-colors"
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Xem Behavior Timeline
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Mode B: Evidence Behavior Timeline Drawer */}
      <StudentBehaviorTimelineDrawer
        contestId={contestId}
        userId={timelineUserId}
        onClose={() => setTimelineUserId(null)}
      />

      {/* Delete Proctoring Logs Confirmation Modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 backdrop-blur-[2px] p-4">
          <div className="animate-scale-in w-full max-w-lg rounded-2xl border border-rose-300/60 dark:border-rose-900/60 bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-600 text-white shrink-0">
                  <AlertTriangle className="h-4.5 w-4.5" />
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                    Xóa vĩnh viễn dữ liệu giám sát kỳ thi
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Tổng cộng {totals.total_log_count.toLocaleString('vi-VN')} bản ghi log hành vi sẽ bị xóa sạch.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingLogs}
                onClick={() => setShowDeleteModal(false)}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-rose-300/70 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 p-3 text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
              Dữ liệu nhật ký hành vi của kỳ thi này sẽ bị <strong>xóa vĩnh viễn</strong> khỏi cơ sở dữ liệu Neon PostgreSQL để tiết kiệm bộ nhớ và <strong>không thể khôi phục</strong>. Bạn nên xuất báo cáo Excel / PDF lưu trữ trước khi xóa. (Bảng điểm và bài nộp của thí sinh vẫn được giữ nguyên).
            </div>

            <form onSubmit={handleConfirmDeleteLogs} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDeleteVerifyMode('password');
                    setDeleteError('');
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    deleteVerifyMode === 'password'
                      ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                      : 'border-[var(--border)] bg-[var(--bg-subtle)]/50 text-[var(--text-muted)]'
                  }`}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Bằng mật khẩu đăng nhập
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteVerifyMode('code');
                    setDeleteError('');
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    deleteVerifyMode === 'code'
                      ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                      : 'border-[var(--border)] bg-[var(--bg-subtle)]/50 text-[var(--text-muted)]'
                  }`}
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Bằng chuỗi xác nhận
                </button>
              </div>

              {deleteError && (
                <div className="rounded-xl border border-rose-400/60 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  {deleteError}
                </div>
              )}

              {deleteVerifyMode === 'password' ? (
                <div>
                  <label className="noka-label">Nhập mật khẩu tài khoản hiện tại của bạn</label>
                  <PasswordInput
                    required
                    autoFocus
                    value={deletePassword}
                    onChange={(e) => setDeletePassword(e.target.value)}
                    placeholder="Nhập mật khẩu đăng nhập để xác nhận xóa..."
                    autoComplete="current-password"
                  />
                </div>
              ) : (
                <div>
                  <label className="noka-label">
                    Gõ chính xác chuỗi{' '}
                    <code className="rounded bg-rose-100 dark:bg-rose-900/60 px-1.5 py-0.5 font-mono text-rose-800 dark:text-rose-200">
                      {expectedCode}
                    </code>
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder={expectedCode}
                    className="noka-input font-mono text-sm tracking-wider"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingLogs}
                  onClick={() => setShowDeleteModal(false)}
                  className="noka-btn-secondary text-xs"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={deletingLogs || !canSubmitDelete}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {deletingLogs ? 'Đang xóa khỏi Database...' : 'Xóa vĩnh viễn dữ liệu giám sát'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
