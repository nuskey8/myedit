import { EditorView, WidgetType } from "@codemirror/view";
import katex from "katex";
import { indentBlockWidget } from "../extensions/block-indent.ts";
import { createCodeToggleButton, shouldIgnoreWidgetEvent } from "../extensions/source-toggle.ts";

const MAX_CACHE_SIZE = 256;
const katexCache = new Map<string, string>();

export function renderKatexCached(tex: string, displayMode: boolean): string {
  const key = (displayMode ? "D:" : "I:") + tex;
  const cached = katexCache.get(key);
  if (cached !== undefined) return cached;

  const html = katex.renderToString(tex, {
    displayMode,
    throwOnError: false,
    strict: false,
  });

  if (katexCache.size >= MAX_CACHE_SIZE) {
    const firstKey = katexCache.keys().next().value;
    if (firstKey !== undefined) katexCache.delete(firstKey);
  }
  katexCache.set(key, html);
  return html;
}

export class MathWidget extends WidgetType {
  constructor(
    private readonly tex: string,
    private readonly displayMode: boolean,
    private readonly pos: number,
    private readonly lineNumber = 0,
  ) {
    super();
  }

  override eq(other: MathWidget): boolean {
    return (
      this.tex === other.tex &&
      this.displayMode === other.displayMode &&
      this.pos === other.pos &&
      this.lineNumber === other.lineNumber
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const el = document.createElement(this.displayMode ? "div" : "span");
    el.className = this.displayMode ? "myedit-math-block myedit-hover-block" : "myedit-math-inline";
    if (this.displayMode) indentBlockWidget(el, view.state, this.pos);
    el.setAttribute("data-myedit-widget", "math");

    try {
      el.innerHTML = renderKatexCached(this.tex.trim(), this.displayMode);
    } catch (err) {
      el.classList.add("myedit-math-error");
      el.textContent = err instanceof Error ? err.message : String(err);
    }

    if (this.displayMode) {
      el.appendChild(createCodeToggleButton(view, this.lineNumber, this.pos));
    } else {
      el.addEventListener("mousedown", (e) => {
        e.preventDefault();
        view.dispatch({
          selection: { anchor: this.pos },
        });
        view.focus();
      });
    }

    return el;
  }

  override ignoreEvent(event: Event): boolean {
    return this.displayMode ? shouldIgnoreWidgetEvent(event) : false;
  }
}
