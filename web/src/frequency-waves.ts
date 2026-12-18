// Radio waves behind the Frequency speaker. Silence is a flat line.
// Music on the laptop's speaker monitor drives one parent wave. As the song
// gets more intense (relative to what it has been doing lately) child waves
// peel off the parent, each riding its own slice of the spectrum, and glide
// back into it as the song calms down. The microphone is never opened;
// samples come from the desktop shell.
//
// Everything is drawn quietly on purpose: it sits behind terminal text, so
// strokes stay thin, alphas stay low, and nothing glows or blends to white.

import { rmsDb, vuPosition } from "./vu";
import { FREQUENCY_MERGE_THRESHOLD_DEFAULT, normalizeFrequencyMergeThreshold } from "./themes";

const BINS = 48;
const TAU = Math.PI * 2;

// Children: which palette colour each wears, and where each starts to peel
// off. Thresholds are ranks inside this song's own recent loudness
// (0 = quietest it has been lately, 1 = loudest), shifted by the slider.
const CHILD_COLORS = ["struct", "cyan", "magenta", "ok"] as const;
const CHILDREN = CHILD_COLORS.length;
const CHILD_FIRST = 0.5;
const CHILD_STEP = 0.08;
// Each child can throw off its own fainter waves ("grandchildren") a little
// later, so a big moment grows a whole family tree.
const GRAND = 2;
const GRAND_FIRST = 0.12; // rank above its parent child's own threshold
const GRAND_STEP = 0.09;
// Flashes: short, bright, tied to real events. Lives are in drawn frames (~60/s).
const COMET_LIFE = 32;
const RUN_LIFE = 30;
const FLARE_LIFE = 18;
const BASS_ONSET = 0.14; // how far the bass must jump above its recent level
const BASS_MIN = 0.2;
const HIT_GAP = 50; // frames between hits (~0.8 s)
// A branch stays out at least this long once it has peeled off. This is not a
// lock on spawning: it only stops a child chattering in and out on a beat.
const MIN_OUT_FRAMES = 54;
const PEAK_GAP = 110; // frames between peak shockwaves (~1.8 s)
const MAX_FLASHES = 28;
const GHOSTS = 3;
const CHILD_RELEASE = 0.16; // rank gap before a child returns to the parent
const HIST_BINS = 64;
const HIST_HALF_LIFE_FRAMES = 21 * 40; // ~40 s at ~21 frames/s
const HIST_WARMUP_FRAMES = 21 * 10; // trust history after ~10 s of music

type PlaybackFrame = { level: number; rms?: number; bands: number[]; wave: number[]; spectrum?: number[] };
type ColorKey = "signal" | "struct" | "magenta" | "cyan" | "ok" | "danger";
type Rgb = [number, number, number];

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (t: number): number => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

type Grid = {
  width: number;
  xs: number[];
  env: number[];
  /** Index into the waveform for each sample. */
  wi: number[];
  /** Every other sample, for the soft waves behind the parent. */
  cidx: number[];
  cxs: number[];
  cenv: number[];
};

type Branch = {
  on: boolean;
  onAt: number;
  amt: number; // 0 = tucked into its parent wave, 1 = fully peeled off
  phase: number;
};
type Child = Branch & {
  energy: number; // its slice of the spectrum
  grand: Branch[];
};
type Flash =
  | { kind: "comet"; born: number; k: number; g: number } // g = -1 for a child
  | { kind: "run"; born: number; u: number; strength: number } // two pulses leave the parent's strongest swing
  | { kind: "ring"; born: number; delay: number; u: number; y: number | null; size: number; key: ColorKey; life: number };

export class FrequencyWaves {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly probe: CanvasRenderingContext2D;
  private readonly reduced: boolean;
  private active = false;
  private frame = 0;
  private width = 0;
  private height = 0;
  private tick = 0;
  private level = 0;
  private targetLevel = 0;
  private vibe = 0;
  private sleeping = false;

  // Spectrum: target from the shell, eased for display, spatially smoothed.
  private specTarget = new Float32Array(BINS);
  private specEase = new Float32Array(BINS);
  private specDraw = new Float32Array(BINS);
  private gainRef = 0.5;
  private low = 0;
  private mid = 0;
  private high = 0;
  private wave: number[] = [];
  private waveEase = new Float32Array(160);

  // Intensity, relative to this song.
  private bassEma = 0;
  private grid: Grid | null = null;
  private wsBuf: number[] = [];
  private lastFrameAt = 0;
  // Loudness meter: where the needle wants to be and where it is (0..1).
  private vuTarget = 0;
  private vuPower = 0;
  private vuRef: number | null = null;
  private vuNow = 0;
  private vuShown = 0;
  private meterSink: ((value: number) => void) | null = null;
  private feel = 0;
  private rel = 0;
  private flashes: Flash[] = [];
  private flare: { born: number; strength: number; key?: ColorKey } | null = null;
  private hitPending = 0;
  private light = false;
  private tone: Record<ColorKey, string> = {
    signal: "#e4b15a",
    struct: "#8aa4c8",
    magenta: "#c4a0c0",
    cyan: "#8fb8b0",
    ok: "#8fbf8a",
    danger: "#e08b84",
  };
  private lastHit = -999;
  private lastSweep = -999;
  private peakArmed = true;
  private seekAmt = 0;
  private sensitivity = FREQUENCY_MERGE_THRESHOLD_DEFAULT / 100;
  private never = false;
  private hist = new Float32Array(HIST_BINS);
  private histMass = 0;
  private histFrames = 0;
  private children: Child[] = Array.from({ length: CHILDREN }, () => ({
    on: false,
    onAt: 0,
    amt: 0,
    energy: 0,
    phase: 0,
    grand: Array.from({ length: GRAND }, () => ({ on: false, onAt: 0, amt: 0, phase: 0 })),
  }));
  private phaseP = 0;
  private phaseQ = 0;

