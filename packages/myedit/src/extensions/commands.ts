import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { EditorSelection, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { detectYamlFrontmatter } from "../widgets/frontmatter.ts";
import { featuresConfigFacet } from "./live-preview.ts";
import { toggleSourceModeEffect } from "./source-toggle.ts";

function toggleInlineWrap(view: EditorView, marker: string): boolean {
  const { state } = view;
  if (state.readOnly) return false;
  const len = marker.length;
  const changes = state.changeByRange((range) => {
    const { from, to } = range;
    const before = state.doc.sliceString(Math.max(0, from - len), from);
    const after = state.doc.sliceString(to, Math.min(state.doc.length, to + len));

    if (before === marker && after === marker) {
      return {
        changes: [
          { from: from - len, to: from, insert: "" },
          { from: to, to: to + len, insert: "" },
        ],
        range: EditorSelection.range(from - len, to - len),
      };
    }

    const selected = state.doc.sliceString(from, to);
    return {
      changes: { from, to, insert: `${marker}${selected}${marker}` },
      range: EditorSelection.range(from + len, to + len),
    };
  });
  view.dispatch(changes);
  return true;
}

function insertLinkCommand(view: EditorView): boolean {
  const { state } = view;
  if (state.readOnly) return false;
  const { from, to } = state.selection.main;
  const selected = state.doc.sliceString(from, to);
  if (selected) {
    const insert = `[${selected}](url)`;
    view.dispatch({
      changes: { from, to, insert },
      selection: EditorSelection.range(from + selected.length + 3, from + selected.length + 6),
    });
  } else {
    view.dispatch({
      changes: { from, to, insert: "[](url)" },
      selection: EditorSelection.cursor(from + 1),
    });
  }
  return true;
}

const TASK_LIST_RE = /^(\s*)([-*+])\s+\[([ xX])\]\s+(.*)$/;
const BULLET_LIST_RE = /^(\s*)([-*+])\s+(.*)$/;
const ORDERED_LIST_RE = /^(\s*)(\d+)\.\s+(.*)$/;
const LIST_INDENT = "    ";
const LIST_OUTDENT_RE = /^ {1,4}|\t/;

function findListStartLine(doc: EditorView["state"]["doc"], lineNumber: number): number {
  let start = lineNumber;
  while (start > 1) {
    const prevText = doc.line(start - 1).text;
    if (
      !ORDERED_LIST_RE.test(prevText) &&
      !BULLET_LIST_RE.test(prevText) &&
      !TASK_LIST_RE.test(prevText)
    ) {
      break;
    }
    start--;
  }
  return start;
}

function buildOrderedListChanges(
  doc: EditorView["state"]["doc"],
  targetLineNumber: number,
  targetNewIndent: string,
): {
  changes: Array<{ from: number; to: number; insert: string }>;
  targetNewNumStr: string;
} {
  const startLine = findListStartLine(doc, targetLineNumber);
  const counters = new Map<number, number>();
  const changes: Array<{ from: number; to: number; insert: string }> = [];
  let targetNewNumStr = "1";

  const clearDeeperCounters = (indentLen: number): void => {
    for (const key of counters.keys()) {
      if (key > indentLen) counters.delete(key);
    }
  };

  for (let l = startLine; l <= doc.lines; l++) {
    const docLine = doc.line(l);
    const ord = ORDERED_LIST_RE.exec(docLine.text);
    if (ord) {
      const oldIndent = ord[1];
      const oldNumStr = ord[2];
      const effectiveIndent = l === targetLineNumber ? targetNewIndent : oldIndent;
      const indentLen = effectiveIndent.length;
      clearDeeperCounters(indentLen);

      if (l < targetLineNumber) {
        counters.set(indentLen, Number(oldNumStr));
        continue;
      }

      const nextNum = (counters.get(indentLen) ?? 0) + 1;
      counters.set(indentLen, nextNum);
      const nextNumStr = String(nextNum);
      if (l === targetLineNumber) {
        targetNewNumStr = nextNumStr;
        changes.push({
          from: docLine.from,
          to: docLine.from + oldIndent.length + oldNumStr.length,
          insert: `${effectiveIndent}${nextNumStr}`,
        });
      } else if (oldNumStr !== nextNumStr) {
        changes.push({
          from: docLine.from + oldIndent.length,
          to: docLine.from + oldIndent.length + oldNumStr.length,
          insert: nextNumStr,
        });
      }
      continue;
    }

    const bullet = BULLET_LIST_RE.exec(docLine.text) ?? TASK_LIST_RE.exec(docLine.text);
    if (bullet) {
      const indentLen = bullet[1].length;
      clearDeeperCounters(indentLen);
      counters.delete(indentLen);
      continue;
    }

    if (l >= targetLineNumber) break;
  }

  return { changes, targetNewNumStr };
}

function smartListEnter(view: EditorView): boolean {
  const { state } = view;
  if (state.readOnly) return false;
  const sel = state.selection.main;
  if (!sel.empty) return false;

  const line = state.doc.lineAt(sel.head);
  // Only trigger at end of line or after list prefix
  const text = line.text;

  const taskMatch = TASK_LIST_RE.exec(text);
  if (taskMatch) {
    const [, indent, bullet, , content] = taskMatch;
    if (content.trim() === "") {
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: "" },
        selection: EditorSelection.cursor(line.from),
      });
      return true;
    }
    const nextPrefix = `\n${indent}${bullet} [ ] `;
    view.dispatch({
      changes: { from: sel.head, to: sel.head, insert: nextPrefix },
      selection: EditorSelection.cursor(sel.head + nextPrefix.length),
    });
    return true;
  }

  const bulletMatch = BULLET_LIST_RE.exec(text);
  if (bulletMatch) {
    const [, indent, bullet, content] = bulletMatch;
    if (content.trim() === "") {
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: "" },
        selection: EditorSelection.cursor(line.from),
      });
      return true;
    }
    const nextPrefix = `\n${indent}${bullet} `;
    view.dispatch({
      changes: { from: sel.head, to: sel.head, insert: nextPrefix },
      selection: EditorSelection.cursor(sel.head + nextPrefix.length),
    });
    return true;
  }

  const orderedMatch = ORDERED_LIST_RE.exec(text);
  if (orderedMatch) {
    const [, indent, numStr, content] = orderedMatch;
    if (content.trim() === "") {
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: "" },
        selection: EditorSelection.cursor(line.from),
      });
      return true;
    }
    const nextNum = Number(numStr) + 1;
    const nextPrefix = `\n${indent}${nextNum}. `;
    const changes: Array<{ from: number; to: number; insert: string }> = [
      { from: sel.head, to: sel.head, insert: nextPrefix },
    ];
    let expected = nextNum + 1;
    for (let l = line.number + 1; l <= state.doc.lines; l++) {
      const nextLine = state.doc.line(l);
      const nextOrd = ORDERED_LIST_RE.exec(nextLine.text);
      if (nextOrd) {
        if (nextOrd[1].length < indent.length) break;
        if (nextOrd[1].length > indent.length) continue;
        const expectedStr = String(expected);
        if (nextOrd[2] !== expectedStr) {
          changes.push({
            from: nextLine.from + nextOrd[1].length,
            to: nextLine.from + nextOrd[1].length + nextOrd[2].length,
            insert: expectedStr,
          });
        }
        expected++;
      } else if (BULLET_LIST_RE.test(nextLine.text) || TASK_LIST_RE.test(nextLine.text)) {
        continue;
      } else {
        break;
      }
    }
    view.dispatch({
      changes,
      selection: EditorSelection.cursor(sel.head + nextPrefix.length),
    });
    return true;
  }

  return false;
}

