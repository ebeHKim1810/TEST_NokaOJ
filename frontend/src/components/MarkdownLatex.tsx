import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import rehypeKatex from 'rehype-katex';

interface Props {
  content: string;
}

export const MarkdownLatex: React.FC<Props> = ({ content }) => {
  return (
    <div
      className="prose prose-stone dark:prose-invert max-w-none text-[15px] leading-7 prose-headings:font-display prose-headings:font-bold prose-headings:tracking-tight prose-p:my-2.5 prose-code:rounded-md prose-code:border prose-code:border-[var(--border)] prose-code:bg-[var(--bg-subtle)] prose-code:px-1.5 prose-code:py-0.5 prose-code:text-[13px] prose-code:font-mono prose-code:text-[var(--text-primary)] prose-code:before:content-none prose-code:after:content-none prose-pre:rounded-xl prose-pre:bg-zinc-950 prose-pre:text-stone-100 prose-pre:border prose-pre:border-zinc-800 prose-pre:p-3.5 prose-ul:my-2 prose-li:my-1"
      style={{
        color: 'var(--text-primary)',
        ['--tw-prose-body' as any]: 'var(--text-primary)',
        ['--tw-prose-headings' as any]: 'var(--text-primary)',
        ['--tw-prose-bold' as any]: 'var(--text-primary)',
        ['--tw-prose-links' as any]: 'var(--accent)',
        ['--tw-prose-bullets' as any]: 'var(--text-muted)',
        ['--tw-prose-counters' as any]: 'var(--text-muted)',
      }}
    >
      <ReactMarkdown
        // remarkBreaks: a single Enter in the editor is a line break in the statement
        remarkPlugins={[remarkMath, remarkGfm, remarkBreaks]}
        rehypePlugins={[rehypeKatex]}
        components={{
          img: ({ src, alt }) => (
            <img
              src={src}
              alt={alt || ''}
              loading="lazy"
              className="my-3.5 max-w-full h-auto rounded-xl border border-[var(--border)]"
            />
          ),
        }}
      >
        {content || ''}
      </ReactMarkdown>
    </div>
  );
};
