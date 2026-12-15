import React from 'react';
import {
  ClipboardX,
  CopyX,
  Eye,
  History,
  MonitorSmartphone,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { ProctoringConfig } from '../types';

export const DEFAULT_PROCTORING_CONFIG: ProctoringConfig = {
  disable_copy: false,
  internal_paste_only: false,
  detect_multi_device: false,
  save_submission_history: false,
  track_tab_focus: false,
  track_network: false,
};

export function normalizeProctoringConfig(raw?: Partial<ProctoringConfig> | null): ProctoringConfig {
  return {
    disable_copy: Boolean(raw?.disable_copy),
    internal_paste_only: Boolean(raw?.internal_paste_only),
    detect_multi_device: Boolean(raw?.detect_multi_device),
    save_submission_history: Boolean(raw?.save_submission_history),
    track_tab_focus: Boolean(raw?.track_tab_focus),
    track_network: Boolean(raw?.track_network),
  };
}

export function countEnabledProctoringRules(cfg?: Partial<ProctoringConfig> | null): number {
  const n = normalizeProctoringConfig(cfg);
  return Object.values(n).filter(Boolean).length;
}

interface RuleMeta {
  key: keyof ProctoringConfig;
  title: string;
  description: string;
  icon: React.FC<{ className?: string }>;
}

const PROCTORING_RULES: RuleMeta[] = [
  {
    key: 'disable_copy',
    title: 'Chặn copy đề bài',
    description: 'Khóa bôi đen, tổ hợp phím Ctrl+C / Ctrl+X và chuột phải trên phần nội dung đề bài.',
    icon: CopyX,
  },
  {
    key: 'internal_paste_only',
    title: 'Chặn dán từ ngoài (chỉ dán nội bộ)',
    description: 'Chặn dán mã nguồn sao chép từ bên ngoài trang thi; chỉ cho phép dán nội dung đã copy trong trang thi.',
    icon: ClipboardX,
  },
  {
    key: 'detect_multi_device',
    title: 'Phát hiện đa thiết bị / nhiều tab thi',
    description: 'Giám sát và ghi nhận nếu tài khoản mở phiên làm bài trên nhiều thiết bị, IP hoặc nhiều tab cùng lúc.',
    icon: MonitorSmartphone,
  },
  {
    key: 'save_submission_history',
    title: 'Lưu đầy đủ lịch sử các lần nộp bài',
    description: 'Bảo toàn toàn bộ mã nguồn, thời gian nộp, kết quả chấm và điểm số của mọi lần nộp trong kỳ thi.',
    icon: History,
  },
  {
    key: 'track_tab_focus',
    title: 'Theo dõi chuyển tab, mất focus & Fullscreen',
    description: 'Phân biệt chuyển tab, mất focus cửa sổ, thoát toàn màn hình và tính tổng thời gian rời trang (OUT → IN).',
    icon: Eye,
  },
  {
    key: 'track_network',
    title: 'Giám sát mất kết nối & khôi phục mạng',
    description: 'Lưu mốc thời gian mất mạng (OFFLINE) và tự động đồng bộ sự kiện khôi phục mạng (ONLINE).',
    icon: WifiOff,
  },
];

interface ProctoringConfigEditorProps {
  value: ProctoringConfig;
  onChange: (next: ProctoringConfig) => void;
}

export const ProctoringConfigEditor: React.FC<ProctoringConfigEditorProps> = ({
  value,
  onChange,
}) => {
  const cfg = normalizeProctoringConfig(value);
  const enabledCount = countEnabledProctoringRules(cfg);

  const toggle = (key: keyof ProctoringConfig) => {
    onChange({ ...cfg, [key]: !cfg[key] });
  };

  const setAll = (state: boolean) => {
    onChange({
      disable_copy: state,
      internal_paste_only: state,
      detect_multi_device: state,
      save_submission_history: state,
      track_tab_focus: state,
      track_network: state,
    });
  };

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/55 p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--border)]">
        <div className="flex items-center gap-2">
          <span
            className="flex h-7 w-7 items-center justify-center rounded-lg shrink-0"
            style={{
              backgroundColor: enabledCount > 0 ? 'var(--accent-soft)' : 'var(--bg-surface)',
              color: enabledCount > 0 ? 'var(--accent)' : 'var(--text-muted)',
              border: '1px solid var(--border)',
            }}
          >
            <ShieldAlert className="h-4 w-4" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                Cấu hình Giám sát &amp; Chống gian lận (Proctoring)
              </h3>
              <span
                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  enabledCount > 0
                    ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-500/30'
                    : 'bg-stone-200/70 dark:bg-zinc-800 text-stone-600 dark:text-zinc-400'
                }`}
              >
                {enabledCount}/6 BẬT
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Bật từng quy tắc cho kỳ thi chính thức hoặc tắt khi tổ chức thi thử / luyện tập.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAll(true)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
          >
            Bật tất cả
          </button>
          <button
            type="button"
            onClick={() => setAll(false)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            Tắt tất cả
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {PROCTORING_RULES.map((rule) => {
          const Icon = rule.icon;
          const active = cfg[rule.key];
          return (
            <div
              key={rule.key}
              onClick={() => toggle(rule.key)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggle(rule.key);
                }
              }}
              className={`flex items-start justify-between gap-3 rounded-xl border p-3 text-left cursor-pointer transition-all duration-150 select-none ${
                active
                  ? 'border-orange-500/50 bg-[var(--bg-surface)] shadow-sm'
                  : 'border-[var(--border)] bg-[var(--bg-surface)]/65 hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <span
                  className={`mt-0.5 flex h-7 w-7 items-center justify-center rounded-lg shrink-0 transition-colors ${
                    active
                      ? 'bg-orange-500/15 text-orange-600 dark:text-orange-400'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--text-primary)] leading-snug">
                    {rule.title}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)] leading-relaxed">
                    {rule.description}
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={active}
                aria-label={rule.title}
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(rule.key);
                }}
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-200 focus:outline-none ${
                  active
                    ? 'border-orange-600 bg-orange-600'
                    : 'border-stone-300 dark:border-zinc-700 bg-stone-200 dark:bg-zinc-800'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform duration-200 ${
                    active ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
