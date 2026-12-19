/**
 * The swarm's master, drawn as a Toybox blob with a face: it wobbles, blinks,
 * looks toward the mouse, turns busy (red, quick wobble, thinking dots) while
 * the master plans, and pops with a grin when something good happens.
 *
 * Same API as the old Orb: element, setEnergy(0..1), pulse(amount), start(), stop().
 */
export class Blob {
  readonly element: HTMLElement;
  private readonly eyes: HTMLElement[];
  private energy = 0.2;
  private running = false;
  private happyTimer: number | null = null;
  private lookFrame: number | null = null;
  private lastMove: PointerEvent | null = null;
  private readonly onMove = (event: PointerEvent) => {
    this.lastMove = event;
    if (this.lookFrame !== null) return;
    this.lookFrame = requestAnimationFrame(() => {
      this.lookFrame = null;
      if (this.lastMove) this.look(this.lastMove);
    });
  };

  constructor(className = "") {
    this.element = document.createElement("div");
    this.element.className = `tb-blob ${className}`.trim();
    this.element.setAttribute("aria-hidden", "true");
    this.element.innerHTML =
      '<div class="tb-blob-body"></div>' +
      '<div class="tb-blob-face">' +
      '<div class="tb-blob-eyes"><span class="tb-blob-eye"><i></i></span><span class="tb-blob-eye"><i></i></span></div>' +
      '<span class="tb-blob-cheek is-l"></span><span class="tb-blob-cheek is-r"></span>' +
      '<span class="tb-blob-mouth"></span>' +
      "</div>" +
      '<div class="tb-blob-think"><i></i><i></i><i></i></div>';
    this.eyes = Array.from(this.element.querySelectorAll<HTMLElement>(".tb-blob-eye i"));
  }

  /** 0 calm … 1 flat out. Above 0.6 the blob looks busy. */
  setEnergy(value: number): void {
    this.energy = Math.max(0, Math.min(1, value));
    this.element.classList.toggle("is-busy", this.energy > 0.6);
  }

  /** A reaction: small amounts bounce, big ones grin and pop. */
  pulse(amount = 0.35): void {
    const el = this.element;
    const cls = amount >= 0.5 ? "is-happy" : "is-bump";
    el.classList.remove("is-bump");
    void el.offsetWidth;
    el.classList.add(cls);
    if (cls === "is-happy") {
      if (this.happyTimer !== null) window.clearTimeout(this.happyTimer);
      this.happyTimer = window.setTimeout(() => {
        this.happyTimer = null;
        el.classList.remove("is-happy");
      }, 1400);
    } else {
      window.setTimeout(() => el.classList.remove("is-bump"), 500);
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.element.classList.remove("is-paused");
    window.addEventListener("pointermove", this.onMove, { passive: true });
  }

  stop(): void {
    this.running = false;
    this.element.classList.add("is-paused");
    window.removeEventListener("pointermove", this.onMove);
  }

  private look(event: PointerEvent): void {
    const r = this.element.getBoundingClientRect();
    if (!r.width) return;
    const dx = event.clientX - (r.left + r.width / 2);
    const dy = event.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) || 1;
    const reach = Math.min(1, d / 300);
    // Percent of the pupil, so it reads the same on the big idle blob and the small live one.
    const x = (dx / d) * reach * 42;
    const y = (dy / d) * reach * 34;
    for (const eye of this.eyes) eye.style.transform = `translate(${x.toFixed(1)}%, ${y.toFixed(1)}%)`;
  }
}
