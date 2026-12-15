import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Editor, { OnMount } from '@monaco-editor/react';
import {
  Play,
  Send,
  Settings,
  ArrowLeft,
  Trophy,
  BookOpen,
  Code2,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Check,
  Trash2,
  ExternalLink,
  AlertCircle,
  Terminal,
  Sun,
  Moon,
  Monitor,
} from 'lucide-react';
import { api } from '../services/api';
import { useApp } from '../stores/AppContext';
import { DifficultyBadge, VerdictBadge } from '../components/StatusBadge';
import { MarkdownLatex } from '../components/MarkdownLatex';
import { DeleteProblemConfirmDialog } from '../components/DeleteProblemConfirmDialog';
import { ContestProctoringBanner } from '../components/ContestProctoringBanner';
import {
  matchesInternalClipboard,
  setInternalClipboard,
  useContestProctoring,
} from '../hooks/useContestProctoring';
import { LanguageId, ProblemDetail, ProblemSample, ProctoringConfig } from '../types';

type SurfaceMode = 'light' | 'dark' | 'auto';

const SAMPLE_SURFACE_KEY = 'hkkd_sample_surface_mode';
const EDITOR_SURFACE_KEY = 'hkkd_editor_surface_mode';

function readStoredSurfaceMode(key: string): SurfaceMode {
  const raw = localStorage.getItem(key);
  if (raw === 'light' || raw === 'dark' || raw === 'auto') return raw;
  return 'auto';
}

const DEFAULT_TEMPLATES: Record<LanguageId, string> = {
  cpp17: `#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n\n    return 0;\n}\n`,
  cpp20: `#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n\n    return 0;\n}\n`,
  python3: `import sys\n\ndef solve():\n    data = sys.stdin.read().split()\n    if not data:\n        return\n\nif __name__ == '__main__':\n    solve()\n`,
};

