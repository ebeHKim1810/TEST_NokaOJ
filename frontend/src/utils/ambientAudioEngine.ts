/**
 * Client-side Zero-Storage Ambient Music Engine powered by Web Audio API.
 * Produces warm, mellow, non-fatiguing focus music with zero external audio files or server load.
 */

export type BuiltinMusicChannelId = 'lofi' | 'rainy-piano' | 'synthwave' | 'coffee';

export interface MusicChannelMeta {
  id: BuiltinMusicChannelId;
  title: string;
  subtitle: string;
  tag: string;
}

export const BUILTIN_MUSIC_CHANNELS: MusicChannelMeta[] = [
  {
    id: 'lofi',
    title: 'Lo-fi Beats to Code',
    subtitle: 'Nhịp Lo-fi êm dịu & phím Rhodes ấm',
    tag: 'LO-FI',
  },
  {
    id: 'rainy-piano',
    title: 'Piano & Tiếng Mưa Rơi',
    subtitle: 'Rainy Piano nhẹ nhàng sâu lắng',
    tag: 'PIANO',
  },
  {
    id: 'synthwave',
    title: 'Synthwave Chill',
    subtitle: 'Đêm lập trình · Analog Pad trầm ấm',
    tag: 'SYNTH',
  },
  {
    id: 'coffee',
    title: 'Quán Cà Phê & Thiên Nhiên',
    subtitle: 'Coffee Shop Ambience thư giãn',
    tag: 'AMBIENT',
  },
];

function createNoiseBuffer(
  ctx: AudioContext,
  type: 'pink' | 'brown' | 'vinyl',
  seconds = 4
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    if (type === 'brown') {
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.02 * white) / 1.02;
        data[i] = lastOut * 2.6;
      }
    } else if (type === 'pink') {
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
        b6 = white * 0.115926;
      }
    } else {
      // Soft vinyl warmth with rare gentle crackles
      for (let i = 0; i < length; i++) {
        const hiss = (Math.random() * 2 - 1) * 0.035;
        const crackle = Math.random() < 0.00028 ? (Math.random() * 2 - 1) * 0.45 : 0;
        data[i] = hiss + crackle;
      }
    }
  }
  return buffer;
}

class AmbientAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private channelGain: GainNode | null = null;
  private activeTimers: number[] = [];
  private activeSources: AudioScheduledSourceNode[] = [];
  private activeNodes: AudioNode[] = [];
  private volume = 0.55;
  private playing = false;
  private currentChannel: BuiltinMusicChannelId | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume * 0.55;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public setVolume(percent: number): void {
    const clamped = Math.max(0, Math.min(100, percent)) / 100;
    this.volume = clamped;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(clamped * 0.55, now, 0.06);
    }
  }

  public stop(): void {
    this.playing = false;
    this.currentChannel = null;

    for (const id of this.activeTimers) {
      window.clearInterval(id);
    }
    this.activeTimers = [];

    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped sources
      }
    }
    this.activeSources = [];

    for (const node of this.activeNodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore disconnected nodes
      }
    }
    this.activeNodes = [];

    if (this.channelGain) {
      try {
        this.channelGain.disconnect();
      } catch {
        // Ignore
      }
      this.channelGain = null;
    }

    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  public start(channel: BuiltinMusicChannelId, volumePercent: number): void {
    if (this.playing && this.currentChannel === channel) {
      this.setVolume(volumePercent);
      return;
    }
    this.stop();

    const ctx = this.ensureContext();
    this.setVolume(volumePercent);

    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.001, ctx.currentTime);
    bus.gain.linearRampToValueAtTime(1.0, ctx.currentTime + 0.65);
    bus.connect(this.masterGain!);
    this.channelGain = bus;
    this.playing = true;
    this.currentChannel = channel;

    if (channel === 'lofi') {
      this.startLofi(ctx, bus);
    } else if (channel === 'rainy-piano') {
      this.startRainyPiano(ctx, bus);
    } else if (channel === 'synthwave') {
      this.startSynthwave(ctx, bus);
    } else {
      this.startCoffeeAmbience(ctx, bus);
    }
  }

  private playSoftTone(
    ctx: AudioContext,
    dest: AudioNode,
    freq: number,
    durationSec: number,
    options: {
      type?: OscillatorType;
      gain?: number;
      attack?: number;
      cutoff?: number;
      detune?: number;
      startOffset?: number;
    } = {}
  ): void {
    const start = ctx.currentTime + (options.startOffset ?? 0);
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = options.type ?? 'triangle';
    osc.frequency.setValueAtTime(freq, start);
    if (options.detune) osc.detune.setValueAtTime(options.detune, start);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(options.cutoff ?? 1400, start);
    filter.Q.value = 0.7;

    const peak = options.gain ?? 0.08;
    const attack = options.attack ?? 0.04;
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(peak, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

    osc.connect(filter);
    filter.connect(env);
    env.connect(dest);

    osc.start(start);
    osc.stop(start + durationSec + 0.05);
  }

  private addLoopingNoise(
    ctx: AudioContext,
    dest: AudioNode,
    type: 'pink' | 'brown' | 'vinyl',
    filterType: BiquadFilterType,
    frequency: number,
    gainVal: number,
    q = 0.7
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = createNoiseBuffer(ctx, type, 4);
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    filter.Q.value = q;

    const gain = ctx.createGain();
    gain.gain.value = gainVal;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start();

    this.activeSources.push(src);
    this.activeNodes.push(filter, gain);
  }

  private playLofiKick(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  private playBrushSnare(ctx: AudioContext, dest: AudioNode, strength = 0.08): void {
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = createNoiseBuffer(ctx, 'pink', 0.3);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1800;
    filter.Q.value = 0.9;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(strength, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(now);
    src.stop(now + 0.16);
  }

  /** Channel 1: Warm Lo-fi Jazz Rhodes + Gentle Dusty Beat (72 BPM) */
  private startLofi(ctx: AudioContext, bus: GainNode): void {
    this.addLoopingNoise(ctx, bus, 'vinyl', 'bandpass', 2400, 0.06, 0.6);

    // Warm jazz 9th chords: Cmaj9 -> Am9 -> Dm9 -> G13
    const chords = [
      [130.81, 246.94, 293.66, 329.63, 392.0],
      [110.0, 220.0, 261.63, 329.63, 392.0],
      [146.83, 261.63, 329.63, 349.23, 440.0],
      [98.0, 246.94, 293.66, 329.63, 440.0],
    ];
    const melodyScale = [523.25, 587.33, 659.25, 783.99, 880.0];

    let step = 0;
    const stepMs = 416; // eighth note at ~72 BPM

    const tick = () => {
      if (!this.playing) return;
      const barStep = step % 8;
      const chordIdx = Math.floor(step / 8) % chords.length;

      if (barStep === 0) {
        const chord = chords[chordIdx];
        chord.forEach((f, idx) => {
          this.playSoftTone(ctx, bus, f, 3.3, {
            type: idx === 0 ? 'sine' : 'triangle',
            gain: idx === 0 ? 0.13 : 0.058,
            attack: 0.045,
            cutoff: 1050,
            detune: (idx - 2) * 3.5,
            startOffset: idx * 0.022,
          });
        });
      }

      // Soft chill beat pattern
      if (barStep === 0 || barStep === 5) {
        this.playLofiKick(ctx, bus);
      }
      if (barStep === 2 || barStep === 6) {
        this.playBrushSnare(ctx, bus, 0.07);
      }
      if (barStep % 2 === 1) {
        this.playBrushSnare(ctx, bus, 0.02);
      }

      // Occasional delicate Rhodes top note
      if ((barStep === 3 || barStep === 7) && Math.random() < 0.65) {
        const note = melodyScale[Math.floor(Math.random() * melodyScale.length)];
        this.playSoftTone(ctx, bus, note, 1.35, {
          type: 'sine',
          gain: 0.045,
          attack: 0.03,
          cutoff: 1500,
        });
      }
      step++;
    };

    tick();
    const timer = window.setInterval(tick, stepMs);
    this.activeTimers.push(timer);
  }

  /** Channel 2: Gentle Rainfall + Slow Emotional Piano */
  private startRainyPiano(ctx: AudioContext, bus: GainNode): void {
    // Soft stereo rainfall bed
    this.addLoopingNoise(ctx, bus, 'pink', 'lowpass', 1650, 0.22, 0.5);
    this.addLoopingNoise(ctx, bus, 'brown', 'lowpass', 420, 0.16, 0.7);

    // Am7 -> Fmaj7 -> Cmaj7 -> G6
    const chords = [
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 329.63],
      [130.81, 261.63, 329.63, 392.0],
      [196.0, 246.94, 293.66, 329.63],
    ];
    const upperNotes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

    let beat = 0;
    const tick = () => {
      if (!this.playing) return;
      const phrasePos = beat % 4;
      const chordIdx = Math.floor(beat / 4) % chords.length;

      if (phrasePos === 0) {
        chords[chordIdx].forEach((freq, i) => {
          this.playSoftTone(ctx, bus, freq, 4.4, {
            type: 'triangle',
            gain: i === 0 ? 0.11 : 0.065,
            attack: 0.035,
            cutoff: 1200,
            startOffset: i * 0.09,
          });
        });
      }

      if (phrasePos === 1 || phrasePos === 2 || (phrasePos === 3 && Math.random() < 0.6)) {
        const f = upperNotes[Math.floor(Math.random() * upperNotes.length)];
        this.playSoftTone(ctx, bus, f, 2.8, {
          type: 'sine',
          gain: 0.055,
          attack: 0.025,
          cutoff: 1800,
          startOffset: Math.random() * 0.18,
        });
      }
      beat++;
    };

    tick();
    const timer = window.setInterval(tick, 1250);
    this.activeTimers.push(timer);
  }

  /** Channel 3: Warm Nocturnal Synthwave Pads + Soft Arpeggio */
  private startSynthwave(ctx: AudioContext, bus: GainNode): void {
    // Em9 -> Cmaj7 -> Gmaj7 -> D6
    const progression = [
      { bass: 82.41, pad: [164.81, 196.0, 246.94, 293.66], arp: [329.63, 392.0, 493.88, 587.33] },
      { bass: 65.41, pad: [130.81, 196.0, 246.94, 329.63], arp: [261.63, 329.63, 392.0, 493.88] },
      { bass: 98.0, pad: [196.0, 246.94, 293.66, 369.99], arp: [392.0, 493.88, 587.33, 739.99] },
      { bass: 73.42, pad: [146.83, 220.0, 246.94, 293.66], arp: [293.66, 369.99, 440.0, 587.33] },
    ];

    let step = 0;
    const stepMs = 310; // smooth chill arpeggio pulse

    const tick = () => {
      if (!this.playing) return;
      const barStep = step % 16;
      const chordIdx = Math.floor(step / 16) % progression.length;
      const curr = progression[chordIdx];

      if (barStep === 0) {
        // Lush warm analog pad chord
        curr.pad.forEach((freq, idx) => {
          this.playSoftTone(ctx, bus, freq, 5.1, {
            type: 'sawtooth',
            gain: 0.032,
            attack: 0.45,
            cutoff: 680,
            detune: idx % 2 === 0 ? -7 : 7,
          });
        });
      }

      // Soft pulsing analog sub-bass on quarter beats
      if (barStep % 4 === 0) {
        this.playSoftTone(ctx, bus, curr.bass, 1.05, {
          type: 'triangle',
          gain: 0.14,
          attack: 0.02,
          cutoff: 360,
        });
      }

      // Gentle hypnotic synth arpeggio
      const arpFreq = curr.arp[barStep % curr.arp.length];
      this.playSoftTone(ctx, bus, arpFreq, 0.52, {
        type: 'triangle',
        gain: 0.042,
        attack: 0.015,
        cutoff: 1350,
      });

      step++;
    };

    tick();
    const timer = window.setInterval(tick, stepMs);
    this.activeTimers.push(timer);
  }

  /** Channel 4: Cozy Coffee Shop Warmth + Gentle Breeze & Acoustic Plucks */
  private startCoffeeAmbience(ctx: AudioContext, bus: GainNode): void {
    // Cozy low murmur room ambience + soft gentle rain/breeze outside window
    this.addLoopingNoise(ctx, bus, 'brown', 'lowpass', 360, 0.34, 0.6);
    this.addLoopingNoise(ctx, bus, 'pink', 'bandpass', 950, 0.1, 0.8);

    // Gentle acoustic guitar / kalimba pentatonic chords
    const warmNotes = [196.0, 246.94, 293.66, 329.63, 392.0, 440.0, 493.88, 587.33];

    let step = 0;
    const tick = () => {
      if (!this.playing) return;
      if (step % 3 === 0 || Math.random() < 0.45) {
        const base = warmNotes[Math.floor(Math.random() * 4)];
        const fifth = warmNotes[Math.min(warmNotes.length - 1, 3 + Math.floor(Math.random() * 5))];
        this.playSoftTone(ctx, bus, base, 2.6, {
          type: 'sine',
          gain: 0.055,
          attack: 0.025,
          cutoff: 1100,
        });
        this.playSoftTone(ctx, bus, fifth, 2.2, {
          type: 'triangle',
          gain: 0.036,
          attack: 0.03,
          cutoff: 1200,
          startOffset: 0.18,
        });
      }
      step++;
    };

    tick();
    const timer = window.setInterval(tick, 1850);
    this.activeTimers.push(timer);
  }
}

export const ambientAudioEngine = new AmbientAudioEngine();

/** Extract an 11-character YouTube video ID from any standard YouTube link or raw video ID. */
export function extractYouTubeVideoId(raw: string): string | null {
  const input = (raw || '').trim();
  if (!input) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(input)) return input;

  try {
    const withProtocol = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    const url = new URL(withProtocol);
    const host = url.hostname.replace(/^www\./i, '').toLowerCase();

    if (host === 'youtu.be') {
      const seg = url.pathname.split('/').filter(Boolean)[0];
      return seg && /^[A-Za-z0-9_-]{11}$/.test(seg) ? seg : null;
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const v = url.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = url.pathname.split('/').filter(Boolean);
      if (
        parts.length >= 2 &&
        (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') &&
        /^[A-Za-z0-9_-]{11}$/.test(parts[1])
      ) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }
  return null;
}