  private colors: Record<ColorKey, string> = {
    signal: "#e4b15a",
    struct: "#8aa4c8",
    magenta: "#c4a0c0",
    cyan: "#8fb8b0",
    ok: "#8fbf8a",
    danger: "#e08b84",
  };
  private rgb: Record<ColorKey, Rgb> = {
    signal: [228, 177, 90],
    struct: [138, 164, 200],
    magenta: [196, 160, 192],
    cyan: [143, 184, 176],
    ok: [143, 191, 138],
    danger: [224, 139, 132],
  };
  private unlisten: (() => void) | null = null;

  constructor(stage: HTMLElement) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "fq-waves";
    this.canvas.setAttribute("aria-hidden", "true");
    const ctx = this.canvas.getContext("2d", { alpha: true });
    const probe = document.createElement("canvas").getContext("2d");
    if (!ctx || !probe) throw new Error("Frequency waves need a canvas.");
    this.ctx = ctx;
    this.probe = probe;
    this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    stage.prepend(this.canvas);
    new MutationObserver(() => this.readColors()).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-ui"],
    });
    new ResizeObserver(() => this.resize()).observe(stage);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && this.active) this.kick();
    });
    this.setMergeThresholdPercent(FREQUENCY_MERGE_THRESHOLD_DEFAULT);
    this.readColors();
    this.resize();
  }

  /**
   * Sensitivity (the stored setting keeps its old name). Lower peels more
   * child waves off sooner; higher needs a bigger moment; 100 keeps one wave.
   */
  setMergeThresholdPercent(percent: number): void {
    const pct = normalizeFrequencyMergeThreshold(percent);
    this.never = pct >= 100;
    this.sensitivity = pct / 100;
  }

  /** Tuning to another station: the wave jolts into static, then locks on. */
  seek(): void {
    if (!this.active || this.reduced) return;
    this.seekAmt = 1;
    this.sleeping = false;
    this.kick();
  }

  /** Where the loudness needle goes (the face draws it). */
  setMeterSink(fn: ((value: number) => void) | null): void {
    this.meterSink = fn;
    this.vuShown = -1;
  }

  /** One tick of needle ballistics: a real meter rises and falls at the same pace. */
  private stepVu(): void {
    this.vuNow += (this.vuTarget - this.vuNow) * 0.15;
    if (Math.abs(this.vuNow - this.vuTarget) < 0.002) this.vuNow = this.vuTarget;
    if (Math.abs(this.vuNow - this.vuShown) > 0.003 || (this.vuNow === 0 && this.vuShown !== 0)) {
      this.vuShown = this.vuNow;
      this.meterSink?.(this.vuNow);
    }
  }

  /** A station needs you: rings and a flare in the alert colour, music or not. */
  alert(): void {
    if (!this.active || this.reduced) return;
    const size = Math.max(180, this.width * 0.26);
    [0, 6, 12].forEach((delay, i) => {
      this.addFlash({ kind: "ring", born: this.tick, delay, u: 0.5, y: null, size: size * (1 + i * 0.14), key: "danger", life: 50 });
    });
    this.flare = { born: this.tick, strength: 1, key: "danger" };
    this.sleeping = false;
    this.kick();
  }

  setActive(on: boolean): void {
    if (this.active === on) {
      if (on) this.kick();
      return;
    }
    this.active = on;
    if (!on) {
      this.unlisten?.();
      this.unlisten = null;
      void window.zani?.watchPlayback?.(false);
      this.targetLevel = 0;
      this.level = 0;
      this.bassEma = 0;
      this.vuTarget = 0;
      this.vuPower = 0;
      this.vuRef = null;
      this.vuNow = 0;
      this.meterSink?.(0);
      this.vuShown = 0;
      this.feel = 0;
      this.rel = 0;
      this.flashes = [];
      this.flare = null;
      this.hitPending = 0;
      this.peakArmed = true;
      this.seekAmt = 0;
      this.vibe = 0;
      this.sleeping = false;
      this.wave = [];
      this.waveEase.fill(0);
      this.specTarget.fill(0);
      this.specEase.fill(0);
      this.specDraw.fill(0);
      this.hist.fill(0);
      this.histMass = 0;
      this.histFrames = 0;
      this.gainRef = 0.5;
      for (const child of this.children) {
        child.on = false;
        child.amt = 0;
        child.energy = 0;
        for (const g of child.grand) {
          g.on = false;
          g.amt = 0;
        }
      }
      this.frame = 0;
      return;
    }
    this.readColors();
    this.unlisten = window.zani?.onPlayback?.((frame) => this.push(frame)) ?? null;
    void window.zani?.watchPlayback?.(true);
    this.kick();
  }

  // ------------------------------------------------------------- input

  private push(frame: PlaybackFrame): void {
    const instant = frame.level;
    this.targetLevel = instant;
    this.wave = frame.wave;

    this.fillSpectrum(frame);
    // A VU meter reads averaged power (~300 ms), not the peaks of single frames.
    const rms = frame.rms !== undefined ? frame.rms : instant * 0.12;
    this.vuPower += (rms * rms - this.vuPower) * 0.3;
    // 0 VU is this song's own recent average loudness plus 3 dB, so an
    // ordinary passage sits near -3 and the loud parts reach the red zone,
    // whatever volume the player happens to be at.
    const db = rmsDb(Math.sqrt(this.vuPower));
    if (db > -50) {
      this.vuRef = this.vuRef === null ? db : this.vuRef + (db - this.vuRef) * 0.004;
      this.vuTarget = vuPosition(db - this.vuRef - 3);
    } else {
      this.vuTarget = 0;
    }

    // Loudness in dB (-50..-10 mapped to 0..1). `level` saturates near 1 on
    // ordinary music, the raw RMS keeps its real range.
    const loud = frame.rms !== undefined ? clamp01((20 * Math.log10(frame.rms + 1e-5) + 50) / 40) : instant * 0.8;
    // ~1 s average so single beats do not flicker the children.
    this.feel += (loud - this.feel) * 0.06;
    if (instant > 0.02) this.learn(this.feel);

    // Hits are bass onsets: the bass jumping above where it has been lately.
    let bass = 0;
    for (let i = 0; i < 14; i += 1) bass += this.specTarget[i];
    bass /= 14;
    const onset = bass - this.bassEma;
    if (!this.reduced && bass > BASS_MIN && onset > BASS_ONSET && this.tick - this.lastHit > HIT_GAP) {
      const strength = clamp01(0.4 + (onset - BASS_ONSET) / 0.2);
      this.hitPending = strength;
      this.lastHit = this.tick;
    }
    this.bassEma += (bass - this.bassEma) * 0.08;

    if (this.sleeping && (instant > 0.02 || frame.bands.some((b) => b > 0.04))) {
      this.sleeping = false;
      this.kick();
    }
  }

  private fillSpectrum(frame: PlaybackFrame): void {
    const src = frame.spectrum && frame.spectrum.length > 3 ? frame.spectrum : spreadBands(frame.bands);
    let peak = 0;
    for (let i = 0; i < BINS; i += 1) {
      const f = (i / (BINS - 1)) * (src.length - 1);
      const i0 = Math.floor(f);
      const v = lerp(src[i0] ?? 0, src[Math.min(src.length - 1, i0 + 1)] ?? 0, f - i0);
      this.specTarget[i] = v;
      if (v > peak) peak = v;
    }
    // Gentle auto-gain: quiet songs still move, loud ones do not clip.
    this.gainRef = Math.max(0.42, this.gainRef * 0.9985, peak);
    const norm = 0.86 / this.gainRef;
    for (let i = 0; i < BINS; i += 1) this.specTarget[i] = clamp01(this.specTarget[i] * norm);
  }

  // --------------------------------------- intensity relative to the song

  /** Remember how intense this song has been, forgetting slowly. */
  private learn(value: number): void {
    const decay = 0.5 ** (1 / HIST_HALF_LIFE_FRAMES);
    for (let i = 0; i < HIST_BINS; i += 1) this.hist[i] *= decay;
    this.histMass *= decay;
    this.hist[Math.min(HIST_BINS - 1, Math.floor(clamp01(value) * HIST_BINS))] += 1;
    this.histMass += 1;
    this.histFrames += 1;
  }

  /** Where `value` sits in this song's recent history: 0 = lowest, 1 = highest. */
  private rank(value: number): number {
    if (this.histMass <= 0) return 0;
    const at = clamp01(value) * HIST_BINS;
    const whole = Math.min(HIST_BINS, Math.floor(at));
    let acc = 0;
    for (let i = 0; i < whole; i += 1) acc += this.hist[i];
    if (whole < HIST_BINS) acc += this.hist[whole] * (at - whole);
    return acc / this.histMass;
  }

  /** The loudness value below which `p` of this song's recent history sits. */
  private quantile(p: number): number {
    if (this.histMass <= 0) return 0;
    const goal = this.histMass * clamp01(p);
    let acc = 0;
    for (let i = 0; i < HIST_BINS; i += 1) {
      acc += this.hist[i];
      if (acc >= goal) return (i + 0.5) / HIST_BINS;
    }
    return 1;
  }

  private updateChildren(): void {
    // Relative to this song when it has a real dynamic range; for a flat,
    // constantly loud track the ranking would only amplify noise, so lean on
    // an absolute reference (-26 dB quiet .. -10 dB loud) instead.
    const trust = smooth(this.histFrames / HIST_WARMUP_FRAMES);
    const spreadDb = (this.quantile(0.9) - this.quantile(0.1)) * 40;
    const confidence = trust * smooth((spreadDb - 2) / 5);
    const absolute = clamp01((this.feel * 40 - 24) / 16);
    const relTarget = this.targetLevel < 0.02 ? 0 : lerp(absolute, this.rank(this.feel), confidence);
    this.rel += (relTarget - this.rel) * (relTarget > this.rel ? 0.14 : 0.06);

    // A song reaching its peak: one quick sweep, then re-arm once it settles.
    if (this.rel < 0.7) this.peakArmed = true;
    if (!this.reduced && this.peakArmed && this.rel > 0.9 && this.tick - this.lastSweep > PEAK_GAP) {
      this.peakArmed = false;
      this.lastSweep = this.tick;
      this.flare = { born: this.tick, strength: 1 };
    }

    const shift = (this.sensitivity - 0.68) * 0.8;
    const slice = Math.floor(BINS / CHILDREN);
    for (let k = 0; k < CHILDREN; k += 1) {
      const child = this.children[k];
      const thr = CHILD_FIRST + k * CHILD_STEP + shift;
      if (this.step(child, this.rel > thr, this.rel < thr - CHILD_RELEASE, 0.07, 0.035)) {
        // Children launch one after another, so a big moment reads as a cascade.
        this.addFlash({ kind: "comet", born: this.tick + k * 7, k, g: -1 });
      }

      // Each child listens to its own slice of the spectrum.
      let sum = 0;
      const from = k * slice;
      for (let i = from; i < from + slice; i += 1) sum += this.specDraw[i];
      const e = clamp01((sum / slice) * 1.7);
      child.energy += (e - child.energy) * 0.25;

      // Grandchildren only exist while their child is well out.
      for (let g = 0; g < GRAND; g += 1) {
        const branch = child.grand[g];
        const gthr = thr + GRAND_FIRST + g * GRAND_STEP;
        const parentOut = child.amt > 0.6;
        this.step(branch, parentOut && this.rel > gthr, !parentOut || this.rel < gthr - CHILD_RELEASE, 0.06, 0.03);
      }
    }
  }

  /**
   * Move one branch toward out/in. Returns true on the frame it starts to peel
   * off from fully tucked in (so a flash only marks a genuine new arrival).
   */
  private step(branch: Branch, wantOut: boolean, wantIn: boolean, rise: number, fall: number): boolean {
    let started = false;
    if (this.never) branch.on = false;
    else if (!branch.on && wantOut) {
      branch.on = true;
      branch.onAt = this.tick;
      started = branch.amt < 0.2;
    } else if (branch.on && wantIn && this.tick - branch.onAt >= MIN_OUT_FRAMES) branch.on = false;
    const goal = branch.on ? 1 : 0;
    branch.amt += (goal - branch.amt) * (goal > branch.amt ? rise : fall);
    if (Math.abs(goal - branch.amt) < 0.003) branch.amt = goal;
    return started && !this.reduced;
  }

  private addFlash(flash: Flash): void {
    this.flashes.push(flash);
    if (this.flashes.length > MAX_FLASHES) this.flashes.shift();
  }

  // ------------------------------------------------------------- loop

  private kick(): void {
    if (!this.active || document.hidden) return;
    if (this.frame && !this.sleeping) return;
    this.sleeping = false;
    if (this.reduced) {
      this.ease();
      this.draw(0);
      return;
    }
    const loop = (now: number) => {
      if (!this.active || document.hidden) {
        this.frame = 0;
        return;
      }
      // Animation speeds are per frame, so hold the pace near 60 fps: a
      // 120 or 144 Hz screen would otherwise run it 2-2.4x too fast and
      // cost 2-2.4x as much.
      if (now - this.lastFrameAt < 15) {
        this.frame = requestAnimationFrame(loop);
        return;
      }
      this.lastFrameAt = now;
      this.ease();
      this.draw(1);
      if (this.sleeping) {
        this.frame = 0;
        return;
      }
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  private ease(): void {
    this.level += (this.targetLevel - this.level) * (this.targetLevel > this.level ? 0.45 : 0.1);

    let peak = this.targetLevel;
    for (let i = 0; i < BINS; i += 1) {
      const target = this.specTarget[i];
      const cur = this.specEase[i];
      this.specEase[i] = cur + (target - cur) * (target > cur ? 0.42 : 0.1);
      peak = Math.max(peak, this.specEase[i]);
    }
    // Spatial smoothing so neighbouring bins read as one silky contour.
    for (let i = 0; i < BINS; i += 1) {
      const a = this.specEase[Math.max(0, i - 1)];
      const b = this.specEase[i];
      const c = this.specEase[Math.min(BINS - 1, i + 1)];
      this.specDraw[i] = a * 0.25 + b * 0.5 + c * 0.25;
    }
    this.vibe += (peak - this.vibe) * (peak > this.vibe ? 0.4 : 0.15);

    const third = Math.floor(BINS / 3);
    let lo = 0;
    let mi = 0;
    let hi = 0;
    for (let i = 0; i < BINS; i += 1) {
      if (i < third) lo += this.specDraw[i];
      else if (i < third * 2) mi += this.specDraw[i];
      else hi += this.specDraw[i];
    }
    this.low += (clamp01((lo / third) * 1.35) - this.low) * 0.3;
    this.mid += (clamp01((mi / third) * 1.5) - this.mid) * 0.3;
    this.high += (clamp01((hi / (BINS - third * 2)) * 1.9) - this.high) * 0.3;

    // Temporal smoothing of the waveform contour.
    const w = this.wave;
    if (w.length > 4) {
      const n = this.waveEase.length;
      for (let i = 0; i < n; i += 1) {
        const f = (i / (n - 1)) * (w.length - 1);
        const i0 = Math.floor(f);
        const raw = lerp(w[i0], w[Math.min(w.length - 1, i0 + 1)], f - i0);
        this.waveEase[i] += (raw - this.waveEase[i]) * 0.3;
      }
    } else {
      for (let i = 0; i < this.waveEase.length; i += 1) this.waveEase[i] *= 0.9;
    }

    this.updateChildren();

    this.seekAmt *= 0.955;
    if (this.seekAmt < 0.002) this.seekAmt = 0;
  }

  private resize(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    if (!rect) return;
    // Faint thin lines gain nothing from a 2x canvas: 1.5x is 44% fewer pixels.
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    this.width = width;
    this.height = height;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.active) this.draw(0);
  }

  private readColors(): void {
    const style = getComputedStyle(document.documentElement);
    const pick = (token: string, key: ColorKey) => {
      const value = style.getPropertyValue(token).trim();
      if (!value) return;
      this.colors[key] = value;
      this.rgb[key] = this.toRgb(value, this.rgb[key]);
    };
    pick("--signal", "signal");
    pick("--struct", "struct");
    pick("--term-magenta", "magenta");
    pick("--term-cyan", "cyan");
    pick("--ok", "ok");
    pick("--danger", "danger");
    const bg = this.toRgb(style.getPropertyValue("--bg-0").trim() || "#08090c", [8, 9, 12]);
    this.light = (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) / 255 > 0.55;
    for (const key of Object.keys(this.colors) as ColorKey[]) {
      const [r, g, b] = this.rgb[key];
      // On a light page the pastel carriers vanish, so deepen them.
      this.tone[key] = this.light ? `rgb(${Math.round(r * 0.78)}, ${Math.round(g * 0.78)}, ${Math.round(b * 0.78)})` : this.colors[key];
    }
  }

  /** Alpha helper: carriers need more weight to read on a light page. */
  private a(alpha: number): number {
    return Math.min(1, alpha * (this.light ? 1.8 : 1));
  }

  /** Let the browser normalise any CSS colour to #rrggbb or rgb(a). */
  private toRgb(color: string, fallback: Rgb): Rgb {
    this.probe.fillStyle = "#000000";
    this.probe.fillStyle = color;
    const out = String(this.probe.fillStyle);
    const hex = out.match(/^#([\da-f]{6})$/i);
    if (hex) {
      const n = Number.parseInt(hex[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const rgb = out.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : fallback;
  }

  private rgba(key: ColorKey, alpha: number): string {
    const [r, g, b] = this.rgb[key];
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  // ------------------------------------------------------------ drawing

  private draw(advance: number): void {
    const { ctx, width, height } = this;
    const life = this.vibe;
    const idle = life < 0.035 && this.seekAmt < 0.02;
    const live = this.flashes.length > 0 || this.flare !== null;

    if (advance && (!idle || live)) this.tick += 1;
    if (this.tick % 45 === 0) this.readColors();
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (advance) this.stepVu();

    if (idle) {
      this.strokeFlat(height * 0.5, "signal", 0.18);
      // Alerts still play in silence: rings and the flare ride a flat line.
      if (live) this.drawFlashes(width, height, [0, width], [height * 0.5, height * 0.5], [0, 0]);
      if (advance && !live && this.level < 0.03 && this.childrenSettled() && this.specQuiet() && this.vuNow === 0) this.sleeping = true;
      return;
    }
    this.drawWaves(width, height, advance > 0);
  }

  private specQuiet(): boolean {
    for (let i = 0; i < BINS; i += 1) if (this.specDraw[i] > 0.04) return false;
    return true;
  }

  private childrenSettled(): boolean {
    for (const child of this.children) {
      if (child.amt > 0.01) return false;
      for (const g of child.grand) if (g.amt > 0.01) return false;
    }
    return true;
  }

  /** The parent wave's offset (px) from the centre line at u, for a phase pair. */
  private parentAt(u: number, pP: number, pQ: number, w: number, scale: number): number {
    const L = this.low;
    const M = this.mid;
    const H = this.high;
    const a =
      Math.sin(TAU * 1.25 * u + pP) * (0.4 + L) +
      Math.sin(TAU * 2.6 * u - pP * 0.8 + 1.3) * (0.14 + M) * 0.5 +
      w * 0.12;
    const b =
      Math.sin(TAU * 1.9 * u - pQ + 0.8) * (0.3 + H * 0.9 + M * 0.3) * 0.55 +
      Math.sin(TAU * 3.7 * u + pQ * 0.9) * (0.1 + H) * 0.25;
    return (a * 0.8 + b) * scale;
  }

  /** Sample positions and the edge envelope. They only change with the width. */
  private gridFor(width: number): Grid {
    if (this.grid && this.grid.width === width) return this.grid;
    const step = Math.max(3, Math.round(width / 200));
    const xs: number[] = [];
    const env: number[] = [];
    const wi: number[] = [];
    const wlen = this.waveEase.length;
    for (let x = 0; x <= width + step; x += step) {
      const px = Math.min(width, x);
      const u = px / width;
      xs.push(px);
      env.push(Math.sin(Math.PI * u) ** 0.75);
      wi.push(Math.min(wlen - 1, Math.round(u * (wlen - 1))));
    }
    const cidx: number[] = [];
    for (let i = 0; i < xs.length; i += 2) cidx.push(i);
    if (cidx[cidx.length - 1] !== xs.length - 1) cidx.push(xs.length - 1);
    this.wsBuf = new Array(xs.length).fill(0);
    this.grid = { width, xs, env, wi, cidx, cxs: cidx.map((i) => xs[i]), cenv: cidx.map((i) => env[i]) };
    return this.grid;
  }

  private drawWaves(width: number, height: number, advance: boolean): void {
    const { ctx } = this;
    // The wave's weight follows how intense the song is right now, plus the
    // bands (so kicks and hats still move it), not the saturated overall level.
    const punch = clamp01(0.15 + 0.55 * this.rel + 0.5 * Math.max(this.low, this.high));
    const life = this.vibe;
    const L = this.low;
    const H = this.high;

    if (advance) {
      this.phaseP += 0.011 + L * 0.05 + punch * 0.015;
      this.phaseQ -= 0.013 + H * 0.055 + punch * 0.015;
      for (let k = 0; k < CHILDREN; k += 1) {
        const child = this.children[k];
        const dir = k % 2 === 0 ? 1 : -1;
        child.phase += dir * (0.012 + k * 0.004 + child.energy * 0.055);
        for (let g = 0; g < GRAND; g += 1) {
          child.grand[g].phase -= dir * (0.02 + g * 0.01 + child.energy * 0.07);
        }
      }
    }


    const mid = height * 0.5;
    const seek = this.seekAmt;
    const calm = Math.max(Math.min(1, life * 2.2), seek);
    const scale = height * (0.09 + punch * 0.22 + (L + H) * 0.07) * calm + seek * height * 0.04;
    // The parent is sampled finely (it carries the audio's detail); the soft
    // waves behind it are smooth, so they use every other point.
    const { xs, env, wi, cxs, cenv, cidx } = this.gridFor(width);
    const wv = this.waveEase;
    const ws = this.wsBuf;
    for (let i = 0; i < xs.length; i += 1) ws[i] = wv[wi[i]];
    const t = this.tick;
    const parent = xs.map((px, i) => {
      const u = px / width;
      const staticNoise =
        seek > 0.01
          ? (Math.sin(TAU * 13 * u + t * 0.9) * 0.55 + Math.sin(TAU * 27 * u - t * 1.4) * 0.35 + Math.sin(TAU * 5 * u + t * 0.4) * 0.4) *
            seek *
            height *
            0.05
          : 0;
      return (this.parentAt(u, this.phaseP, this.phaseQ, ws[i], scale) + staticNoise) * env[i];
    });

    ctx.save();

    // Echo strands: the same wave a little behind in phase. They keep the
    // stage alive at low intensity without adding any weight in the middle.
    for (let j = GHOSTS; j >= 1; j -= 1) {
      const lag = j * 0.75;
      const amp = 0.82 ** j;
      const drift = (j % 2 === 0 ? -1 : 1) * j * height * 0.014;
      const ys = cxs.map(
        (px, i) =>
          mid + drift * cenv[i] + this.parentAt(px / width, this.phaseP - lag, this.phaseQ + lag * 0.8, 0, scale * amp) * cenv[i],
      );
      ctx.strokeStyle = this.tone.signal;
      ctx.lineWidth = 1.1;
      ctx.globalAlpha = this.a((0.3 - j * 0.07) * (0.6 + punch * 0.5));
      ctx.beginPath();
      smoothThrough(ctx, cxs, ys, false);
      ctx.stroke();
    }

    // Children, with their own fainter grandchildren, behind the parent.
    for (let k = CHILDREN - 1; k >= 0; k -= 1) {
      const child = this.children[k];
      if (child.amt < 0.02) continue;
      const amt = smooth(child.amt);
      const dir = k % 2 === 0 ? -1 : 1;
      const lane = (Math.floor(k / 2) + 1) * height * 0.072 * dir;
      const own = height * (0.06 + child.energy * 0.17) * calm;
      const key = CHILD_COLORS[k];
      const ys: number[] = [];
      for (let i = 0; i < cxs.length; i += 1) {
        const u = cxs[i] / width;
        const c =
          Math.sin(TAU * (1.6 + k * 0.85) * u + child.phase) * (0.35 + child.energy) +
          Math.sin(TAU * (3.3 + k * 1.3) * u - child.phase * 0.7) * (0.1 + child.energy) * 0.45;
        const target = c * own * cenv[i] + lane * Math.sqrt(cenv[i]);
        ys.push(mid + lerp(parent[cidx[i]], target, amt));
      }

      for (let g = GRAND - 1; g >= 0; g -= 1) {
        const branch = child.grand[g];
        if (branch.amt < 0.02) continue;
        const gAmt = smooth(branch.amt);
        const gdir = g % 2 === 0 ? -1 : 1;
        const glane = height * 0.05 * gdir * (1 + Math.floor(g / 2) * 0.5);
        const gown = height * (0.025 + child.energy * 0.07) * calm;
        const gys: number[] = [];
        for (let i = 0; i < cxs.length; i += 1) {
          const u = cxs[i] / width;
          const c =
            Math.sin(TAU * (2.4 + k * 0.7 + g * 1.1) * u + branch.phase) * (0.4 + child.energy) +
            Math.sin(TAU * (5.1 + g * 1.7) * u - branch.phase * 0.6) * 0.18;
          gys.push(ys[i] + gAmt * (c * gown * cenv[i] + glane * Math.sqrt(cenv[i])));
        }
        ctx.strokeStyle = this.tone[key];
        ctx.lineWidth = 1;
        ctx.globalAlpha = this.a((0.14 + child.energy * 0.16) * Math.sqrt(gAmt) * Math.sqrt(amt));
        ctx.beginPath();
        smoothThrough(ctx, cxs, gys, false);
        ctx.stroke();
        this.drawComets(k, g, cxs, gys);
      }

      ctx.strokeStyle = this.tone[key];
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = this.a((0.34 + child.energy * 0.3) * Math.sqrt(amt));
      ctx.beginPath();
      smoothThrough(ctx, cxs, ys, false);
      ctx.stroke();
      this.drawComets(k, -1, cxs, ys);
    }

    // Parent
    const ys = parent.map((v) => mid + v);
    ctx.strokeStyle = this.tone.signal;
    ctx.lineWidth = 6;
    ctx.globalAlpha = this.a(0.06);
    ctx.beginPath();
    smoothThrough(ctx, xs, ys, false);
    ctx.stroke();
    ctx.lineWidth = 1.7;
    ctx.globalAlpha = this.a(0.46 + punch * 0.26);
    ctx.beginPath();
    smoothThrough(ctx, xs, ys, false);
    ctx.stroke();

    this.drawFlashes(width, height, xs, ys, parent);
    ctx.restore();
  }

  /**
   * Flash colour. On a dark page it pushes toward a hot, vivid tint; on a
   * light page it deepens toward ink, since white would simply vanish.
   */
  private glow(key: ColorKey, heat: number, alpha: number): string {
    const [r, g, b] = this.rgb[key];
    const m = this.light
      ? (c: number) => Math.round(c * (1 - 0.42 * heat))
      : (c: number) => Math.round(c + (255 - c) * 0.5 * heat);
    return `rgba(${m(r)}, ${m(g)}, ${m(b)}, ${alpha})`;
  }

  private age(born: number, life: number): number {
    return (this.tick - born) / life;
  }

  /** A bright pulse running along a wave, from index `from` toward `to`. */
  private drawRunner(xs: number[], ys: number[], from: number, to: number, key: ColorKey, fade: number, width: number): void {
    const { ctx } = this;
    const dir = to >= from ? 1 : -1;
    const trace = (a: number, b: number) => {
      ctx.beginPath();
      ctx.moveTo(xs[a], ys[a]);
      for (let i = a + dir; dir > 0 ? i <= b : i >= b; i += dir) ctx.lineTo(xs[i], ys[i]);
    };
    const at = (f: number) => Math.round(from + (to - from) * f);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    trace(from, to);
    ctx.strokeStyle = this.glow(key, 0.5, (this.light ? 0.06 : 0.2) * fade);
    ctx.lineWidth = width * 4.5;
    ctx.stroke();
    for (const [f, alpha, w] of [
      [0, 0.3, 1.1],
      [0.4, 0.7, 1.5],
      [0.75, 1, 2],
    ] as const) {
      trace(at(f), to);
      ctx.strokeStyle = this.glow(key, 0.75, alpha * fade);
      ctx.lineWidth = width * w;
      ctx.stroke();
    }
    // A tight bright head: no soft blob, just a clean point of light.
    ctx.beginPath();
    ctx.arc(xs[to], ys[to], width * 0.75, 0, TAU);
    ctx.fillStyle = this.glow(key, 1, fade);
    ctx.fill();
  }

  /** A comet racing along a wave the moment it splits off its parent. */
  private drawComets(k: number, g: number, xs: number[], ys: number[]): void {
    const { ctx } = this;
    const key = CHILD_COLORS[k];
    for (const f of this.flashes) {
      if (f.kind !== "comet" || f.k !== k || f.g !== g) continue;
      const t = this.age(f.born, COMET_LIFE);
      if (t < 0 || t >= 1) continue;
      const n = xs.length;
      const e = 1 - (1 - t) ** 2;
      const reverse = (k + g + 1) % 2 === 0;
      const headIdx = Math.floor(e * (n - 1));
      const lo = Math.max(0, headIdx - Math.floor(n * 0.3));
      const map = (i: number) => (reverse ? n - 1 - i : i);
      // Re-index so the runner always travels forward along its slice.
      const sx: number[] = [];
      const sy: number[] = [];
      for (let i = lo; i <= headIdx; i += 1) {
        sx.push(xs[map(i)]);
        sy.push(ys[map(i)]);
      }
      if (sx.length < 2) continue;
      ctx.save();
      ctx.globalCompositeOperation = this.light ? "source-over" : "lighter";
      this.drawRunner(sx, sy, 0, sx.length - 1, key, 1 - t * t, 2.1);
      ctx.restore();
    }
  }

  /** Hit pulses, alert rings and the parent flare. Short, vivid, mode-aware. */
  private drawFlashes(width: number, height: number, xs: number[], ys: number[], parent: number[]): void {
    const { ctx } = this;
    const n = xs.length;
    ctx.save();
    ctx.globalCompositeOperation = this.light ? "source-over" : "lighter";

    // A hit: two thin pulses leave the strongest swing of the parent.
    if (this.hitPending > 0) {
      let best = Math.floor(n / 2);
      let top = 0;
      for (let i = Math.floor(n * 0.15); i < Math.floor(n * 0.85); i += 1) {
        const a = Math.abs(parent[i]);
        if (a > top) {
          top = a;
          best = i;
        }
      }
      const strength = this.hitPending;
      const u = best / (n - 1);
      this.addFlash({ kind: "run", born: this.tick, u, strength });
      this.hitPending = 0;
    }

    // Flare: the parent itself lights up in colour for a beat.
    if (this.flare) {
      const t = this.age(this.flare.born, FLARE_LIFE);
      if (t >= 1) this.flare = null;
      else if (t >= 0) {
        const f = (1 - t) ** 1.5 * this.flare.strength;
        ctx.beginPath();
        smoothThrough(ctx, xs, ys, false);
        const flareKey = this.flare.key ?? "signal";
        ctx.strokeStyle = this.glow(flareKey, 0.9, 0.2 * f);
        ctx.lineWidth = 12;
        ctx.stroke();
        ctx.strokeStyle = this.glow(flareKey, 0.9, 0.95 * f);
        ctx.lineWidth = 2.2 + f * 1.8;
        ctx.stroke();
      }
    }

    for (const f of this.flashes) {
      if (f.kind === "run") {
        const t = this.age(f.born, RUN_LIFE);
        if (t < 0 || t >= 1) continue;
        const e = 1 - (1 - t) ** 2.2;
        const i0 = Math.round(f.u * (n - 1));
        const tail = Math.floor(n * 0.14);
        const fade = 1 - t ** 2;
        const lineW = 1.7 + f.strength * 0.5;
        for (const dir of [1, -1]) {
          const span = dir > 0 ? n - 1 - i0 : i0;
          const reach = Math.floor(e * span);
          const head = i0 + dir * reach;
          const back = i0 + dir * Math.max(0, reach - tail);
          if (head === back) continue;
          this.drawRunner(xs, ys, back, head, "signal", fade, lineW);
        }
      } else if (f.kind === "ring") {
        const t = this.age(f.born + f.delay, f.life);
        if (t < 0 || t >= 1) continue;
        const e = 1 - (1 - t) ** 2.2;
        const rx = f.size * e * 1.5 + 2;
        const ry = f.size * e * 0.45 + 1;
        ctx.beginPath();
        ctx.ellipse(f.u * width, f.y ?? height * 0.5, rx, ry, 0, 0, TAU);
        ctx.strokeStyle = this.glow(f.key, 0.7, (1 - t) ** 1.1);
        ctx.lineWidth = lerp(3.4, 0.8, t);
        ctx.stroke();
      }
    }
    ctx.restore();
    this.flashes = this.flashes.filter((f) => {
      const life = f.kind === "comet" ? COMET_LIFE : f.kind === "run" ? RUN_LIFE : f.life + f.delay;
      return this.age(f.born, life) < 1;
    });
  }

  private strokeFlat(y: number, key: ColorKey, alpha: number): void {
    const { ctx, width } = this;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.strokeStyle = this.rgba(key, alpha);
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
}

/** Stretch the 7 coarse bands over a spectrum when the shell is older. */
function spreadBands(bands: number[]): number[] {
  const out: number[] = [];
  const n = 24;
  for (let i = 0; i < n; i += 1) {
    const f = (i / (n - 1)) * (bands.length - 1);
    const i0 = Math.floor(f);
    out.push(lerp(bands[i0] ?? 0, bands[Math.min(bands.length - 1, i0 + 1)] ?? 0, smooth(f - i0)));
  }
  return out;
}

/** Quadratic midpoint curve through points: smooth without overshoot. */
function smoothThrough(ctx: CanvasRenderingContext2D, xs: number[], ys: number[], connect: boolean): void {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return;
  if (connect) ctx.lineTo(xs[0], ys[0]);
  else ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < n - 1; i += 1) {
    ctx.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[i + 1]) / 2, (ys[i] + ys[i + 1]) / 2);
  }
  ctx.lineTo(xs[n - 1], ys[n - 1]);
}
