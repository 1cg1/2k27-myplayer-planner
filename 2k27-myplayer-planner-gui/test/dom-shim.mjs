/**
 * Minimal DOM shim for exercising the panel layer under Node.
 *
 * It implements only what the planners use: element creation, class lists,
 * style properties, attributes, text content, children, listeners and the
 * handful of form properties.
 */

export class FakeNode {
  constructor(tagName = 'div') {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map();
    this.children = [];
    this.listeners = new Map();
    this.style = {
      setProperty: (name, value) => { this.style[name] = value; },
    };
    this.dataset = {};
    this.classList = {
      toggle: (name, force) => {
        const set = new Set((this.attributes.get('class') ?? '').split(/\s+/).filter(Boolean));
        const on = force ?? !set.has(name);
        if (on) set.add(name); else set.delete(name);
        this.attributes.set('class', [...set].join(' '));
        return on;
      },
      contains: (name) => (this.attributes.get('class') ?? '').split(/\s+/).includes(name),
      add: (name) => this.classList.toggle(name, true),
      remove: (name) => this.classList.toggle(name, false),
    };
    this._text = '';
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.checked = false;
    this.id = '';
  }

  set className(value) { this.attributes.set('class', value); }
  get className() { return this.attributes.get('class') ?? ''; }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    // keep the reflected properties the real DOM exposes
    if (name === 'id') this.id = String(value);
    if (name === 'hidden') this.hidden = true;
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }

  append(...nodes) {
    for (const node of nodes) {
      if (node === null || node === undefined) continue;
      const child = node.nodeType
        ? node
        : { nodeType: 3, value: String(node), textContent: String(node) };
      child.parent = this;
      this.children.push(child);
    }
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }

  dispatch(type, event = {}) {
    for (const handler of this.listeners.get(type) ?? []) handler({ target: this, ...event });
  }

  focus() { globalThis.document.activeElement = this; }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this.children
      .map((child) => (child.nodeType === 3 ? child.value : child.textContent))
      .join('');
  }

  set textContent(value) {
    this.children = [];
    this._text = String(value);
  }

  get innerHTML() { return ''; }

  set innerHTML(value) {
    if (value === '') this.children = [];
    this._text = '';
  }

  * descendants() {
    for (const child of this.children) {
      if (!child || child.nodeType !== 1) continue;
      yield child;
      yield* child.descendants();
    }
  }

  find(predicate) {
    for (const node of this.descendants()) if (predicate(node)) return node;
    return null;
  }

  findAll(predicate) {
    return [...this.descendants()].filter(predicate);
  }
}

const MOUNTS = [
  ['ovr-card-mount', 'div'],
  ['body-summary-mount', 'div'],
  ['optimizer-open', 'button'],
  ['optimizer-panel', 'details'],
  ['body-panel', 'section'],
  ['attributes-panel', 'section'],
  ['badges-side', 'aside'],
  ['statusbar', 'footer'],
  ['boot-error', 'div'],
];

export function createDom() {
  const ids = new Map();
  const body = new FakeNode('body');

  for (const [id, tag] of MOUNTS) {
    const node = new FakeNode(tag);
    node.id = id;
    ids.set(id, node);
    body.append(node);
  }

  const document = {
    body,
    activeElement: null,
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (value) => ({
      nodeType: 3,
      value: String(value),
      textContent: String(value),
    }),
    getElementById: (id) => ids.get(id) ?? null,
  };

  return { document, ids, body };
}