function smartListIndent(view: EditorView, outdent: boolean): boolean {
  const { state } = view;
  if (state.readOnly) return false;
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.head);
  const orderedMatch = ORDERED_LIST_RE.exec(line.text);
  const isList =
    orderedMatch !== null || TASK_LIST_RE.test(line.text) || BULLET_LIST_RE.test(line.text);
  if (!isList) return false;

  if (orderedMatch) {
    const [, indent, numStr] = orderedMatch;
    let nextIndent = `${indent}${LIST_INDENT}`;
    if (outdent) {
      const leading = LIST_OUTDENT_RE.exec(line.text);
      if (!leading) return true;
      nextIndent = indent.slice(leading[0].length);
    }
    const { changes, targetNewNumStr } = buildOrderedListChanges(
      state.doc,
      line.number,
      nextIndent,
    );
    const oldPrefixLen = indent.length + numStr.length;
    const newPrefixLen = nextIndent.length + targetNewNumStr.length;
    const delta = newPrefixLen - oldPrefixLen;
    const nextHead =
      sel.head <= line.from + oldPrefixLen ? line.from + newPrefixLen : sel.head + delta;
    view.dispatch({
      changes,
      selection: EditorSelection.cursor(nextHead),
    });
    return true;
  }

  if (outdent) {
    const leading = LIST_OUTDENT_RE.exec(line.text);
    if (!leading) return true;
    view.dispatch({
      changes: { from: line.from, to: line.from + leading[0].length, insert: "" },
    });
    return true;
  }

  view.dispatch({
    changes: { from: line.from, to: line.from, insert: LIST_INDENT },
  });
  return true;
}

export const markdownCommandsKeymap = Prec.high(
  keymap.of([
    { key: "Mod-b", run: (v) => toggleInlineWrap(v, "**") },
    { key: "Mod-i", run: (v) => toggleInlineWrap(v, "*") },
    { key: "Mod-e", run: (v) => toggleInlineWrap(v, "`") },
    { key: "Mod-Shift-s", run: (v) => toggleInlineWrap(v, "~~") },
    { key: "Mod-Shift-h", run: (v) => toggleInlineWrap(v, "==") },
    { key: "Mod-k", run: insertLinkCommand },
    { key: "Enter", run: smartListEnter },
    { key: "Tab", run: (v) => smartListIndent(v, false) },
    { key: "Shift-Tab", run: (v) => smartListIndent(v, true) },
  ]),
);

