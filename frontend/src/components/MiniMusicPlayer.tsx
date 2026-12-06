import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  Headphones,
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Trophy,
  Volume2,
  VolumeX,
  X,
  Youtube,
} from 'lucide-react';
import {
  BUILTIN_MUSIC_CHANNELS,
  BuiltinMusicChannelId,
  ambientAudioEngine,
  extractYouTubeVideoId,
} from '../utils/ambientAudioEngine';

type ActiveSource = BuiltinMusicChannelId | 'youtube';

const VOLUME_STORAGE_KEY = 'hkkd_music_volume';
const MUTED_STORAGE_KEY = 'hkkd_music_muted';
const CHANNEL_STORAGE_KEY = 'hkkd_music_channel';
const YOUTUBE_ID_STORAGE_KEY = 'hkkd_music_youtube_id';
const PREF_PLAYING_STORAGE_KEY = 'hkkd_music_pref_playing';

const BUILTIN_IDS: BuiltinMusicChannelId[] = BUILTIN_MUSIC_CHANNELS.map((c) => c.id);

function readStoredVolume(): number {
  const raw = Number(localStorage.getItem(VOLUME_STORAGE_KEY));
  return Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : 55;
}

function readStoredChannel(hasSavedYt: boolean): ActiveSource {
  const raw = localStorage.getItem(CHANNEL_STORAGE_KEY);
  if (raw === 'youtube' && hasSavedYt) return 'youtube';
  if (raw && BUILTIN_IDS.includes(raw as BuiltinMusicChannelId)) {
    return raw as BuiltinMusicChannelId;
  }
  return 'lofi';
}

const EqualizerBars: React.FC<{ active: boolean; color?: string }> = ({ active, color }) => (
  <span className="inline-flex items-end gap-[2px] h-3.5 w-3.5 justify-center" aria-hidden="true">
    <span
      className={`w-[2.5px] rounded-full ${active ? 'noka-eq-bar' : ''}`}
      style={{
        height: active ? '100%' : '35%',
        backgroundColor: color || 'currentColor',
        animationDelay: '0ms',
      }}
    />
    <span
      className={`w-[2.5px] rounded-full ${active ? 'noka-eq-bar' : ''}`}
      style={{
        height: active ? '100%' : '65%',
        backgroundColor: color || 'currentColor',
        animationDelay: '180ms',
      }}
    />
    <span
      className={`w-[2.5px] rounded-full ${active ? 'noka-eq-bar' : ''}`}
      style={{
        height: active ? '100%' : '45%',
        backgroundColor: color || 'currentColor',
        animationDelay: '340ms',
      }}
    />
  </span>
);

