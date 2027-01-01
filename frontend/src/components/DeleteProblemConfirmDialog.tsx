import React from 'react';
import { TypedConfirmDialog } from './TypedConfirmDialog';

interface DeleteProblemConfirmDialogProps {
  open: boolean;
  problemCode: string;
  problemTitle?: string;
  deleting?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const DeleteProblemConfirmDialog: React.FC<DeleteProblemConfirmDialogProps> = ({
  problemCode,
  problemTitle,
  ...rest
}) => {
  const code = (problemCode || '').trim() || 'PROBLEM';
  return (
    <TypedConfirmDialog
      {...rest}
      title={`Xóa vĩnh viễn bài tập ${code}`}
      subtitle={problemTitle}
      expectedText={`XOA ${code}`}
      warning={
        <>
          Hành động này sẽ xóa vĩnh viễn đề bài, toàn bộ test case và lịch sử nộp bài của học sinh khỏi cơ sở dữ liệu (Neon PostgreSQL & Cloudflare R2) và <strong>không thể khôi phục</strong>.
        </>
      }
    />
  );
};
