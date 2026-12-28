import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Flame,
  Terminal,
  Trophy,
} from 'lucide-react';
import { api, contestPrefetchHandlers } from '../services/api';
import { useApp } from '../stores/AppContext';
import { DifficultyBadge } from '../components/StatusBadge';
import { ContestItem, ProblemSummary, SubmissionSummary } from '../types';

function formatDigitalCountdown(targetIso: string, nowMs: number): {
  days: string;
  hours: string;
  mins: string;
  secs: string;
  hasDays: boolean;
} {
  const diffSec = Math.max(0, Math.floor((new Date(targetIso).getTime() - nowMs) / 1000));
  const d = Math.floor(diffSec / 86400);
  const h = Math.floor((diffSec % 86400) / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    days: pad(d),
    hours: pad(h),
    mins: pad(m),
    secs: pad(s),
    hasDays: d > 0,
  };
}

interface ActiveCoderRow {
  username: string;
  acCount: number;
  subCount: number;
}

export const HomePage: React.FC = () => {
  const { user, loadingAuth, siteName, uiMode } = useApp();
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [totalProblems, setTotalProblems] = useState<number>(0);
  const [contests, setContests] = useState<ContestItem[]>([]);
  const [recentSubmissions, setRecentSubmissions] = useState<SubmissionSummary[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const start = performance.now();
    api
      .pingHealth()
      .then(() => {
        const elapsed = Math.max(1, Math.round(performance.now() - start));
        setPingMs(elapsed);
      })
      .catch(() => setPingMs(null));
  }, []);

  useEffect(() => {
    if (loadingAuth) return;
    let active = true;
    Promise.all([
      api.listProblems({ page: 1, page_size: 10, sort_by: 'code', sort_dir: 'desc' }),
      api.listContests(),
      api.listSubmissions({ page_size: 100 }).catch(() => ({ items: [] })),
      user ? api.myAssignments().catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
    ])
      .then(([pRes, cRes, sRes, aRes]) => {
        if (!active) return;
        setProblems(pRes.items || []);
        setTotalProblems(pRes.total ?? (pRes.items?.length || 0));
        const openContests = (cRes.items || [])
          .filter((c: ContestItem) => c.status !== 'ENDED')
          .sort((a: ContestItem, b: ContestItem) => {
            if (a.status === 'RUNNING' && b.status !== 'RUNNING') return -1;
            if (b.status === 'RUNNING' && a.status !== 'RUNNING') return 1;
            return new Date(a.start_time).getTime() - new Date(b.start_time).getTime();
          });
        setContests(openContests);
        setRecentSubmissions(sRes.items || []);
        setAssignments((aRes.items || []).slice(0, 5));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user, loadingAuth]);

  const featuredContest = contests[0] || null;

  useEffect(() => {
    if (!featuredContest) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [featuredContest?.id]);

  const topCoders: ActiveCoderRow[] = useMemo(() => {
    const map = new Map<string, { solvedSet: Set<string>; subCount: number }>();
    for (const s of recentSubmissions) {
      if (!s.username) continue;
      let entry = map.get(s.username);
      if (!entry) {
        entry = { solvedSet: new Set<string>(), subCount: 0 };
        map.set(s.username, entry);
      }
      entry.subCount += 1;
      if ((s.verdict || '').toUpperCase() === 'AC' && s.problem_code) {
        entry.solvedSet.add(s.problem_code);
      }
    }
    return Array.from(map.entries())
      .map(([username, info]) => ({
        username,
        acCount: info.solvedSet.size,
        subCount: info.subCount,
      }))
      .sort((a, b) => b.acCount - a.acCount || b.subCount - a.subCount)
      .slice(0, 5);
  }, [recentSubmissions]);

  const maxCoderScore = Math.max(1, ...topCoders.map((c) => c.acCount || c.subCount));
  const runningCount = contests.filter((c) => c.status === 'RUNNING').length;
  const countdown = featuredContest
    ? formatDigitalCountdown(
        featuredContest.status === 'RUNNING' ? featuredContest.end_time : featuredContest.start_time,
        nowMs
      )
    : null;

  /* =========================================================================
     CLASSIC MAIN HOME LAYOUT (when Admin sets Global UI Mode = 'classic')
     ========================================================================= */
  if (uiMode === 'classic') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--border)] pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              {siteName}
            </h1>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              Hệ thống luyện tập lập trình, quản lý lớp học và chấm bài tự động.
            </p>
          </div>

          {user && (
            <div className="flex items-center gap-6 text-sm">
              <div>
                <span className="text-[var(--text-muted)]">Đã giải: </span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  {user.stats?.solved_count ?? 0}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)]">Lượt nộp: </span>
                <span className="font-mono font-semibold text-[var(--text-primary)]">
                  {user.stats?.submission_count ?? 0}
                </span>
              </div>
            </div>
          )}
        </div>

        {contests.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                <Trophy className="h-4 w-4" /> Kỳ thi đang diễn ra & sắp tới
              </h2>
              <Link to="/contests" className="text-xs font-medium hover:underline" style={{ color: 'var(--accent)' }}>
                Xem tất cả
              </Link>
            </div>
            <div className="noka-section overflow-x-auto">
              <table className="noka-table">
                <thead>
                  <tr>
                    <th>Tên kỳ thi</th>
                    <th>Trạng thái</th>
                    <th>Bắt đầu</th>
                    <th>Kết thúc</th>
                    <th className="text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {contests.slice(0, 4).map((c) => (
                    <tr key={c.id}>
                      <td className="font-medium text-[var(--text-primary)]">{c.title}</td>
                      <td>
                        <span
                          className={`inline-block rounded px-2 py-0.5 font-mono text-xs ${
                            c.status === 'RUNNING'
                              ? 'bg-[#EBF7F0] text-[#1F6F45] dark:bg-[#84CBA3]/15 dark:text-[#98DFB5]'
                              : 'bg-[#EBF3FC] text-[#2A5C99] dark:bg-[#89B4E8]/15 dark:text-[#A7C8F0]'
                          }`}
                        >
                          {c.status}
                        </span>
                      </td>
                      <td className="font-mono text-xs text-[var(--text-muted)]">
                        {new Date(c.start_time).toLocaleString()}
                      </td>
                      <td className="font-mono text-xs text-[var(--text-muted)]">
                        {new Date(c.end_time).toLocaleString()}
                      </td>
                      <td className="text-right">
                        <Link
                          to={`/contests/${c.id}`}
                          {...contestPrefetchHandlers(c)}
                          className="text-xs font-medium hover:underline"
                          style={{ color: 'var(--accent)' }}
                        >
                          Vào thi
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {assignments.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                <Clock className="h-4 w-4" /> Bài tập đang được giao
              </h2>
              <Link to="/classrooms" className="text-xs font-medium hover:underline" style={{ color: 'var(--accent)' }}>
                Lớp học của tôi
              </Link>
            </div>
            <div className="noka-section divide-y divide-[var(--border)]">
              {assignments.map((a) => (
                <div key={a.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">
                      {a.title} <span className="text-xs font-normal text-[var(--text-muted)]">({a.classroom_name})</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {(a.problems || []).map((p: any) => (
                        <Link
                          key={p.id}
                          to={`/problems/${p.code}`}
                          className="rounded border border-[var(--border)] px-2 py-0.5 font-mono text-xs hover:border-[var(--accent)]"
                        >
                          {p.code}: {p.title}
                        </Link>
                      ))}
                    </div>
                  </div>
                  {a.due_at && (
                    <span className="font-mono text-xs text-amber-700 dark:text-amber-300">
                      Hạn nộp: {new Date(a.due_at).toLocaleString()}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Bài tập mới nhất
            </h2>
            <Link
              to="/problems"
              className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              Mở Problemset <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="noka-section overflow-x-auto">
            {loading ? (
              <div className="p-6 text-center text-sm text-[var(--text-muted)]">Đang tải dữ liệu...</div>
            ) : problems.length === 0 ? (
              <div className="p-6 text-center text-sm text-[var(--text-muted)]">Chưa có bài tập công khai nào.</div>
            ) : (
              <table className="noka-table">
                <thead>
                  <tr>
                    <th className="w-24">ID</th>
                    <th>Tên bài</th>
                    <th>Độ khó</th>
                    <th className="text-right">Điểm</th>
                    <th className="text-right">AC</th>
                    <th className="w-24 text-center">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {problems.map((p) => (
                    <tr key={p.id}>
                      <td className="font-mono text-xs text-[var(--text-muted)]">{p.code}</td>
                      <td>
                        <Link
                          to={`/problems/${p.code}`}
                          onMouseEnter={() => api.prefetchProblem(p.code)}
                          className="font-medium text-[var(--text-primary)] hover:underline"
                        >
                          {p.title}
                        </Link>
                      </td>
                      <td>
                        <DifficultyBadge difficulty={p.difficulty} />
                      </td>
                      <td className="text-right font-mono text-xs">{p.points}</td>
                      <td className="text-right font-mono text-xs text-[var(--text-muted)]">{p.ac_count}</td>
                      <td className="text-center">
                        {p.user_status === 'solved' && (
                          <CheckCircle2 className="mx-auto h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    );
  }

  /* =========================================================================
     VIP PRO MODE: SWISS-TECH ASYMMETRIC 12-COL BENTO GRID (All 6 Artistic Themes)
     ========================================================================= */
  return (
    <div className="space-y-4">
      {/* Row 1: Asymmetric 12-Col Bento Hero (8 cols) + Ink Black Live Engine Telemetry (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Hero Bento Module (8 cols) */}
        <section className="lg:col-span-8 noka-section noka-grid-bg relative overflow-hidden p-6 sm:p-8 flex flex-col justify-between gap-7 animate-fade-up stagger-1">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--accent)' }} />
                {siteName} // ONLINE JUDGE
              </span>
              <span className="font-mono text-[11px] uppercase tracking-widest text-[var(--text-muted)]">
                REV.2026
              </span>
            </div>

            <div className="space-y-3 pt-1">
              <h1 className="font-display text-3xl sm:text-4xl lg:text-[44px] font-bold tracking-tight text-[var(--text-primary)] leading-[1.06]">
                Lập trình thi đấu.
                <br />
                <span style={{ color: 'var(--accent)' }}>Chấm chuẩn mili-giây.</span>
              </h1>
              <p className="max-w-xl text-sm sm:text-[15px] text-[var(--text-muted)] leading-relaxed">
                Không gian luyện tập thuật toán tối giản, tổ chức kỳ thi trực tuyến với bảng xếp hạng thời gian thực và hệ thống chấm bài tự động chính xác cao.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Link to="/problems" className="noka-btn-ink group px-5 py-2.5 text-sm font-semibold">
                <span>Vào kho bài tập</span>
                <ArrowRight className="h-4 w-4 transition-transform duration-200 ease-swiss group-hover:translate-x-1" />
              </Link>
              <Link to="/contests" className="noka-btn-secondary px-5 py-2.5 text-sm font-medium">
                <Trophy className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                <span>Tham gia kỳ thi</span>
              </Link>
            </div>
          </div>

          {/* Bottom Personal Progress / Quick Auth Strip */}
          <div className="border-t border-[var(--border)] bg-[var(--bg-surface)]/85 -mx-6 sm:-mx-8 -mb-6 sm:-mb-8 px-6 sm:px-8 py-3.5 backdrop-blur-sm flex flex-wrap items-center justify-between gap-3">
            {user ? (
              <>
                <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                  <span className="text-[var(--text-muted)]">
                    USER: <strong className="text-[var(--text-primary)]">@{user.username}</strong>
                  </span>
                  <span className="text-[var(--text-muted)]">
                    AC:{' '}
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      {user.stats?.solved_count ?? 0}
                    </strong>
                  </span>
                  <span className="text-[var(--text-muted)]">
                    SUBS:{' '}
                    <strong className="text-[var(--text-primary)]">
                      {user.stats?.submission_count ?? 0}
                    </strong>
                  </span>
                </div>
                <Link
                  to="/submissions"
                  className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold uppercase tracking-wider hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  Lịch sử nộp <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </>
            ) : (
              <>
                <span className="font-mono text-xs text-[var(--text-muted)]">
                  GUEST MODE // Đăng nhập để lưu tiến độ & tham gia kỳ thi chính thức.
                </span>
                <Link
                  to="/login"
                  className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold uppercase tracking-wider hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  Đăng nhập <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </>
            )}
          </div>
        </section>

        {/* Live System Status Bento Module (4 cols — High-Contrast Ink Black #09090B) */}
        <aside className="lg:col-span-4 noka-dark-panel noka-dot-matrix p-5 sm:p-6 flex flex-col justify-between gap-5 animate-fade-up stagger-2">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-widest text-zinc-400">
                <Terminal className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                JUDGE TELEMETRY
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                ONLINE
              </span>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/90 px-3.5 py-2.5 font-mono text-xs">
              <div className="text-[10px] uppercase tracking-widest text-zinc-500">PRIMARY COMPILER</div>
              <div className="mt-0.5 flex items-center justify-between gap-2 text-stone-100 font-semibold">
                <span>C++17 / G++ -O2</span>
                <span className="text-emerald-400 text-[11px]">READY</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/90 p-3">
                <div className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                  BÀI TẬP
                </div>
                <div className="mt-1 font-mono text-2xl font-bold text-white">
                  {loading ? '--' : String(totalProblems).padStart(2, '0')}
                </div>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-950/90 p-3">
                <div className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                  PHẢN HỒI
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-1">
                  <span className="font-mono text-2xl font-bold text-emerald-400">
                    {pingMs !== null ? `${pingMs}` : '--'}
                    <span className="text-xs font-medium text-zinc-500 ml-0.5">ms</span>
                  </span>
                  <span className="flex items-end gap-0.5 h-4" aria-hidden="true">
                    <span className="w-1 h-1.5 rounded-sm bg-emerald-500" />
                    <span className="w-1 h-2.5 rounded-sm bg-emerald-500" />
                    <span className="w-1 h-3.5 rounded-sm bg-emerald-500" />
                    <span className="w-1 h-4 rounded-sm bg-emerald-500/40" />
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-950/90 p-3">
                <div className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                  KỲ THI MỞ
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="font-mono text-2xl font-bold" style={{ color: 'var(--accent)' }}>
                    {loading ? '--' : String(contests.length).padStart(2, '0')}
                  </span>
                  {runningCount > 0 && (
                    <span className="font-mono text-[10px] uppercase text-emerald-400">
                      ({runningCount} LIVE)
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-950/90 p-3">
                <div className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                  NGÔN NGỮ
                </div>
                <div className="mt-1.5 font-mono text-xs font-semibold text-stone-200 leading-snug">
                  C++17 · C++20
                  <br />
                  <span className="text-zinc-400">PYTHON 3</span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-zinc-800 pt-3 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
            <span className="inline-flex items-center gap-1.5">
              <Activity className="h-3 w-3" style={{ color: 'var(--accent)' }} />
              SSE STANDINGS
            </span>
            <span className="text-zinc-300">SANDBOX: ACTIVE</span>
          </div>
        </aside>
      </div>

      {/* Row 2: 3 Balanced Bento Modules (4 - 4 - 4) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Bento 01: Contests & Live Monospace Countdown (4 cols) */}
        <section className="lg:col-span-4 noka-section p-5 flex flex-col justify-between gap-4 animate-fade-up stagger-2">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-widest text-[var(--text-muted)] flex items-center gap-1.5">
                <Trophy className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                01 // KỲ THI
              </span>
              <Link
                to="/contests"
                className="font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)] hover:underline"
              >
                Tất cả →
              </Link>
            </div>

            {loading ? (
              <div className="py-10 text-center font-mono text-xs text-[var(--text-muted)]">ĐANG TẢI...</div>
            ) : featuredContest && countdown ? (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    {featuredContest.status === 'RUNNING' ? (
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        ĐANG DIỄN RA
                      </span>
                    ) : (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          borderColor: 'var(--accent)',
                          color: 'var(--accent)',
                        }}
                      >
                        <Clock className="h-3 w-3" />
                        SẮP DIỄN RA
                      </span>
                    )}
                  </div>
                  <Link
                    to={`/contests/${featuredContest.id}`}
                    {...contestPrefetchHandlers(featuredContest)}
                    className="block font-display text-lg font-bold tracking-tight text-[var(--text-primary)] hover:underline line-clamp-2"
                  >
                    {featuredContest.title}
                  </Link>
                </div>

                {/* Big Digital Countdown Module */}
                <div className="rounded-xl border border-zinc-800 bg-[#09090B] px-3.5 py-3 text-center">
                  <div className="font-mono text-[10px] uppercase tracking-widest text-zinc-500 mb-1">
                    {featuredContest.status === 'RUNNING' ? 'THỜI GIAN CÒN LẠI' : 'BẮT ĐẦU SAU'}
                  </div>
                  <div className="font-mono text-2xl sm:text-[26px] font-bold tracking-wider text-white tabular-nums">
                    {countdown.hasDays && (
                      <>
                        <span>{countdown.days}</span>
                        <span className="text-zinc-600 text-base mx-0.5">D</span>{' '}
                      </>
                    )}
                    <span>{countdown.hours}</span>
                    <span className="text-zinc-600 mx-0.5">:</span>
                    <span>{countdown.mins}</span>
                    <span className="text-zinc-600 mx-0.5">:</span>
                    <span style={{ color: 'var(--accent)' }}>{countdown.secs}</span>
                  </div>
                </div>

                {contests.length > 1 && (
                  <div className="space-y-1.5 pt-1">
                    {contests.slice(1, 3).map((c) => (
                      <Link
                        key={c.id}
                        to={`/contests/${c.id}`}
                        {...contestPrefetchHandlers(c)}
                        className="group flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs hover:border-[var(--accent)] transition-colors"
                      >
                        <span className="font-medium text-[var(--text-primary)] truncate">
                          {c.title}
                        </span>
                        <span className="font-mono text-[10px] uppercase text-[var(--text-muted)] shrink-0">
                          {c.status === 'RUNNING' ? 'LIVE →' : 'SOON →'}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-6 text-center space-y-2">
                <div className="font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                  NO ACTIVE CONTEST
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  Hiện chưa có kỳ thi đang mở. Bạn có thể xem lại các kỳ thi trước trong kho lưu trữ.
                </p>
              </div>
            )}
          </div>

          {featuredContest ? (
            <Link
              to={`/contests/${featuredContest.id}`}
              {...contestPrefetchHandlers(featuredContest)}
              className={
                featuredContest.status === 'RUNNING'
                  ? 'noka-btn-primary w-full justify-between font-mono text-xs uppercase tracking-wider font-semibold'
                  : 'noka-btn-ink w-full justify-between font-mono text-xs uppercase tracking-wider font-semibold'
              }
            >
              <span>{featuredContest.status === 'RUNNING' ? 'Vào phòng thi ngay' : 'Xem thông tin kỳ thi'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          ) : (
            <Link
              to="/contests"
              className="noka-btn-secondary w-full justify-between font-mono text-xs uppercase tracking-wider"
            >
              <span>Mở danh sách kỳ thi</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </section>

        {/* Bento 02: Latest Updated Problems (4 cols) */}
        <section className="lg:col-span-4 noka-section p-5 flex flex-col justify-between gap-4 animate-fade-up stagger-3">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
                02 // BÀI TẬP MỚI NHẤT
              </span>
              <Link
                to="/problems"
                className="font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)] hover:underline"
              >
                Kho bài →
              </Link>
            </div>

            {loading ? (
              <div className="py-10 text-center font-mono text-xs text-[var(--text-muted)]">ĐANG TẢI...</div>
            ) : problems.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">Chưa có bài tập công khai nào.</div>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {problems.slice(0, 5).map((p) => (
                  <Link
                    key={p.id}
                    to={`/problems/${p.code}`}
                    onMouseEnter={() => api.prefetchProblem(p.code)}
                    className="group flex items-center justify-between gap-2.5 py-2.5 -mx-2 px-2 rounded-lg hover:bg-[var(--bg-subtle)] transition-colors"
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <span className="shrink-0 rounded border border-[var(--border)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--text-primary)]">
                        #{p.code}
                      </span>
                      <span className="truncate text-sm font-medium text-[var(--text-primary)] transition-colors">
                        {p.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <DifficultyBadge difficulty={p.difficulty} />
                      <ArrowRight
                        className="h-3.5 w-3.5 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-200 ease-swiss"
                        style={{ color: 'var(--accent)' }}
                      />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <Link
            to="/problems"
            className="noka-btn-secondary w-full justify-between font-mono text-xs uppercase tracking-wider"
          >
            <span>Xem toàn bộ ({totalProblems})</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </section>

        {/* Bento 03: Top Active Students (4 cols) */}
        <section className="lg:col-span-4 noka-section p-5 flex flex-col justify-between gap-4 animate-fade-up stagger-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-widest text-[var(--text-muted)] flex items-center gap-1.5">
                <Flame className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                03 // TOP TÍCH CỰC
              </span>
              <Link
                to="/submissions"
                className="font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)] hover:underline"
              >
                Lịch sử →
              </Link>
            </div>

            {loading ? (
              <div className="py-10 text-center font-mono text-xs text-[var(--text-muted)]">ĐANG TẢI...</div>
            ) : topCoders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-6 text-center space-y-2">
                <div className="font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                  CHƯA CÓ DỮ LIỆU GẦN ĐÂY
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  Hãy là người đầu tiên nộp bài và ghi danh lên bảng hoạt động.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {topCoders.map((coder, idx) => {
                  const pct = Math.max(
                    12,
                    Math.round(((coder.acCount || coder.subCount) / maxCoderScore) * 100)
                  );
                  return (
                    <div key={coder.username} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="inline-flex h-5 w-6 items-center justify-center rounded font-mono text-[10px] font-bold shrink-0"
                            style={
                              idx === 0
                                ? { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }
                                : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }
                            }
                          >
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className="font-mono font-semibold text-[var(--text-primary)] truncate">
                            @{coder.username}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] shrink-0">
                          <span className="font-bold text-emerald-600 dark:text-emerald-400">
                            {coder.acCount} AC
                          </span>
                          <span className="text-[var(--text-muted)]"> · {coder.subCount} nộp</span>
                        </div>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: idx === 0 ? 'var(--accent)' : 'var(--text-primary)',
                            opacity: idx === 0 ? 1 : 0.65,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] flex items-center justify-between">
            <span>WINDOW: 100 RECENT SUBS</span>
            <span className="text-[var(--text-primary)] font-semibold">LIVE</span>
          </div>
        </section>
      </div>

      {/* Classroom Assignments Strip */}
      {assignments.length > 0 && (
        <section className="noka-section p-5 space-y-3 animate-fade-up stagger-4">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
            <h2 className="font-mono text-[11px] font-semibold uppercase tracking-widest text-[var(--text-muted)] flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
              04 // BÀI TẬP LỚP HỌC ĐƯỢC GIAO
            </h2>
            <Link
              to="/classrooms"
              className="font-mono text-[11px] font-medium uppercase tracking-wider hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              Lớp học của tôi →
            </Link>
          </div>
          <div className="divide-y divide-[var(--border)]">
            {assignments.map((a) => (
              <div
                key={a.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 py-3 first:pt-0 last:pb-0"
              >
                <div className="space-y-1.5">
                  <div className="font-medium text-[var(--text-primary)] flex flex-wrap items-center gap-2">
                    <span>{a.title}</span>
                    <span className="rounded border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                      {a.classroom_name}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(a.problems || []).map((p: any) => (
                      <Link
                        key={p.id}
                        to={`/problems/${p.code}`}
                        className="rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-xs text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
                      >
                        <span className="font-bold">#{p.code}</span> {p.title}
                      </Link>
                    ))}
                  </div>
                </div>
                {a.due_at && (
                  <span
                    className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold shrink-0"
                    style={{
                      backgroundColor: 'var(--accent-soft)',
                      borderColor: 'var(--accent)',
                      color: 'var(--accent)',
                    }}
                  >
                    DUE: {new Date(a.due_at).toLocaleString()}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
