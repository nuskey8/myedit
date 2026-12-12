import { syntaxTree } from "@codemirror/language";
import {
  countColumn,
  EditorSelection,
  EditorState,
  Facet,
  findColumn,
  Prec,
  type Range,
  RangeSet,
  RangeValue,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import infoSvg from "../assets/icons/lucide/info.svg";
import lightbulbSvg from "../assets/icons/lucide/lightbulb.svg";
import messageSquareWarningSvg from "../assets/icons/lucide/message-square-warning.svg";
import octagonAlertSvg from "../assets/icons/lucide/octagon-alert.svg";
import triangleAlertSvg from "../assets/icons/lucide/triangle-alert.svg";
import type { AlertType, EmbedProvider, MyEditFeatures, WikiLinkOptions } from "../types.ts";
import { CheckboxWidget } from "../widgets/checkbox.ts";
import {
  type EmbedMatch,
  EmbedWidget,
  matchEmbed,
  resolveEmbedProviders,
} from "../widgets/embed.ts";
import {
  addYamlSourceHighlights,
  detectYamlFrontmatter,
  FrontmatterWidget,
} from "../widgets/frontmatter.ts";
import { HrWidget } from "../widgets/hr.ts";
import { ImageWidget } from "../widgets/image.ts";
import { LinkCardWidget } from "../widgets/link-card.ts";
import { MathWidget } from "../widgets/math.ts";
import { MermaidWidget } from "../widgets/mermaid.ts";
import { TableWidget } from "../widgets/table.ts";
import { blockIndentColumns } from "./block-indent.ts";
import { editorFocusedEffect, toggleSourceModeEffect } from "./source-toggle.ts";
import { resolveLinkUrl, resolveUrlFacet, sanitizeHref } from "./url.ts";

export { editorFocusedEffect };

export const initialFocusFacet = Facet.define<boolean, boolean>({
  combine: (values) => values[values.length - 1] ?? true,
});

class BulletWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }

  override toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "myedit-list-bullet";
    span.textContent = "•";
    return span;
  }
}

const LUCIDE_ALERT_ICONS: Record<AlertType, string> = {
  note: infoSvg,
  tip: lightbulbSvg,
  important: messageSquareWarningSvg,
  warning: triangleAlertSvg,
  caution: octagonAlertSvg,
};

class AlertTitleWidget extends WidgetType {
  constructor(
    private readonly alertType: AlertType,
    private readonly label: string,
  ) {
    super();
  }

  override eq(other: AlertTitleWidget): boolean {
    return this.alertType === other.alertType && this.label === other.label;
  }

  override toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = `myedit-alert-title myedit-alert-title-${this.alertType}`;
    span.innerHTML = `${LUCIDE_ALERT_ICONS[this.alertType]}<span>${this.label}</span>`;
    return span;
  }
}

export const wikilinkConfigFacet = Facet.define<WikiLinkOptions, WikiLinkOptions>({
  combine: (values) => values[values.length - 1] ?? {},
});

export const embedsConfigFacet = Facet.define<
  EmbedProvider[],
  { providers: EmbedProvider[]; hasCustom: boolean }
>({
  combine: (values) => {
    const custom = values.flat();
    return {
      providers: resolveEmbedProviders(custom),
      hasCustom: custom.length > 0,
    };
  },
});

export const featuresConfigFacet = Facet.define<MyEditFeatures, Required<MyEditFeatures>>({
  combine: (values) => {
    const merged = values[values.length - 1] ?? {};
    return {
      frontmatter: merged.frontmatter ?? true,
      mermaid: merged.mermaid ?? true,
      math: merged.math ?? true,
      table: merged.table ?? true,
      embeds: merged.embeds ?? true,
      linkCards: merged.linkCards ?? true,
      wikilink: merged.wikilink ?? true,
      highlight: merged.highlight ?? true,
      subSup: merged.subSup ?? true,
      slashCommands: merged.slashCommands ?? true,
      shortcuts: merged.shortcuts ?? true,
      search: merged.search ?? true,
    };
  },
});

// Reusable static decorations to minimize allocations & GC pressure
const DECO_HIDE = Decoration.replace({});
const DECO_BULLET = Decoration.replace({ widget: new BulletWidget() });
const DECO_LIST_MARKER_ACTIVE = Decoration.mark({ class: "myedit-list-marker-active" });
const DECO_LIST_GUIDE = Decoration.mark({ class: "myedit-list-guide" });
const DECO_SYNTAX_MARKER = Decoration.mark({ class: "myedit-syntax-marker" });
const DECO_STRONG = Decoration.mark({ class: "myedit-strong" });
const DECO_EM = Decoration.mark({ class: "myedit-em" });
const DECO_STRIKE = Decoration.mark({ class: "myedit-strike" });
const DECO_INLINE_CODE = Decoration.mark({ class: "myedit-inline-code" });
const DECO_LINK = Decoration.mark({ class: "myedit-link" });
const DECO_HIGHLIGHT = Decoration.mark({ class: "myedit-highlight" });
const DECO_SUP = Decoration.mark({ class: "myedit-sup" });
const DECO_SUB = Decoration.mark({ class: "myedit-sub" });
const DECO_MATH_SOURCE = Decoration.mark({ class: "myedit-math-source" });
const DECO_FOOTNOTE_REF = Decoration.mark({ class: "myedit-footnote-ref" });
const DECO_FOOTNOTE_DEF_LINE = Decoration.line({ class: "myedit-footnote-def" });
const DECO_TASK_DONE_LINE = Decoration.line({ class: "myedit-task-done" });
const DECO_FENCE_HIDDEN = Decoration.mark({ class: "myedit-codeblock-fence-hidden" });
const DECO_CODE_TAB_INDENT = Decoration.mark({ class: "myedit-codeblock-tab-indent" });
const DECO_FM_SOURCE_LINE = Decoration.line({ class: "myedit-frontmatter-source-line" });
const DECO_FM_SOURCE_BEGIN = Decoration.line({
  class: "myedit-frontmatter-source-line myedit-frontmatter-begin",
});
const DECO_FM_SOURCE_END = Decoration.line({
  class: "myedit-frontmatter-source-line myedit-frontmatter-end",
});
const DECO_HL_KEYWORD = Decoration.mark({ class: "myedit-hl-keyword" });
const DECO_HL_OPERATOR = Decoration.mark({ class: "myedit-hl-operator" });
const DECO_HL_STRING = Decoration.mark({ class: "myedit-hl-string" });
const DECO_HL_CONSTANT = Decoration.mark({ class: "myedit-hl-constant" });
const DECO_HL_COMMENT = Decoration.mark({ class: "myedit-hl-comment" });

const TEX_TOKEN_RE = /(\\[a-zA-Z]+|\\[^a-zA-Z\s])|([{}[\]^_$]+)|(\b\d+(?:\.\d+)?\b)/g;
const MERMAID_TOKEN_RE =
  /(%%.*$)|(\b(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|gitGraph|mindmap|timeline|participant|actor|subgraph|end|loop|alt|else|opt|Note|over|of|LR|RL|TD|TB|BT)\b)|(-->>|->>|-->|-.->|==>|---|[|][^|\n]+[|])|("[^"]*"|\[[^\]]*\]|\{[^}]*\})/gm;

function addRegexHighlights(
  decorations: Range<Decoration>[],
  lineFrom: number,
  text: string,
  kind: "tex" | "mermaid" | "table-header" | "table-delim" | "table-body",
): void {
  if (kind === "tex") {
    TEX_TOKEN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TEX_TOKEN_RE.exec(text)) !== null) {
      const from = lineFrom + m.index;
      const to = from + m[0].length;
      if (m[1]) decorations.push(DECO_HL_KEYWORD.range(from, to));
      else if (m[2]) decorations.push(DECO_HL_OPERATOR.range(from, to));
      else if (m[3]) decorations.push(DECO_HL_CONSTANT.range(from, to));
    }
    return;
  }

  if (kind === "mermaid") {
    MERMAID_TOKEN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = MERMAID_TOKEN_RE.exec(text)) !== null) {
      const from = lineFrom + m.index;
      const to = from + m[0].length;
      if (m[1]) decorations.push(DECO_HL_COMMENT.range(from, to));
      else if (m[2]) decorations.push(DECO_HL_KEYWORD.range(from, to));
      else if (m[3]) decorations.push(DECO_HL_OPERATOR.range(from, to));
      else if (m[4]) decorations.push(DECO_HL_STRING.range(from, to));
    }
    return;
  }

  // Table rows
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "|") {
      decorations.push(DECO_HL_OPERATOR.range(lineFrom + i, lineFrom + i + 1));
    }
  }
  if (kind === "table-delim") {
    const delimRe = /:?-{2,}:?/g;
    let m: RegExpExecArray | null;
    while ((m = delimRe.exec(text)) !== null) {
      decorations.push(DECO_HL_COMMENT.range(lineFrom + m.index, lineFrom + m.index + m[0].length));
    }
  } else if (kind === "table-header") {
    const cellRe = /[^|\s][^|]*[^|\s]|[^|\s]/g;
    let m: RegExpExecArray | null;
    while ((m = cellRe.exec(text)) !== null) {
      decorations.push(DECO_HL_KEYWORD.range(lineFrom + m.index, lineFrom + m.index + m[0].length));
    }
  }
}
const DECO_HEADING_LINES = [
  Decoration.line({ class: "myedit-heading myedit-h1" }),
  Decoration.line({ class: "myedit-heading myedit-h2" }),
  Decoration.line({ class: "myedit-heading myedit-h3" }),
  Decoration.line({ class: "myedit-heading myedit-h4" }),
  Decoration.line({ class: "myedit-heading myedit-h5" }),
  Decoration.line({ class: "myedit-heading myedit-h6" }),
];

export interface RangeSpan {
  from: number;
  to: number;
}

