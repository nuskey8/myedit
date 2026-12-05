import { StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import LUCIDE_CODE_ICON from "../assets/icons/lucide/code.svg";

export const editorFocusedEffect = StateEffect.define<boolean>();

export const toggleSourceModeEffect = StateEffect.define<{
  line: number;
  pos: number;
  height: number;
}>();

export function shouldIgnoreWidgetEvent(event: Event): boolean {
  const target = event.target as HTMLElement | null;
  return Boolean(target?.closest("button, a, input, iframe"));
}

export function createCodeToggleButton(
  view: EditorView,
  lineNumber: number,
  pos: number,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "myedit-code-toggle-btn";
  btn.setAttribute("aria-label", "Edit Markdown source");
  btn.innerHTML = LUCIDE_CODE_ICON;

  btn.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const blockEl = btn.closest<HTMLElement>("[data-myedit-widget]");
    const height = blockEl ? Math.round(blockEl.getBoundingClientRect().height) : 0;
    view.dispatch({
      effects: [
        editorFocusedEffect.of(true),
        toggleSourceModeEffect.of({ line: lineNumber, pos, height }),
      ],
      selection: { anchor: pos },
    });
    view.focus();
  });

  return btn;
}
