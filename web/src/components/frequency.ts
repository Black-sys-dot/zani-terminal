import { VU_SCALE, VU_SWEEP, vuPosition } from "../vu";
import { reconcile, el } from "../dom";
import { icons } from "../icons";
import { callsign, relativeTime, type MCModel, type MCPane, type MCStatus, type MCWorkspace } from "./mission-control";

/**
 * Frequency UI theme: a radio receiver for agents.
 *
 * One terminal fills the speaker. Every other agent is a station on the dial,
 * grouped into bands (workspaces). A ticker along the bottom carries the last
 * line from the stations you are not hearing.
 *
 * This component only renders a model built by the app. It never starts or
 * owns sessions.
 */

export type FQModel = MCModel & {
  /** `${workspaceId}:${index}` of the station in the speaker. */
  tunedKey: string | null;
};

export type FQHandlers = {
  onTune: (workspaceId: string, index: number) => void;
  onTuneBy: (delta: number) => void;
  onPower: () => void;
  onEditBand: (workspaceId: string) => void;
  onNewWorkspace: () => void;
  onPalette: () => void;
  onSettings: () => void;
  onZen: () => void;
  /** Jump to the next station that needs you. */
  onScan: () => void;
  /** The dial moved to another station (for the tuning animation). */
  onSeek?: () => void;
  /** A station started waiting for you; `tuned` if it is the one in the speaker. */
  onAlert?: (tuned: boolean) => void;
};

type Station = {
  key: string;
  workspaceId: string;
  index: number;
  bandIndex: number;
  pane: MCPane;
  tuned: boolean;
};

type Band = {
  workspace: MCWorkspace;
  bandIndex: number;
  listening: boolean;
  stations: Station[];
};

const STATUS_WORD: Record<MCStatus, string> = {
  working: "On air",
  waiting: "Calling you",
  idle: "Standing by",
  connecting: "Warming up",
  starting: "Warming up",
  off: "Off air",
  exited: "Signed off",
  lost: "No carrier",
  missing: "No station",
};

const LIVE: ReadonlySet<MCStatus> = new Set([
  "working",
  "waiting",
  "idle",
  "connecting",
  "starting",
  "lost",
]);

/** A stable FM frequency for a seat on the dial, 88.1–107.9. */
export function carrierMhz(bandIndex: number, stationIndex: number): string {
  const slot = bandIndex * 8 + stationIndex;
  const tenths = 881 + ((slot * 17) % 199);
  return (tenths / 10).toFixed(1);
}

