import type { ILink, ILinkProvider, Terminal } from "xterm";

const URL_REGEX = /https?:\/\/[^\s<>"'`()\[\]{}|\\^]+/gi;

export function createTerminalLinkProvider(
  terminal: Terminal,
  onActivate: (url: string) => void,
): ILinkProvider {
  return {
    provideLinks(bufferLineNumber: number, callback: (links: ILink[] | undefined) => void): void {
      const buffer = terminal.buffer.active;
      const line = buffer.getLine(bufferLineNumber - 1);
      if (!line) {
        callback(undefined);
        return;
      }

      const lineText = line.translateToString(true);
      if (!lineText || !lineText.includes("http")) {
        callback(undefined);
        return;
      }

      const links: ILink[] = [];
      URL_REGEX.lastIndex = 0;
      let match: RegExpExecArray | null;

      while ((match = URL_REGEX.exec(lineText)) !== null) {
        let url = match[0];
        while (url.length > 0 && /[.,:;!?]$/.test(url)) {
          url = url.slice(0, -1);
        }
        if (!url) continue;

        const startX = match.index + 1;
        const endX = match.index + url.length;

        links.push({
          text: url,
          range: {
            start: { x: startX, y: bufferLineNumber },
            end: { x: endX, y: bufferLineNumber },
          },
          decorations: {
            underline: true,
            pointerCursor: true,
          },
          activate: (_event: MouseEvent, text: string) => {
            onActivate(text);
          },
        });
      }

      callback(links.length ? links : undefined);
    },
  };
}
