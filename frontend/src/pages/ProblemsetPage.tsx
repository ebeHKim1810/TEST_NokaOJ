import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  CircleDot,
  Plus,
  Save,
  Search,
  Settings2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { useApp } from '../stores/AppContext';
import { DifficultyBadge, VisibilityBadge } from '../components/StatusBadge';
import { ProblemAccessPicker } from '../components/ProblemAccessPicker';
import { DeleteProblemConfirmDialog } from '../components/DeleteProblemConfirmDialog';
import {
  AllowedUserItem,
  ProblemSummary,
  SubmissionRetentionMode,
  Visibility,
} from '../types';

export const ProblemsetPage: React.FC = () => {
  const { user, isStaff, toast } = useApp();
  const [items, setItems] = useState<ProblemSummary[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<ProblemSummary | null>(null);
  const [deletingProblem, setDeletingProblem] = useState(false);
  const [total, setTotal] = useState(0);
  const [tags, setTags] = useState<Array<{ id: number; name: string; slug: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [tag, setTag] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [solvedStatus, setSolvedStatus] = useState('');
  const [visibility, setVisibility] = useState('');
  const [sortBy, setSortBy] = useState('code');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  // Quick access & retention modal state (Admin/Teacher)
  const [accessModalProblem, setAccessModalProblem] = useState<ProblemSummary | null>(null);
  const [modalVisibility, setModalVisibility] = useState<Visibility>('public');
  const [modalRetention, setModalRetention] = useState<SubmissionRetentionMode>('latest');
  const [modalAllowedUsers, setModalAllowedUsers] = useState<AllowedUserItem[]>([]);
  const [loadingAccess, setLoadingAccess] = useState(false);
  const [savingAccess, setSavingAccess] = useState(false);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 220);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    api.listTags().then((r) => setTags(r.items || [])).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listProblems({
        search: debouncedSearch,
        tag,
        difficulty,
        solved_status: solvedStatus,
        visibility,
        sort_by: sortBy,
        sort_dir: sortDir,
        page,
        page_size: pageSize,
      })
      .then((res) => {
        if (!active) return;
        setItems(res.items || []);
        setTotal(res.total || 0);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedSearch, tag, difficulty, solvedStatus, visibility, sortBy, sortDir, page, reloadTick]);

  const toggleSort = (col: string) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const openAccessModal = async (p: ProblemSummary, presetVisibility?: Visibility) => {
    setAccessModalProblem(p);
    setModalVisibility(presetVisibility || p.visibility);
    setModalRetention((p.submission_retention_mode as SubmissionRetentionMode) || 'latest');
    setModalAllowedUsers([]);
    setLoadingAccess(true);
    try {
      const res = await api.getProblemAccess(p.id);
      setModalVisibility(presetVisibility || (res.visibility as Visibility) || p.visibility);
      setModalRetention((res.submission_retention_mode as SubmissionRetentionMode) || 'latest');
      setModalAllowedUsers(res.allowed_users || []);
    } catch (err: any) {
      toast(err.message || 'Không tải được cấu hình phân quyền.', 'error');
    } finally {
      setLoadingAccess(false);
    }
  };

  const handleQuickVisibilityChange = async (p: ProblemSummary, nextVis: Visibility) => {
    if (nextVis === p.visibility) return;
    if (nextVis === 'private') {
      openAccessModal(p, 'private');
      return;
    }
    setUpdatingId(p.id);
    try {
      await api.updateProblemAccess(p.id, { visibility: nextVis });
      setItems((prev) =>
        prev.map((item) => (item.id === p.id ? { ...item, visibility: nextVis } : item))
      );
      toast(
        `Đã chuyển ${p.code} sang chế độ ${
          nextVis === 'public' ? 'Public' : nextVis === 'hidden' ? 'Hidden' : nextVis
        }.`,
        'success'
      );
    } catch (err: any) {
      toast(err.message || 'Không thể cập nhật trạng thái hiển thị.', 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSaveAccessModal = async () => {
    if (!accessModalProblem) return;
    setSavingAccess(true);
    try {
      const payload = {
        visibility: modalVisibility,
        submission_retention_mode: modalRetention,
        allowed_user_ids: modalAllowedUsers.map((u) => u.id),
      };
      const res = await api.updateProblemAccess(accessModalProblem.id, payload);
      setItems((prev) =>
        prev.map((item) =>
          item.id === accessModalProblem.id
            ? {
                ...item,
                visibility: (res.visibility as Visibility) || modalVisibility,
                submission_retention_mode:
                  (res.submission_retention_mode as SubmissionRetentionMode) || modalRetention,
                allowed_user_count: (res.allowed_users || modalAllowedUsers).length,
              }
            : item
        )
      );
      toast(`Đã lưu quyền truy cập & chế độ lưu bài cho ${accessModalProblem.code}.`, 'success');
      setAccessModalProblem(null);
      setReloadTick((t) => t + 1);
    } catch (err: any) {
      toast(err.message || 'Lỗi khi lưu cấu hình phân quyền.', 'error');
    } finally {
      setSavingAccess(false);
    }
  };

  const canDeleteProblem = (p: ProblemSummary) =>
    Boolean(
      user &&
        (user.roles.includes('admin') ||
          (isStaff && (!p.created_by || Number(p.created_by) === Number(user.id))))
    );

  const handleConfirmDeleteProblem = async () => {
    if (!deleteTarget) return;
    setDeletingProblem(true);
    try {
      const res = await api.deleteProblem(deleteTarget.id);
      setItems((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      setTotal((t) => Math.max(0, t - 1));
      toast(
        `Đã xóa vĩnh viễn bài tập ${deleteTarget.code} (${res.deleted_testcases ?? 0} testcase, ${res.deleted_submissions ?? 0} bài nộp, ${res.deleted_storage_files ?? 0} file R2).`,
        'success'
      );
      setDeleteTarget(null);
    } catch (err: any) {
      toast(err.message || 'Không thể xóa bài tập.', 'error');
    } finally {
      setDeletingProblem(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-5">
      {/* Editorial Index Header */}
      <div
        className="flex flex-wrap items-end justify-between gap-3 pb-4"
        style={{ borderBottom: '2px solid var(--border-strong)' }}
      >
        <div className="space-y-1">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
            INDEX // PROBLEM ARCHIVE
          </div>
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
              Kho bài tập
            </h1>
            <span className="rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
              {total} BÀI
            </span>
          </div>
        </div>
        {isStaff && (
          <Link to="/admin/problems/new" className="noka-btn-primary font-mono text-xs uppercase tracking-wider font-semibold">
            <Plus className="h-4 w-4" /> Tạo bài tập mới
          </Link>
        )}
      </div>

      {/* Filter Bar */}
      <div className="noka-section p-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <div className="relative sm:col-span-2 lg:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-400" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Tìm theo tên hoặc mã bài..."
              className="noka-input h-10 pl-9"
            />
          </div>
          <select
            value={tag}
            onChange={(e) => {
              setTag(e.target.value);
              setPage(1);
            }}
            className="noka-input h-10 lg:col-span-2"
          >
            <option value="">Tất cả chủ đề</option>
            {tags.map((t) => (
              <option key={t.id} value={t.slug}>
                {t.name}
              </option>
            ))}
          </select>
          <select
            value={difficulty}
            onChange={(e) => {
              setDifficulty(e.target.value);
              setPage(1);
            }}
            className="noka-input h-10 lg:col-span-2"
          >
            <option value="">Mọi độ khó</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
          <select
            value={solvedStatus}
            onChange={(e) => {
              setSolvedStatus(e.target.value);
              setPage(1);
            }}
            className="noka-input h-10 lg:col-span-2"
          >
            <option value="">Mọi trạng thái</option>
            <option value="solved">Đã giải</option>
            <option value="unsolved">Chưa giải</option>
          </select>
          <select
            value={visibility}
            onChange={(e) => {
              setVisibility(e.target.value);
              setPage(1);
            }}
            className="noka-input h-10 lg:col-span-2"
          >
            {isStaff ? (
              <>
                <option value="">Mọi hiển thị</option>
                <option value="public">Public (Công khai)</option>
                <option value="private">Private (Chỉ định)</option>
                <option value="hidden">Hidden (Ẩn)</option>
                <option value="classroom">Classroom</option>
              </>
            ) : (
              <>
                <option value="">Tất cả nguồn</option>
                <option value="public">Công khai</option>
                <option value="private">Chỉ định riêng</option>
                <option value="assigned">Được giao</option>
              </>
            )}
          </select>
        </div>
      </div>

      {/* Editorial Technical Index Table */}
      <div className="noka-section overflow-x-auto">
        {loading ? (
          <div className="p-12 text-center font-mono text-xs uppercase tracking-wider text-stone-400">
            ĐANG TẢI DANH SÁCH BÀI TẬP...
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center text-sm text-stone-500 dark:text-zinc-400">
            Không tìm thấy bài tập phù hợp bộ lọc.
          </div>
        ) : (
          <table className="noka-table">
            <thead>
              <tr>
                <th className="w-32 cursor-pointer select-none" onClick={() => toggleSort('code')}>
                  <span className="inline-flex items-center gap-1 hover:text-zinc-950 dark:hover:text-stone-100 transition-colors">
                    MÃ BÀI <ArrowUpDown className="h-3 w-3" />
                  </span>
                </th>
                <th className="w-10 text-center" title="Trạng thái làm bài">TT</th>
                <th className="cursor-pointer select-none" onClick={() => toggleSort('title')}>
                  <span className="inline-flex items-center gap-1 hover:text-zinc-950 dark:hover:text-stone-100 transition-colors">
                    TIÊU ĐỀ BÀI TẬP <ArrowUpDown className="h-3 w-3" />
                  </span>
                </th>
                <th className="hidden lg:table-cell">TIME / MEM</th>
                <th className="cursor-pointer select-none" onClick={() => toggleSort('difficulty')}>
                  <span className="inline-flex items-center gap-1 hover:text-zinc-950 dark:hover:text-stone-100 transition-colors">
                    ĐỘ KHÓ <ArrowUpDown className="h-3 w-3" />
                  </span>
                </th>
                {isStaff && <th>HIỂN THỊ / LƯU BÀI</th>}
                <th className="text-right cursor-pointer select-none" onClick={() => toggleSort('ac_rate')}>
                  <span className="inline-flex items-center gap-1 justify-end hover:text-zinc-950 dark:hover:text-stone-100 transition-colors">
                    TỶ LỆ AC <ArrowUpDown className="h-3 w-3" />
                  </span>
                </th>
                <th className="text-right w-24">MỞ</th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => {
                const acPercent = Math.min(100, Math.max(0, Number(p.ac_rate) || 0));
                return (
                  <tr
                    key={p.id}
                    className="group transition-colors duration-150"
                  >
                    {/* Editorial Code Stamp with Sliding Accent Left Indicator Bar */}
                    <td className="border-l-4 border-l-transparent group-hover:border-l-[var(--accent)] transition-colors duration-200 whitespace-nowrap">
                      <Link
                        to={`/problems/${p.code}`}
                        onMouseEnter={() => api.prefetchProblem(p.code)}
                        className="inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-xs font-bold tracking-wider text-[var(--text-primary)] group-hover:border-[var(--accent)] transition-colors"
                      >
                        <span className="text-[var(--text-muted)] mr-0.5">#</span>
                        {p.code}
                      </Link>
                    </td>

                    {/* Status Icon */}
                    <td className="text-center">
                      {p.user_status === 'solved' ? (
                        <span title="Đã giải (AC)" className="inline-flex justify-center">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        </span>
                      ) : p.user_status === 'attempted' ? (
                        <span title="Đã thử chưa AC" className="inline-flex justify-center">
                          <CircleDot className="h-4 w-4 text-rose-500 dark:text-rose-400" />
                        </span>
                      ) : (
                        <span className="font-mono text-stone-300 dark:text-zinc-700">·</span>
                      )}
                    </td>

                    {/* Bold Title + Tags */}
                    <td>
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/problems/${p.code}`}
                            onMouseEnter={() => api.prefetchProblem(p.code)}
                            className="font-display text-[15px] font-bold tracking-tight text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors"
                          >
                            {p.title}
                          </Link>
                          {!isStaff && p.visibility === 'private' && (
                            <VisibilityBadge visibility="private" />
                          )}
                        </div>
                        {p.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {p.tags.slice(0, 3).map((t) => (
                              <span
                                key={t}
                                className="rounded bg-stone-100 dark:bg-zinc-800/90 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-stone-500 dark:text-zinc-400"
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </td>

                    {/* Monospace Hardware Specs */}
                    <td className="hidden lg:table-cell whitespace-nowrap">
                      <span className="font-mono text-[11px] uppercase tracking-wider text-stone-500 dark:text-zinc-400">
                        {p.time_limit_ms}MS <span className="text-stone-300 dark:text-zinc-700">/</span> {p.memory_limit_mb}MB
                      </span>
                    </td>

                    <td>
                      <DifficultyBadge difficulty={p.difficulty} />
                    </td>

                    {isStaff && (
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <VisibilityBadge
                            visibility={p.visibility}
                            allowedCount={p.allowed_user_count}
                          />
                          <select
                            aria-label={`Đổi hiển thị ${p.code}`}
                            disabled={updatingId === p.id}
                            value={p.visibility}
                            onChange={(e) =>
                              handleQuickVisibilityChange(p, e.target.value as Visibility)
                            }
                            className="rounded-md border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] text-zinc-700 dark:text-stone-300 focus:outline-none focus:border-orange-600 transition-colors"
                          >
                            <option value="public">Public</option>
                            <option value="private">Private</option>
                            <option value="hidden">Hidden</option>
                            {p.visibility === 'classroom' && (
                              <option value="classroom">Classroom</option>
                            )}
                          </select>
                          <button
                            type="button"
                            onClick={() => openAccessModal(p)}
                            title="Cấu hình danh sách học sinh Private & chế độ lưu bài nộp"
                            className="inline-flex items-center gap-1 rounded-md border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] text-zinc-600 dark:text-stone-300 hover:border-zinc-950 dark:hover:border-stone-400 transition-colors"
                          >
                            {p.visibility === 'private' ? (
                              <>
                                <Users className="h-3 w-3" /> HS
                              </>
                            ) : (
                              <Settings2 className="h-3 w-3" />
                            )}
                          </button>
                          <span
                            title={
                              p.submission_retention_mode === 'best'
                                ? 'Chính sách lưu bài: giữ lần điểm cao nhất'
                                : 'Chính sách lưu bài: giữ lần nộp mới nhất'
                            }
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                              p.submission_retention_mode === 'best'
                                ? 'bg-orange-500/10 text-orange-700 dark:text-orange-300'
                                : 'bg-stone-100 text-stone-500 dark:bg-zinc-800 dark:text-zinc-400'
                            }`}
                          >
                            {p.submission_retention_mode === 'best' ? 'BEST' : 'LAST'}
                          </span>
                        </div>
                      </td>
                    )}

                    {/* Aligned Monospace AC Rate + Razor-Thin Progress Bar */}
                    <td className="text-right whitespace-nowrap">
                      <div className="inline-flex flex-col items-end gap-1">
                        <div className="font-mono text-xs">
                          <span className="font-bold text-zinc-900 dark:text-stone-100">{p.ac_count}</span>
                          <span className="text-stone-400 dark:text-zinc-500"> · {p.ac_rate}%</span>
                        </div>
                        <div className="h-1 w-16 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{ width: `${acPercent}%`, backgroundColor: 'var(--accent)' }}
                          />
                        </div>
                      </div>
                    </td>

                    {/* Right-Edge Sliding Arrow + Staff Controls */}
                    <td className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {isStaff && (
                          <Link
                            to={`/admin/problems/${p.id}/edit`}
                            className="rounded-md px-2 py-1 font-mono text-[11px] font-medium text-stone-500 hover:bg-stone-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-stone-100 transition-colors"
                          >
                            Sửa
                          </Link>
                        )}
                        {canDeleteProblem(p) && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(p)}
                            title={`Xóa vĩnh viễn bài tập ${p.code}`}
                            className="inline-flex items-center justify-center rounded-md p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <Link
                          to={`/problems/${p.code}`}
                          onMouseEnter={() => api.prefetchProblem(p.code)}
                          aria-label={`Mở bài ${p.code}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] group-hover:bg-[var(--nav-pill-bg)] group-hover:text-[var(--nav-pill-fg)] transition-all duration-200 ease-swiss"
                        >
                          <ArrowRight className="h-4 w-4 -translate-x-0.5 opacity-60 group-hover:translate-x-0 group-hover:opacity-100 transition-all duration-200 ease-swiss" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between font-mono text-xs text-stone-500 dark:text-zinc-400">
          <span>
            PAGE <strong className="text-zinc-950 dark:text-stone-100">{page}</strong> / {totalPages}
          </span>
          <div className="flex gap-2">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="noka-btn-secondary text-xs">
              ← Trước
            </button>
            <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="noka-btn-secondary text-xs">
              Sau →
            </button>
          </div>
        </div>
      )}

      {/* Quick Visibility, Allowed Users & Retention Modal */}
      {accessModalProblem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 backdrop-blur-[2px] p-4">
          <div className="animate-scale-in w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-stone-200 dark:border-zinc-800 pb-3">
              <div>
                <h2 className="font-display text-base font-bold text-zinc-950 dark:text-stone-100">
                  Phân quyền & Lưu bài nộp — <span className="font-mono text-orange-600 dark:text-orange-400">#{accessModalProblem.code}</span>
                </h2>
                <p className="text-xs text-stone-500 dark:text-zinc-400">{accessModalProblem.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setAccessModalProblem(null)}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-zinc-950 dark:hover:bg-zinc-800 dark:hover:text-stone-200 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {loadingAccess ? (
              <div className="py-8 text-center font-mono text-xs text-stone-500">ĐANG TẢI CẤU HÌNH...</div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-zinc-700 dark:text-stone-300">
                    Chế độ hiển thị & phân quyền học sinh
                  </div>
                  <ProblemAccessPicker
                    visibility={modalVisibility}
                    allowedUsers={modalAllowedUsers}
                    onVisibilityChange={setModalVisibility}
                    onAllowedUsersChange={setModalAllowedUsers}
                  />
                </div>

                <div className="space-y-2 border-t border-stone-200 dark:border-zinc-800 pt-3.5">
                  <div className="text-xs font-semibold text-zinc-700 dark:text-stone-300">
                    Chế độ lưu bài nộp của học sinh (tối đa 1 bản / học sinh)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setModalRetention('latest')}
                      className={`rounded-xl border p-3 text-left transition-all duration-200 ${
                        modalRetention === 'latest'
                          ? 'border-orange-600 bg-orange-50/70 dark:border-orange-500 dark:bg-orange-950/30'
                          : 'border-stone-200 dark:border-zinc-800 hover:bg-stone-50 dark:hover:bg-zinc-900'
                      }`}
                    >
                      <div className="text-xs font-semibold text-zinc-950 dark:text-stone-100">
                        Lưu lần nộp cuối cùng (Mặc định)
                      </div>
                      <div className="text-[11px] text-stone-500 dark:text-zinc-400 mt-0.5">
                        Chỉ giữ bài nộp mới nhất, tự động xóa các bài nộp cũ hơn trên DB & R2.
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalRetention('best')}
                      className={`rounded-xl border p-3 text-left transition-all duration-200 ${
                        modalRetention === 'best'
                          ? 'border-orange-600 bg-orange-50/70 dark:border-orange-500 dark:bg-orange-950/30'
                          : 'border-stone-200 dark:border-zinc-800 hover:bg-stone-50 dark:hover:bg-zinc-900'
                      }`}
                    >
                      <div className="text-xs font-semibold text-zinc-950 dark:text-stone-100">
                        Lưu lần có điểm cao nhất
                      </div>
                      <div className="text-[11px] text-stone-500 dark:text-zinc-400 mt-0.5">
                        Giữ bản điểm cao nhất (bằng điểm giữ bản mới hơn); bài điểm thấp hơn sẽ tự xóa sau khi hiển thị kết quả.
                      </div>
                    </button>
                  </div>
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 border-t border-stone-200 dark:border-zinc-800 pt-3.5">
              <button
                type="button"
                onClick={() => setAccessModalProblem(null)}
                className="noka-btn-secondary text-xs"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={loadingAccess || savingAccess}
                onClick={handleSaveAccessModal}
                className="noka-btn-primary text-xs"
              >
                <Save className="h-3.5 w-3.5" />
                {savingAccess ? 'Đang lưu...' : 'Lưu cấu hình'}
              </button>
            </div>
          </div>
        </div>
      )}

      <DeleteProblemConfirmDialog
        open={Boolean(deleteTarget)}
        problemCode={deleteTarget?.code ?? ''}
        problemTitle={deleteTarget?.title}
        deleting={deletingProblem}
        onConfirm={handleConfirmDeleteProblem}
        onCancel={() => !deletingProblem && setDeleteTarget(null)}
      />
    </div>
  );
};
