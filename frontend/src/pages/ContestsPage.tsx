import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Trophy,
  Unlock,
  X,
} from 'lucide-react';
import { api, clearApiCache, contestPrefetchHandlers, peekListedContest } from '../services/api';
import { useApp } from '../stores/AppContext';
import { ContestItem, ProctoringConfig } from '../types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TypedConfirmDialog } from '../components/TypedConfirmDialog';
import { PasswordInput } from '../components/PasswordInput';
import { ContestProblemPicker, PickedProblem } from '../components/ContestProblemPicker';
import { ContestAccessPanel } from '../components/ContestAccessPanel';
import {
  ContestInitialAccessPicker,
  InitialContestAccess,
} from '../components/ContestInitialAccessPicker';
import { ContestCountdown } from '../components/ContestCountdown';
import {
  countEnabledProctoringRules,
  DEFAULT_PROCTORING_CONFIG,
  normalizeProctoringConfig,
  ProctoringConfigEditor,
} from '../components/ProctoringConfigEditor';
import { useContestProctoring } from '../hooks/useContestProctoring';
import { ContestProctoringBanner } from '../components/ContestProctoringBanner';
import { ContestProctoringPanel } from '../components/ContestProctoringPanel';
import { ContestSubmissionModal, ContestSubmissionTarget } from '../components/ContestSubmissionModal';

/** Format a Date or ISO string to local `YYYY-MM-DDTHH:mm` for datetime-local inputs. */
function toDateTimeLocal(input: Date | string): string {
  const d = input instanceof Date ? input : new Date(input);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatClockTime(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Copy text reliably on both HTTPS/localhost and plain-HTTP LAN addresses. */
async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to textarea fallback
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const ContestStatusBadge: React.FC<{ status?: string }> = ({ status }) => {
  const s = (status || '').toUpperCase();
  if (s === 'RUNNING') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
        ĐANG DIỄN RA
      </span>
    );
  }
  if (s === 'UPCOMING') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-orange-500/35 bg-orange-500/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300 whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-orange-500" />
        SẮP DIỄN RA
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 dark:border-zinc-700 bg-stone-100 dark:bg-zinc-800 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-stone-600 dark:text-zinc-400 whitespace-nowrap">
      ĐÃ KẾT THÚC
    </span>
  );
};

