/**
 * The swarm's orb: a soft, living blob that stands for the master agent.
 *
 * Drawn on a canvas in the active palette's colours (--signal, --struct),
 * so it follows the theme. `energy` (0..1) makes it move faster and wobble
 * more: calm when idle, lively while the master works or the user types.
 */

type Rgb = [number, number, number];

const probe = document.createElement("canvas").getContext("2d");

function toRgb(color: string, fallback: Rgb): Rgb {
  if (!probe || !color) return fallback;
  probe.fillStyle = "#000";
  probe.fillStyle = color.trim();
  const value = String(probe.fillStyle);
  if (value.startsWith("#") && value.length === 7) {
    return [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
  }
  const match = value.match(/rgba?\(([^)]+)\)/);
  if (match) {
    const [r, g, b] = match[1].split(",").map((part) => parseFloat(part));
    return [r, g, b];
  }
  return fallback;
}

function rgba([r, g, b]: Rgb, a: number): string {
  return `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${a})`;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export class Orb {
  readonly element: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private frame: number | null = null;
  private running = false;
  private time = Math.random() * 100;
  private last = 0;
  private energy = 0;
  private target = 0;
  private kick = 0;
  private colorsAt = 0;
  private signal: Rgb = [228, 177, 90];
  private struct: Rgb = [138, 164, 200];
  private light = false;
  private readonly still = window.matchMedia("(prefers-reduced-motion: reduce)");

  constructor(className = "") {
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.element = document.createElement("div");
    this.element.className = `orb ${className}`.trim();
    this.element.setAttribute("aria-hidden", "true");
    this.element.append(this.canvas);
  }

  /** 0 = calm, 1 = busy. Eased, so changes never jump. */
  setEnergy(value: number): void {
    this.target = Math.max(0, Math.min(1, value));
  }

  /** A short burst, e.g. on a keystroke or a new message. */
  pulse(amount = 0.35): void {
    this.kick = Math.min(1, this.kick + amount);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.colorsAt = 0;
    const loop = (now: number) => {
      if (!this.running) return;
      this.draw(now);
      this.frame = this.still.matches ? null : requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  private readColors(now: number): void {
    if (now - this.colorsAt < 1500) return;
    this.colorsAt = now;
    const style = getComputedStyle(document.documentElement);
    this.signal = toRgb(style.getPropertyValue("--signal"), this.signal);
    this.struct = toRgb(style.getPropertyValue("--struct"), this.struct);
    this.light = document.body.classList.contains("is-light");
  }

  private draw(now: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const size = Math.max(8, Math.round(this.element.clientWidth));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.round(size * dpr);
    if (this.canvas.width !== px || this.canvas.height !== px) {
      this.canvas.width = px;
      this.canvas.height = px;
    }
    this.readColors(now);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.energy += (this.target - this.energy) * Math.min(1, dt * 2.2);
    this.kick *= Math.pow(0.12, dt);
    const e = Math.min(1, this.energy + this.kick * 0.8);
    this.time += dt * (0.45 + e * 1.4);
    const t = this.time;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const c = size / 2;
    const R = size * 0.34 * (1 + this.kick * 0.04);
    const amp = 0.55 + e * 0.9;

    // Soft halo.
    const halo = ctx.createRadialGradient(c, c, R * 0.6, c, c, R * 1.45);
    halo.addColorStop(0, rgba(mix(this.signal, this.struct, 0.5), this.light ? 0.16 : 0.22 + e * 0.1));
    halo.addColorStop(1, rgba(this.struct, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, size, size);

    // The body: a closed curve whose radius drifts with a few slow waves.
    const points = 72;
    ctx.beginPath();
    for (let i = 0; i <= points; i += 1) {
      const a = (i / points) * Math.PI * 2;
      const wave =
        0.05 * Math.sin(3 * a + t * 0.9) + 0.035 * Math.sin(5 * a - t * 1.25) + 0.03 * Math.sin(2 * a + t * 0.55 + 1.3);
      const r = R * (1 + amp * wave);
      const x = c + Math.cos(a) * r;
      const y = c + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.save();
    ctx.clip();

    const base = ctx.createLinearGradient(c - R, c - R, c + R, c + R);
    const deep: Rgb = this.light ? [255, 255, 255] : [8, 8, 12];
    base.addColorStop(0, rgba(mix(this.struct, deep, this.light ? 0.15 : 0.45), 1));
    base.addColorStop(1, rgba(mix(this.signal, deep, this.light ? 0.1 : 0.35), 1));
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);

    // Two drifting lobes of colour inside, blended for depth.
    ctx.globalCompositeOperation = this.light ? "source-over" : "screen";
    const lobes: Array<[Rgb, number, number, number]> = [
      [this.signal, 0.7, 0.9, 0],
      [this.struct, 1.1, 0.6, 2.1],
      [mix(this.signal, this.struct, 0.5), 0.5, 1.3, 4.2],
    ];
    for (const [color, sx, sy, phase] of lobes) {
      const lx = c + Math.cos(t * sx + phase) * R * 0.45;
      const ly = c + Math.sin(t * sy + phase) * R * 0.45;
      const lobe = ctx.createRadialGradient(lx, ly, 0, lx, ly, R * 0.95);
      lobe.addColorStop(0, rgba(color, this.light ? 0.55 : 0.62));
      lobe.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = lobe;
      ctx.fillRect(0, 0, size, size);
    }
    ctx.globalCompositeOperation = "source-over";

    // Light from the top left, shade at the bottom right.
    const shine = ctx.createRadialGradient(c - R * 0.4, c - R * 0.5, 0, c - R * 0.4, c - R * 0.5, R * 1.1);
    shine.addColorStop(0, "rgba(255, 255, 255, 0.26)");
    shine.addColorStop(0.45, "rgba(255, 255, 255, 0.04)");
    shine.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = shine;
    ctx.fillRect(0, 0, size, size);
    const shade = ctx.createRadialGradient(c + R * 0.5, c + R * 0.6, R * 0.2, c + R * 0.5, c + R * 0.6, R * 1.3);
    shade.addColorStop(0, "rgba(0, 0, 0, 0.28)");
    shade.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, size, size);
    ctx.restore();
  }
}