export const MiniMusicPlayer: React.FC = () => {
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const [savedYoutubeId, setSavedYoutubeId] = useState<string>(
    () => localStorage.getItem(YOUTUBE_ID_STORAGE_KEY) || ''
  );
  const [activeSource, setActiveSource] = useState<ActiveSource>(() =>
    readStoredChannel(Boolean(localStorage.getItem(YOUTUBE_ID_STORAGE_KEY)))
  );
  const [volume, setVolume] = useState<number>(() => readStoredVolume());
  const [muted, setMuted] = useState<boolean>(
    () => localStorage.getItem(MUTED_STORAGE_KEY) === 'true'
  );
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [ytInput, setYtInput] = useState<string>('');
  const [ytError, setYtError] = useState<string>('');
  const [ytNonce, setYtNonce] = useState<number>(0);
  const [pausedForContest, setPausedForContest] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const prevContestContextRef = useRef<boolean>(false);

  // Detect whether user is currently inside a Contest detail or Contest problem view
  const inContestContext = useMemo(() => {
    const p = location.pathname;
    if (/^\/contests\/\d+/.test(p)) return true;
    if (p.startsWith('/problems/') && searchParams.has('contest_id')) return true;
    return false;
  }, [location.pathname, searchParams]);

  const effectiveVolume = muted ? 0 : volume;

  const sendYouTubeCommand = useCallback((func: string, args: unknown[] = []) => {
    const win = ytIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
    } catch {
      // Ignore cross-origin postMessage readiness races
    }
  }, []);

  // Persist user preferences to localStorage
  useEffect(() => {
    localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
  }, [volume]);

  useEffect(() => {
    localStorage.setItem(MUTED_STORAGE_KEY, String(muted));
  }, [muted]);

  useEffect(() => {
    localStorage.setItem(CHANNEL_STORAGE_KEY, activeSource);
  }, [activeSource]);

  useEffect(() => {
    if (savedYoutubeId) localStorage.setItem(YOUTUBE_ID_STORAGE_KEY, savedYoutubeId);
    else localStorage.removeItem(YOUTUBE_ID_STORAGE_KEY);
  }, [savedYoutubeId]);

  useEffect(() => {
    localStorage.setItem(PREF_PLAYING_STORAGE_KEY, String(isPlaying));
  }, [isPlaying]);

  // Smart Contest Mode Auto-Pause: pause when entering a contest so students stay focused
  useEffect(() => {
    if (inContestContext && !prevContestContextRef.current) {
      if (isPlaying) {
        setIsPlaying(false);
        setPausedForContest(true);
      }
    } else if (!inContestContext && prevContestContextRef.current) {
      setPausedForContest(false);
    }
    prevContestContextRef.current = inContestContext;
  }, [inContestContext, isPlaying]);

  // Sync Web Audio Engine & YouTube Embed playback state
  useEffect(() => {
    if (!isPlaying) {
      ambientAudioEngine.stop();
      sendYouTubeCommand('pauseVideo');
      return;
    }

    if (activeSource === 'youtube' && savedYoutubeId) {
      ambientAudioEngine.stop();
      sendYouTubeCommand('playVideo');
      sendYouTubeCommand('setVolume', [effectiveVolume]);
      if (muted) sendYouTubeCommand('mute');
      else sendYouTubeCommand('unMute');
    } else {
      sendYouTubeCommand('pauseVideo');
      const builtinId: BuiltinMusicChannelId =
        activeSource === 'youtube' ? 'lofi' : activeSource;
      ambientAudioEngine.start(builtinId, effectiveVolume);
    }
  }, [isPlaying, activeSource, savedYoutubeId, sendYouTubeCommand]);

  // Sync volume smoothly without restarting tracks
  useEffect(() => {
    ambientAudioEngine.setVolume(effectiveVolume);
    if (activeSource === 'youtube' && savedYoutubeId) {
      sendYouTubeCommand('setVolume', [effectiveVolume]);
      if (muted) sendYouTubeCommand('mute');
      else sendYouTubeCommand('unMute');
    }
  }, [effectiveVolume, muted, activeSource, savedYoutubeId, sendYouTubeCommand]);

  // Cleanup audio engine on unmount
  useEffect(() => {
    return () => {
      ambientAudioEngine.stop();
    };
  }, []);

  // Close popover when clicking outside (keeps music playing smoothly)
  useEffect(() => {
    if (!expanded) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [expanded]);

  const playableQueue: ActiveSource[] = useMemo(
    () => (savedYoutubeId ? [...BUILTIN_IDS, 'youtube'] : BUILTIN_IDS),
    [savedYoutubeId]
  );

  const handleTogglePlay = () => {
    setPausedForContest(false);
    setIsPlaying((prev) => !prev);
  };

  const handleSelectChannel = (ch: ActiveSource) => {
    setPausedForContest(false);
    setActiveSource(ch);
    setIsPlaying(true);
  };

  const handleStepTrack = (delta: -1 | 1) => {
    const idx = playableQueue.indexOf(activeSource);
    const nextIdx = (idx + delta + playableQueue.length) % playableQueue.length;
    setPausedForContest(false);
    setActiveSource(playableQueue[nextIdx]);
    setIsPlaying(true);
  };

  const handlePlayYouTube = (e: React.FormEvent) => {
    e.preventDefault();
    setYtError('');
    const videoId = extractYouTubeVideoId(ytInput);
    if (!videoId) {
      setYtError('Link YouTube chưa hợp lệ (hỗ trợ youtube.com, youtu.be, shorts).');
      return;
    }
    setSavedYoutubeId(videoId);
    setActiveSource('youtube');
    setYtNonce((n) => n + 1);
    setPausedForContest(false);
    setIsPlaying(true);
    setYtInput('');
  };

  const handleRemoveYouTube = () => {
    if (activeSource === 'youtube') {
      setIsPlaying(false);
      setActiveSource('lofi');
    }
    setSavedYoutubeId('');
  };

  const currentTrackInfo = useMemo(() => {
    if (activeSource === 'youtube' && savedYoutubeId) {
      return {
        title: `YouTube · ${savedYoutubeId}`,
        subtitle: 'Âm thanh trực tiếp từ link cá nhân',
        sourceLabel: 'YOUTUBE',
      };
    }
    const found =
      BUILTIN_MUSIC_CHANNELS.find((c) => c.id === activeSource) || BUILTIN_MUSIC_CHANNELS[0];
    return {
      title: found.title,
      subtitle: found.subtitle,
      sourceLabel: 'AMBIENT SYNTH',
    };
  }, [activeSource, savedYoutubeId]);

  const ytEmbedUrl =
    activeSource === 'youtube' && savedYoutubeId && isPlaying
      ? `https://www.youtube.com/embed/${savedYoutubeId}?enablejsapi=1&autoplay=1&loop=1&playlist=${savedYoutubeId}&controls=0&modestbranding=1&rel=0&playsinline=1`
      : null;

  return (
    <div ref={containerRef} className="fixed bottom-4 left-4 z-40">
      {/* Off-screen 1x1 YouTube Audio Frame (only mounted while playing YouTube so zero idle overhead) */}
      {ytEmbedUrl && (
        <iframe
          key={`${savedYoutubeId}-${ytNonce}`}
          ref={ytIframeRef}
          src={ytEmbedUrl}
          title="HKKD_Judge Background YouTube Audio"
          allow="autoplay; encrypted-media"
          onLoad={() => {
            window.setTimeout(() => {
              sendYouTubeCommand('setVolume', [effectiveVolume]);
              if (muted) sendYouTubeCommand('mute');
              else sendYouTubeCommand('unMute');
            }, 600);
          }}
          className="fixed -left-[9999px] top-0 h-px w-px opacity-0 pointer-events-none"
        />
      )}

      {/* Expanded Mini Player Popover Card */}
      {expanded && (
        <div
          className="animate-scale-in mb-2.5 w-[290px] sm:w-[304px] rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)]/95 backdrop-blur-xl shadow-2xl overflow-hidden"
          role="dialog"
          aria-label="Trình phát nhạc nền tập trung"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] px-3.5 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent)',
                  }}
                >
                  {currentTrackInfo.sourceLabel}
                </span>
                {isPlaying && (
                  <span className="font-mono text-[9px] uppercase tracking-widest text-emerald-600 dark:text-emerald-400 font-semibold">
                    ● PLAYING
                  </span>
                )}
              </div>
              <div className="mt-1 font-display text-sm font-bold text-[var(--text-primary)] truncate">
                {currentTrackInfo.title}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">
                {currentTrackInfo.subtitle}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              aria-label="Thu gọn trình phát nhạc"
              className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition-colors shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Smart Contest Notice */}
          {inContestContext && (
            <div className="mx-3.5 mt-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2 leading-snug">
              <Trophy className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>
                {pausedForContest
                  ? 'Đã tự tạm dừng khi vào phòng thi để giữ tập trung. Bạn có thể bấm Phát nếu muốn nghe tiếp.'
                  : 'Đang ở trong Kỳ thi — giữ âm lượng vừa phải để tập trung làm bài.'}
              </span>
            </div>
          )}

          {/* Playback Controls & Volume */}
          <div className="px-3.5 py-3 space-y-3 border-b border-[var(--border)]">
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => handleStepTrack(-1)}
                title="Bài trước"
                aria-label="Bài trước"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)] transition-all active:scale-95"
              >
                <SkipBack className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={handleTogglePlay}
                title={isPlaying ? 'Tạm dừng' : 'Phát nhạc'}
                aria-label={isPlaying ? 'Tạm dừng' : 'Phát nhạc'}
                className="flex h-11 w-11 items-center justify-center rounded-full shadow-md transition-all duration-200 active:scale-95"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)',
                }}
              >
                {isPlaying ? (
                  <Pause className="h-5 w-5" />
                ) : (
                  <Play className="h-5 w-5 translate-x-[1px]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => handleStepTrack(1)}
                title="Bài tiếp theo"
                aria-label="Bài tiếp theo"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)] transition-all active:scale-95"
              >
                <SkipForward className="h-4 w-4" />
              </button>
            </div>

            {/* Volume Slider */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Bật tiếng' : 'Tắt tiếng'}
                title={muted ? 'Bật tiếng' : 'Tắt tiếng'}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="h-4 w-4 text-rose-500" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setVolume(next);
                  if (muted && next > 0) setMuted(false);
                }}
                aria-label="Âm lượng nhạc nền"
                className="flex-1 h-1.5 cursor-pointer rounded-full accent-[var(--accent)]"
              />
              <span className="w-8 text-right font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                {effectiveVolume}%
              </span>
            </div>
          </div>

          {/* Built-in Channels List */}
          <div className="px-3 py-2.5 space-y-1 max-h-48 overflow-y-auto">
            <div className="px-1 pb-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
              KÊNH TẬP TRUNG SẴN CÓ
            </div>
            {BUILTIN_MUSIC_CHANNELS.map((ch) => {
              const selected = activeSource === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => handleSelectChannel(ch.id)}
                  className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-all duration-150 ${
                    selected
                      ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/40'
                      : 'hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {ch.title}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">
                      {ch.subtitle}
                    </div>
                  </div>
                  <div className="shrink-0">
                    {selected && isPlaying ? (
                      <EqualizerBars active color="var(--accent)" />
                    ) : (
                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[var(--text-muted)]">
                        {ch.tag}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}

            {/* Saved YouTube track chip */}
            {savedYoutubeId && (
              <div
                className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-all ${
                  activeSource === 'youtube'
                    ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/40'
                    : 'bg-[var(--bg-subtle)]/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectChannel('youtube')}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left"
                >
                  <Youtube className="h-4 w-4 text-rose-600 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      YouTube · {savedYoutubeId}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">Nhạc từ link của bạn</div>
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  {activeSource === 'youtube' && isPlaying && (
                    <EqualizerBars active color="var(--accent)" />
                  )}
                  <button
                    type="button"
                    onClick={handleRemoveYouTube}
                    title="Xóa link YouTube"
                    className="rounded p-1 text-[var(--text-muted)] hover:text-rose-500 transition-colors"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Paste Personal YouTube Link */}
          <form
            onSubmit={handlePlayYouTube}
            className="border-t border-[var(--border)] bg-[var(--bg-subtle)]/60 px-3 py-2.5 space-y-1.5"
          >
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Youtube className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-rose-500" />
                <input
                  type="text"
                  value={ytInput}
                  onChange={(e) => {
                    setYtInput(e.target.value);
                    if (ytError) setYtError('');
                  }}
                  placeholder="Dán link YouTube..."
                  className="noka-input h-8 !pl-8 !pr-2 text-xs"
                />
              </div>
              <button
                type="submit"
                className="noka-btn-primary h-8 px-3 text-xs font-semibold shrink-0"
              >
                Phát
              </button>
            </div>
            {ytError && <div className="text-[10px] text-rose-600 dark:text-rose-400">{ytError}</div>}
          </form>
        </div>
      )}

      {/* Compact Dual-Icon Floating Pill Trigger (Bottom-Left) */}
      <div className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg-surface)]/95 backdrop-blur-xl p-1 shadow-[0_8px_24px_rgba(9,9,11,0.12)] dark:shadow-[0_8px_28px_rgba(0,0,0,0.5)]">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-label="Mở trình phát nhạc nền tập trung"
          title={isPlaying ? `Đang phát: ${currentTrackInfo.title}` : 'Nhạc nền tập trung'}
          className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all active:scale-95"
          style={{
            backgroundColor: isPlaying ? 'var(--accent)' : 'var(--bg-subtle)',
            color: isPlaying ? 'var(--accent-fg)' : 'var(--text-primary)',
          }}
        >
          {isPlaying ? (
            <EqualizerBars active color="var(--accent-fg)" />
          ) : (
            <Music2 className="h-4 w-4" />
          )}
          {pausedForContest && !isPlaying && (
            <span
              title="Tạm dừng trong kỳ thi"
              className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-[var(--bg-surface)]"
            />
          )}
        </button>

        {/* Quick 1-click Play/Pause icon button */}
        <button
          type="button"
          onClick={handleTogglePlay}
          aria-label={isPlaying ? 'Tạm dừng nhạc' : 'Phát nhạc ngay'}
          title={isPlaying ? 'Tạm dừng nhạc' : 'Phát nhạc ngay'}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-all active:scale-95"
        >
          {isPlaying ? (
            <Pause className="h-3.5 w-3.5" />
          ) : (
            <Headphones className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    </div>
  );
};
