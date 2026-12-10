export type Child = Node | string | null | undefined | false;

export type Props = {
  class?: string;
  text?: string;
  title?: string;
  html?: string;
  attrs?: Record<string, string | number | boolean | null | undefined>;
  children?: Child[];
};

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.title !== undefined) node.title = props.title;
  if (props.html !== undefined) node.innerHTML = props.html;
  for (const [key, value] of Object.entries(props.attrs ?? {})) {
    if (value === false || value === null || value === undefined) node.removeAttribute(key);
    else node.setAttribute(key, String(value));
  }
  for (const child of props.children ?? []) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

export function clear(node: HTMLElement): void {
  node.replaceChildren();
}

/**
 * Keep DOM nodes keyed by identity so re-rendering does not destroy focus,
 * scroll position, or in-flight CSS transitions.
 */
export function reconcile<T>(
  container: HTMLElement,
  items: readonly T[],
  keyOf: (item: T) => string,
  create: (item: T) => HTMLElement,
  update: (node: HTMLElement, item: T) => void,
): void {
  const existing = new Map<string, HTMLElement>();
  for (const child of Array.from(container.children)) {
    const element = child as HTMLElement;
    if (element.dataset.key) existing.set(element.dataset.key, element);
  }

  const seen = new Set<string>();
  let previous: HTMLElement | null = null;
  for (const item of items) {
    const key = keyOf(item);
    seen.add(key);
    let node = existing.get(key);
    if (!node) {
      node = create(item);
      node.dataset.key = key;
    }
    update(node, item);
    const next: Element | null = previous
      ? previous.nextElementSibling
      : container.firstElementChild;
    if (node !== next) container.insertBefore(node, next);
    previous = node;
  }

  for (const [key, node] of existing) {
    if (!seen.has(key)) node.remove();
  }
}