const ATOMIC_MARKER = new (class extends RangeValue {})();

export const compositionStateEffect = StateEffect.define<boolean>();
export const refreshWikiLinksEffect = StateEffect.define<void>();

interface LivePreviewState {
  decorations: DecorationSet;
  atomicRanges: RangeSet<RangeValue>;
  replacedBlocks: RangeSpan[];
  inlineTokens: RangeSpan[];
  rawSourceLines: Set<number>;
  activeLinesKey: string;
  activeInlineKey: string;
  sourceModeLines: Map<number, number>;
  sourceModeBlocks: Map<number, number>;
  hasFocus: boolean;
  composing: boolean;
  composingRange: RangeSpan | null;
}

function wikiLinkClass(exists: boolean): string {
  return exists ? "myedit-wikilink" : "myedit-wikilink myedit-wikilink-broken";
}

function refreshWikiLinkDecorations(
  state: EditorState,
  preview: LivePreviewState,
): LivePreviewState {
  const config = state.facet(wikilinkConfigFacet);
  if (!config.resolve || !state.facet(featuresConfigFacet).wikilink) return preview;

  const changedStarts = new Set<number>();
  const add: Range<Decoration>[] = [];
  preview.decorations.between(0, state.doc.length, (from, to, decoration) => {
    const target = decoration.spec.attributes?.["data-wikilink"];
    if (target === undefined) return;
    const className = wikiLinkClass(config.resolve?.(target) ?? true);
    if (decoration.spec.class === className) return;
    changedStarts.add(from);
    add.push(Decoration.mark({ ...decoration.spec, class: className }).range(from, to));
  });
  if (add.length === 0) return preview;

  return {
    ...preview,
    decorations: preview.decorations.update({
      filter: (from, _to, decoration) =>
        !changedStarts.has(from) || decoration.spec.attributes?.["data-wikilink"] === undefined,
      add,
      sort: true,
    }),
  };
}

function addInlineKeysForRange(
  from: number,
  to: number,
  inlineTokens: RangeSpan[],
  seen: Set<number>,
): string {
  let key = "";
  let lo = 0;
  let hi = inlineTokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (inlineTokens[mid].from <= to) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  for (let i = lo - 1; i >= 0; i--) {
    const tok = inlineTokens[i];
    if (tok.to >= from) {
      if (!seen.has(i)) {
        seen.add(i);
        key += `${tok.from}-${tok.to},`;
      }
    } else if (tok.from < from - 512) {
      break;
    }
  }
  return key;
}

function getActiveInlineKey(
  state: EditorState,
  inlineTokens: RangeSpan[],
  hasFocus: boolean,
  composingRange: RangeSpan | null = null,
): string {
  if (!hasFocus || inlineTokens.length === 0) return "";
  let key = "";
  const seen = new Set<number>();
  for (const range of state.selection.ranges) {
    key += addInlineKeysForRange(range.from, range.to, inlineTokens, seen);
  }
  if (composingRange) {
    key += addInlineKeysForRange(composingRange.from, composingRange.to, inlineTokens, seen);
  }
  return key;
}

function getActiveLines(state: EditorState, hasFocus: boolean): { set: Set<number>; key: string } {
  const set = new Set<number>();
  if (!hasFocus) return { set, key: "unfocused" };
  let key = "";
  for (const range of state.selection.ranges) {
    const startLine = state.doc.lineAt(range.from).number;
    const endLine = state.doc.lineAt(range.to).number;
    key += `${startLine}-${endLine},`;
    for (let l = startLine; l <= endLine; l++) {
      set.add(l);
    }
  }
  return { set, key };
}

function isRangeActive(
  state: EditorState,
  from: number,
  to: number,
  hasFocus = true,
  composingRange: RangeSpan | null = null,
): boolean {
  if (!hasFocus) return false;
  if (composingRange && composingRange.from <= to && composingRange.to >= from) {
    return true;
  }
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true;
    }
  }
  return false;
}

function isClosingInComposition(
  composingRange: RangeSpan | null,
  closeFrom: number,
  to: number,
): boolean {
  return composingRange !== null && composingRange.from < to && composingRange.to > closeFrom;
}

function rangesEqual(a: RangeSpan | null, b: RangeSpan | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.from === b.from && a.to === b.to;
}

function isRangeSelected(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (!range.empty && range.from < to && range.to > from) {
      return true;
    }
  }
  return false;
}

function hasAnySelection(state: EditorState): boolean {
  for (const range of state.selection.ranges) {
    if (!range.empty) return true;
  }
  return false;
}

function advanceCursor(ranges: RangeSpan[], pos: number, cursor: number): number {
  while (cursor < ranges.length && ranges[cursor].to < pos) {
    cursor++;
  }
  return cursor;
}

function overlapsSorted(from: number, to: number, ranges: RangeSpan[], startIdx: number): boolean {
  for (let i = startIdx; i < ranges.length; i++) {
    const r = ranges[i];
    if (r.from >= to) break;
    if (from < r.to) return true;
  }
  return false;
}