export const ContestsPage: React.FC = () => {
  const { user, isStaff, toast } = useApp();
  const navigate = useNavigate();
  const [items, setItems] = useState<ContestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    title: '',
    description: '',
    start_time: toDateTimeLocal(new Date()),
    end_time: toDateTimeLocal(new Date(Date.now() + 2 * 3600 * 1000)),
    penalty_minutes: 20,
    freeze_before_end_minutes: 0,
    block_old_code: true,
    password: '',
  });
  const [proctoringConfig, setProctoringConfig] = useState<ProctoringConfig>(
    DEFAULT_PROCTORING_CONFIG
  );
  const [pickedProblems, setPickedProblems] = useState<PickedProblem[]>([]);
  const [initialAccess, setInitialAccess] = useState<InitialContestAccess>({
    mode: 'public',
    classrooms: [],
    users: [],
  });
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ContestItem | null>(null);
  const [passwordModalContest, setPasswordModalContest] = useState<ContestItem | null>(null);
  const [modalPassword, setModalPassword] = useState('');
  const [modalPasswordError, setModalPasswordError] = useState('');
  const [joiningModal, setJoiningModal] = useState(false);

  const load = () => {
    setLoading(true);
    api.listContests().then((r) => setItems(r.items || [])).finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = form.title.trim();
    if (title.length < 2) {
      toast('Tên kỳ thi phải có ít nhất 2 ký tự.', 'error');
      return;
    }
    const start = new Date(form.start_time);
    const end = new Date(form.end_time);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      toast('Thời gian bắt đầu/kết thúc không hợp lệ.', 'error');
      return;
    }
    if (end <= start) {
      toast('Thời gian kết thúc phải sau thời gian bắt đầu.', 'error');
      return;
    }
    if (
      initialAccess.mode === 'restricted' &&
      initialAccess.users.length === 0 &&
      initialAccess.classrooms.length === 0
    ) {
      toast('Vui lòng chọn ít nhất 1 học sinh hoặc 1 lớp học, hoặc chọn chế độ Công khai.', 'error');
      return;
    }
    const toInt = (v: number, min: number, max: number, fallback: number) => {
      const n = Math.trunc(Number(v));
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    setSaving(true);
    try {
      const probs = pickedProblems.map((p, idx) => ({
        problem_id: p.id,
        label: String.fromCharCode(65 + idx),
        points: 100,
      }));
      await api.createContest({
        title,
        description: form.description,
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        penalty_minutes: toInt(form.penalty_minutes, 0, 120, 20),
        freeze_before_end_minutes: toInt(form.freeze_before_end_minutes, 0, 300, 0),
        block_old_code: form.block_old_code,
        password: form.password.trim() || null,
        proctoring_config: proctoringConfig,
        problems: probs,
        allowed_user_ids: initialAccess.mode === 'restricted' ? initialAccess.users.map((u) => u.id) : [],
        allowed_classroom_ids:
          initialAccess.mode === 'restricted' ? initialAccess.classrooms.map((c) => c.id) : [],
      });
      toast('Đã tạo kỳ thi mới.', 'success');
      setShowCreate(false);
      setForm((prev) => ({ ...prev, title: '', description: '', password: '' }));
      setProctoringConfig(DEFAULT_PROCTORING_CONFIG);
      setPickedProblems([]);
      setInitialAccess({ mode: 'public', classrooms: [], users: [] });
      load();
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyLink = async (contestId: number) => {
    const url = `${window.location.origin}/contests/${contestId}`;
    const ok = await copyToClipboard(url);
    toast(ok ? `Đã sao chép link: ${url}` : `Không thể tự sao chép. Link: ${url}`, ok ? 'success' : 'warning');
  };

  const handleToggleHidden = async (c: ContestItem) => {
    try {
      const nextHidden = !c.is_hidden;
      await api.updateContest(c.id, { is_hidden: nextHidden });
      toast(nextHidden ? 'Đã ẩn kỳ thi.' : 'Đã hiện kỳ thi.', 'success');
      load();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.deleteContest(deleteTarget.id);
      toast('Đã xóa kỳ thi.', 'success');
      setDeleteTarget(null);
      load();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const openContestEntry = (e: React.MouseEvent, c: ContestItem) => {
    if (!isStaff && c.has_password && !c.password_verified) {
      e.preventDefault();
      setPasswordModalContest(c);
      setModalPassword('');
      setModalPasswordError('');
    }
  };

  const handleJoinContestFromModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModalContest) return;
    if (!user) {
      navigate('/login');
      return;
    }
    setModalPasswordError('');
    setJoiningModal(true);
    try {
      await api.joinContest(passwordModalContest.id, modalPassword);
      clearApiCache('/contests');
      toast('Xác thực mật khẩu kỳ thi thành công.', 'success');
      const targetId = passwordModalContest.id;
      setPasswordModalContest(null);
      setModalPassword('');
      navigate(`/contests/${targetId}`);
    } catch (err: any) {
      setModalPasswordError(err.message || 'Mật khẩu kỳ thi không chính xác');
    } finally {
      setJoiningModal(false);
    }
  };

  return (
    <div className="space-y-5">
      <div
        className="flex flex-wrap items-end justify-between gap-3 pb-4"
        style={{ borderBottom: '2px solid var(--border-strong)' }}
      >
        <div className="space-y-1">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
            ARENA // COMPETITIONS
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            Kỳ thi (Contests)
          </h1>
        </div>
        {isStaff && (
          <button
            onClick={() => setShowCreate((v) => !v)}
            className="noka-btn-primary font-mono text-xs uppercase tracking-wider font-semibold"
          >
            <Plus className="h-4 w-4" /> Tạo kỳ thi
          </button>
        )}
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="noka-section p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5 animate-fade-in">
          <div className="md:col-span-2">
            <label className="noka-label">Tên kỳ thi</label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="noka-input" />
          </div>
          <div>
            <label className="noka-label">Bắt đầu</label>
            <input type="datetime-local" required value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} className="noka-input" />
          </div>
          <div>
            <label className="noka-label">Kết thúc</label>
            <input type="datetime-local" required value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} className="noka-input" />
          </div>
          <div className="grid grid-cols-2 gap-3 md:col-span-2">
            <div>
              <label className="noka-label">Penalty (phút)</label>
              <input type="number" min={0} max={120} value={form.penalty_minutes} onChange={(e) => setForm({ ...form, penalty_minutes: Number(e.target.value) })} className="noka-input font-mono" />
            </div>
            <div>
              <label className="noka-label">Đóng băng BXH (phút cuối)</label>
              <input type="number" min={0} max={300} value={form.freeze_before_end_minutes} onChange={(e) => setForm({ ...form, freeze_before_end_minutes: Number(e.target.value) })} className="noka-input font-mono" />
            </div>
          </div>
          <div className="md:col-span-2">
            <label className="noka-label">Mật khẩu kỳ thi (Để trống nếu mở tự do)</label>
            <PasswordInput
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="Nhập mật khẩu nếu muốn yêu cầu thí sinh xác thực trước khi vào thi..."
              autoComplete="new-password"
              maxLength={100}
            />
          </div>
          <div className="md:col-span-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-stone-300 cursor-pointer">
              <input
                type="checkbox"
                checked={form.block_old_code}
                onChange={(e) => setForm({ ...form, block_old_code: e.target.checked })}
                className="rounded border-stone-300 dark:border-zinc-700 accent-orange-600"
              />
              Chặn học sinh xem lại code cũ trong lúc đang tham gia kỳ thi
            </label>
          </div>
          <div className="md:col-span-2">
            <ProctoringConfigEditor value={proctoringConfig} onChange={setProctoringConfig} />
          </div>
          <div className="md:col-span-2">
            <label className="noka-label">Bài tập (click để chọn, thứ tự A, B, C...)</label>
            <ContestProblemPicker value={pickedProblems} onChange={setPickedProblems} />
          </div>
          <div className="md:col-span-2">
            <label className="noka-label">Đối tượng tham gia</label>
            <ContestInitialAccessPicker value={initialAccess} onChange={setInitialAccess} />
          </div>
          <div className="md:col-span-2 flex justify-end gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
            <button type="button" onClick={() => setShowCreate(false)} className="noka-btn-secondary">Hủy</button>
            <button type="submit" disabled={saving} className="noka-btn-primary">{saving ? 'Đang lưu...' : 'Lưu kỳ thi'}</button>
          </div>
        </form>
      )}

      <div className="noka-section overflow-x-auto">
        {loading ? (
          <div className="p-10 text-center font-mono text-xs uppercase tracking-wider text-stone-400">ĐANG TẢI...</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-sm text-stone-500">Chưa có kỳ thi nào.</div>
        ) : (
          <table className="noka-table">
            <thead>
              <tr>
                <th>Tên kỳ thi</th>
                <th>Trạng thái</th>
                <th>Thời gian</th>
                <th className="text-right">Thí sinh</th>
                <th className="text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} className={`group ${c.is_hidden ? 'opacity-65' : ''}`}>
                  <td className="border-l-4 border-l-transparent group-hover:border-l-[var(--accent)] transition-colors duration-200 font-medium text-[var(--text-primary)]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link
                        to={`/contests/${c.id}`}
                        {...contestPrefetchHandlers(c)}
                        onClick={(e) => openContestEntry(e, c)}
                        className="font-display font-bold group-hover:text-[var(--accent)] transition-colors"
                      >
                        {c.title}
                      </Link>
                      {c.has_password && (
                        <span
                          title={
                            isStaff || c.password_verified
                              ? 'Kỳ thi có mật khẩu (đã mở khóa)'
                              : 'Kỳ thi yêu cầu nhập mật khẩu để tham gia'
                          }
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                            !isStaff && c.password_verified
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          <Lock className="h-2.5 w-2.5" />
                          {!isStaff && c.password_verified ? 'MỞ KHÓA' : 'MẬT KHẨU'}
                        </span>
                      )}
                      {c.is_hidden && (
                        <span className="rounded-md border border-stone-300 dark:border-zinc-700 bg-stone-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-stone-600 dark:text-zinc-300">
                          ẨN
                        </span>
                      )}
                      {c.is_restricted && (
                        <span className="rounded-md border border-orange-500/30 bg-orange-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-orange-700 dark:text-orange-300">
                          GIỚI HẠN
                        </span>
                      )}
                      {countEnabledProctoringRules(c.proctoring_config) > 0 && (
                        <span
                          title={`Đang bật ${countEnabledProctoringRules(c.proctoring_config)}/6 quy tắc giám sát thi`}
                          className="inline-flex items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-sky-700 dark:text-sky-300"
                        >
                          <ShieldCheck className="h-2.5 w-2.5" />
                          GIÁM SÁT ({countEnabledProctoringRules(c.proctoring_config)}/6)
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    <ContestStatusBadge status={c.status} />
                  </td>
                  <td className="font-mono text-xs text-stone-500 dark:text-zinc-400 whitespace-nowrap">
                    {new Date(c.start_time).toLocaleString()} → {new Date(c.end_time).toLocaleString()}
                  </td>
                  <td className="text-right font-mono text-xs font-semibold text-zinc-800 dark:text-stone-200">
                    {c.participant_count}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {isStaff && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleCopyLink(c.id)}
                            className="rounded-md p-1.5 text-stone-400 hover:bg-stone-100 hover:text-zinc-950 dark:hover:bg-zinc-800 dark:hover:text-stone-100 transition-colors"
                            title="Copy link kỳ thi"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleHidden(c)}
                            className="rounded-md p-1.5 text-stone-400 hover:bg-stone-100 hover:text-zinc-950 dark:hover:bg-zinc-800 dark:hover:text-stone-100 transition-colors"
                            title={c.is_hidden ? 'Hiện kỳ thi' : 'Ẩn kỳ thi'}
                          >
                            {c.is_hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(c)}
                            className="rounded-md p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 transition-colors"
                            title="Xóa kỳ thi"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      <Link
                        to={`/contests/${c.id}`}
                        {...contestPrefetchHandlers(c)}
                        onClick={(e) => openContestEntry(e, c)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--text-primary)] group-hover:border-[var(--nav-pill-bg)] group-hover:bg-[var(--nav-pill-bg)] group-hover:text-[var(--nav-pill-fg)] transition-all duration-200"
                      >
                        Mở <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Xóa kỳ thi?"
        description={`Bạn có chắc muốn xóa kỳ thi "${deleteTarget?.title || ''}"? Kỳ thi sẽ không còn hiển thị với học sinh và giáo viên.`}
        confirmLabel="Xóa kỳ thi"
        danger
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {passwordModalContest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 backdrop-blur-[2px] p-4">
          <div className="animate-scale-in w-full max-w-md rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-stone-200 dark:border-zinc-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-950 dark:bg-orange-600 text-white shrink-0">
                  <KeyRound className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-zinc-950 dark:text-stone-100">
                    Nhập mật khẩu kỳ thi
                  </h2>
                  <p className="text-xs text-stone-500 dark:text-zinc-400">{passwordModalContest.title}</p>
                </div>
              </div>
              <button
                type="button"
                disabled={joiningModal}
                onClick={() => setPasswordModalContest(null)}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!user ? (
              <div className="space-y-3 text-center py-2">
                <p className="text-xs text-stone-500 dark:text-zinc-400">
                  Vui lòng đăng nhập tài khoản học sinh để nhập mật khẩu và tham gia kỳ thi này.
                </p>
                <div className="flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPasswordModalContest(null)}
                    className="noka-btn-secondary text-xs"
                  >
                    Đóng
                  </button>
                  <Link to="/login" className="noka-btn-primary text-xs">
                    Đăng nhập
                  </Link>
                </div>
              </div>
            ) : (
              <form onSubmit={handleJoinContestFromModal} className="space-y-3.5">
                {modalPasswordError && (
                  <div className="rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                    {modalPasswordError}
                  </div>
                )}
                <div>
                  <label className="noka-label">Mật khẩu tham gia</label>
                  <PasswordInput
                    required
                    autoFocus
                    value={modalPassword}
                    onChange={(e) => setModalPassword(e.target.value)}
                    placeholder="Nhập mật khẩu do giáo viên cung cấp"
                  />
                  <p className="mt-1.5 text-[11px] text-stone-500 dark:text-zinc-400">
                    Bạn chỉ cần nhập mật khẩu một lần duy nhất cho kỳ thi này.
                  </p>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={joiningModal}
                    onClick={() => setPasswordModalContest(null)}
                    className="noka-btn-secondary text-xs"
                  >
                    Hủy
                  </button>
                  <button type="submit" disabled={joiningModal} className="noka-btn-primary text-xs">
                    {joiningModal ? 'Đang xác thực...' : 'Vào kỳ thi'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const ContestDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, isStaff, toast } = useApp();
  const [contest, setContest] = useState<any>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [board, setBoard] = useState<any>(null);
  const [refreshingBoard, setRefreshingBoard] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const sseRefreshTimerRef = useRef<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [viewing, setViewing] = useState<ContestSubmissionTarget | null>(null);
  const [showEdit, setShowEdit] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editForm, setEditForm] = useState({
    title: '',
    start_time: '',
    end_time: '',
    penalty_minutes: 20,
    freeze_before_end_minutes: 0,
    block_old_code: true,
    password: '',
  });
  const [editProctoringConfig, setEditProctoringConfig] = useState<ProctoringConfig>(
    DEFAULT_PROCTORING_CONFIG
  );
  const [editProblems, setEditProblems] = useState<PickedProblem[]>([]);
  const [joinPassword, setJoinPassword] = useState('');
  const [joinPasswordError, setJoinPasswordError] = useState('');
  const [joiningPassword, setJoiningPassword] = useState(false);

  const proctoring = useContestProctoring({
    contestId: contest?.id,
    contestStatus: contest?.requires_password ? 'LOCKED' : contest?.status,
    config: contest?.proctoring_config,
    userId: user?.id,
    isStaff,
    onWarn: (msg) => toast(msg, 'warning'),
  });

  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<'problems' | 'scoreboard' | 'access' | 'proctoring'>(
    initialTab === 'scoreboard'
      ? 'scoreboard'
      : initialTab === 'access'
      ? 'access'
      : initialTab === 'proctoring'
      ? 'proctoring'
      : 'problems'
  );

  const loadScoreboard = useCallback(
    (forceFresh = false) => {
      if (!id) return;
      setRefreshingBoard(true);
      api
        .getStandings(id, forceFresh)
        .then((data) => {
          setBoard(data);
          setLastUpdatedAt(new Date());
        })
        .catch(() => {})
        .finally(() => setRefreshingBoard(false));
    },
    [id]
  );

  const load = () => {
    if (!id) return;
    setLoadError(null);
    api
      .getContest(id)
      .then((c) => {
        setContest(c);
        if (!c?.requires_password) {
          loadScoreboard(false);
        } else {
          setBoard(null);
        }
      })
      .catch((e) => {
        setContest(null);
        setLoadError(e.message || 'Không thể tải kỳ thi.');
      });
  };

  const handleJoinWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setJoinPasswordError('');
    setJoiningPassword(true);
    try {
      await api.joinContest(id, joinPassword);
      clearApiCache('/contests');
      setJoinPassword('');
      toast('Xác thực mật khẩu kỳ thi thành công.', 'success');
      load();
    } catch (err: any) {
      setJoinPasswordError(err.message || 'Mật khẩu kỳ thi không chính xác');
    } finally {
      setJoiningPassword(false);
    }
  };

  useEffect(() => {
    load();
  }, [id]);

  // Zero-polling SSE subscription for real-time standings while viewing an active contest scoreboard
  useEffect(() => {
    if (
      tab !== 'scoreboard' ||
      !id ||
      !contest ||
      contest.requires_password ||
      contest.status !== 'RUNNING'
    ) {
      setSseConnected(false);
      return;
    }

    const streamUrl = api.getStandingsStreamUrl(id);
    const es = new EventSource(streamUrl);

    const scheduleStandingsRefresh = () => {
      if (sseRefreshTimerRef.current !== null) {
        window.clearTimeout(sseRefreshTimerRef.current);
      }
      sseRefreshTimerRef.current = window.setTimeout(() => {
        sseRefreshTimerRef.current = null;
        loadScoreboard(true);
      }, 250);
    };

    es.onopen = () => {
      setSseConnected(true);
    };

    es.onerror = () => {
      setSseConnected(false);
    };

    const handleStandingsEvent = () => {
      scheduleStandingsRefresh();
    };

    es.addEventListener('standings_updated', handleStandingsEvent);
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data);
        if (parsed?.event === 'standings_updated') {
          scheduleStandingsRefresh();
        }
      } catch {
        // Ignore non-JSON comments/keepalive payloads
      }
    };

    return () => {
      if (sseRefreshTimerRef.current !== null) {
        window.clearTimeout(sseRefreshTimerRef.current);
        sseRefreshTimerRef.current = null;
      }
      es.removeEventListener('standings_updated', handleStandingsEvent);
      es.close();
      setSseConnected(false);
    };
  }, [tab, id, contest?.status, contest?.requires_password, loadScoreboard]);

  const switchTab = (next: 'problems' | 'scoreboard' | 'access' | 'proctoring') => {
    setTab(next);
    if (next === 'problems') setSearchParams({}, { replace: true });
    else setSearchParams({ tab: next }, { replace: true });
    if (next === 'scoreboard') loadScoreboard(true);
  };

  const handleRegister = async () => {
    if (!id) return;
    try {
      await api.registerContest(id);
      toast('Đăng ký tham gia kỳ thi thành công.', 'success');
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const handleCopyLink = async () => {
    if (!id) return;
    const url = `${window.location.origin}/contests/${id}`;
    const ok = await copyToClipboard(url);
    toast(ok ? `Đã sao chép link: ${url}` : `Không thể tự sao chép. Link: ${url}`, ok ? 'success' : 'warning');
  };

  const handleToggleHidden = async () => {
    if (!id || !contest) return;
    try {
      const nextHidden = !contest.is_hidden;
      await api.updateContest(id, { is_hidden: nextHidden });
      toast(nextHidden ? 'Đã ẩn kỳ thi.' : 'Đã hiện kỳ thi.', 'success');
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const handleToggleBlockOldCode = async () => {
    if (!id || !contest) return;
    try {
      const nextBlock = !contest.block_old_code;
      await api.updateContest(id, { block_old_code: nextBlock });
      toast(
        nextBlock ? 'Đã bật chặn xem lại code cũ khi đang thi.' : 'Đã tắt chặn xem lại code cũ.',
        'success'
      );
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const openEdit = () => {
    if (!contest) return;
    if (showEdit) {
      setShowEdit(false);
      return;
    }
    setEditForm({
      title: contest.title || '',
      start_time: toDateTimeLocal(contest.start_time),
      end_time: toDateTimeLocal(contest.end_time),
      penalty_minutes: Number(contest.penalty_minutes ?? 20),
      freeze_before_end_minutes: Number(contest.freeze_before_end_minutes ?? 0),
      block_old_code: Boolean(contest.block_old_code),
      password: contest.password || '',
    });
    setEditProctoringConfig(normalizeProctoringConfig(contest.proctoring_config));
    setEditProblems(
      (contest.problems || []).map((p: any) => ({
        id: p.id,
        code: p.code,
        title: p.title,
        difficulty: p.difficulty,
        visibility: p.visibility,
      }))
    );
    setShowEdit(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    const title = editForm.title.trim();
    if (title.length < 2) {
      toast('Tên kỳ thi phải có ít nhất 2 ký tự.', 'error');
      return;
    }
    const start = new Date(editForm.start_time);
    const end = new Date(editForm.end_time);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      toast('Thời gian bắt đầu/kết thúc không hợp lệ.', 'error');
      return;
    }
    if (end <= start) {
      toast('Thời gian kết thúc phải sau thời gian bắt đầu.', 'error');
      return;
    }
    const toInt = (v: number, min: number, max: number, fallback: number) => {
      const n = Math.trunc(Number(v));
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    setSavingEdit(true);
    try {
      const existingPts = new Map<number, number>(
        (contest?.problems || []).map((p: any) => [Number(p.id), Number(p.points || 100)])
      );
      await api.updateContest(id, {
        title,
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        penalty_minutes: toInt(editForm.penalty_minutes, 0, 120, 20),
        freeze_before_end_minutes: toInt(editForm.freeze_before_end_minutes, 0, 300, 0),
        block_old_code: editForm.block_old_code,
        password: editForm.password.trim() || null,
        proctoring_config: editProctoringConfig,
        problems: editProblems.map((p, idx) => ({
          problem_id: p.id,
          label: String.fromCharCode(65 + idx),
          points: existingPts.get(p.id) ?? 100,
        })),
      });
      toast('Đã cập nhật kỳ thi.', 'success');
      setShowEdit(false);
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const clearCode = `XOA-CODE-${contest?.id ?? ''}`;
  const canClearSubmissions = Boolean(
    user &&
      contest &&
      (user.roles?.includes('admin') || (isStaff && Number(contest.created_by) === Number(user.id)))
  );

  const handleClearSubmissions = async () => {
    if (!id) return;
    setClearing(true);
    try {
      const res = await api.deleteContestSubmissions(id, clearCode);
      clearApiCache('/submissions');
      toast(`Đã xóa vĩnh viễn ${res.deleted_count} bài nộp của kỳ thi.`, 'success');
      setConfirmClear(false);
      loadScoreboard(true);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setClearing(false);
    }
  };

  const handleDelete = async () => {
    if (!id) return;
    try {
      await api.deleteContest(id);
      toast('Đã xóa kỳ thi.', 'success');
      navigate('/contests');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setConfirmDelete(false);
    }
  };

  if (loadError) {
    return (
      <div className="noka-section p-8 text-center space-y-3">
        <p className="text-sm text-stone-600 dark:text-zinc-400">{loadError}</p>
        <div className="flex justify-center gap-2">
          {!user && (
            <Link to="/login" className="noka-btn-primary text-xs">
              Đăng nhập
            </Link>
          )}
          <Link to="/contests" className="noka-btn-secondary text-xs">
            Quay lại danh sách kỳ thi
          </Link>
        </div>
      </div>
    );
  }

  if (!contest) {
    const preview = id ? peekListedContest(id) : null;
    return (
      <div className="space-y-5">
        {preview && (
          <div className="noka-section p-5 space-y-1.5 border-b-2 border-b-zinc-950 dark:border-b-zinc-700">
            <div className="flex flex-wrap items-center gap-2">
              <Trophy className="h-4 w-4 text-orange-600 dark:text-orange-500" />
              <ContestStatusBadge status={preview.status} />
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-zinc-950 dark:text-stone-50">
              {preview.title}
            </h1>
            <p className="font-mono text-xs text-stone-500 dark:text-zinc-400">
              {new Date(preview.start_time).toLocaleString()} → {new Date(preview.end_time).toLocaleString()}
            </p>
          </div>
        )}
        <div className="py-16 text-center font-mono text-xs uppercase tracking-wider text-stone-400">
          ĐANG TẢI KỲ THI...
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <div className="noka-section p-5 flex flex-wrap items-start justify-between gap-4 border-b-2 border-b-zinc-950 dark:border-b-zinc-700">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Trophy className="h-4 w-4 text-orange-600 dark:text-orange-500" />
            <ContestStatusBadge status={contest.status} />
            {contest.is_hidden && (
              <span className="rounded-md border border-stone-300 dark:border-zinc-700 bg-stone-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-stone-600 dark:text-zinc-300">
                ĐANG ẨN
              </span>
            )}
            {contest.is_restricted && (
              <span className="rounded-md border border-orange-500/30 bg-orange-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-orange-700 dark:text-orange-300">
                GIỚI HẠN THÍ SINH
              </span>
            )}
            {contest.block_old_code && (
              <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-amber-800 dark:text-amber-300">
                KHÓA CODE CŨ
              </span>
            )}
            {contest.has_password && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-amber-800 dark:text-amber-300">
                <Lock className="h-3 w-3" /> CÓ MẬT KHẨU
              </span>
            )}
            {countEnabledProctoringRules(contest.proctoring_config) > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-sky-700 dark:text-sky-300">
                <ShieldCheck className="h-3 w-3" /> GIÁM SÁT ({countEnabledProctoringRules(contest.proctoring_config)}/6)
              </span>
            )}
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-zinc-950 dark:text-stone-50">
            {contest.title}
          </h1>
          <p className="font-mono text-xs text-stone-500 dark:text-zinc-400">
            {new Date(contest.start_time).toLocaleString()} → {new Date(contest.end_time).toLocaleString()}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isStaff && (
            <>
              <button type="button" onClick={openEdit} className="noka-btn-secondary py-1.5 px-3 text-xs">
                <Pencil className="h-3.5 w-3.5" /> {showEdit ? 'Đóng sửa' : 'Chỉnh sửa'}
              </button>
              <button
                type="button"
                onClick={handleToggleBlockOldCode}
                className="noka-btn-secondary py-1.5 px-3 text-xs"
                title="Bật/tắt chặn học sinh xem lại code cũ trong lúc đang thi"
              >
                {contest.block_old_code ? (
                  <>
                    <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" /> Khóa code cũ: Bật
                  </>
                ) : (
                  <>
                    <Unlock className="h-3.5 w-3.5" /> Khóa code cũ: Tắt
                  </>
                )}
              </button>
              <button type="button" onClick={handleCopyLink} className="noka-btn-secondary py-1.5 px-3 text-xs">
                <Copy className="h-3.5 w-3.5" /> Copy link
              </button>
              <button type="button" onClick={handleToggleHidden} className="noka-btn-secondary py-1.5 px-3 text-xs">
                {contest.is_hidden ? (
                  <>
                    <Eye className="h-3.5 w-3.5" /> Hiện
                  </>
                ) : (
                  <>
                    <EyeOff className="h-3.5 w-3.5" /> Ẩn
                  </>
                )}
              </button>
              {canClearSubmissions && (
                <button type="button" onClick={() => setConfirmClear(true)} className="noka-btn-danger py-1.5 px-3 text-xs">
                  <Eraser className="h-3.5 w-3.5" /> Xóa lịch sử code
                </button>
              )}
              <button type="button" onClick={() => setConfirmDelete(true)} className="noka-btn-danger py-1.5 px-3 text-xs">
                <Trash2 className="h-3.5 w-3.5" /> Xóa
              </button>
            </>
          )}
          {user && !contest.is_registered && !contest.requires_password && (
            <button onClick={handleRegister} className="noka-btn-primary">
              Đăng ký tham gia
            </button>
          )}
        </div>
      </div>

      {isStaff && showEdit && (
        <form onSubmit={handleSaveEdit} className="noka-section p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5 animate-fade-in">
          <div className="md:col-span-2 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-zinc-950 dark:text-stone-100">
              Chỉnh sửa kỳ thi (áp dụng ngay kể cả khi đang diễn ra)
            </h2>
          </div>
          <div className="md:col-span-2">
            <label className="noka-label">Tên kỳ thi</label>
            <input
              required
              value={editForm.title}
              onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
              className="noka-input"
            />
          </div>
          <div>
            <label className="noka-label">Bắt đầu</label>
            <input
              type="datetime-local"
              required
              value={editForm.start_time}
              onChange={(e) => setEditForm({ ...editForm, start_time: e.target.value })}
              className="noka-input"
            />
          </div>
          <div>
            <label className="noka-label">Kết thúc</label>
            <input
              type="datetime-local"
              required
              value={editForm.end_time}
              onChange={(e) => setEditForm({ ...editForm, end_time: e.target.value })}
              className="noka-input"
            />
          </div>
          <div className="grid grid-cols-2 gap-3 md:col-span-2">
            <div>
              <label className="noka-label">Penalty (phút)</label>
              <input
                type="number"
                min={0}
                max={120}
                value={editForm.penalty_minutes}
                onChange={(e) => setEditForm({ ...editForm, penalty_minutes: Number(e.target.value) })}
                className="noka-input font-mono"
              />
            </div>
            <div>
              <label className="noka-label">Đóng băng BXH (phút cuối)</label>
              <input
                type="number"
                min={0}
                max={300}
                value={editForm.freeze_before_end_minutes}
                onChange={(e) =>
                  setEditForm({ ...editForm, freeze_before_end_minutes: Number(e.target.value) })
                }
                className="noka-input font-mono"
              />
            </div>
          </div>
          <div className="md:col-span-2">
            <label className="noka-label">Mật khẩu kỳ thi (Để trống nếu mở tự do)</label>
            <PasswordInput
              value={editForm.password}
              onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
              placeholder="Để trống để tắt mật khẩu kỳ thi..."
              autoComplete="new-password"
              maxLength={100}
            />
          </div>
          <div className="md:col-span-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-stone-300 cursor-pointer">
              <input
                type="checkbox"
                checked={editForm.block_old_code}
                onChange={(e) => setEditForm({ ...editForm, block_old_code: e.target.checked })}
                className="rounded border-stone-300 dark:border-zinc-700 accent-orange-600"
              />
              Chặn học sinh xem lại code cũ trong lúc đang tham gia kỳ thi
            </label>
          </div>
          <div className="md:col-span-2">
            <ProctoringConfigEditor
              value={editProctoringConfig}
              onChange={setEditProctoringConfig}
            />
          </div>
          <div className="md:col-span-2">
            <label className="noka-label">Danh sách bài tập (thêm, xóa hoặc đổi thứ tự A, B, C...)</label>
            <ContestProblemPicker value={editProblems} onChange={setEditProblems} />
          </div>
          <div className="md:col-span-2 flex justify-end gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
            <button type="button" onClick={() => setShowEdit(false)} className="noka-btn-secondary">
              Hủy
            </button>
            <button type="submit" disabled={savingEdit} className="noka-btn-primary">
              {savingEdit ? 'Đang lưu...' : 'Lưu thay đổi'}
            </button>
          </div>
        </form>
      )}

      {!contest.requires_password && <ContestProctoringBanner proctoring={proctoring} />}

      {contest.requires_password ? (
        <div className="mx-auto max-w-md py-6">
          <div className="noka-section p-6 space-y-4">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-950 dark:bg-orange-600 text-white shrink-0">
                <KeyRound className="h-4.5 w-4.5" />
              </span>
              <div>
                <h2 className="font-display text-base font-bold text-zinc-950 dark:text-stone-100">
                  Kỳ thi yêu cầu mật khẩu
                </h2>
                <p className="text-xs text-stone-500 dark:text-zinc-400">
                  Vui lòng nhập mật khẩu kỳ thi để xem danh sách bài tập và nộp bài.
                </p>
              </div>
            </div>

            {!user ? (
              <div className="space-y-3 pt-1">
                <p className="text-xs text-stone-500 dark:text-zinc-400">
                  Bạn cần đăng nhập tài khoản học sinh trước khi xác thực mật khẩu kỳ thi.
                </p>
                <Link to="/login" className="noka-btn-primary w-full justify-center text-xs">
                  Đăng nhập để tham gia
                </Link>
              </div>
            ) : (
              <form onSubmit={handleJoinWithPassword} className="space-y-3.5">
                {joinPasswordError && (
                  <div className="rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                    {joinPasswordError}
                  </div>
                )}
                <div>
                  <label className="noka-label">Mật khẩu kỳ thi</label>
                  <PasswordInput
                    required
                    autoFocus
                    value={joinPassword}
                    onChange={(e) => setJoinPassword(e.target.value)}
                    placeholder="Nhập mật khẩu do giáo viên cung cấp"
                  />
                  <p className="mt-1.5 text-[11px] text-stone-500 dark:text-zinc-400">
                    Hệ thống sẽ ghi nhớ sau khi xác thực thành công — bạn không cần nhập lại khi chuyển bài hoặc tải lại trang.
                  </p>
                </div>
                <button type="submit" disabled={joiningPassword} className="noka-btn-primary w-full justify-center">
                  {joiningPassword ? 'Đang xác thực...' : 'Xác nhận & Vào kỳ thi'}
                </button>
              </form>
            )}
          </div>
        </div>
      ) : (
        <>
          {contest.status === 'UPCOMING' && (
            <ContestCountdown
              startTime={contest.start_time}
              serverTime={contest.server_time}
              isRegistered={Boolean(contest.is_registered)}
              isStaff={isStaff}
              isLoggedIn={Boolean(user)}
              onRegister={handleRegister}
              onStarted={() => {
                clearApiCache('/contests/');
                load();
              }}
            />
          )}

          {/* Tabs Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]">
            <div className="flex gap-1">
              <button
                onClick={() => switchTab('problems')}
                className="px-3.5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors duration-200"
                style={
                  tab === 'problems'
                    ? { borderColor: 'var(--accent)', color: 'var(--text-primary)', fontWeight: 600 }
                    : { borderColor: 'transparent', color: 'var(--text-muted)' }
                }
              >
                Danh sách bài ({contest.problems?.length || 0})
              </button>
              <button
                onClick={() => switchTab('scoreboard')}
                className="px-3.5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors duration-200"
                style={
                  tab === 'scoreboard'
                    ? { borderColor: 'var(--accent)', color: 'var(--text-primary)', fontWeight: 600 }
                    : { borderColor: 'transparent', color: 'var(--text-muted)' }
                }
              >
                Bảng xếp hạng {board?.frozen && <Lock className="inline h-3.5 w-3.5 ml-1" />}
              </button>
              {isStaff && (
                <>
                  <button
                    onClick={() => switchTab('access')}
                    className="px-3.5 py-2.5 text-sm font-medium border-b-2 -mb-px inline-flex items-center gap-1.5 transition-colors duration-200"
                    style={
                      tab === 'access'
                        ? { borderColor: 'var(--accent)', color: 'var(--text-primary)', fontWeight: 600 }
                        : { borderColor: 'transparent', color: 'var(--text-muted)' }
                    }
                  >
                    <ShieldCheck className="h-3.5 w-3.5" /> Thí sinh &amp; Lớp học
                  </button>
                  <button
                    onClick={() => switchTab('proctoring')}
                    className="px-3.5 py-2.5 text-sm font-medium border-b-2 -mb-px inline-flex items-center gap-1.5 transition-colors duration-200"
                    style={
                      tab === 'proctoring'
                        ? { borderColor: 'var(--accent)', color: 'var(--text-primary)', fontWeight: 600 }
                        : { borderColor: 'transparent', color: 'var(--text-muted)' }
                    }
                  >
                    <ShieldAlert className="h-3.5 w-3.5" /> Giám sát &amp; Thống kê
                  </button>
                </>
              )}
            </div>

            {tab === 'scoreboard' && (
              <div className="flex flex-wrap items-center gap-2.5 mb-1.5">
                {sseConnected && (
                  <span
                    title="Đang kết nối SSE — tự động cập nhật ngay khi có bài nộp mới"
                    className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Trực tiếp
                  </span>
                )}
                {lastUpdatedAt && (
                  <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                    Cập nhật lúc {formatClockTime(lastUpdatedAt)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => loadScoreboard(true)}
                  disabled={refreshingBoard}
                  className="noka-btn-secondary py-1.5 px-2.5 text-xs"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingBoard ? 'animate-spin' : ''}`} /> Làm mới
                </button>
              </div>
            )}
          </div>

          {tab === 'problems' ? (
            <div className="noka-section overflow-x-auto">
              <table className="noka-table">
                <thead>
                  <tr>
                    <th className="w-16">Bài</th>
                    <th>Tên bài</th>
                    <th className="text-right">Điểm</th>
                    <th className="text-right">Giới hạn</th>
                  </tr>
                </thead>
                <tbody>
                  {(contest.problems || []).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-sm text-stone-500">
                        {contest.status === 'UPCOMING' && !isStaff
                          ? 'Danh sách bài sẽ hiển thị khi kỳ thi bắt đầu.'
                          : 'Chưa có bài tập nào trong kỳ thi.'}
                      </td>
                    </tr>
                  ) : (
                    (contest.problems || []).map((p: any) => (
                      <tr key={p.id} className="group">
                        <td className="border-l-4 border-l-transparent group-hover:border-l-orange-600 transition-colors">
                          <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-zinc-950 dark:bg-stone-100 font-mono text-xs font-bold text-white dark:text-zinc-950">
                            {p.label}
                          </span>
                        </td>
                        <td>
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              to={`/problems/${p.code}?contest_id=${contest.id}`}
                              onMouseEnter={() => api.prefetchProblem(p.code, contest.id)}
                              className="font-display font-bold text-zinc-950 dark:text-stone-100 group-hover:text-orange-600 dark:group-hover:text-orange-400 transition-colors"
                            >
                              {p.title}
                            </Link>
                            {isStaff && p.visibility === 'hidden' && (
                              <span className="rounded bg-stone-200 dark:bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] font-medium text-stone-600 dark:text-zinc-300">
                                Ẩn
                              </span>
                            )}
                            {isStaff && p.visibility === 'private' && (
                              <span className="rounded bg-amber-100 dark:bg-amber-900/40 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-800 dark:text-amber-300">
                                Chỉ định
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="text-right font-mono text-xs font-semibold text-zinc-800 dark:text-stone-200">
                          {p.points}
                        </td>
                        <td className="text-right font-mono text-xs text-stone-500 dark:text-zinc-400 whitespace-nowrap">
                          {p.time_limit_ms}ms / {p.memory_limit_mb}MB
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : tab === 'access' && isStaff ? (
            <ContestAccessPanel contestId={contest.id} onUpdated={load} />
          ) : tab === 'proctoring' && isStaff ? (
            <ContestProctoringPanel contestId={contest.id} />
          ) : (
            /* Restored Original Contest Standings UI from main */
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
                <span>
                  {isStaff
                    ? 'Nhấn vào ô điểm để xem code và kết quả chạy của thí sinh.'
                    : user
                    ? 'Nhấn vào ô điểm của bạn để xem lại code và kết quả chạy.'
                    : ''}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-3.5 w-6 rounded-md bg-emerald-100 dark:bg-emerald-900/50 border border-emerald-300 dark:border-emerald-700" />
                  First AC (giải đúng đầu tiên)
                </span>
              </div>
              <div className="noka-section overflow-x-auto">
                <table className="noka-table">
                  <thead>
                    <tr>
                      <th className="w-14">#</th>
                      <th>Thí sinh</th>
                      <th className="text-right">AC</th>
                      <th className="text-right">Tổng điểm</th>
                      <th className="text-right">Penalty</th>
                      {(board?.problems || []).map((p: any) => (
                        <th key={p.problem_id} className="text-center font-mono">
                          <div>{p.label}</div>
                          <div className="text-[10px] font-normal text-zinc-400">({p.points})</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(board?.standings || []).length === 0 ? (
                      <tr>
                        <td colSpan={5 + (board?.problems?.length || 0)} className="py-8 text-center text-sm text-zinc-500">
                          Chưa có thí sinh nào tham gia hoặc nộp bài.
                        </td>
                      </tr>
                    ) : (
                      (board?.standings || []).map((row: any) => {
                        const fullName = (row.full_name || '').trim();
                        const displayName = row.display_name || fullName || row.username;
                        return (
                          <tr key={row.user_id}>
                            <td className="font-mono text-xs">{row.rank}</td>
                            <td>
                              <div className="font-medium leading-tight">{displayName}</div>
                              {fullName && fullName !== row.username && (
                                <div className="font-mono text-[11px] text-zinc-400">@{row.username}</div>
                              )}
                            </td>
                            <td className="text-right font-mono font-semibold">{row.solved_count ?? row.solved}</td>
                            <td className="text-right font-mono font-semibold">{row.total_score}</td>
                            <td
                              className="text-right font-mono text-xs text-zinc-600 dark:text-zinc-300"
                              title={`Tổng thời gian phạt (phút làm bài + ${board?.penalty_minutes ?? contest.penalty_minutes ?? 20} phút/lần nộp sai trước AC)`}
                            >
                              {row.total_penalty ?? row.penalty ?? 0}
                            </td>
                            {(board?.problems || []).map((p: any) => {
                              const cell = row.problems?.[String(p.problem_id)];
                              if (!cell) {
                                return (
                                  <td key={p.problem_id} className="text-center font-mono text-xs text-zinc-300 dark:text-zinc-700">
                                    —
                                  </td>
                                );
                              }
                              // The API enforces the same rule: staff see everyone, students only themselves
                              const canOpen = isStaff || Number(user?.id) === Number(row.user_id);
                              const openable = (content: React.ReactNode) =>
                                canOpen ? (
                                  <button
                                    type="button"
                                    aria-label={`Xem code bài ${p.label} của ${displayName}`}
                                    onClick={() =>
                                      setViewing({
                                        userId: Number(row.user_id),
                                        displayName,
                                        problemId: Number(p.problem_id),
                                        problemLabel: p.label,
                                        problemTitle: p.title,
                                        submissionId: cell.submission_id ?? null,
                                      })
                                    }
                                    className="cursor-pointer rounded-md px-1.5 py-0.5 hover:bg-stone-200/70 dark:hover:bg-zinc-700/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-500"
                                  >
                                    {content}
                                  </button>
                                ) : (
                                  content
                                );
                              if (cell.solved) {
                                const wrongCnt = Number(cell.wrong_attempts ?? cell.attempts ?? 0);
                                const attemptTag = wrongCnt > 0 ? `+${wrongCnt}` : '+';
                                const penPerWrong = board?.penalty_minutes ?? contest.penalty_minutes ?? 20;
                                const cellPenalty = cell.penalty ?? (cell.time_min + wrongCnt * penPerWrong);
                                const acTitle = cell.is_first_ac
                                  ? `First AC · ${cell.time_min}m + ${wrongCnt}×${penPerWrong}m = ${cellPenalty}m phạt`
                                  : `AC · ${cell.time_min}m + ${wrongCnt}×${penPerWrong}m = ${cellPenalty}m phạt`;
                                if (cell.is_first_ac) {
                                  return (
                                    <td key={p.problem_id} className="text-center font-mono text-xs">
                                      {openable(<div
                                        title={acTitle}
                                        className="inline-flex flex-col items-center rounded-md bg-emerald-100 dark:bg-emerald-900/50 border border-emerald-300 dark:border-emerald-700/80 px-2.5 py-0.5"
                                      >
                                        <span className="font-bold text-emerald-800 dark:text-emerald-200">
                                          {cell.score}
                                        </span>
                                        <span className="text-[10px] text-emerald-700/80 dark:text-emerald-300/80">
                                          {attemptTag} · {cell.time_min}m
                                        </span>
                                      </div>)}
                                    </td>
                                  );
                                }
                                return (
                                  <td key={p.problem_id} className="text-center font-mono text-xs">
                                    {openable(<div title={acTitle}>
                                      <div className="font-semibold text-[#1F6F45] dark:text-[#98DFB5]">{cell.score}</div>
                                      <div className="text-[10px] text-zinc-400">
                                        {attemptTag} · {cell.time_min}m
                                      </div>
                                    </div>)}
                                  </td>
                                );
                              }
                              if (cell.submitted) {
                                const wrongCnt = Number(cell.wrong_attempts ?? cell.attempts ?? 0);
                                return (
                                  <td key={p.problem_id} className="text-center font-mono text-xs">
                                    {openable(<><div
                                      className={
                                        cell.score > 0
                                          ? 'font-semibold text-amber-600 dark:text-amber-400'
                                          : 'font-medium text-[#9B3558] dark:text-[#F1B4C8]'
                                      }
                                    >
                                      {cell.score}
                                    </div>
                                    {wrongCnt > 0 && (
                                      <div className="text-[10px] text-zinc-400">-{wrongCnt}</div>
                                    )}</>)}
                                  </td>
                                );
                              }
                              if (cell.pending) {
                                return (
                                  <td key={p.problem_id} className="text-center font-mono text-xs text-zinc-400">
                                    {openable('...')}
                                  </td>
                                );
                              }
                              return (
                                <td key={p.problem_id} className="text-center font-mono text-xs text-zinc-300 dark:text-zinc-700">
                                  —
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {viewing && (
        <ContestSubmissionModal contestId={contest.id} target={viewing} onClose={() => setViewing(null)} />
      )}

      <TypedConfirmDialog
        open={confirmClear}
        title="Xóa lịch sử code của kỳ thi"
        subtitle={contest.title}
        expectedText={clearCode}
        warning={
          <>
            Toàn bộ code và kết quả chấm của mọi thí sinh trong kỳ thi này sẽ bị xóa khỏi cơ sở dữ liệu và kho lưu trữ. <strong>Bảng xếp hạng sẽ về 0</strong> và không thể khôi phục, nên hãy xuất báo cáo điểm ở mục Giám sát & Thống kê trước nếu cần giữ. Đề bài, danh sách thí sinh và nhật ký giám sát vẫn được giữ.
          </>
        }
        deleting={clearing}
        onConfirm={handleClearSubmissions}
        onCancel={() => setConfirmClear(false)}
      />

      <ConfirmDialog
        open={confirmDelete}
        title="Xóa kỳ thi?"
        description={`Bạn có chắc muốn xóa kỳ thi "${contest.title}"? Hành động này sẽ ẩn kỳ thi khỏi toàn bộ hệ thống.`}
        confirmLabel="Xóa kỳ thi"
        danger
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
};
