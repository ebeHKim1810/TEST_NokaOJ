import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardPaste, FileCode2, FileText, Loader2, Sparkles, UploadCloud } from 'lucide-react';
import { api } from '../services/api';
import { useApp } from '../stores/AppContext';
import { AutoImportProblemResult } from '../types';
import { shrinkImageForImport } from '../utils/shrinkImage';
import { parseProblemText } from '../utils/parseProblemText';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_EXTS = ['.docx', '.pdf', '.png', '.jpg', '.jpeg', '.webp'];
// Sent to the AI as plain text; the browser's own parser is the fallback
const TEXT_EXTS = ['.md', '.markdown', '.tex', '.txt'];
const MAX_TEXT_CHARS = 500_000;
// Keep in step with MAX_TEXT_CHARS in backend/app/services/problem_auto_import.py
const MAX_AI_TEXT_CHARS = 60_000;
const AI_TEXT_TIMEOUT_MS = 28_000;
// How quickly the estimated progress bar fills, by kind of source
const TEXT_PACE_MS = 4_000;
const FILE_PACE_MS = 9_000;
const ALLOWED_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

/** Sample data the AI returned that does not appear in the pasted text (ignoring spacing and markup). */
function hasAlteredSamples(source: string, res: AutoImportProblemResult): boolean {
  const squash = (s: string) => s.normalize('NFC').replace(/<br\s*\/?>/gi, '').replace(/[\s|\\`]/g, '');
  const haystack = squash(source);
  return (res.samples || []).some((s) => !haystack.includes(squash(s.input)) || !haystack.includes(squash(s.output)));
}

interface Props {
  onImported: (result: AutoImportProblemResult) => void;
  disabled?: boolean;
}

export const ProblemAutoImportBox: React.FC<Props> = ({ onImported, disabled = false }) => {
  const { toast } = useApp();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dropzoneRef = useRef<HTMLDivElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [activeFileName, setActiveFileName] = useState('');
  const [paceMs, setPaceMs] = useState(FILE_PACE_MS);
  const [progress, setProgress] = useState(0);
  const mountedRef = useRef(true);
  const [dragging, setDragging] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // The AI reports no real progress, so the bar is an estimate that slows down and waits at 95%
  useEffect(() => {
    if (!importing) return;
    const started = Date.now();
    setProgress(0);
    const timer = window.setInterval(() => {
      setProgress(Math.round(95 * (1 - Math.exp(-(Date.now() - started) / paceMs))));
    }, 150);
    return () => window.clearInterval(timer);
  }, [importing, paceMs]);

  const importText = useCallback(
    async (text: string) => {
      if (importing || disabled) return;
      if (!text.trim()) {
        toast('Chưa có nội dung LaTeX / Markdown để xử lý.', 'error');
        return;
      }
      if (text.length > MAX_TEXT_CHARS) {
        toast('Nội dung quá dài (tối đa 500.000 ký tự).', 'error');
        return;
      }
      let aiResult: AutoImportProblemResult | null = null;
      if (text.length <= MAX_AI_TEXT_CHARS) {
        setPaceMs(TEXT_PACE_MS);
        setActiveFileName('');
        setImporting(true);
        const abort = new AbortController();
        const timer = window.setTimeout(() => abort.abort(), AI_TEXT_TIMEOUT_MS);
        try {
          const file = new File([text], 'de-bai.md', { type: 'text/markdown' });
          const res = await api.autoImportProblem(file, abort.signal);
          if (res.description?.trim() || res.input_description?.trim() || res.samples?.length) aiResult = res;
        } catch {
          // Quota, network or timeout: the browser's parser below still fills the form
        } finally {
          window.clearTimeout(timer);
          if (mountedRef.current) setImporting(false);
        }
        if (!mountedRef.current) return;
      }
      if (aiResult) {
        onImported(aiResult);
        if (hasAlteredSamples(text, aiResult)) {
          toast('Đã điền đề bài, nhưng có ví dụ không khớp nguyên văn với nội dung đã dán. Vui lòng kiểm tra kỹ phần ví dụ.', 'warning');
        } else {
          toast('AI đã tách xong đề bài. Vui lòng kiểm tra lại trước khi lưu.', 'success');
        }
        return;
      }
      try {
        const res = parseProblemText(text);
        onImported(res);
        const split = Boolean(
          res.input_description || res.output_description || res.constraints || res.samples?.length
        );
        toast(
          split
            ? 'Không dùng được AI lần này nên đề được tách bằng bộ xử lý dự phòng. Vui lòng kiểm tra kỹ trước khi lưu.'
            : 'Không thấy các mục Input / Output / Ví dụ nên toàn bộ nội dung được đưa vào phần mô tả.',
          'warning'
        );
      } catch {
        toast('Không thể xử lý nội dung đã dán. Vui lòng kiểm tra lại.', 'error');
      }
    },
    [disabled, importing, onImported, toast]
  );

  const isValidFile = (file: File): string | null => {
    const lowerName = (file.name || '').toLowerCase();
    if (lowerName.endsWith('.doc')) {
      return 'Hệ thống hỗ trợ file Word .docx (không hỗ trợ .doc cũ). Vui lòng lưu lại dưới dạng .docx hoặc .pdf.';
    }
    const extOk = ALLOWED_EXTS.some((ext) => lowerName.endsWith(ext));
    const mimeOk = ALLOWED_MIMES.has((file.type || '').toLowerCase());
    if (!extOk && !mimeOk) {
      return 'Định dạng không hỗ trợ. Vui lòng chọn .docx, .pdf, ảnh (.png, .jpg, .jpeg, .webp) hoặc .md, .tex, .txt.';
    }
    if (file.size === 0) {
      return 'File tải lên bị trống.';
    }
    if (file.size > MAX_FILE_BYTES) {
      return 'File vượt quá dung lượng tối đa 10MB. Vui lòng nén hoặc chọn file nhỏ hơn.';
    }
    return null;
  };

  const processFile = useCallback(
    async (file: File) => {
      if (importing || disabled) return;
      const lowerName = (file.name || '').toLowerCase();
      if (TEXT_EXTS.some((ext) => lowerName.endsWith(ext)) && file.size <= MAX_FILE_BYTES) {
        try {
          await importText(await file.text());
        } catch {
          toast('Không thể đọc file này. Vui lòng thử lại.', 'error');
        }
        return;
      }
      const errMsg = isValidFile(file);
      if (errMsg) {
        toast(errMsg, 'error');
        return;
      }

      setPaceMs(FILE_PACE_MS);
      setImporting(true);
      setActiveFileName(file.name || 'Ảnh từ Clipboard');
      try {
        const res = await api.autoImportProblem(await shrinkImageForImport(file));
        if (!mountedRef.current) return;
        onImported(res);
        toast(
          'Đã trích xuất xong đề bài! Vui lòng kiểm tra lại công thức và ví dụ mẫu trước khi lưu.',
          'success'
        );
      } catch (err: any) {
        if (mountedRef.current) toast(err.message || 'Không thể bóc tách đề bài. Vui lòng thử lại.', 'error');
      } finally {
        setImporting(false);
        setActiveFileName('');
      }
    },
    [disabled, importText, importing, onImported, toast]
  );

  // Page-level Ctrl+V / Cmd+V listener for pasting problem screenshots directly
  useEffect(() => {
    const handleWindowPaste = (e: ClipboardEvent) => {
      if (importing || disabled) return;
      const items = e.clipboardData?.items;
      if (!items) return;

      // The LaTeX/Markdown box handles its own text; Word also puts a picture on the clipboard
      const plain = e.clipboardData?.getData('text/plain') || '';
      if (plain.trim() && e.target === textAreaRef.current) return;

      let imageFile: File | null = null;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          imageFile = item.getAsFile();
          if (imageFile) break;
        }
      }
      if (!imageFile) {
        // Text pasted on the import frame itself (not in a field) is processed right away
        if (plain.trim() && document.activeElement === dropzoneRef.current) {
          e.preventDefault();
          setPastedText(plain);
          setTextOpen(true);
          importText(plain);
        }
        return;
      }

      // Do not hijack paste when teacher is explicitly editing inside a textarea/input
      // (so Ctrl+V inside Statement/Explanation still inserts inline R2 diagrams),
      // unless focus is on this Auto-Import dropzone itself.
      const activeEl = document.activeElement as HTMLElement | null;
      const focusedInsideBox = Boolean(
        dropzoneRef.current && activeEl && dropzoneRef.current.contains(activeEl)
      );
      const focusedInFormField =
        !focusedInsideBox &&
        Boolean(
          activeEl &&
            (activeEl.tagName === 'TEXTAREA' ||
              activeEl.tagName === 'INPUT' ||
              activeEl.isContentEditable)
        );
      if (focusedInFormField) return;

      e.preventDefault();
      processFile(imageFile);
    };

    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [disabled, importText, importing, processFile]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    if (importing || disabled) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  return (
    <div
      ref={dropzoneRef}
      tabIndex={0}
      onDragOver={(e) => {
        e.preventDefault();
        if (!importing && !disabled && !dragging) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDragging(false);
      }}
      onDrop={handleDrop}
      className={`rounded-lg border-2 border-dashed p-4 transition-colors outline-none focus:ring-2 focus:ring-[#2A5C99]/30 dark:focus:ring-[#89B4E8]/30 ${
        dragging
          ? 'border-[#2A5C99] bg-[#2A5C99]/[0.07] dark:border-[#89B4E8] dark:bg-[#89B4E8]/15'
          : 'border-[#2A5C99]/30 dark:border-[#89B4E8]/30 bg-gradient-to-r from-[#2A5C99]/[0.03] to-transparent dark:from-[#89B4E8]/[0.06] dark:to-transparent'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#2A5C99]/10 dark:bg-[#89B4E8]/15 text-[#2A5C99] dark:text-[#89B4E8]">
            {importing ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Sparkles className="h-5 w-5" />
            )}
          </div>
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Nhập đề bài tự động (AI Auto-Import)
              </h2>
              <span className="rounded bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500">
                .docx · .pdf · .png · .jpg · .webp · .md · .tex · .txt (≤ 10MB)
              </span>
            </div>
            {importing ? (
              <p className="text-xs font-medium text-[#2A5C99] dark:text-[#89B4E8]">
                AI đang đọc đề và tách các mục{activeFileName ? ` (${activeFileName})` : ''}...
              </p>
            ) : (
              <p className="text-xs text-zinc-500 leading-relaxed">
                Chọn file, kéo thả vào khung này, hoặc bấm{' '}
                <kbd className="rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1 py-0.5 font-mono text-[10px] text-zinc-700 dark:text-zinc-300">
                  Ctrl + V
                </kbd>{' '}
                để dán ảnh chụp đề bài. Đề có sẵn dạng LaTeX / Markdown thì bấm “Dán LaTeX / Markdown”, AI sẽ tách các mục trong khoảng 10 giây.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={importing || disabled}
            onClick={() => fileInputRef.current?.click()}
            className="noka-btn-primary text-xs disabled:opacity-50"
          >
            {importing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang bóc tách...
              </>
            ) : (
              <>
                <UploadCloud className="h-3.5 w-3.5" /> Chọn file đề bài
              </>
            )}
          </button>
          <button
            type="button"
            disabled={importing || disabled}
            aria-expanded={textOpen}
            onClick={() => {
              setTextOpen((v) => !v);
              if (!textOpen) requestAnimationFrame(() => textAreaRef.current?.focus());
            }}
            className="noka-btn-secondary text-xs disabled:opacity-50"
          >
            <FileCode2 className="h-3.5 w-3.5" /> Dán LaTeX / Markdown
          </button>
          <span
            title="Click vào vùng khung hoặc ngoài ô văn bản rồi nhấn Ctrl+V để dán ảnh chụp màn hình đề bài"
            className="hidden md:inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-700 bg-white/80 dark:bg-zinc-900/70 px-2 py-1.5 text-[11px] text-zinc-500"
          >
            <ClipboardPaste className="h-3.5 w-3.5 text-[#2A5C99] dark:text-[#89B4E8]" />
            Dán ảnh Ctrl+V
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.tex,.txt,.docx,.pdf,.png,.jpg,.jpeg,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) processFile(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {importing && (
        <div className="mt-3 flex items-center gap-3">
          <div
            role="progressbar"
            aria-label="Tiến trình tách đề bài (ước tính)"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
          >
            <div
              className="h-full rounded-full bg-[#2A5C99] dark:bg-[#89B4E8] transition-[width] duration-200"
              style={{ width: `${progress}%` }}
            />
          </div>
          <span className="w-9 text-right font-mono text-xs text-[#2A5C99] dark:text-[#89B4E8]">{progress}%</span>
        </div>
      )}

      {textOpen && (
        <div className="mt-3 space-y-2">
          <textarea
            ref={textAreaRef}
            rows={8}
            value={pastedText}
            disabled={importing || disabled}
            onChange={(e) => setPastedText(e.target.value)}
            onPaste={(e) => {
              const plain = e.clipboardData.getData('text/plain');
              if (!plain.trim()) return;
              // Pasting over an empty (or fully selected) box fills the form immediately
              const el = e.currentTarget;
              const replacesAll = !el.value.trim() || (el.selectionStart === 0 && el.selectionEnd === el.value.length);
              if (!replacesAll) return;
              e.preventDefault();
              setPastedText(plain);
              importText(plain);
            }}
            aria-label="Nội dung đề bài LaTeX hoặc Markdown"
            placeholder={'Dán đề bài LaTeX / Markdown vào đây, AI sẽ tự tách và điền form bên dưới.\n\n# Tên bài\nMô tả với $N \\le 10^5$...\n## Input\n## Output\n## Ràng buộc\n## Ví dụ'}
            className="noka-input font-mono text-xs leading-relaxed"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-500">
              AI tự tách mô tả, Input, Output, ràng buộc, từng ví dụ và giải thích. Nếu sửa nội dung, bấm Xử lý lại.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={importing || !pastedText}
                onClick={() => {
                  setPastedText('');
                  textAreaRef.current?.focus();
                }}
                className="noka-btn-secondary text-xs disabled:opacity-50"
              >
                Xóa
              </button>
              <button
                type="button"
                disabled={importing || disabled || !pastedText.trim()}
                onClick={() => importText(pastedText)}
                className="noka-btn-primary text-xs disabled:opacity-50"
              >
                Xử lý lại
              </button>
            </div>
          </div>
        </div>
      )}

      {dragging && (
        <div className="mt-3 flex items-center justify-center gap-2 rounded border border-[#2A5C99]/30 dark:border-[#89B4E8]/30 bg-white/70 dark:bg-zinc-900/60 py-2 text-xs font-medium text-[#2A5C99] dark:text-[#89B4E8]">
          <FileText className="h-4 w-4" /> Thả file đề bài (.docx, .pdf, ảnh, .md, .tex, .txt) vào đây để tự động điền form
        </div>
      )}
    </div>
  );
};