const ALERT_HEADER_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i;
const INLINE_MATH_RE = /(?<!\\)\$(?!\$)(?!\s)([^$\n]*?\S)(?<!\\)\$(?!\$)/g;
const FOOTNOTE_REF_RE = /\[\^([^\]]+)\](?!:)/g;
const FOOTNOTE_DEF_RE = /^\[\^([^\]]+)\]:/;
const WIKILINK_RE = /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g;
const HIGHLIGHT_RE = /==([^=\n]+)==/g;
const SUP_RE = /(?<!\[)\^([^^\s\n]+)\^/g;
const SUB_RE = /(?<!~)~([^~\s\n]+)~(?!~)/g;

function buildLivePreview(
  state: EditorState,
  activeLines: Set<number>,
  activeLinesKey: string,
  sourceModeLines: Map<number, number>,
  hasFocus: boolean,
  composing = false,
  composingRange: RangeSpan | null = null,
): LivePreviewState {
  const activeCompositionRange = composing ? composingRange : null;
  const isActive = (from: number, to: number): boolean =>
    isRangeActive(state, from, to, hasFocus, activeCompositionRange);
  const decorations: Range<Decoration>[] = [];
  const replacedBlocks: RangeSpan[] = [];
  const inlineTokens: RangeSpan[] = [];
  const inlineSkipRanges: RangeSpan[] = [];
  const rawSourceLines = new Set<number>();
  const sourceModeBlocks = new Map<number, number>();
  const doc = state.doc;
  const blockLine = (className: string, lineFrom: number, prefix: string, style = "") => {
    const columns = blockIndentColumns(state, prefix);
    return Decoration.line({
      class: className,
      attributes:
        columns || style
          ? { style: `--myedit-block-indent-columns: ${columns};${style}` }
          : undefined,
    }).range(lineFrom);
  };
  const features = state.facet(featuresConfigFacet);
  const resolveUrl = state.facet(resolveUrlFacet);
  const embedsConfig = features.embeds ? state.facet(embedsConfigFacet) : null;
  const imageEmbedMatches = embedsConfig?.hasCustom ? new Map<number, EmbedMatch | null>() : null;
  const tree = syntaxTree(state);

  // 0. YAML Frontmatter (must start at line 1 with `---` and close with `---`)
  const frontmatter = features.frontmatter ? detectYamlFrontmatter(doc) : null;
  if (frontmatter) {
    const inSourceMode = sourceModeLines.has(1) && isActive(frontmatter.from, frontmatter.to);
    if (!inSourceMode) {
      replacedBlocks.push({ from: frontmatter.from, to: frontmatter.to });
      decorations.push(
        Decoration.replace({
          widget: new FrontmatterWidget(
            frontmatter.fullText,
            frontmatter.bodyText,
            frontmatter.from,
            frontmatter.to,
            state.readOnly,
          ),
          block: true,
        }).range(frontmatter.from, frontmatter.to),
      );
    } else {
      sourceModeBlocks.set(1, frontmatter.endLine);
      const hasLezerFrontmatter = tree.topNode.firstChild?.name === "Frontmatter";
      for (let fl = 1; fl <= frontmatter.endLine; fl++) {
        rawSourceLines.add(fl);
        const fLine = doc.line(fl);
        const lineDeco =
          fl === 1
            ? DECO_FM_SOURCE_BEGIN
            : fl === frontmatter.endLine
              ? DECO_FM_SOURCE_END
              : DECO_FM_SOURCE_LINE;
        decorations.push(lineDeco.range(fLine.from));
        if (!hasLezerFrontmatter) {
          addYamlSourceHighlights(
            decorations,
            fLine.from,
            fLine.text,
            fl === 1 || fl === frontmatter.endLine,
          );
        }
      }
    }
  }

  // 1. Find block math before decorating Markdown nodes inside it.
  if (features.math) {
    let fencedCodeRanges: RangeSpan[] | undefined;
    let fencedCursor = 0;
    let mathStartLine = -1;
    let nextLineFrom = 0;
    const lines = doc.iterLines();
    for (let l = 1; !lines.next().done; l++) {
      const text = lines.value;
      const lineFrom = nextLineFrom;
      const lineTo = lineFrom + text.length;
      nextLineFrom = lineTo + 1;
      if (l <= (frontmatter?.endLine ?? 0) || !text.includes("$$") || text.trim() !== "$$") {
        continue;
      }
      if (!fencedCodeRanges) {
        // Only walk the tree to exclude code blocks when there is a potential math delimiter.
        const ranges: RangeSpan[] = [];
        tree.iterate({
          enter(node) {
            if (node.name === "FencedCode" || node.name === "CodeBlock") {
              ranges.push({ from: node.from, to: node.to });
              return false;
            }
          },
        });
        fencedCodeRanges = ranges;
      }
      fencedCursor = advanceCursor(fencedCodeRanges, lineFrom, fencedCursor);
      if (
        fencedCursor < fencedCodeRanges.length &&
        lineFrom >= fencedCodeRanges[fencedCursor].from
      ) {
        continue;
      }
      if (mathStartLine === -1) {
        mathStartLine = l;
        continue;
      }

      const startLineObj = doc.line(mathStartLine);
      const from = startLineObj.from;
      const to = lineTo;
      const inSourceMode = sourceModeLines.has(mathStartLine) && isActive(from, to);
      if (!inSourceMode) {
        const tex = l > mathStartLine + 1 ? doc.sliceString(startLineObj.to + 1, lineFrom - 1) : "";
        replacedBlocks.push({ from, to });
        decorations.push(
          Decoration.replace({
            widget: new MathWidget(tex, true, from, mathStartLine),
            block: true,
          }).range(from, to),
        );
      } else {
        sourceModeBlocks.set(mathStartLine, l);
        for (let ml = mathStartLine; ml <= l; ml++) {
          rawSourceLines.add(ml);
          const mLine = doc.line(ml);
          decorations.push(blockLine("myedit-math-source-line", mLine.from, startLineObj.text));
          addRegexHighlights(decorations, mLine.from, mLine.text, "tex");
        }
      }
      mathStartLine = -1;
    }
  }

  // 2. Walk Lezer Markdown syntax tree
  const mathBlockCount = replacedBlocks.length;
  const continuationGuides = new Map<number, number[]>();
  const listMarkerLines = new Set<number>();
  let mathBlockCursor = 0;
  tree.iterate({
    enter(node) {
      const { from, to, name } = node;
      if (name === "BulletList" || name === "OrderedList") {
        const parent = node.node.parent;
        const parentMarker = parent?.name === "ListItem" ? parent.getChild("ListMark") : null;
        if (parentMarker) {
          const parentLine = doc.lineAt(parentMarker.from);
          const column = countColumn(
            doc.sliceString(parentLine.from, parentMarker.from),
            state.tabSize,
          );
          const endLine = doc.lineAt(to).number;
          for (let number = doc.lineAt(from).number; number <= endLine; number++) {
            const guides = continuationGuides.get(number);
            if (guides) guides.push(column);
            else continuationGuides.set(number, [column]);
          }
        }
      }
      if (name === "Document") return;
      if (name === "Frontmatter") return false;
      if (frontmatter && from <= frontmatter.to) {
        if (to <= frontmatter.to) return false;
        return;
      }
      if (mathBlockCount > 0) {
        while (mathBlockCursor < mathBlockCount && replacedBlocks[mathBlockCursor].to < from) {
          mathBlockCursor++;
        }
        if (mathBlockCursor < mathBlockCount && from >= replacedBlocks[mathBlockCursor].from) {
          return false;
        }
      }

      // --- Fenced Code Blocks (including Mermaid via Pele) ---
      if (name === "FencedCode") {
        const startLine = doc.lineAt(from);
        const endLine = doc.lineAt(to);
        const infoNode = node.node.getChild("CodeInfo");
        const lang = infoNode
          ? doc.sliceString(infoNode.from, infoNode.to).trim().toLowerCase()
          : "";

        const isMermaid = features.mermaid && lang === "mermaid";
        const innerFrom = Math.min(startLine.to + 1, to);
        const innerTo = Math.max(innerFrom, endLine.from - 1);
        const mermaidCode =
          isMermaid && endLine.number > startLine.number + 1
            ? doc.sliceString(innerFrom, innerTo)
            : "";

        const isActiveBlock = isActive(from, to);
        const mermaidInSourceMode =
          isMermaid && sourceModeLines.has(startLine.number) && isActiveBlock;

        if (isMermaid && !mermaidInSourceMode) {
          replacedBlocks.push({ from, to });
          decorations.push(
            Decoration.replace({
              widget: new MermaidWidget(mermaidCode, from, startLine.number),
              block: true,
            }).range(from, to),
          );
          return false;
        }

        if (mermaidInSourceMode) {
          sourceModeBlocks.set(startLine.number, endLine.number);
        }

        const blockIndent = blockIndentColumns(state, startLine.text);
        for (let l = startLine.number; l <= endLine.number; l++) {
          rawSourceLines.add(l);
          const line = doc.line(l);
          const classes = ["myedit-codeblock-line"];
          if (l === startLine.number) classes.push("myedit-codeblock-begin");
          if (l === endLine.number) classes.push("myedit-codeblock-end");
          const lineIndent =
            blockIndent && Math.min(blockIndent, blockIndentColumns(state, line.text));
          const style = lineIndent ? `--myedit-code-line-indent-columns: ${lineIndent};` : "";
          decorations.push(blockLine(classes.join(" "), line.from, startLine.text, style));

          if (lineIndent && lineIndent % state.tabSize !== 0) {
            const tabPrefix = /^[ \t]*\t/.exec(line.text);
            if (tabPrefix) {
              decorations.push(
                DECO_CODE_TAB_INDENT.range(line.from, line.from + tabPrefix[0].length),
              );
            }
          }

          if (
            !isActiveBlock &&
            (l === startLine.number || l === endLine.number) &&
            line.from < line.to
          ) {
            decorations.push(DECO_FENCE_HIDDEN.range(line.from, line.to));
          } else if (isMermaid && l > startLine.number && l < endLine.number) {
            addRegexHighlights(decorations, line.from, line.text, "mermaid");
          }
        }
        return false;
      }

      // --- GFM Tables (stay interactive unless toggled to source mode via code button) ---
      if (name === "Table" && features.table) {
        const startLine = doc.lineAt(from).number;
        const endLine = doc.lineAt(to).number;
        const inSourceMode = sourceModeLines.has(startLine) && isActive(from, to);
        if (!inSourceMode) {
          const tableMd = doc.sliceString(from, to);
          replacedBlocks.push({ from, to });
          decorations.push(
            Decoration.replace({
              widget: new TableWidget(tableMd, from, to, startLine),
              block: true,
            }).range(from, to),
          );
          return false;
        }
        sourceModeBlocks.set(startLine, endLine);
        for (let l = startLine; l <= endLine; l++) {
          rawSourceLines.add(l);
          const tLine = doc.line(l);
          decorations.push(
            blockLine("myedit-table-source-line", tLine.from, doc.line(startLine).text),
          );
          const kind =
            l === startLine ? "table-header" : l === startLine + 1 ? "table-delim" : "table-body";
          addRegexHighlights(decorations, tLine.from, tLine.text, kind);
        }
        return false;
      }

      // --- Headings (ATXHeading1..6) ---
      if (name.startsWith("ATXHeading")) {
        const level = Number(name.slice("ATXHeading".length));
        if (level >= 1 && level <= 6) {
          const line = doc.lineAt(from);
          decorations.push(DECO_HEADING_LINES[level - 1].range(line.from));

          const mark = node.node.getChild("HeaderMark");
          if (mark && !activeLines.has(line.number)) {
            const hideTo = Math.min(mark.to + 1, line.to);
            decorations.push(DECO_HIDE.range(mark.from, hideTo));
          } else if (mark) {
            const showTo = Math.min(mark.to + 1, line.to);
            decorations.push(DECO_SYNTAX_MARKER.range(mark.from, showTo));
          }
        }
        return;
      }

      // --- Horizontal Rule ---
      if (name === "HorizontalRule") {
        if (isClosingInComposition(activeCompositionRange, from, to)) return false;
        const line = doc.lineAt(from);
        if (!activeLines.has(line.number)) {
          decorations.push(Decoration.replace({ widget: new HrWidget(from) }).range(from, to));
        } else {
          decorations.push(DECO_SYNTAX_MARKER.range(from, to));
        }
        return false;
      }

      // --- Blockquotes & GitHub Alerts ---
      if (name === "Blockquote") {
        const startLine = doc.lineAt(from).number;
        const endLine = doc.lineAt(to).number;
        const firstLineText = doc.line(startLine).text;
        const alertMatch = ALERT_HEADER_RE.exec(firstLineText.trimStart());
        const alertType = alertMatch ? (alertMatch[1].toLowerCase() as AlertType) : null;

        sourceModeBlocks.set(startLine, endLine);
        for (let l = startLine; l <= endLine; l++) {
          const line = doc.line(l);
          const isActive = activeLines.has(l);
          const classes = ["myedit-blockquote"];
          if (isActive) classes.push("myedit-blockquote-active");
          if (alertType) {
            classes.push("myedit-alert", `myedit-alert-${alertType}`);
            if (l === startLine) classes.push("myedit-alert-first");
            if (l === endLine) classes.push("myedit-alert-last");
          }
          decorations.push(blockLine(classes.join(" "), line.from, firstLineText));

          const quotePrefix = /^([ \t]*)>\s?/.exec(line.text);
          const quoteFrom = line.from + (quotePrefix?.[1].length ?? 0);
          if (l === startLine && alertType && !isActive) {
            const label = alertType.charAt(0).toUpperCase() + alertType.slice(1);
            decorations.push(
              Decoration.replace({
                widget: new AlertTitleWidget(alertType, label),
              }).range(quoteFrom, line.to),
            );
          } else if (!isActive && quotePrefix) {
            decorations.push(DECO_HIDE.range(quoteFrom, line.from + quotePrefix[0].length));
          } else if (isActive && quotePrefix) {
            const markerClass = alertType
              ? `myedit-quote-marker myedit-quote-marker-${alertType}`
              : "myedit-quote-marker";
            decorations.push(
              Decoration.mark({ class: markerClass }).range(
                quoteFrom,
                line.from + quotePrefix[0].length,
              ),
            );
          }
        }
        return;
      }

      // --- Task Lists ---
      if (name === "TaskMarker") {
        const line = doc.lineAt(from);
        const markerText = doc.sliceString(from, to);
        const checked = markerText.toLowerCase() === "[x]";
        if (checked) {
          decorations.push(DECO_TASK_DONE_LINE.range(line.from));
        }
        if (!activeLines.has(line.number)) {
          decorations.push(
            Decoration.replace({
              widget: new CheckboxWidget(checked, from, to),
            }).range(from, to),
          );
        }
        return false;
      }

      // --- Unordered List Bullet ---
      if (name === "ListMark") {
        const line = doc.lineAt(from);
        listMarkerLines.add(line.number);
        const prefix = doc.sliceString(line.from, from);
        for (let parent = node.node.parent?.parent; parent; parent = parent.parent) {
          if (parent.name !== "ListItem") continue;
          const marker = parent.getChild("ListMark");
          if (!marker || marker.from >= line.from) continue;
          const parentLine = doc.lineAt(marker.from);
          const column = countColumn(doc.sliceString(parentLine.from, marker.from), state.tabSize);
          const offset = findColumn(prefix, column, state.tabSize);
          if (/^[ \t]$/.test(prefix.charAt(offset))) {
            decorations.push(DECO_LIST_GUIDE.range(line.from + offset, line.from + offset + 1));
          }
        }
        const markText = doc.sliceString(from, to);
        const isBullet = markText === "-" || markText === "*" || markText === "+";
        if (isBullet) {
          if (!activeLines.has(line.number)) {
            const rest = doc.sliceString(to, line.to);
            if (/^\s+\[[ xX]\]/.test(rest)) {
              decorations.push(DECO_HIDE.range(from, to + 1));
            } else {
              decorations.push(DECO_BULLET.range(from, to));
            }
          } else {
            decorations.push(DECO_LIST_MARKER_ACTIVE.range(from, to));
          }
        }
        return;
      }

      // --- Strong Emphasis ---
      if (name === "StrongEmphasis") {
        if (isClosingInComposition(activeCompositionRange, to - 2, to)) return;
        inlineTokens.push({ from, to });
        decorations.push(DECO_STRONG.range(from, to));
        if (!isActive(from, to)) {
          decorations.push(DECO_HIDE.range(from, from + 2));
          decorations.push(DECO_HIDE.range(to - 2, to));
        } else {
          decorations.push(DECO_SYNTAX_MARKER.range(from, from + 2));
          decorations.push(DECO_SYNTAX_MARKER.range(to - 2, to));
        }
        return;
      }

      // --- Emphasis ---
      if (name === "Emphasis") {
        if (isClosingInComposition(activeCompositionRange, to - 1, to)) return;
        inlineTokens.push({ from, to });
        decorations.push(DECO_EM.range(from, to));
        if (!isActive(from, to)) {
          decorations.push(DECO_HIDE.range(from, from + 1));
          decorations.push(DECO_HIDE.range(to - 1, to));
        } else {
          decorations.push(DECO_SYNTAX_MARKER.range(from, from + 1));
          decorations.push(DECO_SYNTAX_MARKER.range(to - 1, to));
        }
        return;
      }

      // --- Strikethrough ---
      if (name === "Strikethrough") {
        if (isClosingInComposition(activeCompositionRange, to - 2, to)) return;
        inlineTokens.push({ from, to });
        decorations.push(DECO_STRIKE.range(from, to));
        if (!isActive(from, to)) {
          decorations.push(DECO_HIDE.range(from, from + 2));
          decorations.push(DECO_HIDE.range(to - 2, to));
        } else {
          decorations.push(DECO_SYNTAX_MARKER.range(from, from + 2));
          decorations.push(DECO_SYNTAX_MARKER.range(to - 2, to));
        }
        return;
      }

      // --- Inline Code ---
      if (name === "InlineCode") {
        inlineSkipRanges.push({ from, to });
        const text = doc.sliceString(from, to);
        const tickMatch = /^`+/.exec(text);
        const tickLen = tickMatch ? tickMatch[0].length : 1;
        if (isClosingInComposition(activeCompositionRange, to - tickLen, to)) return false;
        inlineTokens.push({ from, to });
        decorations.push(DECO_INLINE_CODE.range(from, to));
        if (to - from > tickLen * 2) {
          if (!isActive(from, to)) {
            decorations.push(DECO_HIDE.range(from, from + tickLen));
            decorations.push(DECO_HIDE.range(to - tickLen, to));
          } else {
            decorations.push(DECO_SYNTAX_MARKER.range(from, from + tickLen));
            decorations.push(DECO_SYNTAX_MARKER.range(to - tickLen, to));
          }
        }
        return false;
      }

      // --- Links ---
      if (name === "Link") {
        const raw = doc.sliceString(from, to);
        const linkMatch = /^\[([^\]]+)\]\(((?:[^()]+|\([^()]*\))+)\)$/.exec(raw);
        if (linkMatch) {
          const labelLen = linkMatch[1].length;
          const safeHref = resolveLinkUrl(linkMatch[2], resolveUrl);
          inlineSkipRanges.push({ from: from + 1 + labelLen, to });
          if (isClosingInComposition(activeCompositionRange, from + 1 + labelLen, to)) {
            return false;
          }
          inlineTokens.push({ from, to });
          decorations.push(
            (safeHref
              ? Decoration.mark({ class: "myedit-link", attributes: { "data-href": safeHref } })
              : DECO_LINK
            ).range(from + 1, from + 1 + labelLen),
          );
          if (!isActive(from, to)) {
            decorations.push(DECO_HIDE.range(from, from + 1));
            decorations.push(DECO_HIDE.range(from + 1 + labelLen, to));
          }
        }
        return false;
      }

      // --- Autolinks ---
      if (name === "URL") {
        inlineSkipRanges.push({ from, to });
        if (isClosingInComposition(activeCompositionRange, to - 1, to)) return;
        const safeHref = resolveLinkUrl(doc.sliceString(from, to), resolveUrl);
        decorations.push(
          (safeHref
            ? Decoration.mark({ class: "myedit-link", attributes: { "data-href": safeHref } })
            : DECO_LINK
          ).range(from, to),
        );
        return;
      }

      // --- Images (stay preview unless toggled to source mode via code button) ---
      if (name === "Image") {
        if (isClosingInComposition(activeCompositionRange, from, to)) return false;
        const line = doc.lineAt(from);
        const raw = doc.sliceString(from, to);
        if (imageEmbedMatches && embedsConfig && line.text.trim() === raw) {
          const match = matchEmbed(raw, embedsConfig.providers);
          imageEmbedMatches.set(line.number, match);
          if (match) return false;
        }
        const imgMatch = /^!\[([^\]]*)\]\(((?:[^()]+|\([^()]*\))+)\)$/.exec(raw);
        if (imgMatch) {
          const inSourceMode = sourceModeLines.has(line.number) && activeLines.has(line.number);
          if (!inSourceMode) {
            replacedBlocks.push({ from, to });
            const isBlock = from === line.from && to === line.to;
            const src = resolveUrl?.(imgMatch[2].trim()) ?? imgMatch[2];
            decorations.push(
              Decoration.replace({
                widget: new ImageWidget(src, imgMatch[1], from, line.number, isBlock),
                ...(isBlock ? { block: true } : {}),
              }).range(from, to),
            );
          } else {
            const targetImgH = sourceModeLines.get(line.number) ?? 0;
            decorations.push(
              blockLine(
                "myedit-image-source-line",
                line.from,
                line.text,
                targetImgH > 0 ? `min-height: ${targetImgH}px` : "",
              ),
            );
          }
        }
        return false;
      }
    },
  });

  // Sort replacedBlocks once so the single line-scan below runs in O(N)
  if (replacedBlocks.length > 1) {
    replacedBlocks.sort((a, b) => a.from - b.from);
  }
  const existingReplacedCount = replacedBlocks.length;
  const wikilinkConfig = features.wikilink ? state.facet(wikilinkConfigFacet) : null;

  // 3. Single-pass scan for Standalone URLs (Embed / Link Card) and Inline Syntax
  let replacedCursor = 0;
  let skipCursor = 0;
  let nextLineFrom = 0;
  const lines = doc.iterLines();
  for (let l = 1; !lines.next().done; l++) {
    const text = lines.value;
    const lineFrom = nextLineFrom;
    const lineTo = lineFrom + text.length;
    nextLineFrom = lineTo + 1;
    if (!text || rawSourceLines.has(l)) continue;

    if (existingReplacedCount > 0) {
      while (
        replacedCursor < existingReplacedCount &&
        replacedBlocks[replacedCursor].to < lineFrom
      ) {
        replacedCursor++;
      }
      if (
        replacedCursor < existingReplacedCount &&
        lineFrom >= replacedBlocks[replacedCursor].from
      ) {
        continue;
      }
    }

    const hasHttp = (embedsConfig || features.linkCards) && text.includes("http");
    const trimmed = embedsConfig?.hasCustom || hasHttp ? text.trim() : "";
    const standaloneHttp = hasHttp && /^https?:\/\//i.test(trimmed) && !/\s/.test(trimmed);
    if (embedsConfig && trimmed && (embedsConfig.hasCustom || standaloneHttp)) {
      const imageMatch = imageEmbedMatches?.get(l);
      const embedMatch =
        imageMatch === undefined ? matchEmbed(trimmed, embedsConfig.providers) : imageMatch;
      if (embedMatch) {
        const inSourceMode = sourceModeLines.has(l) && activeLines.has(l);
        if (!inSourceMode) {
          replacedBlocks.push({ from: lineFrom, to: lineTo });
          decorations.push(
            Decoration.replace({
              widget: new EmbedWidget(trimmed, embedMatch, lineFrom, l),
              block: true,
            }).range(lineFrom, lineTo),
          );
          continue;
        }
        rawSourceLines.add(l);
        const targetEmbedH = sourceModeLines.get(l) ?? 0;
        decorations.push(
          blockLine(
            "myedit-embed-source-line",
            lineFrom,
            text,
            targetEmbedH > 0 ? `min-height: ${targetEmbedH}px` : "",
          ),
        );
        continue;
      }
    }

    const cardUrl =
      features.linkCards &&
      standaloneHttp &&
      (trimmed.startsWith("https://") || trimmed.startsWith("http://"))
        ? resolveLinkUrl(trimmed, resolveUrl)
        : null;
    if (cardUrl) {
      const inSourceMode = sourceModeLines.has(l) && activeLines.has(l);
      if (!inSourceMode) {
        replacedBlocks.push({ from: lineFrom, to: lineTo });
        decorations.push(
          Decoration.replace({
            widget: new LinkCardWidget(cardUrl, lineFrom, l),
            block: true,
          }).range(lineFrom, lineTo),
        );
        continue;
      }
      rawSourceLines.add(l);
      const targetEmbedH = sourceModeLines.get(l) ?? 0;
      decorations.push(
        blockLine(
          "myedit-embed-source-line",
          lineFrom,
          text,
          targetEmbedH > 0 ? `min-height: ${targetEmbedH}px` : "",
        ),
      );
      continue;
    }

    const hasDollar = features.math && text.includes("$");
    const hasFootnote = text.includes("[^");
    const hasWikilink = features.wikilink && text.includes("[[");
    const hasHighlight = features.highlight && text.includes("==");
    const hasSup = features.subSup && text.includes("^");
    const hasSub = features.subSup && text.includes("~");
    if (!hasDollar && !hasFootnote && !hasWikilink && !hasHighlight && !hasSup && !hasSub) {
      continue;
    }

    if (inlineSkipRanges.length > 0) {
      skipCursor = advanceCursor(inlineSkipRanges, lineFrom, skipCursor);
    }

    if (hasWikilink && wikilinkConfig) {
      WIKILINK_RE.lastIndex = 0;
      let wm: RegExpExecArray | null;
      while ((wm = WIKILINK_RE.exec(text)) !== null) {
        const wFrom = lineFrom + wm.index;
        const wTo = wFrom + wm[0].length;
        if (overlapsSorted(wFrom, wTo, inlineSkipRanges, skipCursor)) continue;
        if (isClosingInComposition(activeCompositionRange, wTo - 2, wTo)) continue;
        inlineTokens.push({ from: wFrom, to: wTo });
        const target = wm[1].trim();
        const alias = wm[2];
        const exists = wikilinkConfig.resolve ? wikilinkConfig.resolve(target) : true;
        const linkDeco = Decoration.mark({
          class: wikiLinkClass(exists),
          attributes: { "data-wikilink": target },
        });
        if (!isActive(wFrom, wTo)) {
          if (alias !== undefined) {
            const aliasStart = wFrom + 2 + wm[1].length + 1;
            decorations.push(DECO_HIDE.range(wFrom, aliasStart));
            decorations.push(linkDeco.range(aliasStart, wTo - 2));
            decorations.push(DECO_HIDE.range(wTo - 2, wTo));
          } else {
            decorations.push(DECO_HIDE.range(wFrom, wFrom + 2));
            decorations.push(linkDeco.range(wFrom + 2, wTo - 2));
            decorations.push(DECO_HIDE.range(wTo - 2, wTo));
          }
        } else {
          decorations.push(DECO_SYNTAX_MARKER.range(wFrom, wFrom + 2));
          decorations.push(linkDeco.range(wFrom + 2, wTo - 2));
          decorations.push(DECO_SYNTAX_MARKER.range(wTo - 2, wTo));
        }
      }
    }

    if (hasHighlight) {
      HIGHLIGHT_RE.lastIndex = 0;
      let hm: RegExpExecArray | null;
      while ((hm = HIGHLIGHT_RE.exec(text)) !== null) {
        const hFrom = lineFrom + hm.index;
        const hTo = hFrom + hm[0].length;
        if (overlapsSorted(hFrom, hTo, inlineSkipRanges, skipCursor)) continue;
        if (isClosingInComposition(activeCompositionRange, hTo - 2, hTo)) continue;
        inlineTokens.push({ from: hFrom, to: hTo });
        decorations.push(DECO_HIGHLIGHT.range(hFrom, hTo));
        if (!isActive(hFrom, hTo)) {
          decorations.push(DECO_HIDE.range(hFrom, hFrom + 2));
          decorations.push(DECO_HIDE.range(hTo - 2, hTo));
        } else {
          decorations.push(DECO_SYNTAX_MARKER.range(hFrom, hFrom + 2));
          decorations.push(DECO_SYNTAX_MARKER.range(hTo - 2, hTo));
        }
      }
    }

    if (hasSup) {
      SUP_RE.lastIndex = 0;
      let sm: RegExpExecArray | null;
      while ((sm = SUP_RE.exec(text)) !== null) {
        const sFrom = lineFrom + sm.index;
        const sTo = sFrom + sm[0].length;
        if (overlapsSorted(sFrom, sTo, inlineSkipRanges, skipCursor)) continue;
        if (isClosingInComposition(activeCompositionRange, sTo - 1, sTo)) continue;
        inlineTokens.push({ from: sFrom, to: sTo });
        decorations.push(DECO_SUP.range(sFrom, sTo));
        if (!isActive(sFrom, sTo)) {
          decorations.push(DECO_HIDE.range(sFrom, sFrom + 1));
          decorations.push(DECO_HIDE.range(sTo - 1, sTo));
        } else {
          decorations.push(DECO_SYNTAX_MARKER.range(sFrom, sFrom + 1));
          decorations.push(DECO_SYNTAX_MARKER.range(sTo - 1, sTo));
        }
      }
    }

    if (hasSub) {
      SUB_RE.lastIndex = 0;
      let bm: RegExpExecArray | null;
      while ((bm = SUB_RE.exec(text)) !== null) {
        const bFrom = lineFrom + bm.index;
        const bTo = bFrom + bm[0].length;
        if (overlapsSorted(bFrom, bTo, inlineSkipRanges, skipCursor)) continue;
        if (isClosingInComposition(activeCompositionRange, bTo - 1, bTo)) continue;
        inlineTokens.push({ from: bFrom, to: bTo });
        decorations.push(DECO_SUB.range(bFrom, bTo));
        if (!isActive(bFrom, bTo)) {
          decorations.push(DECO_HIDE.range(bFrom, bFrom + 1));
          decorations.push(DECO_HIDE.range(bTo - 1, bTo));
        } else {
          decorations.push(DECO_SYNTAX_MARKER.range(bFrom, bFrom + 1));
          decorations.push(DECO_SYNTAX_MARKER.range(bTo - 1, bTo));
        }
      }
    }

    if (hasFootnote) {
      if (FOOTNOTE_DEF_RE.test(text)) {
        decorations.push(DECO_FOOTNOTE_DEF_LINE.range(lineFrom));
      }
      FOOTNOTE_REF_RE.lastIndex = 0;
      let fm: RegExpExecArray | null;
      while ((fm = FOOTNOTE_REF_RE.exec(text)) !== null) {
        const fFrom = lineFrom + fm.index;
        const fTo = fFrom + fm[0].length;
        if (overlapsSorted(fFrom, fTo, inlineSkipRanges, skipCursor)) continue;
        if (isClosingInComposition(activeCompositionRange, fTo - 1, fTo)) continue;
        decorations.push(DECO_FOOTNOTE_REF.range(fFrom, fTo));
      }
    }

    if (hasDollar) {
      INLINE_MATH_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = INLINE_MATH_RE.exec(text)) !== null) {
        const mFrom = lineFrom + m.index;
        const mTo = mFrom + m[0].length;
        if (overlapsSorted(mFrom, mTo, inlineSkipRanges, skipCursor)) continue;
        if (isClosingInComposition(activeCompositionRange, mTo - 1, mTo)) continue;
        inlineTokens.push({ from: mFrom, to: mTo });
        if (!isActive(mFrom, mTo)) {
          decorations.push(
            Decoration.replace({
              widget: new MathWidget(m[1], false, mFrom),
            }).range(mFrom, mTo),
          );
        } else {
          decorations.push(DECO_MATH_SOURCE.range(mFrom, mTo));
          addRegexHighlights(decorations, mFrom, m[0], "tex");
        }
      }
    }
  }

  if (inlineTokens.length > 1) {
    inlineTokens.sort((a, b) => a.from - b.from);
  }

  for (const [number, columns] of continuationGuides) {
    if (listMarkerLines.has(number)) continue;
    const shadows = columns.map(
      (column) => `calc(${column} * 0.42ch + 0.5ch) 0 var(--myedit-muted)`,
    );
    decorations.push(
      Decoration.line({
        class: "myedit-list-guide-continuation",
        attributes: { style: `--myedit-list-guide-shadows: ${shadows.join(",")}` },
      }).range(doc.line(number).from),
    );
  }

  return {
    decorations: Decoration.set(decorations, true),
    atomicRanges: RangeSet.of(
      replacedBlocks.map((b) => ATOMIC_MARKER.range(b.from, b.to)),
      true,
    ),
    replacedBlocks,
    inlineTokens,
    rawSourceLines,
    activeLinesKey,
    activeInlineKey: getActiveInlineKey(state, inlineTokens, hasFocus, activeCompositionRange),
    sourceModeLines,
    sourceModeBlocks,
    hasFocus,
    composing,
    composingRange: activeCompositionRange,
  };
}

/**
 * Prevents tiny pointer jitter during a single click from accidentally selecting
 * text when inline syntax markers (e.g. `## `) expand on the clicked line.
 */
export const smoothMouseSelectionStyle = EditorView.mouseSelectionStyle.of((view, event) => {
  if (event.button !== 0 || event.detail > 1) return null;
  const startX = event.clientX;
  const startY = event.clientY;
  const positionAt = (x: number, y: number) => {
    const position = view.posAndSideAtCoords({ x, y }, false);
    const doc = view.contentDOM.ownerDocument;
    const line = doc.elementFromPoint(x, y)?.closest<HTMLElement>(".cm-line");
    if (!line || !view.contentDOM.contains(line)) return position;
    if (
      view.state.doc.lineAt(position.pos).from === view.state.doc.lineAt(view.posAtDOM(line)).from
    ) {
      return position;
    }

    // The height map may be stale immediately after scrolling a partially rendered document.
    const caret = doc.caretPositionFromPoint?.(x, y);
    const range = caret ? null : doc.caretRangeFromPoint?.(x, y);
    const node = caret?.offsetNode ?? range?.startContainer;
    if (!node || !line.contains(node)) return position;
    return { pos: view.posAtDOM(node, caret?.offset ?? range?.startOffset ?? 0), assoc: 1 };
  };
  let start = positionAt(startX, startY);
  let startSel = view.state.selection;
  let dragged = false;

  const findWidgetBlockAtCoords = (x: number, y: number): RangeSpan | null => {
    const { replacedBlocks } = view.state.field(livePreviewField);
    if (replacedBlocks.length === 0) return null;
    const widgets = view.contentDOM.querySelectorAll<HTMLElement>("[data-myedit-widget]");
    for (const el of widgets) {
      const rect = el.getBoundingClientRect();
      if (y >= rect.top && y <= rect.bottom && x >= rect.left && x <= rect.right) {
        try {
          const pos = view.posAtDOM(el);
          for (let i = 0; i < replacedBlocks.length; i++) {
            const b = replacedBlocks[i];
            if (pos >= b.from && pos <= b.to) return b;
          }
        } catch {
          // ignore detached DOM
        }
      }
    }
    return null;
  };

  return {
    update(update) {
      if (update.docChanged) {
        start = {
          pos: update.changes.mapPos(start.pos),
          assoc: start.assoc,
        };
        startSel = startSel.map(update.changes);
      }
    },
    get(curEvent, extend, multiple) {
      if (!dragged && Math.hypot(curEvent.clientX - startX, curEvent.clientY - startY) >= 5) {
        dragged = true;
      }
      let cur = dragged ? positionAt(curEvent.clientX, curEvent.clientY) : start;

      if (dragged) {
        const hoveredBlock = findWidgetBlockAtCoords(curEvent.clientX, curEvent.clientY);
        if (hoveredBlock) {
          if (start.pos >= hoveredBlock.to) {
            cur = { pos: hoveredBlock.from, assoc: 1 };
          } else if (start.pos <= hoveredBlock.from) {
            cur = { pos: hoveredBlock.to, assoc: -1 };
          }
        }
      }

      const range =
        start.pos === cur.pos
          ? EditorSelection.cursor(cur.pos, cur.assoc)
          : EditorSelection.range(start.pos, cur.pos, cur.assoc);

      if (extend) {
        return startSel.replaceRange(startSel.main.extend(range.from, range.to, range.assoc));
      }
      if (multiple) {
        return startSel.addRange(range);
      }
      return EditorSelection.create([range]);
    },
  };
});

export const livePreviewField = StateField.define<LivePreviewState>({
  create(state) {
    const hasFocus = state.facet(initialFocusFacet);
    const { set, key } = getActiveLines(state, hasFocus);
    return buildLivePreview(state, set, key, new Map(), hasFocus);
  },
  update(prev, tr) {
    let nextSourceMode = prev.sourceModeLines;
    let sourceToggled = false;
    let nextHasFocus = prev.hasFocus;
    let nextComposing = prev.composing;
    let nextComposingRange = prev.composingRange
      ? {
          from: tr.changes.mapPos(prev.composingRange.from, -1),
          to: tr.changes.mapPos(prev.composingRange.to, 1),
        }
      : null;

    if (nextComposingRange) {
      const docLen = tr.state.doc.length;
      const from = Math.max(0, Math.min(nextComposingRange.from, docLen));
      const to = Math.max(from, Math.min(nextComposingRange.to, docLen));
      nextComposingRange = { from, to };
    }

    let compositionChanged = false;
    let refreshWikiLinks = false;
    for (const effect of tr.effects) {
      if (effect.is(editorFocusedEffect)) {
        nextHasFocus = effect.value;
      } else if (effect.is(toggleSourceModeEffect)) {
        nextSourceMode = new Map(nextSourceMode);
        if (nextSourceMode.has(effect.value.line)) {
          nextSourceMode.delete(effect.value.line);
        } else {
          nextSourceMode.set(effect.value.line, effect.value.height);
        }
        sourceToggled = true;
      } else if (effect.is(compositionStateEffect)) {
        if (nextComposing !== effect.value) {
          compositionChanged = true;
        }
        nextComposing = effect.value;
        if (!nextComposing && nextComposingRange !== null) {
          nextComposingRange = null;
          compositionChanged = true;
        }
      } else if (effect.is(refreshWikiLinksEffect)) {
        refreshWikiLinks = true;
      }
    }

    const isComposeEvent = tr.isUserEvent("input.type.compose");
    if (isComposeEvent) {
      if (!nextComposing) compositionChanged = true;
      nextComposing = true;
      let minFrom = nextComposingRange ? nextComposingRange.from : Infinity;
      let maxTo = nextComposingRange ? nextComposingRange.to : -Infinity;
      tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
        if (fromB < minFrom) minFrom = fromB;
        if (toB > maxTo) maxTo = toB;
      });
      if (minFrom === Infinity) {
        const sel = tr.state.selection.main;
        minFrom = sel.from;
        maxTo = sel.to;
      }
      const nextRange = { from: minFrom, to: maxTo };
      if (!rangesEqual(nextRange, nextComposingRange)) {
        compositionChanged = true;
      }
      nextComposingRange = nextRange;
    } else if (nextComposing && tr.isUserEvent("input")) {
      nextComposing = false;
      nextComposingRange = null;
      compositionChanged = true;
    }

    const focusChanged = nextHasFocus !== prev.hasFocus;
    if (focusChanged && !nextHasFocus) {
      if (nextComposing) {
        nextComposing = false;
        nextComposingRange = null;
        compositionChanged = true;
      }
      if (nextSourceMode.size > 0) {
        nextSourceMode = new Map();
      }
    }

    if (
      focusChanged ||
      sourceToggled ||
      compositionChanged ||
      tr.docChanged ||
      tr.startState.readOnly !== tr.state.readOnly
    ) {
      const { set, key } = getActiveLines(tr.state, nextHasFocus);
      return buildLivePreview(
        tr.state,
        set,
        key,
        nextSourceMode,
        nextHasFocus,
        nextComposing,
        nextComposingRange,
      );
    }
    if (tr.selection) {
      const { set, key } = getActiveLines(tr.state, nextHasFocus);
      if (key === prev.activeLinesKey) {
        const nextInlineKey = getActiveInlineKey(
          tr.state,
          prev.inlineTokens,
          nextHasFocus,
          nextComposing ? nextComposingRange : null,
        );
        if (nextInlineKey === prev.activeInlineKey) {
          return refreshWikiLinks ? refreshWikiLinkDecorations(tr.state, prev) : prev;
        }
      }
      if (nextSourceMode.size > 0) {
        const filtered = new Map<number, number>();
        for (const [lineNum, h] of nextSourceMode) {
          const endLine = prev.sourceModeBlocks.get(lineNum) ?? lineNum;
          let anyActive = false;
          for (const activeLine of set) {
            if (activeLine >= lineNum && activeLine <= endLine) {
              anyActive = true;
              break;
            }
          }
          if (anyActive) filtered.set(lineNum, h);
        }
        nextSourceMode = filtered;
      }
      return buildLivePreview(
        tr.state,
        set,
        key,
        nextSourceMode,
        nextHasFocus,
        nextComposing,
        nextComposingRange,
      );
    }
    return refreshWikiLinks ? refreshWikiLinkDecorations(tr.state, prev) : prev;
  },
  provide: (field) => [
    EditorView.decorations.from(field, (s) => s.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(field).atomicRanges),
  ],
});

/**
 * Synchronizes IME composition end back into `livePreviewField` after CodeMirror's
 * own microtask flush completes, so syntax markers collapse cleanly once committed.
 */
export const compositionSyncPlugin = ViewPlugin.fromClass(
  class {
    destroyed = false;
    private endScheduled = false;
    constructor(private readonly view: EditorView) {}

    update(update: ViewUpdate) {
      const lp = update.state.field(livePreviewField, false);
      if (lp?.composing && !update.view.compositionStarted) {
        this.scheduleCompositionEnd();
      }
    }

    scheduleCompositionEnd() {
      if (this.endScheduled || this.destroyed) return;
      this.endScheduled = true;
      queueMicrotask(() => {
        queueMicrotask(() => {
          this.endScheduled = false;
          if (this.destroyed) return;
          const lp = this.view.state.field(livePreviewField, false);
          if (lp?.composing && !this.view.compositionStarted) {
            this.view.dispatch({ effects: compositionStateEffect.of(false) });
          }
        });
      });
    }

    destroy() {
      this.destroyed = true;
    }
  },
  {
    eventObservers: {
      compositionend() {
        this.scheduleCompositionEnd();
      },
    },
  },
);

export interface ListIndentTarget {
  lineNumber: number;
  lineFrom: number;
  prefixEnd: number;
  textStartPos: number;
  cacheKey: string;
}

const listIndentUpdatedEffect = StateEffect.define<void>();
const LIST_INDENT_MEASURE_KEY = Symbol("myedit-list-indent");
const LIST_INDENT_CACHE_LIMIT = 500;

/**
 * Collects list item lines (and indented list continuation lines) within `ranges`
 * along with the exact document position where wrapped lines should align.
 */
export function collectListIndentTargets(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
): ListIndentTarget[] {
  if (ranges.length === 0) return [];

  const doc = state.doc;
  const tree = syntaxTree(state);
  const liveState = state.field(livePreviewField, false);
  const replacedBlocks = liveState?.replacedBlocks ?? [];
  const rawSourceLines = liveState?.rawSourceLines;
  const hasFocus = liveState?.hasFocus ?? false;

  const activeLines = new Set<number>();
  if (hasFocus) {
    for (const r of state.selection.ranges) {
      const start = doc.lineAt(r.from).number;
      const end = doc.lineAt(r.to).number;
      for (let l = start; l <= end; l++) activeLines.add(l);
    }
  }

  const isSuppressedLine = (lineNumber: number, lineFrom: number): boolean => {
    if (rawSourceLines?.has(lineNumber)) return true;
    if (replacedBlocks.length === 0) return false;
    let lo = 0;
    let hi = replacedBlocks.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const b = replacedBlocks[mid];
      if (lineFrom < b.from) {
        hi = mid - 1;
      } else if (lineFrom > b.to) {
        lo = mid + 1;
      } else {
        return true;
      }
    }
    return false;
  };

  const targets: ListIndentTarget[] = [];
  const seenLines = new Set<number>();

  for (const range of ranges) {
    const scanFrom = doc.lineAt(range.from).from;
    const scanTo = doc.lineAt(range.to).to;

    tree.iterate({
      from: scanFrom,
      to: scanTo,
      enter(node) {
        const { name, from, to } = node;
        if (
          name === "FencedCode" ||
          name === "CodeBlock" ||
          name === "Frontmatter" ||
          name === "Table"
        ) {
          return false;
        }

        if (name === "ListMark") {
          const line = doc.lineAt(from);
          if (seenLines.has(line.number) || isSuppressedLine(line.number, line.from)) return;
          seenLines.add(line.number);

          const nextSib = node.node.nextSibling;
          const taskMarker = nextSib?.name === "Task" ? nextSib.getChild("TaskMarker") : null;
          const validTaskMarker = taskMarker && taskMarker.to <= line.to ? taskMarker : null;
          const prefixEnd = validTaskMarker ? validTaskMarker.to : to;

          const text = line.text;
          let offsetInLine = prefixEnd - line.from;
          while (
            offsetInLine < text.length &&
            (text[offsetInLine] === " " || text[offsetInLine] === "\t")
          ) {
            offsetInLine++;
          }

          const textStartPos = line.from + offsetInLine;
          if (textStartPos <= line.from) return;

          let headingLevel = 0;
          if (nextSib?.name.startsWith("ATXHeading")) {
            const lvl = Number(nextSib.name.slice("ATXHeading".length));
            if (lvl >= 1 && lvl <= 6) headingLevel = lvl;
          }

          const isLineActive = activeLines.has(line.number);
          const beforeMark = text.slice(0, from - line.from);
          const markText = doc.sliceString(from, to);
          const isBullet = markText === "-" || markText === "*" || markText === "+";
          const trailingSpaces = text.slice(prefixEnd - line.from, offsetInLine);

          let markerKind: string;
          if (validTaskMarker) {
            markerKind = isLineActive
              ? `task-active:${markText}:${doc.sliceString(to, validTaskMarker.to)}`
              : "task-preview";
          } else if (isBullet) {
            markerKind = isLineActive ? `bullet-active:${markText}` : "bullet-preview";
          } else {
            markerKind = `ordered:${markText}`;
          }

          targets.push({
            lineNumber: line.number,
            lineFrom: line.from,
            prefixEnd,
            textStartPos,
            cacheKey: `${isLineActive ? "A" : "P"}|${beforeMark}|${markerKind}|${trailingSpaces}|h${headingLevel}`,
          });
          return;
        }

        if (name === "Paragraph" && node.node.parent?.name === "ListItem") {
          const startLine = Math.max(doc.lineAt(from).number, doc.lineAt(scanFrom).number);
          const endLine = Math.min(doc.lineAt(to).number, doc.lineAt(scanTo).number);
          for (let l = startLine; l <= endLine; l++) {
            if (seenLines.has(l)) continue;
            const line = doc.line(l);
            if (isSuppressedLine(l, line.from)) continue;
            seenLines.add(l);

            const text = line.text;
            const quoteMatch = /^>\s?/.exec(text);
            const baseOffset = quoteMatch ? quoteMatch[0].length : 0;
            let offset = baseOffset;
            while (offset < text.length && (text[offset] === " " || text[offset] === "\t")) {
              offset++;
            }

            if (offset > baseOffset && offset < text.length) {
              const isLineActive = activeLines.has(l);
              targets.push({
                lineNumber: l,
                lineFrom: line.from,
                prefixEnd: line.from + baseOffset,
                textStartPos: line.from + offset,
                cacheKey: `cont|${isLineActive ? "A" : "P"}|${text.slice(0, offset)}`,
              });
            }
          }
        }
      },
    });
  }

  return targets;
}

function measureListTargetIndent(
  view: EditorView,
  target: ListIndentTarget,
  scaleX: number,
  maxIndent: number,
): number | null {
  const lineOriginCoords = view.coordsAtPos(target.lineFrom, 1);

  let lineLeft: number | null = null;
  try {
    const domPos = view.domAtPos(target.lineFrom, 1);
    const baseEl =
      domPos.node.nodeType === 3 ? domPos.node.parentElement : (domPos.node as HTMLElement | null);
    const lineEl = baseEl?.closest<HTMLElement>(".cm-line");
    if (lineEl) {
      const rect = lineEl.getBoundingClientRect();
      const borderLeft =
        lineEl.clientLeft > 0
          ? parseFloat(getComputedStyle(lineEl).borderLeftWidth) || lineEl.clientLeft
          : 0;
      lineLeft = rect.left + borderLeft;
    }
  } catch {
    lineLeft = null;
  }
  if (lineLeft === null) {
    if (!lineOriginCoords) return null;
    lineLeft = lineOriginCoords.left;
  }

  let textCoords = view.coordsAtPos(target.textStartPos, 1);
  if (!textCoords) return null;

  // If the first word after the marker wrapped onto line 2 (e.g., a long URL),
  // fall back to the end of the prefix whitespace on line 1 so alignment stays intact.
  if (lineOriginCoords && textCoords.top >= lineOriginCoords.bottom - 1) {
    const preWrapCoords =
      target.textStartPos > target.prefixEnd ? view.coordsAtPos(target.textStartPos, -1) : null;
    if (preWrapCoords && preWrapCoords.top < lineOriginCoords.bottom - 1) {
      textCoords = preWrapCoords;
    } else {
      const markerEndCoords =
        target.prefixEnd > target.lineFrom ? view.coordsAtPos(target.prefixEnd, 1) : null;
      if (!markerEndCoords || markerEndCoords.top >= lineOriginCoords.bottom - 1) {
        return null;
      }
      textCoords = markerEndCoords;
    }
  }

  const rawPx = (textCoords.left - lineLeft) / scaleX;
  if (!Number.isFinite(rawPx) || rawPx <= 0.5) return null;

  const px = Math.round(Math.min(rawPx, maxIndent) * 10) / 10;
  return px > 0.5 ? px : null;
}

interface MeasuredIndentEntry {
  lineNumber: number;
  cacheKey: string;
  px: number | null;
}

/**
 * Aligns wrapped lines of list items with the start of their text content by measuring
 * the rendered marker + indentation width via CodeMirror's layout measurement cycle.
 */
export const listIndentPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet = Decoration.none;
    private readonly cache = new Map<string, number>();
    private appliedIndents = new Map<number, number>();
    private targets: ListIndentTarget[] = [];
    private targetsSignature = "";
    private destroyed = false;
    private pendingDispatch = false;
    private readonly measureReq = {
      key: LIST_INDENT_MEASURE_KEY,
      read: (view: EditorView): MeasuredIndentEntry[] | null => {
        if (this.destroyed || this.targets.length === 0) return null;
        const contentWidth = view.contentDOM.clientWidth;
        if (contentWidth <= 0) return null;
        const scaleX = view.scaleX || 1;
        const maxIndent = Math.min(contentWidth * 0.75, Math.max(0, contentWidth - 48));
        if (maxIndent <= 0.5) return null;

        return this.targets.map((target) => ({
          lineNumber: target.lineNumber,
          cacheKey: target.cacheKey,
          px: measureListTargetIndent(view, target, scaleX, maxIndent),
        }));
      },
      write: (entries: MeasuredIndentEntry[] | null, view: EditorView): void => {
        if (this.destroyed || !entries) return;

        if (this.cache.size > LIST_INDENT_CACHE_LIMIT) {
          this.cache.clear();
        }

        let changed = false;
        const seen = new Set<number>();
        for (const entry of entries) {
          seen.add(entry.lineNumber);
          if (entry.px !== null) {
            this.cache.set(entry.cacheKey, entry.px);
          } else {
            this.cache.delete(entry.cacheKey);
          }

          const prev = this.appliedIndents.get(entry.lineNumber) ?? null;
          if (prev === null && entry.px === null) continue;
          if (prev === null || entry.px === null || Math.abs(prev - entry.px) >= 0.2) {
            changed = true;
          }
        }

        if (!changed) {
          for (const lineNum of this.appliedIndents.keys()) {
            if (!seen.has(lineNum)) {
              changed = true;
              break;
            }
          }
        }

        if (changed && !this.pendingDispatch) {
          this.pendingDispatch = true;
          queueMicrotask(() => {
            this.pendingDispatch = false;
            if (!this.destroyed) {
              view.dispatch({ effects: listIndentUpdatedEffect.of(undefined) });
            }
          });
        }
      },
    };

    constructor(view: EditorView) {
      this.syncTargets(view.state, view.visibleRanges);
      if (this.targets.length > 0) {
        view.requestMeasure(this.measureReq);
      }
    }

    update(update: ViewUpdate) {
      const isOwnUpdate = update.transactions.some((tr) =>
        tr.effects.some((e) => e.is(listIndentUpdatedEffect)),
      );
      if (
        isOwnUpdate &&
        !update.docChanged &&
        !update.viewportChanged &&
        !update.geometryChanged &&
        !update.selectionSet
      ) {
        this.rebuildDecorations();
        return;
      }

      if (
        !update.docChanged &&
        !update.viewportChanged &&
        !update.geometryChanged &&
        syntaxTree(update.startState) === syntaxTree(update.state) &&
        update.startState.field(livePreviewField, false) ===
          update.state.field(livePreviewField, false)
      ) {
        return;
      }

      if (update.geometryChanged) {
        this.cache.clear();
      }

      const prevSignature = this.targetsSignature;
      this.syncTargets(update.state, update.view.visibleRanges);

      if (this.targets.length === 0) return;

      const hasUncached = this.targets.some((t) => !this.cache.has(t.cacheKey));
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.geometryChanged ||
        this.targetsSignature !== prevSignature ||
        hasUncached
      ) {
        update.view.requestMeasure(this.measureReq);
      }
    }

    private syncTargets(
      state: EditorState,
      visibleRanges: readonly { from: number; to: number }[],
    ): void {
      this.targets = collectListIndentTargets(state, visibleRanges);
      this.targetsSignature = this.targets
        .map((t) => `${t.lineNumber}:${t.textStartPos}:${t.cacheKey}`)
        .join(";");
      this.rebuildDecorations();
    }

    private rebuildDecorations(): void {
      const decos: Range<Decoration>[] = [];
      const nextApplied = new Map<number, number>();
      for (const target of this.targets) {
        const px = this.cache.get(target.cacheKey);
        if (px !== undefined && px > 0) {
          nextApplied.set(target.lineNumber, px);
          decos.push(
            Decoration.line({
              class: "myedit-list-line",
              attributes: { style: `--myedit-list-indent: ${px}px` },
            }).range(target.lineFrom),
          );
        }
      }
      this.appliedIndents = nextApplied;
      this.decorations = Decoration.set(decos, true);
    }

    destroy() {
      this.destroyed = true;
    }
  },
  {
    decorations: (v) => v.decorations,
  },
);

