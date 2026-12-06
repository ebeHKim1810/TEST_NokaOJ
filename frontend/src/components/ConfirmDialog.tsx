import React from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel = 'Xác nhận',
  danger = false,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 backdrop-blur-[2px] p-4">
      <div className="animate-scale-in w-full max-w-md rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-2xl">
        <h3 className="font-display text-base font-bold text-zinc-950 dark:text-stone-100">{title}</h3>
        <p className="mt-2 text-sm text-stone-600 dark:text-zinc-400 leading-relaxed">{description}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} className="noka-btn-secondary">
            Hủy
          </button>
          <button
            onClick={onConfirm}
            className={danger ? 'noka-btn-danger' : 'noka-btn-primary'}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
