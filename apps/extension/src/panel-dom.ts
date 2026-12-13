export const t = (name: string, sub?: string | string[]) => chrome.i18n.getMessage(name, sub) || name;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...kids: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k !== null) node.append(k);
  return node;
}
