export type ShortcutActions = {
  launch: () => void;
  cycle: (delta: number) => void;
  jump: (index: number) => void;
  help: () => void;
};

export function installShortcuts(actions: ShortcutActions): () => void {
  const onKey = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName ?? "";
    const typing =
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      Boolean(target?.isContentEditable);
    const mod = event.metaKey || event.ctrlKey;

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
    if (!typing && !mod && !event.altKey && event.key === "?") {
      event.preventDefault();
      actions.help();
    }
  };

  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