function getTestMatrixCellStyle(verdict: string, isDark: boolean): { box: string; code: string } {
  const v = (verdict || '').toUpperCase();
  if (v === 'AC') {
    return isDark
      ? { box: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300', code: 'text-emerald-400' }
      : { box: 'border-emerald-300 bg-emerald-50 text-emerald-800', code: 'text-emerald-700' };
  }
  if (v === 'WA') {
    return isDark
      ? { box: 'border-rose-500/40 bg-rose-500/10 text-rose-300', code: 'text-rose-400' }
      : { box: 'border-rose-300 bg-rose-50 text-rose-800', code: 'text-rose-700' };
  }
  if (v === 'TLE' || v === 'MLE') {
    return isDark
      ? { box: 'border-amber-500/40 bg-amber-500/10 text-amber-300', code: 'text-amber-400' }
      : { box: 'border-amber-300 bg-amber-50 text-amber-800', code: 'text-amber-700' };
  }
  return isDark
    ? { box: 'border-zinc-700 bg-zinc-900 text-zinc-300', code: 'text-zinc-200' }
    : { box: 'border-slate-200 bg-slate-100 text-slate-700', code: 'text-slate-800' };
}

const SurfaceModeToggle: React.FC<{
  value: SurfaceMode;
  onChange: (next: SurfaceMode) => void;
  darkContainer?: boolean;
  labelPrefix?: string;
}> = ({ value, onChange, darkContainer = false, labelPrefix }) => {
  const options: Array<{ id: SurfaceMode; label: string; shortLabel: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'light', label: 'Sáng (Trắng)', shortLabel: 'Trắng', icon: Sun },
    { id: 'dark', label: 'Tối (Đen)', shortLabel: 'Đen', icon: Moon },
    { id: 'auto', label: 'Theo giao diện', shortLabel: 'Theo giao diện', icon: Monitor },
  ];

  return (
    <div
      role="group"
      aria-label={labelPrefix || 'Chọn màu hiển thị'}
      className={`inline-flex items-center rounded-lg border p-0.5 text-[11px] font-medium ${
        darkContainer
          ? 'border-zinc-800 bg-zinc-900/90 text-zinc-400'
          : 'border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-muted)]'
      }`}
    >
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            title={opt.label}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition-all duration-150 whitespace-nowrap ${
              active
                ? darkContainer
                  ? 'bg-zinc-100 text-zinc-950 font-semibold shadow-sm'
                  : 'bg-[var(--nav-pill-bg)] text-[var(--nav-pill-fg)] font-semibold shadow-sm'
                : darkContainer
                ? 'hover:text-zinc-100'
                : 'hover:text-[var(--text-primary)]'
            }`}
          >
            <Icon className="h-3 w-3 shrink-0" />
            <span>{opt.shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
};

export const ProblemDetailPage: React.FC = () => {
  const { codeOrId } = useParams<{ codeOrId: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawContestId = searchParams.get('contest_id');
  const contestId = rawContestId && /^\d+$/.test(rawContestId) ? Number(rawContestId) : undefined;
  const { isDarkTheme, uiMode, user, isStaff, toast } = useApp();

  const [problem, setProblem] = useState<ProblemDetail | null>(null);
  const [contestInfo, setContestInfo] = useState<{
    id: number;
    title: string;
    status?: string;
    proctoring_config?: ProctoringConfig;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [language, setLanguage] = useState<LanguageId>('cpp17');
  const [code, setCode] = useState(DEFAULT_TEMPLATES.cpp17);

  // Local color preferences persisted independently in localStorage
  const [sampleSurfaceMode, setSampleSurfaceMode] = useState<SurfaceMode>(() =>
    readStoredSurfaceMode(SAMPLE_SURFACE_KEY)
  );
  const [editorSurfaceMode, setEditorSurfaceMode] = useState<SurfaceMode>(() =>
    readStoredSurfaceMode(EDITOR_SURFACE_KEY)
  );

  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sampleResult, setSampleResult] = useState<any>(null);
  const [latestSub, setLatestSub] = useState<any>(null);
  const [codeCollapsed, setCodeCollapsed] = useState(false);
  const [mobileTab, setMobileTab] = useState<'statement' | 'code'>('statement');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const editorInstanceRef = useRef<any>(null);
  const internalPasteAllowedRef = useRef(false);

  const proctoring = useContestProctoring({
    contestId: contestInfo?.id ?? contestId,
    contestStatus: contestInfo?.status,
    config: contestInfo?.proctoring_config,
    userId: user?.id,
    isStaff,
    onWarn: (msg) => toast(msg, 'warning'),
  });
  const disableCopyActive = proctoring.active && proctoring.config.disable_copy;
  const internalPasteOnlyActive = proctoring.active && proctoring.config.internal_paste_only;
  const internalPasteOnlyRef = useRef(internalPasteOnlyActive);
  internalPasteOnlyRef.current = internalPasteOnlyActive;
  const recordExternalPasteRef = useRef(proctoring.recordExternalPasteBlocked);
  recordExternalPasteRef.current = proctoring.recordExternalPasteBlocked;

  const handleSampleSurfaceChange = (next: SurfaceMode) => {
    setSampleSurfaceMode(next);
    localStorage.setItem(SAMPLE_SURFACE_KEY, next);
  };

  const handleEditorSurfaceChange = (next: SurfaceMode) => {
    setEditorSurfaceMode(next);
    localStorage.setItem(EDITOR_SURFACE_KEY, next);
  };

  const sampleIsDark =
    sampleSurfaceMode === 'dark' || (sampleSurfaceMode === 'auto' && isDarkTheme);
  const editorIsDark =
    editorSurfaceMode === 'dark' || (editorSurfaceMode === 'auto' && isDarkTheme);

  const getDraftKey = (probCode: string, lang: LanguageId) =>
    contestId ? `noka_draft_c${contestId}_${probCode}_${lang}` : `noka_draft_${probCode}_${lang}`;

  useEffect(() => {
    if (!codeOrId) return;
    setLoading(true);
    setLatestSub(null);
    setSampleResult(null);
    api
      .getProblem(codeOrId, contestId)
      .then((p: ProblemDetail) => {
        setProblem(p);
        // Never load old practice drafts when participating in a contest that blocks old code
        if (!contestId && p.block_old_code) {
          setCode(DEFAULT_TEMPLATES[language]);
        } else {
          const saved = localStorage.getItem(getDraftKey(p.code, language));
          setCode(saved !== null ? saved : DEFAULT_TEMPLATES[language]);
        }
      })
      .catch((err) => toast(err.message, 'error'))
      .finally(() => setLoading(false));
  }, [codeOrId, contestId]);

  useEffect(() => {
    if (!contestId) {
      setContestInfo(null);
      return;
    }
    api
      .getContest(contestId)
      .then((c) =>
        setContestInfo({
          id: c.id,
          title: c.title,
          status: c.status,
          proctoring_config: c.proctoring_config,
        })
      )
      .catch(() => setContestInfo(null));
  }, [contestId]);

  const handleLanguageChange = (newLang: LanguageId) => {
    setLanguage(newLang);
    if (problem) {
      if (!contestId && problem.block_old_code) {
        setCode(DEFAULT_TEMPLATES[newLang]);
      } else {
        const saved = localStorage.getItem(getDraftKey(problem.code, newLang));
        setCode(saved !== null ? saved : DEFAULT_TEMPLATES[newLang]);
      }
    }
  };

  const handleCodeChange = (val: string | undefined) => {
    const next = val ?? '';
    setCode(next);
    if (problem) {
      if (contestId || !problem.block_old_code) {
        localStorage.setItem(getDraftKey(problem.code, language), next);
      }
    }
  };

  const handleRunSample = async () => {
    if (!problem || !user) {
      toast('Vui lòng đăng nhập để chạy thử code.', 'warning');
      return;
    }
    setRunning(true);
    setSampleResult(null);
    try {
      const res = await api.runSample({
        problem_id: problem.id,
        language,
        source_code: code,
        ...(contestId ? { contest_id: contestId } : {}),
      });
      setSampleResult(res);
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleSubmit = async () => {
    if (!problem || !user) {
      toast('Vui lòng đăng nhập để nộp bài.', 'warning');
      return;
    }
    if (proctoring.active) {
      void proctoring.flushNow();
    }
    setSubmitting(true);
    try {
      const sub = await api.submitCode({
        problem_id: problem.id,
        language,
        source_code: code,
        ...(contestId ? { contest_id: contestId } : {}),
      });
      setLatestSub(sub);
      toast(`Đã nộp bài #${sub.id}. Đang chấm...`, 'info');
      // Poll until completed
      let current = sub;
      for (let i = 0; i < 20 && current.status !== 'COMPLETED'; i++) {
        await new Promise((r) => setTimeout(r, 800));
        current = await api.getSubmission(sub.id);
        setLatestSub(current);
      }
      // If judge completed inline without returning per-testcase results yet, fetch detail once
      if (
        current.status === 'COMPLETED' &&
        !Array.isArray(current.results) &&
        !current.discarded_by_retention
      ) {
        try {
          const detailed = await api.getSubmission(sub.id);
          current = detailed;
          setLatestSub(detailed);
        } catch {
          // Keep existing summary payload if detail endpoint is unavailable
        }
      }
      if (current.verdict === 'AC') toast(`Accepted! (${current.score}/${current.max_score})`, 'success');
      else if (current.status === 'COMPLETED') toast(`Kết quả: ${current.verdict}`, 'warning');
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setInternalClipboard(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1500);
    } catch {
      toast('Không thể sao chép vào clipboard.', 'error');
    }
  };

  const handleStatementCopyBlock = (e: React.SyntheticEvent) => {
    if (!disableCopyActive) return;
    e.preventDefault();
    toast('Kỳ thi đang bật chế độ chống sao chép nội dung đề bài.', 'warning');
  };

  const handleEditorCopyCapture = () => {
    const ed = editorInstanceRef.current;
    if (ed) {
      const sel = ed.getSelection();
      const model = ed.getModel();
      if (sel && model) {
        let selected = model.getValueInRange(sel);
        if (!selected && sel.isEmpty()) {
          // VS Code / Monaco copies the entire current line when selection is empty
          selected = `${model.getLineContent(sel.startLineNumber)}\n`;
        }
        if (selected) {
          setInternalClipboard(selected);
          return;
        }
      }
    }
    const domSel = window.getSelection()?.toString();
    if (domSel) {
      setInternalClipboard(domSel);
    }
  };

  const handleEditorPasteCapture = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (!internalPasteOnlyActive) return;
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (!text) return;
    if (matchesInternalClipboard(text)) {
      internalPasteAllowedRef.current = true;
      window.setTimeout(() => {
        internalPasteAllowedRef.current = false;
      }, 250);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    proctoring.recordExternalPasteBlocked(text.length);
  };

  const handleEditorMount: OnMount = (editor) => {
    editorInstanceRef.current = editor;
    editor.onDidPaste((ev) => {
      if (!internalPasteOnlyRef.current) return;
      if (internalPasteAllowedRef.current) {
        internalPasteAllowedRef.current = false;
        return;
      }
      const model = editor.getModel();
      const pastedText = model ? model.getValueInRange(ev.range) : '';
      if (!pastedText || matchesInternalClipboard(pastedText)) {
        return;
      }
      // Block context-menu / async clipboard external paste by reverting immediately
      editor.trigger('proctoring', 'undo', null);
      recordExternalPasteRef.current(pastedText.length);
    });
  };

  const handleDeleteProblem = async () => {
    if (!problem) return;
    setDeleting(true);
    try {
      const res = await api.deleteProblem(problem.id);
      toast(
        `Đã xóa vĩnh viễn bài tập ${res.code || problem.code} (${res.deleted_testcases ?? 0} testcase, ${res.deleted_submissions ?? 0} bài nộp).`,
        'success'
      );
      setConfirmDelete(false);
      navigate('/problems');
    } catch (err: any) {
      toast(err.message || 'Không thể xóa bài tập.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="py-16 text-center font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
        ĐANG TẢI ĐỀ BÀI...
      </div>
    );
  }
  if (!problem) {
    return (
      <div className="py-16 text-center text-sm text-[var(--text-muted)]">
        Không tìm thấy bài tập.
      </div>
    );
  }

  const canDeleteProblem = Boolean(
    user &&
      (user.roles.includes('admin') ||
        (isStaff && (!problem.created_by || Number(problem.created_by) === Number(user.id))))
  );

  const displaySamples: ProblemSample[] =
    Array.isArray(problem.samples) && problem.samples.length > 0
      ? problem.samples
      : problem.sample_input || problem.sample_output
      ? [
          {
            input: problem.sample_input || '',
            output: problem.sample_output || '',
            explanation: problem.explanation || '',
          },
        ]
      : [];

  const isJudgingActive =
    submitting || running || Boolean(latestSub && latestSub.status !== 'COMPLETED');
  const isClassic = uiMode === 'classic';

  return (
    <div className="space-y-4">
      {/* Contest Context Banner */}
      {contestId && (
        <div
          className="rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            backgroundColor: isClassic ? 'var(--accent-soft)' : '#09090B',
            borderColor: isClassic ? 'var(--border)' : '#27272A',
            color: isClassic ? 'var(--text-primary)' : '#F5F5F4',
          }}
        >
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-6 w-6 items-center justify-center rounded-md shrink-0"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <Trophy className="h-3.5 w-3.5" />
            </span>
            <span className="font-mono uppercase tracking-wider opacity-75">CONTEST //</span>
            <strong className="font-display text-sm font-semibold">
              {contestInfo?.title || `#${contestId}`}
            </strong>
          </div>
          <div className="flex items-center gap-4 font-mono text-[11px] uppercase tracking-wider">
            <Link
              to={`/contests/${contestId}`}
              className="inline-flex items-center gap-1 opacity-85 hover:opacity-100 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Quay lại kỳ thi
            </Link>
            <Link
              to={`/contests/${contestId}?tab=scoreboard`}
              className="font-semibold hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              Bảng xếp hạng →
            </Link>
          </div>
        </div>
      )}

      {contestId && <ContestProctoringBanner proctoring={proctoring} />}

      {!contestId && problem.block_old_code && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            Bạn đang tham gia kỳ thi có khóa xem lại code cũ — bản nháp và bài nộp cũ không được hiển thị.
          </span>
        </div>
      )}

      {/* Mobile Tab Switcher (Đề bài / Code) */}
      <div className="flex lg:hidden rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-1 gap-1">
        <button
          type="button"
          onClick={() => setMobileTab('statement')}
          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 font-mono text-xs font-semibold uppercase tracking-wider transition-all duration-200"
          style={
            mobileTab === 'statement'
              ? { backgroundColor: 'var(--nav-pill-bg)', color: 'var(--nav-pill-fg)' }
              : { color: 'var(--text-muted)' }
          }
        >
          <BookOpen className="h-3.5 w-3.5" /> Đề bài
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('code')}
          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 font-mono text-xs font-semibold uppercase tracking-wider transition-all duration-200"
          style={
            mobileTab === 'code'
              ? { backgroundColor: 'var(--nav-pill-bg)', color: 'var(--nav-pill-fg)' }
              : { color: 'var(--text-muted)' }
          }
        >
          <Code2 className="h-3.5 w-3.5" /> Khung Code
        </button>
      </div>

      {/* Split Workspace */}
      <div className="flex flex-col lg:flex-row gap-5 items-start">
        {/* Left: Technical Editorial Spec Sheet */}
        <div
          className={`${mobileTab === 'code' ? 'hidden lg:block' : 'block'} w-full ${
            codeCollapsed ? 'lg:flex-1' : 'lg:w-1/2'
          } min-w-0 space-y-5 transition-all duration-300 ease-swiss`}
        >
          <article
            className={`noka-section p-5 sm:p-7 space-y-6 ${disableCopyActive ? 'select-none' : ''}`}
            onCopy={handleStatementCopyBlock}
            onCut={handleStatementCopyBlock}
            onContextMenu={disableCopyActive ? (e) => e.preventDefault() : undefined}
          >
            <header
              className="pb-5"
              style={{
                borderBottom: isClassic
                  ? '1px solid var(--border)'
                  : '2px solid var(--text-primary)',
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="rounded-md px-2 py-0.5 font-mono text-xs font-bold tracking-wider"
                      style={{
                        backgroundColor: 'var(--nav-pill-bg)',
                        color: 'var(--nav-pill-fg)',
                      }}
                    >
                      #{problem.code}
                    </span>
                    <DifficultyBadge difficulty={problem.difficulty} />
                  </div>
                  <h1 className="mt-2.5 font-display text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--text-primary)] leading-tight">
                    {problem.title}
                  </h1>
                </div>

                {isStaff && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Link to={`/admin/problems/${problem.id}/edit`} className="noka-btn-secondary px-2.5 py-1.5 text-xs">
                      <Settings className="h-3.5 w-3.5" /> Quản lý
                    </Link>
                    {canDeleteProblem && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        title="Xóa vĩnh viễn bài tập"
                        className="noka-btn-danger px-2.5 py-1.5 text-xs"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Xóa
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Framed Machine Spec Labels */}
              <div className="mt-4 flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase tracking-wider">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[var(--text-primary)]">
                  <span className="text-[var(--text-muted)]">TIME:</span>
                  <strong>{problem.time_limit_ms}MS</strong>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[var(--text-primary)]">
                  <span className="text-[var(--text-muted)]">MEM:</span>
                  <strong>{problem.memory_limit_mb}MB</strong>
                </span>
                <span
                  className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-semibold"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    borderColor: 'var(--accent)',
                    color: 'var(--accent)',
                  }}
                >
                  <span className="opacity-75">PTS:</span>
                  <strong>{problem.points}</strong>
                </span>
              </div>

              {problem.tags.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {problem.tags.map((t) => (
                    <span
                      key={t}
                      className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </header>

            <section className="space-y-6">
              <div>
                <h2 className="font-mono text-[11px] font-bold uppercase tracking-widest text-[var(--text-muted)] mb-2">
                  01 // ĐỀ BÀI
                </h2>
                <MarkdownLatex content={problem.statement_md} />
              </div>

              {problem.input_description && (
                <div className="pt-1">
                  <h2 className="font-mono text-[11px] font-bold uppercase tracking-widest text-[var(--text-muted)] mb-2">
                    02 // DỮ LIỆU VÀO (INPUT)
                  </h2>
                  <MarkdownLatex content={problem.input_description} />
                </div>
              )}

              {problem.output_description && (
                <div className="pt-1">
                  <h2 className="font-mono text-[11px] font-bold uppercase tracking-widest text-[var(--text-muted)] mb-2">
                    03 // DỮ LIỆU RA (OUTPUT)
                  </h2>
                  <MarkdownLatex content={problem.output_description} />
                </div>
              )}

              {problem.constraints_md && (
                <div className="pt-1">
                  <h2 className="font-mono text-[11px] font-bold uppercase tracking-widest text-[var(--text-muted)] mb-2">
                    04 // RÀNG BUỘC (CONSTRAINTS)
                  </h2>
                  <MarkdownLatex content={problem.constraints_md} />
                </div>
              )}

              {/* Sample Input / Output with Local Color Switcher (Trắng | Đen | Theo giao diện) */}
              {displaySamples.length > 0 && (
                <div className="space-y-4 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-4">
                    <span className="font-mono text-[11px] font-bold uppercase tracking-widest text-[var(--text-muted)]">
                      05 // VÍ DỤ INPUT / OUTPUT
                    </span>
                    <SurfaceModeToggle
                      value={sampleSurfaceMode}
                      onChange={handleSampleSurfaceChange}
                      labelPrefix="Màu nền khối Ví dụ"
                    />
                  </div>

                  {displaySamples.map((sample, idx) => {
                    const inKey = `in-${idx}`;
                    const outKey = `out-${idx}`;
                    const sampleNum = String(idx + 1).padStart(2, '0');
                    const blockShellClass = sampleIsDark
                      ? 'overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-100'
                      : 'overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-slate-900';
                    const blockHeaderClass = sampleIsDark
                      ? 'flex items-center justify-between border-b border-zinc-800 bg-zinc-900/90 px-3 py-2'
                      : 'flex items-center justify-between border-b border-slate-200 bg-slate-100/90 px-3 py-2';
                    const labelTextClass = sampleIsDark
                      ? 'font-mono text-[10px] font-semibold uppercase tracking-widest text-zinc-400'
                      : 'font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-600';
                    const copyIdleClass = sampleIsDark
                      ? 'border-zinc-700 bg-zinc-800 text-zinc-200 hover:border-zinc-500 hover:text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:border-slate-900 hover:text-slate-950';

                    return (
                      <div key={idx} className="space-y-3">
                        <div className="font-mono text-[11px] font-bold uppercase tracking-widest text-[var(--text-primary)]">
                          VÍ DỤ #{sampleNum}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {/* Sample INPUT */}
                          <div className={blockShellClass}>
                            <div className={blockHeaderClass}>
                              <div className="flex items-center gap-2">
                                <span className="flex items-center gap-1" aria-hidden="true">
                                  <span
                                    className={`h-2 w-2 rounded-full ${
                                      sampleIsDark ? 'bg-zinc-700' : 'bg-slate-300'
                                    }`}
                                  />
                                  <span
                                    className={`h-2 w-2 rounded-full ${
                                      sampleIsDark ? 'bg-zinc-600' : 'bg-slate-400'
                                    }`}
                                  />
                                  <span
                                    className="h-2 w-2 rounded-full"
                                    style={{ backgroundColor: 'var(--accent)' }}
                                  />
                                </span>
                                <span className={labelTextClass}>SAMPLE_{sampleNum}.IN</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleCopyText(inKey, sample.input)}
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-all duration-200 ${
                                  copiedKey === inKey
                                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                                    : copyIdleClass
                                }`}
                              >
                                {copiedKey === inKey ? (
                                  <>
                                    <Check className="h-3 w-3" /> COPIED
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" /> COPY
                                  </>
                                )}
                              </button>
                            </div>
                            <pre className="p-3.5 text-xs font-mono overflow-x-auto min-h-[48px] leading-relaxed">
                              {sample.input}
                            </pre>
                          </div>

                          {/* Sample OUTPUT */}
                          <div className={blockShellClass}>
                            <div className={blockHeaderClass}>
                              <div className="flex items-center gap-2">
                                <span className="flex items-center gap-1" aria-hidden="true">
                                  <span
                                    className={`h-2 w-2 rounded-full ${
                                      sampleIsDark ? 'bg-zinc-700' : 'bg-slate-300'
                                    }`}
                                  />
                                  <span
                                    className={`h-2 w-2 rounded-full ${
                                      sampleIsDark ? 'bg-zinc-600' : 'bg-slate-400'
                                    }`}
                                  />
                                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                                </span>
                                <span className={labelTextClass}>SAMPLE_{sampleNum}.OUT</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleCopyText(outKey, sample.output)}
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-all duration-200 ${
                                  copiedKey === outKey
                                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                                    : copyIdleClass
                                }`}
                              >
                                {copiedKey === outKey ? (
                                  <>
                                    <Check className="h-3 w-3" /> COPIED
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" /> COPY
                                  </>
                                )}
                              </button>
                            </div>
                            <pre className="p-3.5 text-xs font-mono overflow-x-auto min-h-[48px] leading-relaxed">
                              {sample.output}
                            </pre>
                          </div>
                        </div>

                        {/* Technical Note Explanation Callout */}
                        {sample.explanation && sample.explanation.trim().length > 0 && (
                          <div
                            className="rounded-r-xl border-l-4 p-4 space-y-1.5"
                            style={{
                              borderLeftColor: 'var(--accent)',
                              backgroundColor: 'var(--bg-subtle)',
                            }}
                          >
                            <h3
                              className="font-mono text-[11px] font-bold uppercase tracking-widest"
                              style={{ color: 'var(--accent)' }}
                            >
                              NOTE // GIẢI THÍCH VÍ DỤ #{sampleNum}
                            </h3>
                            <MarkdownLatex content={sample.explanation} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {displaySamples.length === 0 && problem.explanation && problem.explanation.trim().length > 0 && (
                <div
                  className="rounded-r-xl border-l-4 p-4 space-y-1.5"
                  style={{
                    borderLeftColor: 'var(--accent)',
                    backgroundColor: 'var(--bg-subtle)',
                  }}
                >
                  <h2
                    className="font-mono text-[11px] font-bold uppercase tracking-widest"
                    style={{ color: 'var(--accent)' }}
                  >
                    NOTE // GIẢI THÍCH
                  </h2>
                  <MarkdownLatex content={problem.explanation} />
                </div>
              )}
            </section>
          </article>

          {problem.recent_submissions && problem.recent_submissions.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="font-mono text-[11px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
                BÀI NỘP GẦN ĐÂY CỦA BẠN
              </h2>
              <div className="noka-section overflow-hidden">
                <table className="noka-table text-xs">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Ngôn ngữ</th>
                      <th>Kết quả</th>
                      <th className="text-right">Thời gian</th>
                    </tr>
                  </thead>
                  <tbody>
                    {problem.recent_submissions.map((s) => (
                      <tr key={s.id}>
                        <td className="font-mono">
                          <Link
                            to={`/submissions/${s.id}`}
                            className="font-bold hover:underline"
                            style={{ color: 'var(--accent)' }}
                          >
                            #{s.id}
                          </Link>
                        </td>
                        <td className="font-mono text-[var(--text-muted)]">{s.language}</td>
                        <td>
                          <VerdictBadge verdict={s.verdict} />
                        </td>
                        <td className="text-right font-mono text-[var(--text-muted)]">
                          {s.execution_time_ms} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>

        {/* Right: Code Editor Studio with Local Color Switcher (Trắng | Đen | Theo giao diện) */}
        <div
          className={`${mobileTab === 'statement' ? 'hidden' : 'block'} ${
            codeCollapsed ? 'lg:hidden' : 'lg:block'
          } w-full lg:w-1/2 min-w-0 space-y-3.5 lg:sticky lg:top-24 transition-all duration-300 ease-swiss`}
        >
          <div
            className={`overflow-hidden rounded-2xl border transition-colors duration-200 ${
              editorIsDark
                ? 'border-zinc-800 bg-zinc-950 text-zinc-100 shadow-[0_14px_38px_rgba(9,9,11,0.14)] dark:shadow-none'
                : 'border-slate-200 bg-white text-slate-900 shadow-sm'
            }`}
          >
            {/* Editor Toolbar Header */}
            <div
              className={`space-y-2 border-b px-3.5 py-2.5 ${
                editorIsDark
                  ? 'border-zinc-800 bg-zinc-950'
                  : 'border-slate-200 bg-slate-50/90'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCodeCollapsed(true)}
                    title="Thu gọn khung code để mở rộng đề bài"
                    className={`hidden lg:inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors ${
                      editorIsDark
                        ? 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600 hover:text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400 hover:text-slate-950'
                    }`}
                  >
                    <ChevronsRight className="h-3.5 w-3.5" />
                    <span className="hidden xl:inline">Thu gọn</span>
                  </button>
                  <select
                    value={language}
                    onChange={(e) => handleLanguageChange(e.target.value as LanguageId)}
                    className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold focus:outline-none transition-colors ${
                      editorIsDark
                        ? 'border-zinc-800 bg-zinc-900 text-stone-100 focus:border-orange-500'
                        : 'border-slate-200 bg-white text-slate-900 focus:border-slate-900'
                    }`}
                  >
                    <option value="cpp17">C++17 (GCC)</option>
                    <option value="cpp20">C++20 (GCC)</option>
                    <option value="python3">Python 3</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={handleRunSample}
                    disabled={running || submitting}
                    className={`inline-flex items-center gap-1.5 rounded-lg border active:scale-[0.98] px-3 py-1.5 font-mono text-xs font-semibold uppercase tracking-wider transition-all duration-200 disabled:opacity-50 ${
                      editorIsDark
                        ? 'border-zinc-700 bg-zinc-900 hover:border-zinc-500 hover:bg-zinc-800 text-stone-200'
                        : 'border-slate-300 bg-white hover:border-slate-900 hover:bg-slate-50 text-slate-800'
                    }`}
                  >
                    <Play className="h-3.5 w-3.5 text-emerald-500" />
                    {running ? 'RUNNING...' : 'CHẠY THỬ'}
                  </button>
                  <button
                    onClick={handleSubmit}
                    disabled={submitting || running}
                    className="noka-btn-primary py-1.5 px-4 font-mono text-xs font-semibold uppercase tracking-wider"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {submitting ? 'JUDGING...' : 'NỘP BÀI'}
                  </button>
                </div>
              </div>

              {/* Editor Local Color Switcher Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-dashed border-black/10 dark:border-white/10">
                <span
                  className={`font-mono text-[10px] uppercase tracking-widest ${
                    editorIsDark ? 'text-zinc-500' : 'text-slate-400'
                  }`}
                >
                  AUTO-SAVE · EDITOR THEME
                </span>
                <SurfaceModeToggle
                  value={editorSurfaceMode}
                  onChange={handleEditorSurfaceChange}
                  darkContainer={editorIsDark}
                  labelPrefix="Màu nền Khung Code"
                />
              </div>
            </div>

            {isJudgingActive && (
              <div
                className={`px-3.5 py-1.5 border-b ${
                  editorIsDark
                    ? 'bg-zinc-950 border-zinc-800/80'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="noka-shimmer-bar" />
              </div>
            )}

            <div
              onCopyCapture={handleEditorCopyCapture}
              onCutCapture={handleEditorCopyCapture}
              onPasteCapture={handleEditorPasteCapture}
            >
              <Editor
                height="470px"
                language={language === 'python3' ? 'python' : 'cpp'}
                theme={editorIsDark ? 'vs-dark' : 'light'}
                value={code}
                onChange={handleCodeChange}
                onMount={handleEditorMount}
                options={{
                  fontFamily: 'JetBrains Mono, monospace',
                  fontSize: 13,
                  lineHeight: 21,
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  tabSize: 4,
                  padding: { top: 14 },
                }}
              />
            </div>
          </div>

          {/* Sample Run Feedback Panel */}
          {sampleResult && (
            <div
              className={`rounded-2xl border p-4 space-y-2.5 text-xs animate-fade-in ${
                editorIsDark
                  ? 'border-zinc-800 bg-zinc-950 text-zinc-100'
                  : 'border-slate-200 bg-white text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${
                    editorIsDark ? 'text-zinc-400' : 'text-slate-500'
                  }`}
                >
                  <Terminal className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                  SAMPLE RUN OUTPUT
                </span>
                <div className="flex items-center gap-2 font-mono">
                  <VerdictBadge verdict={sampleResult.verdict} />
                  <span className={editorIsDark ? 'text-zinc-400' : 'text-slate-500'}>
                    {sampleResult.execution_time_ms} ms
                  </span>
                </div>
              </div>
              {sampleResult.compile_output && (
                <pre
                  className={`rounded-xl border p-3 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap leading-relaxed ${
                    editorIsDark
                      ? 'border-rose-500/30 bg-rose-950/35 text-rose-200'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {sampleResult.compile_output}
                </pre>
              )}
              {sampleResult.stdout && (
                <div className="space-y-1">
                  <div
                    className={`font-mono text-[10px] uppercase tracking-widest ${
                      editorIsDark ? 'text-zinc-500' : 'text-slate-500'
                    }`}
                  >
                    STDOUT
                  </div>
                  <pre
                    className={`rounded-xl border p-3 font-mono overflow-x-auto ${
                      editorIsDark
                        ? 'border-zinc-800 bg-zinc-900 text-stone-100'
                        : 'border-slate-200 bg-slate-50 text-slate-900'
                    }`}
                  >
                    {sampleResult.stdout}
                  </pre>
                </div>
              )}
              {sampleResult.checker_message && (
                <div className={`font-mono text-[11px] ${editorIsDark ? 'text-zinc-400' : 'text-slate-500'}`}>
                  {sampleResult.checker_message}
                </div>
              )}
            </div>
          )}

          {/* Judge Result & Technical Square Test Matrix */}
          {latestSub && (
            <div
              className={`rounded-2xl border p-4 space-y-3.5 text-xs animate-fade-in ${
                editorIsDark
                  ? 'border-zinc-800 bg-zinc-950 text-zinc-100'
                  : 'border-slate-200 bg-white text-slate-900'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className={`font-mono font-bold ${editorIsDark ? 'text-zinc-400' : 'text-slate-500'}`}>
                    SUB #{latestSub.id}
                  </span>
                  <VerdictBadge verdict={latestSub.verdict} />
                  <span className="font-mono">
                    <strong>{latestSub.score}</strong>/{latestSub.max_score} PTS · {latestSub.execution_time_ms}ms
                  </span>
                </div>
                {latestSub.discarded_by_retention ? (
                  latestSub.kept_submission_id && (
                    <Link
                      to={`/submissions/${latestSub.kept_submission_id}`}
                      className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold uppercase tracking-wider hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      BEST (#{latestSub.kept_submission_id})
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )
                ) : (
                  <Link
                    to={`/submissions/${latestSub.id}`}
                    className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold uppercase tracking-wider hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    CHI TIẾT
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                )}
              </div>

              {latestSub.status !== 'COMPLETED' && <div className="noka-shimmer-bar" />}

              {/* Technical Square Test Matrix Grid */}
              {Array.isArray(latestSub.results) && latestSub.results.length > 0 && (
                <div
                  className={`space-y-2 border-t pt-3 ${
                    editorIsDark ? 'border-zinc-800' : 'border-slate-200'
                  }`}
                >
                  <div
                    className={`flex items-center justify-between font-mono text-[10px] uppercase tracking-widest ${
                      editorIsDark ? 'text-zinc-400' : 'text-slate-500'
                    }`}
                  >
                    <span>TEST MATRIX</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                      {latestSub.results.filter((r: any) => (r.verdict || '').toUpperCase() === 'AC').length}/
                      {latestSub.results.length} PASSED
                    </span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 xl:grid-cols-6 gap-2 max-h-52 overflow-y-auto pr-0.5">
                    {latestSub.results.map((r: any, idx: number) => {
                      const style = getTestMatrixCellStyle(r.verdict, editorIsDark);
                      return (
                        <div
                          key={r.id || idx}
                          title={`${r.testcase_name || `Test #${idx + 1}`}: ${r.verdict} (${r.execution_time_ms} ms, ${r.memory_kb} KB)${r.checker_message ? ` — ${r.checker_message}` : ''}`}
                          className={`rounded-lg border p-2 font-mono text-center flex flex-col items-center justify-center transition-transform duration-150 hover:scale-[1.03] ${style.box}`}
                        >
                          <span className="text-[9px] uppercase tracking-wider opacity-70">
                            #{String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className={`text-xs font-bold leading-tight mt-0.5 ${style.code}`}>
                            {r.verdict}
                          </span>
                          <span className="text-[9px] opacity-75 mt-0.5">
                            {r.execution_time_ms ?? 0}ms
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {latestSub.compile_output && (
                <div className="space-y-1.5">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-rose-500">
                    COMPILER OUTPUT
                  </div>
                  <pre
                    className={`rounded-xl border p-3 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap leading-relaxed ${
                      editorIsDark
                        ? 'border-rose-500/30 bg-rose-950/35 text-rose-200'
                        : 'border-rose-200 bg-rose-50 text-rose-800'
                    }`}
                  >
                    {latestSub.compile_output}
                  </pre>
                </div>
              )}

              {latestSub.discarded_by_retention && (
                <div
                  className={`rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${
                    editorIsDark
                      ? 'border-amber-500/35 bg-amber-950/35 text-amber-200'
                      : 'border-amber-300 bg-amber-50 text-amber-900'
                  }`}
                >
                  Chế độ <strong>Lưu lần điểm cao nhất</strong>: Hệ thống giữ lại bài nộp #{latestSub.kept_submission_id} ({latestSub.kept_score} điểm — {latestSub.kept_verdict}) và tự động xóa lần nộp điểm thấp hơn này để tiết kiệm dung lượng.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Collapsed Code Editor Rail on Desktop */}
        {codeCollapsed && (
          <button
            type="button"
            onClick={() => setCodeCollapsed(false)}
            title="Mở lại khung soạn thảo code"
            className="hidden lg:flex flex-col items-center gap-3 sticky top-24 w-11 shrink-0 rounded-2xl border py-4 px-1.5 transition-all duration-200"
            style={{
              backgroundColor: 'var(--nav-pill-bg)',
              color: 'var(--nav-pill-fg)',
              borderColor: 'var(--border)',
            }}
          >
            <ChevronsLeft className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <span className="font-mono text-[11px] font-semibold uppercase tracking-widest [writing-mode:vertical-rl] rotate-180 select-none">
              MỞ CODE STUDIO
            </span>
          </button>
        )}
      </div>

      <DeleteProblemConfirmDialog
        open={confirmDelete}
        problemCode={problem.code}
        problemTitle={problem.title}
        deleting={deleting}
        onConfirm={handleDeleteProblem}
        onCancel={() => !deleting && setConfirmDelete(false)}
      />
    </div>
  );
};
