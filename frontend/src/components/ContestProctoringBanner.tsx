import React from 'react';
import { AlertTriangle, Maximize2, ShieldCheck, WifiOff } from 'lucide-react';
import { ContestProctoringState } from '../hooks/useContestProctoring';

interface ContestProctoringBannerProps {
  proctoring: ContestProctoringState;
}

export const ContestProctoringBanner: React.FC<ContestProctoringBannerProps> = ({
  proctoring,
}) => {
  if (!proctoring.active) return null;

  const { config, isFullscreen, exitedFullscreenWarning, multiDeviceDetected, isOffline } =
    proctoring;

  const tags: string[] = [];
  if (config.disable_copy) tags.push('Chặn copy đề');
  if (config.internal_paste_only) tags.push('Chỉ dán nội bộ');
  if (config.detect_multi_device) tags.push('Kiểm soát đa thiết bị');
  if (config.track_tab_focus) tags.push('Giám sát Tab/Focus');
  if (config.track_network) tags.push('Giám sát mạng');
  if (config.save_submission_history) tags.push('Lưu lịch sử nộp bài');

  return (
    <div className="space-y-2">
      <div className="rounded-xl border border-orange-500/35 bg-orange-500/5 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300 shrink-0">
            <ShieldCheck className="h-3.5 w-3.5" />
            CHẾ ĐỘ GIÁM SÁT THI
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {tags.map((label) => (
              <span
                key={label}
                className="rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
              >
                {label}
              </span>
            ))}
          </div>
        </div>

        {config.track_tab_focus && !isFullscreen && (
          <button
            type="button"
            onClick={() => void proctoring.enterFullscreen()}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors shrink-0 ${
              exitedFullscreenWarning
                ? 'bg-amber-600 text-white hover:bg-amber-500'
                : 'border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-orange-500'
            }`}
          >
            <Maximize2 className="h-3.5 w-3.5" />
            {exitedFullscreenWarning ? 'Quay lại Toàn màn hình' : 'Bật Toàn màn hình'}
          </button>
        )}
      </div>

      {multiDeviceDetected && (
        <div className="rounded-xl border border-rose-400/50 bg-rose-50 dark:bg-rose-950/35 px-3.5 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <span>
            Cảnh báo: Hệ thống phát hiện tài khoản của bạn đang mở phiên thi trên nhiều tab hoặc nhiều thiết bị cùng lúc và đã ghi nhận vào nhật ký giám sát.
          </span>
        </div>
      )}

      {isOffline && (
        <div className="rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-950/35 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <WifiOff className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            Mất kết nối mạng — mốc thời gian đã được lưu cục bộ và sẽ tự động đồng bộ ngay khi có mạng trở lại.
          </span>
        </div>
      )}
    </div>
  );
};
