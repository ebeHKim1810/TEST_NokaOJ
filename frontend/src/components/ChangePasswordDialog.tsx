import React, { useState } from 'react';
import { api, setStoredToken } from '../services/api';
import { useApp } from '../stores/AppContext';
import { PasswordInput } from './PasswordInput';

const MIN_LENGTH = 6;

export const ChangePasswordDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { toast } = useApp();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next.length < MIN_LENGTH) {
      setError(`Mật khẩu mới cần ít nhất ${MIN_LENGTH} ký tự.`);
      return;
    }
    if (next !== repeat) {
      setError('Hai lần nhập mật khẩu mới không giống nhau.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const res = await api.changePassword(current, next);
      setStoredToken(res.access_token);
      toast('Đã đổi mật khẩu.', 'success');
      onClose();
    } catch (err: any) {
      setError(err.message || 'Không thể đổi mật khẩu.');
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="change-password-title"
      onKeyDown={(e) => e.key === 'Escape' && !saving && onClose()}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950/60 backdrop-blur-[2px] p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="animate-scale-in w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-3.5"
      >
        <div>
          <h3 id="change-password-title" className="font-display text-base font-bold text-[var(--text-primary)]">
            Đổi mật khẩu
          </h3>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Các thiết bị khác đang đăng nhập tài khoản này sẽ phải đăng nhập lại.
          </p>
        </div>
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}
        <div>
          <label htmlFor="current-password" className="noka-label">Mật khẩu hiện tại</label>
          <PasswordInput
            id="current-password"
            required
            autoFocus
            autoComplete="current-password"
            maxLength={128}
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="new-password" className="noka-label">Mật khẩu mới (ít nhất {MIN_LENGTH} ký tự)</label>
          <PasswordInput
            id="new-password"
            required
            autoComplete="new-password"
            maxLength={128}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="repeat-password" className="noka-label">Nhập lại mật khẩu mới</label>
          <PasswordInput
            id="repeat-password"
            required
            autoComplete="new-password"
            maxLength={128}
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={saving} className="noka-btn-secondary">
            Hủy
          </button>
          <button type="submit" disabled={saving} className="noka-btn-primary">
            {saving ? 'Đang lưu...' : 'Đổi mật khẩu'}
          </button>
        </div>
      </form>
    </div>
  );
};
