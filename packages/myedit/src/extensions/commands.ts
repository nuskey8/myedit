import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { countColumn, EditorSelection, Facet, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { IndentOptions, IndentType } from "../types.ts";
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
const DEFAULT_INDENT_SIZE = 4;

export interface ResolvedIndentConfig {
  type: IndentType;
  size: number;
  unit: string;
}

/** Normalizes user-provided indent settings into a concrete type, width, and unit string. */
export function resolveIndentConfig(options?: IndentOptions): ResolvedIndentConfig {
  const type: IndentType = options?.type === "tab" ? "tab" : "space";
  const rawSize = options?.size;
  const size =
    typeof rawSize === "number" && Number.isFinite(rawSize) && Math.floor(rawSize) >= 1
      ? Math.floor(rawSize)
      : DEFAULT_INDENT_SIZE;
  return {
    type,
    size,
    unit: type === "tab" ? "\t" : " ".repeat(size),
  };
}

export const indentConfigFacet = Facet.define<IndentOptions, ResolvedIndentConfig>({
  combine: (values) => resolveIndentConfig(values[values.length - 1]),
});

function isListLine(text: string): boolean {
  return ORDERED_LIST_RE.test(text) || TASK_LIST_RE.test(text) || BULLET_LIST_RE.test(text);
}

function collectSelectedLineNumbers(
  doc: EditorView["state"]["doc"],
  selection: EditorSelection,
): Set<number> {
  const lineNumbers = new Set<number>();
  for (const range of selection.ranges) {
    const startLine = doc.lineAt(range.from).number;
    let endLine = doc.lineAt(range.to).number;
    if (!range.empty && range.to === doc.line(endLine).from) {
      endLine--;
    }
    for (let l = startLine; l <= endLine; l++) {
      lineNumbers.add(l);
    }
  }
  return lineNumbers;
}

function findListStartLine(doc: EditorView["state"]["doc"], lineNumber: number): number {
  let start = lineNumber;
  while (start > 1) {
    if (!isListLine(doc.line(start - 1).text)) {
      break;
    }
    start--;
  }
  return start;
}

function formatIndent(columns: number, config: ResolvedIndentConfig): string {
  if (config.type === "tab") {
    const tabs = Math.floor(columns / config.size);
    const spaces = columns % config.size;
    return `${"\t".repeat(tabs)}${" ".repeat(spaces)}`;
  }
  return " ".repeat(columns);
}

function computeNextIndent(
  oldIndent: string,
  config: ResolvedIndentConfig,
  outdent: boolean,
): string {
  if (!outdent) {
    return `${config.unit}${oldIndent}`;
  }
  if (!oldIndent) return "";
  const col = countColumn(oldIndent, config.size);
  const targetCol = Math.max(0, col - config.size);
  return formatIndent(targetCol, config);
}

function pushLineIndentChange(
  changes: Array<{ from: number; to: number; insert: string }>,
  docLine: { from: number; text: string },
  config: ResolvedIndentConfig,
  outdent: boolean,
  skipBlank: boolean,
): void {
  if (!outdent) {
    if (!skipBlank || docLine.text.trim().length > 0) {
      changes.push({ from: docLine.from, to: docLine.from, insert: config.unit });
    }
    return;
  }
  const space = /^[ \t]*/.exec(docLine.text)?.[0] ?? "";
  if (!space) return;
  const nextIndent = computeNextIndent(space, config, true);
  let keep = 0;
  while (
    keep < space.length &&
    keep < nextIndent.length &&
    space.charCodeAt(keep) === nextIndent.charCodeAt(keep)
  ) {
    keep++;
  }
  if (keep < space.length || keep < nextIndent.length) {
    changes.push({
      from: docLine.from + keep,
      to: docLine.from + space.length,
      insert: nextIndent.slice(keep),
    });
  }
}

function buildListIndentChanges(
  doc: EditorView["state"]["doc"],
  targetLines: Set<number>,
  config: ResolvedIndentConfig,
  outdent: boolean,
): Array<{ from: number; to: number; insert: string }> {
  let minTarget = Infinity;
  let maxTarget = 0;
  for (const l of targetLines) {
    if (l < minTarget) minTarget = l;
    if (l > maxTarget) maxTarget = l;
  }

  const startLine = findListStartLine(doc, minTarget);
  const counters = new Map<number, number>();
  const changes: Array<{ from: number; to: number; insert: string }> = [];
  let recomputing = false;

  const clearDeeperCounters = (indentCols: number): void => {
    for (const key of counters.keys()) {
      if (key > indentCols) counters.delete(key);
    }
  };

  for (let l = startLine; l <= doc.lines; l++) {
    const docLine = doc.line(l);
    const isTarget = targetLines.has(l);

    const ord = ORDERED_LIST_RE.exec(docLine.text);
    if (ord) {
      const oldIndent = ord[1];
      const oldNumStr = ord[2];
      const effectiveIndent = isTarget ? computeNextIndent(oldIndent, config, outdent) : oldIndent;
      const indentCols = countColumn(effectiveIndent, config.size);
      clearDeeperCounters(indentCols);

      if (isTarget) {
        recomputing = true;
      }

      if (!recomputing) {
        counters.set(indentCols, Number(oldNumStr));
        continue;
      }

      const nextNum = (counters.get(indentCols) ?? 0) + 1;
      counters.set(indentCols, nextNum);
      const nextNumStr = String(nextNum);
      if (effectiveIndent !== oldIndent) {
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
      const oldIndent = bullet[1];
      const effectiveIndent = isTarget ? computeNextIndent(oldIndent, config, outdent) : oldIndent;
      const indentCols = countColumn(effectiveIndent, config.size);
      clearDeeperCounters(indentCols);
      counters.delete(indentCols);

      if (isTarget) {
        recomputing = true;
        pushLineIndentChange(changes, docLine, config, outdent, false);
      }
      continue;
    }

    counters.clear();
    recomputing = false;

    if (isTarget) {
      pushLineIndentChange(changes, docLine, config, outdent, true);
    }

    if (l >= maxTarget) break;
  }

  return changes;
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
    const indentCols = countColumn(indent, state.tabSize);
    let expected = nextNum + 1;
    for (let l = line.number + 1; l <= state.doc.lines; l++) {
      const nextLine = state.doc.line(l);
      const nextOrd = ORDERED_LIST_RE.exec(nextLine.text);
      if (nextOrd) {
        const nextCols = countColumn(nextOrd[1], state.tabSize);
        if (nextCols < indentCols) break;
        if (nextCols > indentCols) continue;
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
  const targetLines = collectSelectedLineNumbers(state.doc, state.selection);
  let hasList = false;
  for (const l of targetLines) {
    if (isListLine(state.doc.line(l).text)) {
      hasList = true;
      break;
    }
  }
  if (!hasList) return false;

  const config = state.facet(indentConfigFacet);
  const changes = buildListIndentChanges(state.doc, targetLines, config, outdent);
  if (changes.length === 0) return true;

  const changeSet = state.changes(changes);
  const nextSelection = EditorSelection.create(
    state.selection.ranges.map((range) => {
      if (range.empty) {
        return EditorSelection.cursor(changeSet.mapPos(range.head, 1));
      }
      const forward = range.anchor <= range.head;
      return EditorSelection.range(
        changeSet.mapPos(range.anchor, forward ? -1 : 1),
        changeSet.mapPos(range.head, forward ? 1 : -1),
      );
    }),
    state.selection.mainIndex,
  );
  view.dispatch({
    changes: changeSet,
    selection: nextSelection,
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
