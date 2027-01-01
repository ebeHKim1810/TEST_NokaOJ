import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  ClipboardX,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  EyeOff,
  History,
  Maximize2,
  MonitorSmartphone,
  RotateCcw,
  Send,
  ShieldAlert,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { VerdictBadge } from './StatusBadge';
import { StudentTimelineResponse, TimelineEventItem } from '../types';

export function formatAwayDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds || 0));
  if (sec === 0) return '0 giây';
  const hours = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) return `${pad(hours)} giờ ${pad(mins)} phút ${pad(rem)} giây`;
  if (mins > 0) return `${pad(mins)} phút ${pad(rem)} giây`;
  return `${rem} giây`;
}

function formatHms(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatDateShort(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

interface EventStyle {
  icon: React.FC<{ className?: string }>;
  dotClass: string;
  badgeClass: string;
  title: string;
  severe?: boolean;
}

function getEventStyle(ev: TimelineEventItem): EventStyle {
  if (ev.kind === 'submission') {
    const isAc = (ev.verdict || '').toUpperCase() === 'AC';
    return {
      icon: Send,
      dotClass: isAc
        ? 'bg-emerald-500 text-white border-emerald-600'
        : 'bg-zinc-700 text-white border-zinc-800',
      badgeClass: isAc
        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
        : 'border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-primary)]',
      title: ev.label || 'Nộp bài',
    };
  }
  switch (ev.event_type) {
    case 'TAB_SWITCH':
      return {
        icon: ArrowRightLeft,
        dotClass: 'bg-orange-500 text-white border-orange-600',
        badgeClass: 'border-orange-500/35 bg-orange-500/10 text-orange-700 dark:text-orange-300',
        title: 'Chuyển sang tab khác / thu nhỏ trình duyệt',
        severe: true,
      };
    case 'WINDOW_BLUR':
      return {
        icon: EyeOff,
        dotClass: 'bg-amber-500 text-white border-amber-600',
        badgeClass: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
        title: 'Mất focus cửa sổ thi',
      };
    case 'EXIT_FULLSCREEN':
      return {
        icon: Maximize2,
        dotClass: 'bg-rose-500 text-white border-rose-600',
        badgeClass: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
        title: 'Thoát chế độ toàn màn hình (Fullscreen)',
        severe: true,
      };
    case 'PAGE_RETURN':
      return {
        icon: RotateCcw,
        dotClass: 'bg-sky-500 text-white border-sky-600',
        badgeClass: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300',
        title:
          ev.duration_seconds > 0
            ? `Quay lại trang thi — Rời trang ${formatAwayDuration(ev.duration_seconds)}`
            : 'Quay lại trang thi',
      };
    case 'NETWORK_OFFLINE':
      return {
        icon: WifiOff,
        dotClass: 'bg-rose-600 text-white border-rose-700',
        badgeClass: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
        title: 'Mất kết nối mạng (OFFLINE)',
        severe: true,
      };
    case 'NETWORK_ONLINE':
      return {
        icon: Wifi,
        dotClass: 'bg-emerald-600 text-white border-emerald-700',
        badgeClass: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        title:
          ev.duration_seconds > 0
            ? `Khôi phục kết nối mạng (mất mạng ${formatAwayDuration(ev.duration_seconds)})`
            : 'Khôi phục kết nối mạng (ONLINE)',
      };
    case 'MULTI_DEVICE':
      return {
        icon: MonitorSmartphone,
        dotClass: 'bg-red-600 text-white border-red-700',
        badgeClass: 'border-red-500/45 bg-red-500/15 text-red-700 dark:text-red-300',
        title: 'Phát hiện đăng nhập từ nhiều thiết bị / nhiều tab',
        severe: true,
      };
    case 'EXTERNAL_PASTE_BLOCKED':
      return {
        icon: ClipboardX,
        dotClass: 'bg-purple-600 text-white border-purple-700',
        badgeClass: 'border-purple-500/40 bg-purple-500/10 text-purple-700 dark:text-purple-300',
        title: 'Chặn dán nội dung từ bên ngoài trang thi',
        severe: true,
      };
    default:
      return {
        icon: ShieldAlert,
        dotClass: 'bg-zinc-500 text-white border-zinc-600',
        badgeClass: 'border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]',
        title: ev.label || ev.event_type,
      };
  }
}

interface StudentBehaviorTimelineDrawerProps {
  contestId: number;
  userId: number | null;
  onClose: () => void;
}

export const StudentBehaviorTimelineDrawer: React.FC<StudentBehaviorTimelineDrawerProps> = ({
  contestId,
  userId,
  onClose,
}) => {
  const [data, setData] = useState<StudentTimelineResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [innerTab, setInnerTab] = useState<'timeline' | 'submissions'>('timeline');
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'proctoring' | 'submission' | 'severe'>('all');
  const [expandedSubId, setExpandedSubId] = useState<number | null>(null);
  const [subCodeCache, setSubCodeCache] = useState<Record<number, { source_code: string; loading?: boolean; error?: string }>>({});
  const [copiedSubId, setCopiedSubId] = useState<number | null>(null);

  useEffect(() => {
    if (!userId) return;
    setLoading(true);
    setError('');
    setInnerTab('timeline');
    setTimelineFilter('all');
    setExpandedSubId(null);
    api
      .getStudentProctoringTimeline(contestId, userId)
      .then((res) => setData(res))
      .catch((err: any) => setError(err?.message || 'Không thể tải Behavior Timeline của học sinh.'))
      .finally(() => setLoading(false));
  }, [contestId, userId]);

  useEffect(() => {
    if (!userId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [userId, onClose]);

  const filteredTimeline = useMemo(() => {
    if (!data) return [];
    return data.timeline.filter((ev) => {
      if (timelineFilter === 'proctoring') return ev.kind === 'proctoring';
      if (timelineFilter === 'submission') return ev.kind === 'submission';
      if (timelineFilter === 'severe') return Boolean(getEventStyle(ev).severe);
      return true;
    });
  }, [data, timelineFilter]);

  const handleToggleInspectCode = async (subId: number) => {
    if (expandedSubId === subId) {
      setExpandedSubId(null);
      return;
    }
    setExpandedSubId(subId);
    if (subCodeCache[subId] && !subCodeCache[subId].error) return;
    setSubCodeCache((prev) => ({ ...prev, [subId]: { source_code: '', loading: true } }));
    try {
      const detail = await api.getSubmission(subId);
      setSubCodeCache((prev) => ({
        ...prev,
        [subId]: { source_code: detail?.source_code || (detail?.code_deleted ? '// Code đã bị xóa' : '// (Không có mã nguồn)'), loading: false },
      }));
    } catch (err: any) {
      setSubCodeCache((prev) => ({
        ...prev,
        [subId]: {
          source_code: '',
          loading: false,
          error: err?.message || 'Không thể tải mã nguồn bài nộp.',
        },
      }));
    }
  };

  const handleCopyCode = async (subId: number, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedSubId(subId);
      window.setTimeout(() => setCopiedSubId((c) => (c === subId ? null : c)), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (!userId) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-zinc-950/60 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="relative flex h-full w-full max-w-3xl flex-col border-l border-[var(--border)] bg-[var(--bg-surface)] shadow-2xl animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Drawer Bar */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div className="min-w-0">
            <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--accent)]">
              EVIDENCE // BEHAVIOR TIMELINE
            </div>
            <h2 className="mt-0.5 font-display text-lg font-bold text-[var(--text-primary)] truncate">
              {data ? data.user.display_name : 'Đang tải hồ sơ thí sinh...'}
            </h2>
            {data && (
              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--text-muted)]">
                <span>@{data.user.username}</span>
                {data.summary.rank > 0 && <span>· Hạng #{data.summary.rank}</span>}
                <span>
                  · {data.summary.total_score} điểm ({data.summary.solved_count} AC · Penalty{' '}
                  {data.summary.total_penalty}m)
                </span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng Behavior Timeline"
            className="rounded-lg border border-[var(--border)] p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {loading ? (
            <div className="py-16 text-center font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
              ĐANG TẢI NHẬT KÝ HÀNH VI &amp; LỊCH SỬ BÀI NỘP...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/35 p-4 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          ) : data ? (
            <>
              {/* Evidence Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/55 p-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Tổng TG rời trang
                  </div>
                  <div
                    className={`mt-1 font-mono text-sm font-bold ${
                      data.summary.total_away_seconds > 0
                        ? 'text-orange-600 dark:text-orange-400'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {formatAwayDuration(data.summary.total_away_seconds)}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/55 p-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Tab / Focus / FullScr
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-[var(--text-primary)]">
                    {data.summary.tab_switch_count} / {data.summary.window_blur_count} /{' '}
                    {data.summary.exit_fullscreen_count}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/55 p-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Đa TB / Dán / Mạng
                  </div>
                  <div
                    className={`mt-1 font-mono text-sm font-bold ${
                      data.summary.multi_device_count > 0 || data.summary.external_paste_count > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {data.summary.multi_device_count} / {data.summary.external_paste_count} /{' '}
                    {data.summary.network_offline_count}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/55 p-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Số lần nộp bài
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-[var(--text-primary)]">
                    {data.summary.submission_count} lần
                  </div>
                </div>
              </div>

              {/* Observed Devices / IPs */}
              {data.devices.length > 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    <MonitorSmartphone className="h-3.5 w-3.5" />
                    Thiết bị / IP / Phiên ghi nhận ({data.devices.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {data.devices.map((dev, idx) => (
                      <span
                        key={idx}
                        className="rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]"
                      >
                        {dev}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Inner Mode Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setInnerTab('timeline')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      innerTab === 'timeline'
                        ? 'bg-[var(--nav-pill-bg)] text-[var(--nav-pill-fg)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    Behavior Timeline ({data.timeline.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setInnerTab('submissions')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      innerTab === 'submissions'
                        ? 'bg-[var(--nav-pill-bg)] text-[var(--nav-pill-fg)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <History className="h-3.5 w-3.5" />
                    Lịch sử bài nộp ({data.submissions.length})
                  </button>
                </div>

                {innerTab === 'timeline' && (
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        { id: 'all', label: 'Tất cả' },
                        { id: 'proctoring', label: 'Giám sát' },
                        { id: 'severe', label: 'Cảnh báo' },
                        { id: 'submission', label: 'Bài nộp' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setTimelineFilter(f.id)}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          timelineFilter === f.id
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                            : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Tab 1: Chronological Behavior Timeline */}
              {innerTab === 'timeline' ? (
                filteredTimeline.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border)] py-12 text-center text-xs text-[var(--text-muted)]">
                    Không có mốc sự kiện nào phù hợp với bộ lọc hiện tại.
                  </div>
                ) : (
                  <ol className="relative ml-3 border-l-2 border-[var(--border)] space-y-3.5 py-1">
                    {filteredTimeline.map((ev) => {
                      const style = getEventStyle(ev);
                      const Icon = style.icon;
                      const subId = ev.submission_id;
                      const isExpanded = Boolean(subId && expandedSubId === subId);
                      const cachedCode = subId ? subCodeCache[subId] : undefined;

                      return (
                        <li key={ev.uid} className="ml-5 relative">
                          <span
                            className={`absolute -left-[31px] top-1 flex h-6 w-6 items-center justify-center rounded-full border shadow-sm ${style.dotClass}`}
                          >
                            <Icon className="h-3 w-3" />
                          </span>

                          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-3 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span className="font-mono text-xs font-bold text-[var(--text-primary)] tabular-nums">
                                  {formatHms(ev.created_at)}
                                </span>
                                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                  {formatDateShort(ev.created_at)}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${style.badgeClass}`}
                                >
                                  {style.title}
                                </span>
                                {ev.kind === 'submission' && ev.verdict && (
                                  <VerdictBadge verdict={ev.verdict} />
                                )}
                              </div>

                              {subId && (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleInspectCode(subId)}
                                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
                                >
                                  <Code2 className="h-3 w-3" />
                                  {isExpanded ? 'Ẩn code' : 'Xem code'}
                                </button>
                              )}
                            </div>

                            {ev.details && (
                              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {ev.details}
                              </p>
                            )}

                            {ev.device_info && (
                              <div className="font-mono text-[10px] text-[var(--text-muted)]">
                                {ev.device_info}
                              </div>
                            )}

                            {isExpanded && subId && (
                              <div className="mt-2 rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-100 overflow-hidden">
                                <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-1.5 text-[11px] font-mono">
                                  <span className="text-zinc-400">
                                    SUB #{subId} · {ev.problem_label} ({ev.language})
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {cachedCode?.source_code && (
                                      <button
                                        type="button"
                                        onClick={() => void handleCopyCode(subId, cachedCode.source_code)}
                                        className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                                      >
                                        {copiedSubId === subId ? (
                                          <>
                                            <Check className="h-3 w-3 text-emerald-400" /> Đã chép
                                          </>
                                        ) : (
                                          <>
                                            <Copy className="h-3 w-3" /> Copy
                                          </>
                                        )}
                                      </button>
                                    )}
                                    <Link
                                      to={`/submissions/${subId}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 text-orange-400 hover:underline"
                                    >
                                      Mở chi tiết <ExternalLink className="h-3 w-3" />
                                    </Link>
                                  </div>
                                </div>
                                {cachedCode?.loading ? (
                                  <div className="p-3 font-mono text-xs text-zinc-400">Đang tải mã nguồn...</div>
                                ) : cachedCode?.error ? (
                                  <div className="p-3 text-xs text-rose-400">{cachedCode.error}</div>
                                ) : (
                                  <pre className="max-h-72 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-zinc-100">
                                    {cachedCode?.source_code || ''}
                                  </pre>
                                )}
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )
              ) : (
                /* Tab 2: All Contest Submissions for this student */
                data.submissions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border)] py-12 text-center text-xs text-[var(--text-muted)]">
                    Học sinh này chưa nộp bài nào trong kỳ thi.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {data.submissions.map((sub) => {
                      const isExpanded = expandedSubId === sub.id;
                      const cachedCode = subCodeCache[sub.id];
                      return (
                        <div
                          key={sub.id}
                          className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-3.5 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-bold text-[var(--text-primary)]">
                                #{sub.id}
                              </span>
                              <span className="inline-flex h-6 min-w-[24px] items-center justify-center rounded bg-[var(--nav-pill-bg)] px-1.5 font-mono text-[11px] font-bold text-[var(--nav-pill-fg)]">
                                {sub.problem_label}
                              </span>
                              <span className="text-xs font-semibold text-[var(--text-primary)]">
                                {sub.problem_title}
                              </span>
                              <VerdictBadge verdict={sub.verdict} />
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleToggleInspectCode(sub.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
                              >
                                <Code2 className="h-3.5 w-3.5" />
                                {isExpanded ? 'Ẩn code' : 'Xem code'}
                              </button>
                              <Link
                                to={`/submissions/${sub.id}`}
                                target="_blank"
                                rel="noreferrer"
                                className="rounded-lg border border-[var(--border)] p-1 text-[var(--text-muted)] hover:text-[var(--accent)]"
                                title="Mở trang chi tiết bài nộp"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Link>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[var(--text-muted)]">
                            <span>Lúc {formatHms(sub.created_at)} ({formatDateShort(sub.created_at)})</span>
                            <span>· {sub.language}</span>
                            <span>
                              · <strong className="text-[var(--text-primary)]">{sub.score}</strong>/{sub.max_score} điểm
                            </span>
                            <span>· {sub.execution_time_ms} ms</span>
                            <span>· {sub.memory_used_mb} MB</span>
                          </div>

                          {isExpanded && (
                            <div className="rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-100 overflow-hidden">
                              <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-1.5 font-mono text-[11px]">
                                <span className="text-zinc-400">Mã nguồn bài nộp #{sub.id}</span>
                                {cachedCode?.source_code && (
                                  <button
                                    type="button"
                                    onClick={() => void handleCopyCode(sub.id, cachedCode.source_code)}
                                    className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                                  >
                                    {copiedSubId === sub.id ? (
                                      <>
                                        <Check className="h-3 w-3 text-emerald-400" /> Đã chép
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-3 w-3" /> Copy code
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                              {cachedCode?.loading ? (
                                <div className="p-3 font-mono text-xs text-zinc-400">Đang tải mã nguồn...</div>
                              ) : cachedCode?.error ? (
                                <div className="p-3 text-xs text-rose-400">{cachedCode.error}</div>
                              ) : (
                                <pre className="max-h-80 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-zinc-100">
                                  {cachedCode?.source_code || ''}
                                </pre>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--border)] px-5 py-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
            <AlertTriangle className="h-3.5 w-3.5 text-orange-500" />
            Dữ liệu đối chiếu theo đúng mốc giờ xảy ra trên trình duyệt thí sinh.
          </span>
          <button type="button" onClick={onClose} className="noka-btn-secondary py-1.5 px-3 text-xs">
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
