import { el } from "../dom";
import { icons } from "../icons";

export type ToastKind = "info" | "success" | "error";

const ICONS: Record<ToastKind, string> = {
  info: icons.terminal,
  success: icons.check,
  error: icons.warning,
};

export class Toaster {
  private readonly host: HTMLElement;

  constructor(host: HTMLElement) {
    this.host = host;
  }

  show(message: string, kind: ToastKind = "info"): void {
    const toast = el("div", {
      class: `toast toast--${kind}`,
      attrs: { role: kind === "error" ? "alert" : "status" },
      children: [
        el("span", { class: "toast-icon", html: ICONS[kind] }),
        el("span", { class: "toast-text", text: message }),
        el("button", {
          class: "toast-close",
          attrs: { type: "button", "aria-label": "Dismiss" },
          html: icons.close,
        }),
      ],
    });
    const close = toast.querySelector<HTMLButtonElement>(".toast-close");
    close?.addEventListener("click", () => this.dismiss(toast));

    while (this.host.children.length >= 4) {
      const oldest = this.host.firstElementChild as HTMLElement | null;
      if (!oldest) break;
      this.dismiss(oldest);
    }

    this.host.append(toast);
    window.setTimeout(() => this.dismiss(toast), kind === "error" ? 7000 : 4200);
  }

  private dismiss(toast: HTMLElement): void {
    if (!toast.isConnected || toast.classList.contains("toast--out")) return;
    toast.classList.add("toast--out");
    window.setTimeout(() => toast.remove(), 180);
  }
}