const WRAP_PAIRS: Record<string, string> = {
  "*": "*",
  _: "_",
  "`": "`",
  "~": "~",
  "=": "=",
  "(": ")",
  "[": "]",
  '"': '"',
};

/**
 * Wraps selected text when typing a matching delimiter,
 * and converts pasted URLs over selected text into `[text](url)`.
 */
export const smartEditHandlers = EditorView.domEventHandlers({
  keydown(event, view) {
    if (view.state.readOnly) return false;
    if (event.isComposing || event.keyCode === 229) return false;
    if (event.metaKey || event.ctrlKey || event.altKey) return false;
    const close = WRAP_PAIRS[event.key];
    if (!close) return false;
    const sel = view.state.selection.main;
    if (sel.empty) return false;

    event.preventDefault();
    const selected = view.state.doc.sliceString(sel.from, sel.to);
    view.dispatch({
      changes: {
        from: sel.from,
        to: sel.to,
        insert: `${event.key}${selected}${close}`,
      },
      selection: EditorSelection.range(sel.from + 1, sel.to + 1),
    });
    return true;
  },
  paste(event, view) {
    if (view.state.readOnly) return false;
    const sel = view.state.selection.main;
    if (sel.empty) return false;
    const pasted = event.clipboardData?.getData("text/plain")?.trim();
    if (!pasted || !/^https?:\/\/\S+$/.test(pasted)) return false;

    event.preventDefault();
    const selected = view.state.doc.sliceString(sel.from, sel.to);
    const insert = `[${selected}](${pasted})`;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.cursor(sel.from + insert.length),
    });
    return true;
  },
});

function makeSlashCommand(
  label: string,
  detail: string,
  insert: string,
  cursorOffset = insert.length,
  enterSourceMode = false,
): Completion {
  return {
    label,
    detail,
    apply(view, _completion, from, to) {
      const anchor = from + cursorOffset;
      const lineNumber = view.state.doc.lineAt(from).number;
      view.dispatch({
        changes: { from, to, insert },
        selection: EditorSelection.cursor(anchor),
        effects: enterSourceMode
          ? toggleSourceModeEffect.of({ line: lineNumber, pos: anchor, height: 0 })
          : undefined,
      });
    },
  };
}

const SLASH_COMMANDS: Completion[] = [
  // Headings
  makeSlashCommand("/h1", "Heading 1", "# "),
  makeSlashCommand("/h2", "Heading 2", "## "),
  makeSlashCommand("/h3", "Heading 3", "### "),
  makeSlashCommand("/h4", "Heading 4", "#### "),
  makeSlashCommand("/h5", "Heading 5", "##### "),
  makeSlashCommand("/h6", "Heading 6", "###### "),
  // Lists
  makeSlashCommand("/bullet", "Bullet List", "- "),
  makeSlashCommand("/number", "Ordered List", "1. "),
  makeSlashCommand("/task", "Task List", "- [ ] "),
  // Media & Blocks (cursor placed inside block)
  makeSlashCommand("/image", "Image", "![]()", 4, true),
  makeSlashCommand("/code", "Code Block", "```\n\n```", 4),
  makeSlashCommand(
    "/mermaid",
    "Mermaid Diagram (Pele)",
    "```mermaid\nflowchart LR\n    A --> B\n```",
    11,
    true,
  ),
  makeSlashCommand("/math", "Block Math (KaTeX)", "$$\n\n$$", 3, true),
  makeSlashCommand("/table", "GFM Table", "| Col 1 | Col 2 |\n| --- | --- |\n|  |  |", 2),
  // Quotes & GitHub Alerts
  makeSlashCommand("/quote", "Blockquote", "> "),
  makeSlashCommand("/note", "GitHub Note Alert", "> [!NOTE]\n> "),
  makeSlashCommand("/tip", "GitHub Tip Alert", "> [!TIP]\n> "),
  makeSlashCommand("/important", "GitHub Important Alert", "> [!IMPORTANT]\n> "),
  makeSlashCommand("/warning", "GitHub Warning Alert", "> [!WARNING]\n> "),
  makeSlashCommand("/caution", "GitHub Caution Alert", "> [!CAUTION]\n> "),
  // Divider
  makeSlashCommand("/hr", "Horizontal Rule", "---\n"),
];

const FRONTMATTER_SLASH_COMMAND = makeSlashCommand(
  "/frontmatter",
  "YAML Frontmatter",
  "---\ntitle: \n---\n",
  11,
  true,
);

export function slashCommandSource(context: CompletionContext): CompletionResult | null {
  if (context.state.readOnly) return null;
  const match = context.matchBefore(/(?:^|\s)\/[a-z0-9-]*$/i);
  if (!match) return null;
  const slashOffset = match.text.indexOf("/");
  const line = context.state.doc.lineAt(context.pos);
  const canInsertFrontmatter =
    line.number === 1 &&
    context.state.facet(featuresConfigFacet).frontmatter &&
    !detectYamlFrontmatter(context.state.doc);
  return {
    from: match.from + slashOffset,
    options: canInsertFrontmatter ? [FRONTMATTER_SLASH_COMMAND, ...SLASH_COMMANDS] : SLASH_COMMANDS,
  };
}
