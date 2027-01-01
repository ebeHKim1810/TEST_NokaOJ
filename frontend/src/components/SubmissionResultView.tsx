import React from 'react';
import { VerdictBadge } from './StatusBadge';

/** Compiler output, per-testcase results and source code of one submission. */
export const SubmissionResultView: React.FC<{ sub: any }> = ({ sub }) => (
  <>
    {sub.compile_output && (
      <div className="noka-section p-4 border-rose-200/80 dark:border-rose-900/60">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-300 mb-2">
          Thông báo biên dịch (Compiler Output)
        </h2>
        <pre className="rounded-lg bg-rose-50/70 dark:bg-rose-950/30 p-3 text-xs font-mono overflow-x-auto whitespace-pre-wrap text-rose-800 dark:text-rose-200">
          {sub.compile_output}
        </pre>
      </div>
    )}

    {sub.results && sub.results.length > 0 && (
      <div className="noka-section overflow-x-auto">
        <table className="noka-table text-xs">
          <thead>
            <tr>
              <th>Testcase</th>
              <th>Kết quả</th>
              <th className="text-right">Thời gian</th>
              <th className="text-right">Bộ nhớ</th>
              <th>Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            {sub.results.map((r: any, idx: number) => (
              <tr key={r.id || idx}>
                <td className="font-mono">{r.testcase_name || `Test #${idx + 1}`}</td>
                <td>
                  <VerdictBadge verdict={r.verdict} />
                </td>
                <td className="text-right font-mono">{r.execution_time_ms} ms</td>
                <td className="text-right font-mono">{r.memory_kb} KB</td>
                <td className="text-zinc-500">{r.checker_message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}

    <div className="noka-dark-panel overflow-hidden">
      <div className="border-b border-zinc-800 bg-zinc-900/90 px-4 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-widest text-zinc-400">
        SOURCE CODE // {sub.language}
      </div>
      {sub.code_deleted ? (
        <p className="p-4 text-xs text-zinc-400 bg-[#09090B]">
          Code của bài nộp này đã bị xóa. Điểm và kết quả chấm vẫn được giữ nguyên.
        </p>
      ) : (
        <pre className="p-4 text-xs font-mono overflow-x-auto bg-[#09090B] text-stone-100 leading-relaxed">
          <code>{sub.source_code}</code>
        </pre>
      )}
    </div>
  </>
);
