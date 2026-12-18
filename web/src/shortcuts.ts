export type ShortcutActions = {
  launch: () => void;
  cycle: (delta: number) => void;
  jump: (index: number) => void;
  help: () => void;
  palette: () => void;
  settings: () => void;
  zen: () => void;
  board?: () => void;
  /** "/" outside text fields; return true if handled. */
  find?: () => boolean;
  /** Frequency: move the dial. Runs even while a terminal is focused. */
  tune?: (delta: number) => void;
  /** Frequency: scan to the next station that needs you. */
  scan?: () => void;
};

export function installShortcuts(actions: ShortcutActions): () => void {
  const onKey = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName ?? "";
    const inTerminal = Boolean(target?.closest(".xterm"));
    const typing =
      inTerminal ||
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      Boolean(target?.isContentEditable);
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();

    if (mod && event.shiftKey && (key === "k" || key === "p")) {
      event.preventDefault();
      actions.palette();
      return;
    }
    if (mod && !event.shiftKey && key === "k" && !inTerminal) {
      event.preventDefault();
      actions.palette();
      return;
    }
    if (mod && event.key === ",") {
      event.preventDefault();
      actions.settings();
      return;
    }
    if (mod && event.shiftKey && key === "b" && actions.board) {
      event.preventDefault();
      actions.board();
      return;
    }
    if (mod && event.shiftKey && actions.tune && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      actions.tune(event.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (mod && event.shiftKey && key === "s" && actions.scan) {
      event.preventDefault();
      actions.scan();
      return;
    }
    if (mod && event.shiftKey && key === "z") {
      event.preventDefault();
      actions.zen();
      return;
    }
    if (mod && event.key === "Enter") {
      event.preventDefault();
      actions.launch();
      return;
    }
    if (event.ctrlKey && event.key === "Tab") {
      event.preventDefault();
      actions.cycle(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.altKey && /^[1-9]$/.test(event.key)) {
      event.preventDefault();
      actions.jump(Number(event.key) - 1);
      return;
    }
    if (!typing && !mod && !event.altKey && event.key === "/" && actions.find?.()) {
      event.preventDefault();
      return;
    }
    if (!typing && !mod && !event.altKey && event.key === "?") {
      event.preventDefault();
      actions.help();
    }
  };

  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}