export const editorFocusPlugin = ViewPlugin.fromClass(
  class {
    destroyed = false;
    constructor(view: EditorView) {
      if (view.hasFocus !== view.state.field(livePreviewField).hasFocus) {
        queueMicrotask(() => {
          if (!this.destroyed && view.hasFocus !== view.state.field(livePreviewField).hasFocus) {
            view.dispatch({ effects: editorFocusedEffect.of(view.hasFocus) });
          }
        });
      }
    }
    update(update: ViewUpdate) {
      if (update.focusChanged) {
        const focused = update.view.hasFocus;
        queueMicrotask(() => {
          if (!this.destroyed && update.view.state.field(livePreviewField).hasFocus !== focused) {
            update.view.dispatch({ effects: editorFocusedEffect.of(focused) });
          }
        });
      }
    }
    destroy() {
      this.destroyed = true;
    }
  },
);

export const linkClickHandler = EditorView.domEventHandlers({
  click(event, view) {
    if (event.button !== 0 || !view.state.selection.main.empty) return false;
    const target = event.target as HTMLElement | null;
    const linkEl = target?.closest<HTMLElement>("[data-href]");
    if (!linkEl) return false;
    const href = linkEl.dataset.href;
    const safe = href ? sanitizeHref(href, !!view.state.facet(resolveUrlFacet)) : null;
    if (safe) {
      window.open(safe, "_blank", "noopener,noreferrer");
      return true;
    }
    return false;
  },
});

