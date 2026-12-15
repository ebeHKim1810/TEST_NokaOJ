import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { ProctoringConfig, ProctoringEventInput, ProctoringEventType } from '../types';
import {
  countEnabledProctoringRules,
  normalizeProctoringConfig,
} from '../components/ProctoringConfigEditor';

declare global {
  interface Window {
    __INTERNAL_CLIPBOARD__?: string;
  }
}

const BATCH_FLUSH_INTERVAL_MS = 12_000;
const HEARTBEAT_MIN_GAP_MS = 14_000;
const BATCH_FLUSH_THRESHOLD = 5;
const MAX_STORED_EVENTS = 100;

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function setInternalClipboard(text: string): void {
  if (typeof window === 'undefined') return;
  window.__INTERNAL_CLIPBOARD__ = normalizeLineEndings(text);
}

export function matchesInternalClipboard(text: string): boolean {
  if (typeof window === 'undefined') return false;
  const stored = window.__INTERNAL_CLIPBOARD__;
  if (typeof stored !== 'string' || stored.length === 0) return false;
  return normalizeLineEndings(text) === stored;
}

function formatClockHms(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function getOrCreateTabSessionId(contestId: number): string {
  const key = `hkkd_proctor_sid_${contestId}`;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing && existing.length >= 8) return existing;
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(key, rand);
    return rand;
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}

function computeDeviceFingerprint(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const raw = [
      navigator.userAgent || '',
      `${window.screen?.width || 0}x${window.screen?.height || 0}`,
      navigator.platform || '',
      navigator.language || '',
      tz,
    ].join('|');
    // Compact FNV-1a 32-bit hash (fast, synchronous, zero external dependencies)
    let h = 0x811c9dc5;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return `fp${(h >>> 0).toString(16).padStart(8, '0')}`;
  } catch {
    return 'fp00000000';
  }
}

function readQueueFromStorage(key: string): ProctoringEventInput[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(-MAX_STORED_EVENTS);
  } catch {
    return [];
  }
}

function saveQueueToStorage(key: string, items: ProctoringEventInput[]): void {
  try {
    if (items.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(items.slice(-MAX_STORED_EVENTS)));
    }
  } catch {
    // Ignore quota errors cleanly
  }
}

export interface UseContestProctoringOptions {
  contestId?: number;
  contestStatus?: string;
  config?: Partial<ProctoringConfig> | null;
  userId?: number;
  isStaff: boolean;
  onWarn?: (message: string) => void;
}

export interface ContestProctoringState {
  active: boolean;
  config: ProctoringConfig;
  isFullscreen: boolean;
  exitedFullscreenWarning: boolean;
  multiDeviceDetected: boolean;
  isOffline: boolean;
  enterFullscreen: () => Promise<void>;
  recordExternalPasteBlocked: (charCount?: number) => void;
  flushNow: (opts?: { keepalive?: boolean; forceHeartbeat?: boolean }) => Promise<void>;
}