function strength(activity: number[], status: MCStatus): number {
  if (status === "off" || status === "missing" || status === "exited") return 0;
  const sum = activity.slice(-6).reduce((total, value) => total + value, 0);
  if (status === "working" || status === "waiting") {
    if (sum < 4) return 2;
  }
  if (sum <= 0) return status === "idle" ? 1 : 0;
  if (sum < 8) return 2;
  if (sum < 24) return 3;
  if (sum < 70) return 4;
  return 5;
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

/** The brand mark: a tapered wave and its child in a lens, the theme's own motif. */
/** Printed tuning scale: a tick every half MHz, taller every 2, numbered every 4. */
function scaleMarks(): HTMLElement[] {
  const marks: HTMLElement[] = [];
  for (let half = 0; half <= 40; half += 1) {
    const mhz = 88 + half / 2;
    const kind = half % 8 === 0 ? "major" : half % 4 === 0 ? "mid" : half % 2 === 0 ? "whole" : "half";
    const tick = el("i", { class: `fq-tick is-${kind}` });
    tick.style.left = `${(half / 40) * 100}%`;
    marks.push(tick);
    if (kind === "major") {
      const label = el("b", { class: "fq-tick-label", text: String(mhz) });
      label.style.left = `${(half / 40) * 100}%`;
      marks.push(label);
    }
  }
  return marks;
}

/** A flat loudness gauge in the UI's own colours: a thin arc, a red zone, a needle. */
function vuMeterSvg(): string {
  const cx = 50;
  const cy = 50;
  const at = (r: number, pos: number): string => {
    const a = ((-VU_SWEEP + pos * VU_SWEEP * 2) * Math.PI) / 180;
    return `${(cx + r * Math.sin(a)).toFixed(2)} ${(cy - r * Math.cos(a)).toFixed(2)}`;
  };
  const zero = vuPosition(0);
  let ticks = "";
  for (const [db] of VU_SCALE) {
    ticks += `<path class="fq-vu-tick${db > 0 ? " is-hot" : ""}" d="M ${at(32, vuPosition(db))} L ${at(36, vuPosition(db))}"/>`;
  }
  return `<svg viewBox="0 0 100 56" preserveAspectRatio="xMidYMid meet" focusable="false">
    <path class="fq-vu-arc" d="M ${at(41, 0)} A 41 41 0 0 1 ${at(41, zero)}"/>
    <path class="fq-vu-hot" d="M ${at(41, zero)} A 41 41 0 0 1 ${at(41, 1)}"/>
    ${ticks}
    <g class="fq-vu-needle" style="transform-box:view-box;transform-origin:${cx}px ${cy}px;transform:rotate(${-VU_SWEEP}deg)"><line x1="${cx}" y1="${cy}" x2="${cx}" y2="13"/></g>
    <circle class="fq-vu-hub" cx="${cx}" cy="${cy}" r="3"/>
  </svg>`;
}

function brandMark(): string {
  const wave = (cycles: number, amp: number, phase: number): string => {
    let d = "";
    for (let i = 0; i <= 48; i += 1) {
      const u = i / 48;
      const x = 5.5 + u * 25;
      const env = Math.sin(Math.PI * u) ** 0.8;
      const y = 18 - Math.sin(u * Math.PI * 2 * cycles + phase) * amp * env;
      d += `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)} `;
    }
    return d;
  };
  const dotX = 5.5 + 25 / 6;
  const dotY = 18 - 9 * Math.sin(Math.PI / 6) ** 0.8;
  return (
    '<svg viewBox="0 0 36 36" aria-hidden="true">' +
    '<circle class="fq-mark-ring" cx="18" cy="18" r="16.4"/>' +
    `<path class="fq-mark-kid" d="${wave(2.5, 6, 1.2)}"/>` +
    `<path class="fq-mark-wave" d="${wave(1.5, 9, 0)}"/>` +
    `<circle class="fq-mark-dot" cx="${dotX.toFixed(2)}" cy="${dotY.toFixed(2)}" r="1.8"/>` +
    "</svg>"
  );
}

const GLYPHS = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789#%";

/** Characters resolve left to right as `progress` goes 0 to 1. */
function scramble(final: string, progress: number): string {
  let out = "";
  for (let i = 0; i < final.length; i += 1) {
    const ch = final[i];
    if (ch === " " || i / Math.max(1, final.length) < progress * 1.15) out += ch;
    else out += GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
  }
  return out;
}

const REDUCED_MOTION = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Frequency {
  readonly face: HTMLElement;
  readonly ticker: HTMLElement;

  private readonly handlers: FQHandlers;
  private readonly mhz: HTMLElement;
  private readonly sign: HTMLElement;
  private readonly status: HTMLElement;
  private readonly sub: HTMLElement;
  private readonly lcd: HTMLElement;
  private readonly meterBars: HTMLElement[];
  private readonly meter: HTMLElement;
  private readonly needle: HTMLElement;
  private readonly vu: HTMLElement;
  private readonly vuNeedle: SVGElement;
  private readonly power: HTMLButtonElement;
  private readonly powerIcon: HTMLElement;
  private readonly zenBtn: HTMLButtonElement;
  private readonly dial: HTMLElement;
  private readonly wire: HTMLElement;
  private readonly incoming: HTMLButtonElement;
  private tickerSig = "\0";
  private lastTuned = "";
  private seen = new Map<string, MCStatus>();
  private seenReady = false;
  private latestIncoming = "";
  private noticeUntil = 0;
  private noticeTimer = 0;
  private seeking = false;
  private seekFrame = 0;
  private seekTarget = { mhz: "— —", sign: "NO CARRIER" };

  constructor(handlers: FQHandlers) {
    this.handlers = handlers;

    this.mhz = el("span", { class: "fq-mhz", text: "— —" });
    this.sign = el("span", { class: "fq-sign", text: "NO CARRIER" });
    this.status = el("span", { class: "fq-status", text: "Standby" });
    this.sub = el("span", { class: "fq-sub", text: "Open a workspace to put a station on the dial." });
    this.meterBars = Array.from({ length: 5 }, () => el("i"));
    this.meter = el("span", {
      class: "fq-meter",
      attrs: { "aria-hidden": "true" },
      children: this.meterBars,
    });
    this.incoming = el("button", { class: "fq-incoming", attrs: { type: "button" } });
    this.incoming.addEventListener("click", () => {
      const ws = this.incoming.dataset.ws;
      const index = Number(this.incoming.dataset.index);
      if (ws && this.incoming.dataset.index !== undefined && Number.isInteger(index)) this.handlers.onTune(ws, index);
    });
    this.lcd = el("div", {
      class: "fq-lcd",
      attrs: { "data-status": "off" },
      children: [
        el("div", {
          class: "fq-lcd-main",
          children: [
            el("span", { class: "fq-freq", children: [this.mhz, el("span", { class: "fq-unit", text: "MHz" })] }),
            this.sign,
            this.status,
            this.meter,
          ],
        }),
        this.sub,
        this.incoming,
      ],
    });

    const tune = (label: string, icon: string, delta: number) => {
      const btn = el("button", {
        class: "fq-tune",
        html: icon,
        attrs: { type: "button", title: label, "aria-label": label },
      });
      btn.addEventListener("click", () => this.handlers.onTuneBy(delta));
      return btn;
    };

    const scan = el("button", {
      class: "fq-tune fq-scan",
      html: icons.scan,
      attrs: { type: "button", title: "Scan for a station that needs you (Ctrl+Shift+S)", "aria-label": "Scan for a station that needs you" },
    });
    scan.addEventListener("click", () => this.handlers.onScan());

    this.powerIcon = el("span", { class: "fq-power-icon", html: icons.play });
    this.power = el("button", {
      class: "fq-power",
      attrs: { type: "button", title: "Start this station", "aria-label": "Start this station" },
      children: [this.powerIcon],
    });
    this.power.addEventListener("click", () => this.handlers.onPower());

    const tool = (label: string, icon: string, run: () => void) => {
      const btn = el("button", {
        class: "icon-btn fq-tool",
        html: icon,
        attrs: { type: "button", title: label, "aria-label": label },
      });
      btn.addEventListener("click", run);
      return btn;
    };

    this.zenBtn = tool("Zen mode (Ctrl+Shift+Z)", icons.zen, () => this.handlers.onZen());

    this.dial = el("div", {
      class: "fq-dial",
      attrs: { role: "listbox", "aria-label": "Stations" },
    });
    this.dial.addEventListener(
      "wheel",
      (event) => {
        if (this.dial.scrollWidth <= this.dial.clientWidth) return;
        if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        event.preventDefault();
        this.dial.scrollLeft += event.deltaY;
      },
      { passive: false },
    );

    this.needle = el("i", { class: "fq-dial-needle" });
    const ruler = el("div", {
      class: "fq-scale",
      attrs: { "aria-hidden": "true" },
      children: [el("div", { class: "fq-scale-track", children: [...scaleMarks(), this.needle] })],
    });
    this.vu = el("div", { class: "fq-vu", html: vuMeterSvg(), attrs: { "aria-hidden": "true", title: "Loudness of what is playing on this computer" } });
    this.vuNeedle = this.vu.querySelector<SVGElement>(".fq-vu-needle")!;

    this.face = el("header", {
      class: "fq-face",
      attrs: { "aria-label": "Frequency receiver" },
      children: [
        el("div", {
          class: "fq-top",
          children: [
            el("div", {
              class: "fq-brand",
              children: [
                el("span", { class: "fq-mark", html: brandMark(), attrs: { "aria-hidden": "true" } }),
                el("span", {
                  class: "fq-brand-copy",
                  children: [el("strong", { text: "Frequency" })],
                }),
              ],
            }),
            this.lcd,
            this.vu,
            el("div", {
              class: "fq-tools",
              children: [
                tune("Previous station (Ctrl+Shift+←)", icons.chevronLeft, -1),
                tune("Next station (Ctrl+Shift+→)", icons.chevronRight, 1),
                scan,
                this.power,
                el("span", { class: "fq-tool-gap" }),
                tool("New workspace", icons.plus, () => this.handlers.onNewWorkspace()),
                tool("Command palette (Ctrl+Shift+K)", icons.search, () => this.handlers.onPalette()),
                tool("Settings (Ctrl+,)", icons.settings, () => this.handlers.onSettings()),
                this.zenBtn,
              ],
            }),
          ],
        }),
        el("div", { class: "fq-well", children: [ruler, this.dial] }),
      ],
    });

    this.wire = el("div", { class: "fq-wire" });
    this.ticker = el("footer", {
      class: "fq-ticker",
      attrs: { "aria-label": "Other stations" },
      children: [el("span", { class: "fq-wire-label", text: "Wire" }), this.wire],
    });
  }

  setZen(on: boolean): void {
    this.zenBtn.classList.toggle("is-active", on);
    this.zenBtn.setAttribute("aria-pressed", String(on));
  }

  render(model: FQModel): void {
    const bands = this.bands(model);
    const tuned = this.findTuned(bands, model.tunedKey);
    const switched = Boolean(model.tunedKey && this.lastTuned && model.tunedKey !== this.lastTuned);
    this.detectAlerts(bands);
    this.renderReadout(tuned, bands, switched);
    this.renderIncoming(bands);
    this.renderDial(bands);
    this.renderTicker(bands, model.tunedKey);
    if (switched) this.handlers.onSeek?.();
    if (model.tunedKey && model.tunedKey !== this.lastTuned) {
      this.lastTuned = model.tunedKey;
      const node = this.dial.querySelector<HTMLElement>(`[data-key="${CSS.escape(model.tunedKey)}"]`);
      node?.scrollIntoView({ inline: "center", block: "nearest" });
    }
  }

  private bands(model: FQModel): Band[] {
    return model.workspaces.map((workspace, bandIndex) => ({
      workspace,
      bandIndex,
      listening: workspace.workspace.id === model.activeWorkspaceId,
      stations: workspace.panes.map((pane) => ({
        key: `${workspace.workspace.id}:${pane.index}`,
        workspaceId: workspace.workspace.id,
        index: pane.index,
        bandIndex,
        pane,
        tuned: `${workspace.workspace.id}:${pane.index}` === model.tunedKey,
      })),
    }));
  }

  private findTuned(bands: Band[], tunedKey: string | null): Station | null {
    if (!tunedKey) return null;
    for (const band of bands) {
      const station = band.stations.find((item) => item.key === tunedKey);
      if (station) return station;
    }
    return null;
  }

  private renderReadout(tuned: Station | null, bands: Band[], animate = false): void {
    if (!tuned) {
      this.lcd.dataset.status = "off";
      this.setReadout("— —", "NO CARRIER", false);
      this.status.textContent = "Standby";
      this.sub.textContent = bands.length
        ? "Pick a station on the dial."
        : "Open a workspace to put a station on the dial.";
      this.paintMeter(0, false);
      this.paintPower(null);
      return;
    }
    const { pane, bandIndex, index } = tuned;
    const band = bands[bandIndex];
    const live = LIVE.has(pane.status);
    this.lcd.dataset.status = pane.status;
    this.setReadout(carrierMhz(bandIndex, index), callsign(pane.agentName, index), animate);
    this.status.textContent = STATUS_WORD[pane.status];
    const when = pane.lastActivity ? relativeTime(pane.lastActivity) : live ? "on the air" : "silent";
    const line = pane.line ? clip(pane.line, 88) : "";
    const where = `${pane.agentName} · ${band?.workspace.workspace.name ?? "Band"} · ${when}`;
    this.sub.textContent = line ? `${where} — ${line}` : where;
    this.sub.title = pane.line || where;
    this.paintMeter(strength(pane.activity, pane.status), pane.status === "waiting");
    this.paintPower(pane);
  }

  /** Set the frequency and callsign; on a station change they spin and decode. */
  private setReadout(mhz: string, sign: string, animate: boolean): void {
    this.seekTarget = { mhz, sign };
    if (animate && !REDUCED_MOTION) {
      this.runSeek();
      return;
    }
    if (this.seeking) return;
    this.showMhz(mhz);
    this.sign.textContent = sign;
  }

  /** The digits and the needle always say the same frequency. */
  private showMhz(text: string): void {
    this.mhz.textContent = text;
    const value = Number.parseFloat(text);
    if (Number.isFinite(value)) {
      this.needle.style.left = `${((Math.min(108, Math.max(88, value)) - 88) / 20) * 100}%`;
      this.needle.classList.add("is-on");
    } else {
      this.needle.classList.remove("is-on");
    }
  }

  /** Needle on the loudness meter, 0 (rest) to 1 (full scale). */
  setVu(value: number): void {
    const v = Math.max(0, Math.min(1, value));
    this.vuNeedle.style.transform = `rotate(${(-VU_SWEEP + v * VU_SWEEP * 2).toFixed(2)}deg)`;
  }

  private runSeek(): void {
    cancelAnimationFrame(this.seekFrame);
    const from = Number.parseFloat(this.mhz.textContent ?? "");
    const started = performance.now();
    const duration = 480;
    this.seeking = true;
    this.lcd.classList.add("is-seeking");
    const step = (now: number): void => {
      const t = Math.min(1, (now - started) / duration);
      const { mhz, sign } = this.seekTarget;
      const to = Number.parseFloat(mhz);
      if (t < 1) {
        if (Number.isFinite(from) && Number.isFinite(to)) {
          const eased = 1 - (1 - t) ** 3;
          const v = from + (to - from) * eased + Math.sin(t * 20) * (1 - t) * 1.4;
          this.showMhz(Math.min(108, Math.max(88, v)).toFixed(1));
        } else {
          this.showMhz(mhz);
        }
        this.sign.textContent = scramble(sign, t);
        this.seekFrame = requestAnimationFrame(step);
        return;
      }
      this.showMhz(mhz);
      this.sign.textContent = sign;
      this.seeking = false;
      this.lcd.classList.remove("is-seeking");
    };
    this.seekFrame = requestAnimationFrame(step);
  }

  /** Fire the alert the moment a station starts waiting for you. */
  private detectAlerts(bands: Band[]): void {
    const stations = bands.flatMap((band) => band.stations);
    if (this.seenReady) {
      for (const station of stations) {
        const before = this.seen.get(station.key);
        if (before !== undefined && before !== "waiting" && station.pane.status === "waiting") {
          this.latestIncoming = station.key;
          this.handlers.onAlert?.(station.tuned);
        }
      }
    }
    this.seen = new Map(stations.map((station) => [station.key, station.pane.status]));
    this.seenReady = true;
  }

  /** The "Incoming" pill: every other station that is waiting on you. */
  private renderIncoming(bands: Band[]): void {
    if (performance.now() < this.noticeUntil) return;
    const waiting = bands.flatMap((band) => band.stations).filter((station) => !station.tuned && station.pane.status === "waiting");
    this.face.classList.toggle("has-incoming", waiting.length > 0);
    this.incoming.classList.remove("is-quiet");
    if (!waiting.length) {
      this.incoming.classList.remove("is-on");
      return;
    }
    const first = waiting.find((station) => station.key === this.latestIncoming) ?? waiting[0];
    this.incoming.dataset.ws = first.workspaceId;
    this.incoming.dataset.index = String(first.index);
    this.incoming.title = "Tune to the station that needs you";
    const more = waiting.length > 1 ? `  +${waiting.length - 1}` : "";
    this.incoming.replaceChildren(
      el("i"),
      el("span", { text: `CALLING  ${callsign(first.pane.agentName, first.index)}${more}` }),
    );
    this.incoming.classList.add("is-on");
  }

  /** A short message in the pill, e.g. when a scan finds nothing. */
  notice(text: string): void {
    window.clearTimeout(this.noticeTimer);
    this.noticeUntil = performance.now() + 2600;
    this.incoming.removeAttribute("data-ws");
    this.incoming.replaceChildren(el("i"), el("span", { text }));
    this.incoming.classList.add("is-on", "is-quiet");
    this.noticeTimer = window.setTimeout(() => {
      this.noticeUntil = 0;
      this.incoming.classList.remove("is-quiet");
      if (!this.incoming.dataset.ws) this.incoming.classList.remove("is-on");
    }, 2650);
  }

  private paintMeter(level: number, alert: boolean): void {
    this.meter.classList.toggle("is-alert", alert);
    this.meterBars.forEach((bar, i) => bar.classList.toggle("is-lit", i < level));
  }

  private paintPower(pane: MCPane | null): void {
    const live = Boolean(pane && LIVE.has(pane.status));
    const starting = pane?.status === "starting";
    this.power.disabled = !pane || Boolean(starting);
    this.powerIcon.innerHTML = live ? icons.stop : icons.play;
    const label = !pane ? "No station" : live ? "Stop this station" : "Start this station";
    this.power.title = label;
    this.power.setAttribute("aria-label", label);
    this.power.classList.toggle("is-live", live);
  }

  private renderDial(bands: Band[]): void {
    if (!bands.length) {
      this.dial.replaceChildren(
        el("p", { class: "fq-dial-empty", text: "No bands yet. New workspace opens the first carrier." }),
      );
      return;
    }
    for (const child of Array.from(this.dial.children)) {
      if (!(child as HTMLElement).dataset.key) child.remove();
    }
    reconcile(
      this.dial,
      bands,
      (band) => band.workspace.workspace.id,
      (band) => this.createBand(band),
      (node, band) => this.updateBand(node, band),
    );
  }

  private createBand(band: Band): HTMLElement {
    const name = el("button", {
      class: "fq-band-name",
      attrs: { type: "button", title: "Edit this workspace" },
    });
    name.addEventListener("click", () => {
      const id = name.dataset.ws;
      if (!id) return;
      if (name.dataset.mode === "edit") {
        this.handlers.onEditBand(id);
        return;
      }
      const index = Number(name.dataset.index);
      if (name.dataset.index !== undefined && Number.isInteger(index)) this.handlers.onTune(id, index);
    });
    const stations = el("div", { class: "fq-stations" });
    return el("div", {
      class: "fq-band",
      attrs: { role: "group" },
      children: [name, stations],
    });
  }

  private updateBand(node: HTMLElement, band: Band): void {
    const name = node.querySelector<HTMLButtonElement>(".fq-band-name");
    const stations = node.querySelector<HTMLElement>(".fq-stations");
    if (!name || !stations) return;
    const preferred = band.stations.find((station) => LIVE.has(station.pane.status)) ?? band.stations[0];
    name.dataset.ws = band.workspace.workspace.id;
    name.dataset.index = String(preferred?.index ?? 0);
    name.dataset.mode = band.listening ? "edit" : "tune";
    name.title = band.listening ? "Edit this workspace" : "Tune this band";
    name.textContent = band.workspace.workspace.name;
    node.classList.toggle("is-listening", band.listening);
    const hot = band.stations.some(
      (station) => !station.tuned && (station.pane.status === "waiting" || station.pane.unseen),
    );
    node.classList.toggle("is-hot", hot);
    reconcile(
      stations,
      band.stations,
      (station) => station.key,
      (station) => this.createStation(station),
      (button, station) => this.updateStation(button, station),
    );
  }

  private createStation(station: Station): HTMLElement {
    const button = el("button", {
      class: "fq-station",
      attrs: { type: "button", role: "option" },
      children: [
        el("i", { class: "fq-lamp" }),
        el("span", { class: "fq-station-mhz" }),
        el("span", { class: "fq-station-sign" }),
        el("span", { class: "fq-station-name" }),
        el("i", { class: "fq-needle" }),
      ],
    });
    button.addEventListener("click", () => {
      const ws = button.dataset.ws;
      const index = Number(button.dataset.index);
      if (ws && button.dataset.index !== undefined && Number.isInteger(index)) {
        this.handlers.onTune(ws, index);
      }
    });
    return button;
  }

  private updateStation(button: HTMLElement, station: Station): void {
    const { pane } = station;
    button.dataset.ws = station.workspaceId;
    button.dataset.index = String(station.index);
    button.className = `fq-station is-${pane.status}${station.tuned ? " is-tuned" : ""}${pane.unseen && !station.tuned ? " is-fresh" : ""}`;
    button.setAttribute("aria-selected", String(station.tuned));
    const sign = button.querySelector(".fq-station-sign");
    const name = button.querySelector(".fq-station-name");
    const mhz = button.querySelector(".fq-station-mhz");
    if (mhz) mhz.textContent = carrierMhz(station.bandIndex, station.index);
    if (sign) sign.textContent = callsign(pane.agentName, station.index);
    if (name) name.textContent = pane.agentName;
    const detail = pane.line ? clip(pane.line, 120) : STATUS_WORD[pane.status];
    button.title = `${pane.agentName} · ${STATUS_WORD[pane.status]}${detail ? ` — ${detail}` : ""}`;
  }

  private renderTicker(bands: Band[], tunedKey: string | null): void {
    const items = bands.flatMap((band) =>
      band.stations
        .filter((station) => station.key !== tunedKey && station.pane.status !== "missing")
        .map((station) => {
          const word = STATUS_WORD[station.pane.status];
          const line = station.pane.line ? clip(station.pane.line, 72) : word;
          const hot = station.pane.status === "waiting";
          return {
            key: station.key,
            workspaceId: station.workspaceId,
            index: station.index,
            text: `${callsign(station.pane.agentName, station.index)}  ${line}`,
            hot,
          };
        }),
    );
    const sig = items.map((item) => `${item.key}|${item.hot ? "!" : ""}|${item.text}`).join("~");
    if (sig === this.tickerSig) return;
    this.tickerSig = sig;
    if (!items.length) {
      this.wire.classList.add("is-static");
      this.wire.replaceChildren(
        el("p", {
          class: "fq-wire-quiet",
          text: tunedKey ? "Nothing else on the wire." : "The wire is quiet.",
        }),
      );
      return;
    }
    this.wire.classList.remove("is-static");
    const track = el("div", { class: "fq-wire-track" });
    track.style.animationDuration = `${Math.max(22, items.length * 7)}s`;
    for (let copy = 0; copy < 2; copy += 1) {
      const half = el("div", { class: "fq-wire-half", attrs: copy === 1 ? { "aria-hidden": "true" } : {} });
      for (const item of items) {
        const btn = el("button", {
          class: `fq-wire-item${item.hot ? " is-hot" : ""}`,
          text: item.text,
          attrs: { type: "button", title: "Tune to this station" },
        });
        btn.addEventListener("click", () => this.handlers.onTune(item.workspaceId, item.index));
        half.append(btn);
      }
      track.append(half);
    }
    this.wire.replaceChildren(track);
  }
}
