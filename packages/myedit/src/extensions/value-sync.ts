import { Annotation, type EditorState, Transaction, type TransactionSpec } from "@codemirror/state";

export const externalValueUpdate = Annotation.define<boolean>();

export function valueUpdate(
  state: EditorState,
  value: string,
  external = false,
): TransactionSpec | undefined {
  const current = state.doc.toString();
  if (current === value) return;
  const target = state.toText(value);
  const next = target.toString();
  if (state.doc.eq(target)) return;

  // Keep the common prefix and suffix so CodeMirror can map selections and history.
  let from = 0;
  while (from < current.length && from < next.length && current[from] === next[from]) from++;
  let to = current.length;
  let nextTo = next.length;
  while (to > from && nextTo > from && current[to - 1] === next[nextTo - 1]) {
    to--;
    nextTo--;
  }

  return {
    changes: { from, to, insert: target.slice(from, nextTo) },
    annotations: external ? [externalValueUpdate.of(true), Transaction.addToHistory.of(false)] : [],
  };
}
