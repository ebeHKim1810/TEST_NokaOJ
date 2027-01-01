import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Copy, ExternalLink, Loader2, X } from 'lucide-react';
import { api } from '../services/api';
import { useApp } from '../stores/AppContext';
import { SubmissionSummary } from '../types';
import { VerdictBadge } from './StatusBadge';
import { SubmissionResultView } from './SubmissionResultView';

export interface ContestSubmissionTarget {
  userId: number;
  displayName: string;
  problemId: number;
  problemLabel: string;
  problemTitle: string;
  /** Submission that produced the score; null while everything is still being judged. */
  submissionId: number | null;
}

interface Props {
  contestId: number;
  target: ContestSubmissionTarget;
  onClose: () => void;
}

/** First AC, otherwise the newest highest score. `items` are newest first. */
function pickScoring(items: SubmissionSummary[]): SubmissionSummary | undefined {
  const accepted = items.filter((s) => s.verdict === 'AC');
  if (accepted.length) return accepted[accepted.length - 1];
  return items.reduce<SubmissionSummary | undefined>(
    (best, s) => (!best || s.score > best.score ? s : best),
    undefined
  );
}

/** Opened from a scoreboard cell: one student's code and results for one contest problem. */
export const ContestSubmissionModal: React.FC<Props> = ({ contestId, target, onClose }) => {
  const { toast } = useApp();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [attempts, setAttempts] = useState<SubmissionSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(target.submissionId);
  const [sub, setSub] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current();
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      opener?.focus?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .listSubmissions({
        contest_id: contestId,
        user_id: target.userId,
        problem_id: target.problemId,
        page_size: 100,
      })
      .then((res) => {
        if (cancelled) return;
        // A backend older than this page ignores user_id: never show someone else's code here
        const items: SubmissionSummary[] = (res.items || []).filter(
          (s: SubmissionSummary) => Number(s.user_id) === target.userId
        );
        setAttempts(items);
        setSelectedId((cur) => cur ?? pickScoring(items)?.id ?? null);
        if (!items.length && target.submissionId === null) setError('Chưa có bài nộp nào để hiển thị.');
      })
      .catch((err) => {
        if (!cancelled && target.submissionId === null) setError(err.message || 'Không thể tải bài nộp.');
      });
    return () => {
      cancelled = true;
    };
  }, [contestId, target]);

  useEffect(() => {
    if (selectedId === null) return;
    let cancelled = false;
    setSub(null);
    setError('');
    api
      .getSubmission(selectedId)
      .then((res) => !cancelled && setSub(res))
      .catch((err) => !cancelled && setError(err.message || 'Không thể tải bài nộp.'));
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(sub.source_code || '');
      toast('Đã sao chép code.', 'success');
    } catch {
      toast('Trình duyệt không cho phép sao chép.', 'error');
    }
  };

  const results: any[] = sub?.results || [];
  const passed = results.filter((r) => r.verdict === 'AC').length;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 backdrop-blur-[2px] p-3 sm:p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="contest-submission-title"
        className="animate-scale-in flex max-h-full w-full max-w-4xl flex-col rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 p-4">
          <div className="min-w-0 space-y-1">
            <h2 id="contest-submission-title" className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {target.displayName} · Bài {target.problemLabel}: {target.problemTitle}
            </h2>
            {sub && (
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-zinc-500">
                <VerdictBadge verdict={sub.verdict} />
                <span>
                  {sub.score}/{sub.max_score} điểm
                </span>
                {results.length > 0 && (
                  <span>
                    · Đúng {passed}/{results.length} test
                  </span>
                )}
                <span>
                  · {sub.execution_time_ms} ms · {sub.memory_kb} KB · {new Date(sub.created_at).toLocaleString()}
                </span>
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {sub && (
              <>
                {!sub.code_deleted && (
                  <button type="button" onClick={copyCode} className="noka-btn-secondary text-xs">
                    <Copy className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Chép code</span>
                  </button>
                )}
                <Link to={`/submissions/${sub.id}`} title="Mở trang bài nộp" className="noka-btn-secondary text-xs">
                  <ExternalLink className="h-3.5 w-3.5" /> #{sub.id}
                </Link>
              </>
            )}
            <button
              ref={closeRef}
              type="button"
              aria-label="Đóng"
              onClick={onClose}
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {attempts.length > 1 && (
          <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-zinc-200 dark:border-zinc-800 px-4 py-2.5">
            {[...attempts].reverse().map((a, idx) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={a.id === selectedId}
                onClick={() => setSelectedId(a.id)}
                title={new Date(a.created_at).toLocaleString()}
                className={`shrink-0 rounded-md border px-2.5 py-1 font-mono text-[11px] ${
                  a.id === selectedId
                    ? 'border-orange-600 bg-orange-50 font-semibold text-orange-700 dark:border-orange-500 dark:bg-orange-950/35 dark:text-orange-300'
                    : 'border-stone-200 dark:border-zinc-800 text-stone-600 dark:text-zinc-400 hover:border-stone-400 dark:hover:border-zinc-600'
                }`}
              >
                Lần {idx + 1} · {a.verdict} · {a.score}/{a.max_score}
                {a.id === target.submissionId ? ' ★' : ''}
              </button>
            ))}
            <span className="shrink-0 self-center text-[11px] text-zinc-400">★ bài được tính điểm</span>
          </div>
        )}

        <div className="min-h-[160px] flex-1 space-y-4 overflow-y-auto p-4">
          {error ? (
            <div className="py-10 text-center text-sm text-zinc-500">{error}</div>
          ) : sub ? (
            <>
              {sub.status !== 'COMPLETED' && (
                <div role="status" className="text-xs text-zinc-500">
                  Bài này đang được chấm, kết quả chưa đầy đủ.
                </div>
              )}
              <SubmissionResultView sub={sub} />
            </>
          ) : (
            <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Đang tải bài nộp...
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
