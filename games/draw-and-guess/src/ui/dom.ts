type Child = Node | string | false | null | undefined;
type Props = Record<string, string | boolean | number | ((e: never) => void)>;

/** Makes an element. Text always goes in as text, never as markup. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (typeof value === 'function')
      element.addEventListener(name, value as unknown as EventListener);
    else if (typeof value === 'boolean') element.toggleAttribute(name, value);
    else element.setAttribute(name, String(value));
  }
  element.append(...children.filter((c): c is Node | string => !!c || c === ''));
  return element;
}

const keys = new WeakMap<Element, string>();

/** Fills an element again only when `key` has changed, so focus and animations survive. */
export function fill(element: Element, key: unknown, children: () => Child[]): boolean {
  const text = JSON.stringify(key);
  if (keys.get(element) === text) return false;
  keys.set(element, text);
  element.replaceChildren(...children().filter((c): c is Node | string => !!c));
  return true;
}
