import { countColumn, type EditorState } from "@codemirror/state";

export function blockIndentColumns(state: EditorState, text: string): number {
  return countColumn(/^[ \t]*/.exec(text)?.[0] ?? "", state.tabSize);
}

export function indentBlockWidget(element: HTMLElement, state: EditorState, pos: number): void {
  const columns = blockIndentColumns(state, state.doc.lineAt(pos).text);
  if (columns) {
    element.style.marginInlineStart = `calc(${columns} * var(--myedit-block-space, 0.5ch))`;
  }
}