export function useContestProctoring({
  contestId,
  contestStatus,
  config: rawConfig,
  userId,
  isStaff,
  onWarn,
}: UseContestProctoringOptions): ContestProctoringState {
  const cfg = normalizeProctoringConfig(rawConfig);
  const enabledCount = countEnabledProctoringRules(cfg);
  const active = Boolean(
    !isStaff &&
      userId &&
      contestId &&
      (contestStatus || '').toUpperCase() === 'RUNNING' &&
      enabledCount > 0
  );

  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [exitedFullscreenWarning, setExitedFullscreenWarning] = useState(false);
  const [multiDeviceDetected, setMultiDeviceDetected] = useState(false);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  const queueRef = useRef<ProctoringEventInput[]>([]);
  const flushingRef = useRef(false);
  const lastSentAtRef = useRef<number>(0);
  const leaveStateRef = useRef<{
    startMs: number;
    outClock: string;
    reason: 'TAB_SWITCH' | 'WINDOW_BLUR';
  } | null>(null);
  const blurTimerRef = useRef<number | null>(null);
  const wasFullscreenRef = useRef<boolean>(
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const onWarnRef = useRef(onWarn);
  onWarnRef.current = onWarn;

  const queueStorageKey =
    contestId && userId ? `hkkd_proctor_queue_${contestId}_${userId}` : '';
  const offlineStorageKey =
    contestId && userId ? `hkkd_proctor_offline_${contestId}_${userId}` : '';

  const flushNow = useCallback(
    async (opts?: { keepalive?: boolean; forceHeartbeat?: boolean }) => {
      if (!active || !contestId || !userId) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (flushingRef.current && !opts?.keepalive) return;

      const pending = queueRef.current.splice(0, 50);
      if (pending.length === 0 && !opts?.forceHeartbeat) {
        return;
      }

      if (queueStorageKey) {
        saveQueueToStorage(queueStorageKey, queueRef.current);
      }

      const sessionId = getOrCreateTabSessionId(contestId);
      const fingerprint = computeDeviceFingerprint();

      flushingRef.current = true;
      try {
        const res = await api.sendProctoringEvents(
          contestId,
          {
            session_id: sessionId,
            device_fingerprint: fingerprint,
            events: pending,
          },
          { keepalive: opts?.keepalive }
        );
        lastSentAtRef.current = Date.now();
        if (res?.multi_device_detected) {
          setMultiDeviceDetected(true);
        }
      } catch {
        // Put unsent events back at the front so nothing is lost on transient network errors
        if (pending.length > 0) {
          queueRef.current = [...pending, ...queueRef.current].slice(-MAX_STORED_EVENTS);
          if (queueStorageKey) {
            saveQueueToStorage(queueStorageKey, queueRef.current);
          }
        }
      } finally {
        flushingRef.current = false;
      }
    },
    [active, contestId, userId, queueStorageKey]
  );

  const enqueueEvent = useCallback(
    (
      eventType: ProctoringEventType,
      details = '',
      durationSeconds = 0,
      createdAtIso?: string
    ) => {
      if (!active) return;
      const item: ProctoringEventInput = {
        event_type: eventType,
        duration_seconds: Math.max(0, Math.round(durationSeconds)),
        details: details.slice(0, 500),
        created_at: createdAtIso || new Date().toISOString(),
      };
      queueRef.current.push(item);
      if (queueRef.current.length > MAX_STORED_EVENTS) {
        queueRef.current = queueRef.current.slice(-MAX_STORED_EVENTS);
      }
      if (queueStorageKey) {
        saveQueueToStorage(queueStorageKey, queueRef.current);
      }
      if (queueRef.current.length >= BATCH_FLUSH_THRESHOLD) {
        void flushNow();
      }
    },
    [active, queueStorageKey, flushNow]
  );

  const recordExternalPasteBlocked = useCallback(
    (charCount = 0) => {
      if (!active || !cfg.internal_paste_only) return;
      const detail =
        charCount > 0
          ? `Chặn dán nội dung từ bên ngoài (${charCount} ký tự)`
          : 'Chặn dán nội dung từ bên ngoài trang thi';
      enqueueEvent('EXTERNAL_PASTE_BLOCKED', detail, 0);
      onWarnRef.current?.(
        'Kỳ thi chỉ cho phép dán nội dung sao chép từ bên trong trang thi.'
      );
    },
    [active, cfg.internal_paste_only, enqueueEvent]
  );

  const enterFullscreen = useCallback(async () => {
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
        setExitedFullscreenWarning(false);
        wasFullscreenRef.current = true;
      }
    } catch {
      onWarnRef.current?.('Trình duyệt không cho phép tự bật toàn màn hình. Bạn hãy nhấn F11.');
    }
  }, []);

  // Hydrate persisted queue + run periodic 12s batch flush / multi-device heartbeat
  useEffect(() => {
    if (!active || !contestId || !userId) return;

    if (queueStorageKey) {
      const restored = readQueueFromStorage(queueStorageKey);
      if (restored.length > 0) {
        queueRef.current = [...restored, ...queueRef.current].slice(-MAX_STORED_EVENTS);
      }
    }

    // Immediate initial handshake if detect_multi_device is enabled or restored events exist
    if (cfg.detect_multi_device || queueRef.current.length > 0) {
      void flushNow({ forceHeartbeat: cfg.detect_multi_device });
    }

    const timer = window.setInterval(() => {
      if (queueRef.current.length > 0) {
        void flushNow();
      } else if (
        cfg.detect_multi_device &&
        !document.hidden &&
        Date.now() - lastSentAtRef.current >= HEARTBEAT_MIN_GAP_MS
      ) {
        void flushNow({ forceHeartbeat: true });
      }
    }, BATCH_FLUSH_INTERVAL_MS);

    const handlePageHide = () => {
      if (queueRef.current.length > 0) {
        void flushNow({ keepalive: true });
      }
    };

    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      if (queueRef.current.length > 0) {
        void flushNow({ keepalive: true });
      }
    };
  }, [active, contestId, userId, queueStorageKey, cfg.detect_multi_device, flushNow]);

  // Track Tab Switch, Window Blur, Fullscreen Exit, and Leave Duration (OUT -> IN)
  useEffect(() => {
    if (!active || !cfg.track_tab_focus) return;

    const recordReturnIfAway = () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      const away = leaveStateRef.current;
      if (!away) return;
      leaveStateRef.current = null;
      const now = new Date();
      const durationSec = Math.max(0, Math.round((now.getTime() - away.startMs) / 1000));
      const inClock = formatClockHms(now);
      enqueueEvent(
        'PAGE_RETURN',
        `Quay lại trang thi (OUT ${away.outClock} → IN ${inClock}, rời trang ${durationSec}s)`,
        durationSec,
        now.toISOString()
      );
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (blurTimerRef.current !== null) {
          window.clearTimeout(blurTimerRef.current);
          blurTimerRef.current = null;
        }
        const now = new Date();
        const outClock = formatClockHms(now);
        if (!leaveStateRef.current) {
          leaveStateRef.current = {
            startMs: now.getTime(),
            outClock,
            reason: 'TAB_SWITCH',
          };
        }
        enqueueEvent(
          'TAB_SWITCH',
          `Chuyển tab hoặc thu nhỏ trình duyệt (OUT ${outClock})`,
          0,
          now.toISOString()
        );
      } else {
        recordReturnIfAway();
      }
    };

    const handleWindowBlur = () => {
      if (document.hidden) return;
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
      }
      // Small delay to distinguish real window blur from tab switch (which immediately sets document.hidden = true)
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        if (document.hidden || document.hasFocus()) return;
        const now = new Date();
        const outClock = formatClockHms(now);
        if (!leaveStateRef.current) {
          leaveStateRef.current = {
            startMs: now.getTime(),
            outClock,
            reason: 'WINDOW_BLUR',
          };
        }
        enqueueEvent(
          'WINDOW_BLUR',
          `Cửa sổ thi mất focus sang ứng dụng/cửa sổ khác (OUT ${outClock})`,
          0,
          now.toISOString()
        );
      }, 150);
    };

    const handleWindowFocus = () => {
      recordReturnIfAway();
    };

    const handleFullscreenChange = () => {
      const nowFs = Boolean(document.fullscreenElement);
      setIsFullscreen(nowFs);
      if (nowFs) {
        wasFullscreenRef.current = true;
        setExitedFullscreenWarning(false);
      } else if (wasFullscreenRef.current) {
        wasFullscreenRef.current = false;
        setExitedFullscreenWarning(true);
        const now = new Date();
        enqueueEvent(
          'EXIT_FULLSCREEN',
          `Thoát chế độ toàn màn hình lúc ${formatClockHms(now)}`,
          0,
          now.toISOString()
        );
        onWarnRef.current?.('Bạn vừa thoát chế độ toàn màn hình. Hệ thống đã ghi nhận sự kiện này.');
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [active, cfg.track_tab_focus, enqueueEvent]);

  // Track Network Offline & Online Recovery (persisted in localStorage across disconnects)
  useEffect(() => {
    if (!active || !cfg.track_network || !offlineStorageKey) return;

    const flushRecoveredOffline = () => {
      try {
        const offlineAtIso = localStorage.getItem(offlineStorageKey);
        if (!offlineAtIso) return;
        localStorage.removeItem(offlineStorageKey);
        const offlineDate = new Date(offlineAtIso);
        const now = new Date();
        const durationSec = Number.isNaN(offlineDate.getTime())
          ? 0
          : Math.max(0, Math.round((now.getTime() - offlineDate.getTime()) / 1000));
        const outClock = Number.isNaN(offlineDate.getTime())
          ? offlineAtIso
          : formatClockHms(offlineDate);
        const inClock = formatClockHms(now);

        enqueueEvent(
          'NETWORK_OFFLINE',
          `Mất kết nối mạng (OFFLINE lúc ${outClock})`,
          0,
          offlineAtIso
        );
        enqueueEvent(
          'NETWORK_ONLINE',
          `Khôi phục kết nối mạng (OFFLINE ${outClock} → ONLINE ${inClock}, mất mạng ${durationSec}s)`,
          durationSec,
          now.toISOString()
        );
        void flushNow();
      } catch {
        // Ignore storage access errors
      }
    };

    // Recover any offline period recorded before reload/navigation
    if (navigator.onLine) {
      setIsOffline(false);
      flushRecoveredOffline();
    } else {
      setIsOffline(true);
      try {
        if (!localStorage.getItem(offlineStorageKey)) {
          localStorage.setItem(offlineStorageKey, new Date().toISOString());
        }
      } catch {
        // Ignore storage errors
      }
    }

    const handleOffline = () => {
      setIsOffline(true);
      try {
        if (!localStorage.getItem(offlineStorageKey)) {
          localStorage.setItem(offlineStorageKey, new Date().toISOString());
        }
      } catch {
        // Ignore storage errors
      }
    };

    const handleOnline = () => {
      setIsOffline(false);
      flushRecoveredOffline();
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [active, cfg.track_network, offlineStorageKey, enqueueEvent, flushNow]);

  return {
    active,
    config: cfg,
    isFullscreen,
    exitedFullscreenWarning,
    multiDeviceDetected,
    isOffline,
    enterFullscreen,
    recordExternalPasteBlocked,
    flushNow,
  };
}
