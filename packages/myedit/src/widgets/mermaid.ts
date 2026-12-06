import { EditorView, WidgetType } from "@codemirror/view";
import { render } from "pele";
import { indentBlockWidget } from "../extensions/block-indent.ts";
import { createCodeToggleButton, shouldIgnoreWidgetEvent } from "../extensions/source-toggle.ts";

const MAX_CACHE_SIZE = 128;
const mermaidCache = new Map<string, { svg?: string; error?: string }>();

function renderMermaidCached(code: string): { svg?: string; error?: string } {
  const cached = mermaidCache.get(code);
  if (cached) return cached;

  let result: { svg?: string; error?: string };
  try {
    result = { svg: render(code).svg };
  } catch (err) {
    result = { error: err instanceof Error ? err.message : String(err) };
  }

  if (mermaidCache.size >= MAX_CACHE_SIZE) {
    const firstKey = mermaidCache.keys().next().value;
    if (firstKey !== undefined) mermaidCache.delete(firstKey);
  }
  mermaidCache.set(code, result);
  return result;
}

export class MermaidWidget extends WidgetType {
  constructor(
    private readonly code: string,
    private readonly blockFrom: number,
    private readonly lineNumber: number,
  ) {
    super();
  }

  override eq(other: MermaidWidget): boolean {
    return this.code === other.code && this.lineNumber === other.lineNumber;
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "myedit-mermaid-block myedit-hover-block pele";
    indentBlockWidget(wrapper, view.state, this.blockFrom);
    wrapper.setAttribute("data-myedit-widget", "mermaid");

    const trimmed = this.code.trim();
    if (!trimmed) {
      wrapper.textContent = "Empty Mermaid diagram";
      wrapper.classList.add("myedit-mermaid-empty");
    } else {
      const rendered = renderMermaidCached(trimmed);
      if (rendered.svg) {
        wrapper.innerHTML = rendered.svg;
      } else {
        const errorBox = document.createElement("div");
        errorBox.className = "myedit-mermaid-error";
        errorBox.textContent = `Mermaid syntax error: ${rendered.error ?? "Unknown error"}`;
        wrapper.appendChild(errorBox);
      }
    }

    wrapper.appendChild(createCodeToggleButton(view, this.lineNumber, this.blockFrom));

    return wrapper;
  }

  override ignoreEvent(event: Event): boolean {
    return shouldIgnoreWidgetEvent(event);
  }
}
