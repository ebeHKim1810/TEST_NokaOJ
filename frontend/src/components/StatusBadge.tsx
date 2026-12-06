import React from 'react';
import { Difficulty, Visibility } from '../types';

const VERDICT_CONFIG: Record<string, { badge: string; dot: string; pulse?: boolean }> = {
  AC: {
    badge:
      'bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/35',
    dot: 'bg-emerald-500 dark:bg-emerald-400',
  },
  WA: {
    badge:
      'bg-rose-500/10 text-rose-700 border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/35',
    dot: 'bg-rose-500 dark:bg-rose-400',
  },
  TLE: {
    badge:
      'bg-amber-500/10 text-amber-800 border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35',
    dot: 'bg-amber-500 dark:bg-amber-400',
  },
  MLE: {
    badge:
      'bg-amber-500/10 text-amber-800 border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35',
    dot: 'bg-amber-500 dark:bg-amber-400',
  },
  RE: {
    badge:
      'bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-800/90 dark:text-zinc-300 dark:border-zinc-700',
    dot: 'bg-zinc-500 dark:bg-zinc-400',
  },
  RTE: {
    badge:
      'bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-800/90 dark:text-zinc-300 dark:border-zinc-700',
    dot: 'bg-zinc-500 dark:bg-zinc-400',
  },
  CE: {
    badge:
      'bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-800/90 dark:text-zinc-300 dark:border-zinc-700',
    dot: 'bg-zinc-500 dark:bg-zinc-400',
  },
  OLE: {
    badge:
      'bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-800/90 dark:text-zinc-300 dark:border-zinc-700',
    dot: 'bg-zinc-500 dark:bg-zinc-400',
  },
  SE: {
    badge:
      'bg-rose-500/10 text-rose-700 border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/35',
    dot: 'bg-rose-500 dark:bg-rose-400',
  },
  PENDING: {
    badge:
      'bg-orange-500/10 text-orange-700 border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/35',
    dot: 'bg-orange-500 dark:bg-orange-400',
    pulse: true,
  },
  JUDGING: {
    badge:
      'bg-orange-500/10 text-orange-700 border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/35',
    dot: 'bg-orange-500 dark:bg-orange-400',
    pulse: true,
  },
};

export const VerdictBadge: React.FC<{ verdict: string }> = ({ verdict }) => {
  const key = (verdict || 'PENDING').toUpperCase();
  const cfg = VERDICT_CONFIG[key] || VERDICT_CONFIG.PENDING;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider leading-tight ${cfg.badge}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full shrink-0 ${cfg.dot} ${cfg.pulse ? 'animate-pulse' : ''}`}
      />
      <span>{key}</span>
    </span>
  );
};

const DIFF_CONFIG: Record<Difficulty, { badge: string; dot: string; label: string }> = {
  easy: {
    badge:
      'bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    dot: 'bg-emerald-500',
    label: 'EASY',
  },
  medium: {
    badge:
      'bg-amber-500/10 text-amber-800 border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    dot: 'bg-amber-500',
    label: 'MED',
  },
  hard: {
    badge:
      'bg-rose-500/10 text-rose-700 border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
    dot: 'bg-rose-500',
    label: 'HARD',
  },
};

export const DifficultyBadge: React.FC<{ difficulty: Difficulty }> = ({ difficulty }) => {
  const cfg = DIFF_CONFIG[difficulty] || DIFF_CONFIG.medium;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider leading-tight ${cfg.badge}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${cfg.dot}`} />
      <span>{cfg.label}</span>
    </span>
  );
};

const VISIBILITY_META: Record<Visibility, { label: string; style: string }> = {
  public: {
    label: 'PUBLIC',
    style:
      'bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  },
  private: {
    label: 'PRIVATE',
    style:
      'bg-orange-500/10 text-orange-700 border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/35',
  },
  hidden: {
    label: 'HIDDEN',
    style:
      'bg-stone-100 text-stone-600 border-stone-300 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700',
  },
  classroom: {
    label: 'CLASS',
    style:
      'bg-zinc-900/5 text-zinc-800 border-zinc-300 dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700',
  },
};

export const VisibilityBadge: React.FC<{
  visibility: Visibility;
  allowedCount?: number;
}> = ({ visibility, allowedCount }) => {
  const meta = VISIBILITY_META[visibility] || VISIBILITY_META.public;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider leading-tight ${meta.style}`}
    >
      <span>{meta.label}</span>
      {visibility === 'private' && typeof allowedCount === 'number' && (
        <span className="opacity-80">({allowedCount})</span>
      )}
    </span>
  );
};
