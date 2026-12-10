// Animated logos (GIF/WebP) keep the renderer and compositor redrawing for as
// long as they are on screen. While Zani is unfocused or minimised nobody is
// watching them, so every logo is swapped for its still first frame
// (`?still=1`) and swapped back on focus. The browser keeps both decoded
// images, so switching back is instant.

const LIVE_ATTR = "liveSrc";

function stillUrl(src: string): string {
  return `${src}${src.includes("?") ? "&" : "?"}still=1`;
}

function shouldPause(): boolean {
  return document.hidden || !document.hasFocus();
}

let paused = shouldPause();

/** Set a logo image's source, honouring the current paused state. */
export function setLogoSrc(image: HTMLImageElement, src: string): void {
  image.dataset[LIVE_ATTR] = src;
  image.src = paused ? stillUrl(src) : src;
}

function sync(): void {
  const next = shouldPause();
  if (next === paused) return;
  paused = next;
  document.querySelectorAll<HTMLImageElement>("img[data-live-src]").forEach((image) => {
    const src = image.dataset[LIVE_ATTR];
    if (src) image.src = paused ? stillUrl(src) : src;
  });
}

window.addEventListener("focus", sync);
window.addEventListener("blur", sync);
document.addEventListener("visibilitychange", sync);