export const blockSelectionPlugin = ViewPlugin.fromClass(
  class {
    hadSelectedBlock = false;
    constructor(view: EditorView) {
      this.sync(view);
    }
    update(update: ViewUpdate) {
      if (update.selectionSet || update.docChanged || update.viewportChanged) {
        this.sync(update.view);
      }
    }
    sync(view: EditorView) {
      const { state } = view;
      const anySelection = hasAnySelection(state);
      if (!anySelection && !this.hadSelectedBlock) return;

      const { replacedBlocks } = state.field(livePreviewField);
      const widgets = view.contentDOM.querySelectorAll<HTMLElement>("[data-myedit-widget]");
      let anySelectedBlock = false;
      widgets.forEach((el) => {
        let selected = false;
        if (anySelection) {
          try {
            const pos = view.posAtDOM(el);
            for (let i = 0; i < replacedBlocks.length; i++) {
              const b = replacedBlocks[i];
              if (pos >= b.from && pos <= b.to) {
                selected = isRangeSelected(state, b.from, b.to);
                break;
              }
            }
          } catch {
            selected = false;
          }
        }
        if (selected) anySelectedBlock = true;
        el.classList.toggle("myedit-block-selected", selected);
      });
      this.hadSelectedBlock = anySelectedBlock;
    }
  },
);

/**
 * Backspace / Delete adjacent to a replaced widget block (Embed, LinkCard, Image, Table, Mermaid, Block Math)
 * deletes the entire block cleanly in one keypress.
 */
export const replacedBlockDeleteKeymap = Prec.high(
  keymap.of([
    {
      key: "ArrowLeft",
      run(view) {
        const { state } = view;
        if (!state.selection.main.empty) return false;
        const head = state.selection.main.head;
        const { replacedBlocks } = state.field(livePreviewField);
        for (let i = 0; i < replacedBlocks.length; i++) {
          const block = replacedBlocks[i];
          if (head === block.to) {
            view.dispatch({ selection: { anchor: block.from }, scrollIntoView: true });
            return true;
          }
        }
        return false;
      },
    },
    {
      key: "ArrowRight",
      run(view) {
        const { state } = view;
        if (!state.selection.main.empty) return false;
        const head = state.selection.main.head;
        const { replacedBlocks } = state.field(livePreviewField);
        for (let i = 0; i < replacedBlocks.length; i++) {
          const block = replacedBlocks[i];
          if (head === block.from) {
            view.dispatch({ selection: { anchor: block.to }, scrollIntoView: true });
            return true;
          }
        }
        return false;
      },
    },
    {
      key: "ArrowDown",
      run(view) {
        const { state } = view;
        if (!state.selection.main.empty) return false;
        const head = state.selection.main.head;
        const { replacedBlocks } = state.field(livePreviewField);
        const currentLine = state.doc.lineAt(head);

        // If currently on a replaced block's start/end, step to the line after it
        for (let i = 0; i < replacedBlocks.length; i++) {
          const block = replacedBlocks[i];
          if (head >= block.from && head <= block.to) {
            const endLine = state.doc.lineAt(block.to);
            if (endLine.number < state.doc.lines) {
              const afterLine = state.doc.line(endLine.number + 1);
              view.dispatch({ selection: { anchor: afterLine.from }, scrollIntoView: true });
              return true;
            }
            return false;
          }
        }

        // If next line is a replaced block, land on its left side (block.from)
        if (currentLine.number < state.doc.lines) {
          const nextLine = state.doc.line(currentLine.number + 1);
          for (let i = 0; i < replacedBlocks.length; i++) {
            const block = replacedBlocks[i];
            if (nextLine.from >= block.from && nextLine.from <= block.to) {
              view.dispatch({ selection: { anchor: block.from }, scrollIntoView: true });
              return true;
            }
          }
        }
        return false;
      },
    },
    {
      key: "ArrowUp",
      run(view) {
        const { state } = view;
        if (!state.selection.main.empty) return false;
        const head = state.selection.main.head;
        const { replacedBlocks } = state.field(livePreviewField);
        const currentLine = state.doc.lineAt(head);

        // If currently on a replaced block's start/end, step to the line before it
        for (let i = 0; i < replacedBlocks.length; i++) {
          const block = replacedBlocks[i];
          if (head >= block.from && head <= block.to) {
            const startLine = state.doc.lineAt(block.from);
            if (startLine.number > 1) {
              const beforeLine = state.doc.line(startLine.number - 1);
              view.dispatch({ selection: { anchor: beforeLine.from }, scrollIntoView: true });
              return true;
            }
            return false;
          }
        }

        // If prev line is a replaced block, land on its left side (block.from)
        if (currentLine.number > 1) {
          const prevLine = state.doc.line(currentLine.number - 1);
          for (let i = 0; i < replacedBlocks.length; i++) {
            const block = replacedBlocks[i];
            if (prevLine.from >= block.from && prevLine.from <= block.to) {
              view.dispatch({ selection: { anchor: block.from }, scrollIntoView: true });
              return true;
            }
          }
        }
        return false;
      },
    },
    {
      key: "Backspace",
      run(view) {
        const { state } = view;
        if (state.readOnly || !state.selection.main.empty) return false;
        const head = state.selection.main.head;
        const { replacedBlocks } = state.field(livePreviewField);
        for (let i = 0; i < replacedBlocks.length; i++) {
          const block = replacedBlocks[i];
          if (head === block.to) {
            view.dispatch({
              changes: { from: block.from, to: block.to, insert: "" },
              selection: { anchor: block.from },
            });
            return true;
          }
        }
        return false;
      },
    },
    {
      key: "Delete",
      run(view) {
        const { state } = view;
        if (state.readOnly || !state.selection.main.empty) return false;
        const head = state.selection.main.head;
        const { replacedBlocks } = state.field(livePreviewField);
        for (let i = 0; i < replacedBlocks.length; i++) {
          const block = replacedBlocks[i];
          if (head === block.from) {
            view.dispatch({
              changes: { from: block.from, to: block.to, insert: "" },
              selection: { anchor: block.from },
            });
            return true;
          }
        }
        return false;
      },
    },
  ]),
);
