import { isolateHistory, redo, undo } from "@codemirror/commands";
import type { Range, Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { parser as yamlParser } from "@lezer/yaml";
import { createCodeToggleButton, toggleSourceModeEffect } from "../extensions/source-toggle.ts";
import { resolveLinkUrl, resolveUrlFacet } from "../extensions/url.ts";

export interface FrontmatterBlock {
  from: number;
  to: number;
  endLine: number;
  fullText: string;
  bodyText: string;
}

export type FrontmatterPropertyType =
  | "text"
  | "list"
  | "number"
  | "boolean"
  | "date"
  | "datetime"
  | "complex";

export interface FrontmatterProperty {
  key: string;
  type: FrontmatterPropertyType;
  value: string | number | boolean | string[];
  listStyle?: "block" | "inline";
  rawLines?: string[];
  comments?: string[];
  inlineComment?: string;
}

export interface ParsedFrontmatter {
  valid: boolean;
  properties: FrontmatterProperty[];
  leadingComments: string[];
  trailingComments: string[];
  error?: string;
}

const DELIMITER_RE = /^---[ \t]*$/;
const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?$/;
const BOOL_RE = /^(?:true|false)$/i;
const NULL_RE = /^(?:null|~)$/i;

// Preserves collapse state & input focus across CodeMirror widget re-renders per EditorView
const collapsedViews = new WeakMap<EditorView, boolean>();
const destroyCallbacks = new WeakMap<HTMLElement, () => void>();

type PendingFocusTarget =
  | { kind: "key"; index: number }
  | { kind: "value"; index: number }
  | { kind: "pill-input"; index: number };

const pendingFocusMap = new WeakMap<EditorView, PendingFocusTarget>();

export function detectYamlFrontmatter(doc: Text): FrontmatterBlock | null {
  if (doc.lines < 2) return null;
  const firstLine = doc.line(1);
  if (!DELIMITER_RE.test(firstLine.text)) return null;

  for (let l = 2; l <= doc.lines; l++) {
    const line = doc.line(l);
    if (DELIMITER_RE.test(line.text)) {
      const bodyFrom = firstLine.to + 1;
      const bodyTo = Math.max(bodyFrom, line.from - 1);
      const bodyText = l > 2 ? doc.sliceString(bodyFrom, bodyTo) : "";
      return {
        from: 0,
        to: line.to,
        endLine: l,
        fullText: doc.sliceString(0, line.to),
        bodyText,
      };
    }
  }
  return null;
}

function unquoteYamlString(raw: string): { value: string; quoted: boolean } {
  const t = raw.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    const inner = t.slice(1, -1);
    const value = inner.replace(/\\(.)/g, (_, ch: string) => {
      if (ch === "n") return "\n";
      if (ch === "t") return "\t";
      if (ch === "r") return "\r";
      return ch;
    });
    return { value, quoted: true };
  }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) {
    return { value: t.slice(1, -1).replace(/''/g, "'"), quoted: true };
  }
  return { value: t, quoted: false };
}

function stripInlineComment(raw: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote === '"') {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") {
        if (raw[i + 1] === "'") {
          i++;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

function parseKeyValueLine(line: string): { key: string; rawValue: string } | null {
  const dq = /^"((?:[^"\\]|\\.)*)"[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/.exec(line);
  if (dq) {
    return {
      key: unquoteYamlString(`"${dq[1]}"`).value,
      rawValue: (dq[2] ?? "").trim(),
    };
  }
  const sq = /^'((?:[^']|'')*)'[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/.exec(line);
  if (sq) {
    return {
      key: unquoteYamlString(`'${sq[1]}'`).value,
      rawValue: (sq[2] ?? "").trim(),
    };
  }
  if (/^[-?[\]{}#&*!|>%@`]/.test(line)) return null;
  const uq = /^([^:#\s][^:]*?)[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/.exec(line);
  if (uq) {
    return {
      key: uq[1].trimEnd(),
      rawValue: (uq[2] ?? "").trim(),
    };
  }
  return null;
}

function classifyScalar(raw: string): {
  type: "text" | "number" | "boolean" | "date" | "datetime";
  value: string | number | boolean;
} {
  const { value, quoted } = unquoteYamlString(raw);
  if (quoted) return { type: "text", value };
  if (NULL_RE.test(value) || value === "") return { type: "text", value: "" };
  if (BOOL_RE.test(value)) return { type: "boolean", value: value.toLowerCase() === "true" };
  if (NUMBER_RE.test(value)) return { type: "number", value: Number(value) };
  if (DATE_RE.test(value)) return { type: "date", value };
  if (DATETIME_RE.test(value)) return { type: "datetime", value };
  return { type: "text", value };
}

function extractYamlKey(keyNode: SyntaxNode, src: string): string {
  const inner = keyNode.firstChild;
  if (inner && (inner.name === "QuotedLiteral" || inner.name === "Literal")) {
    return unquoteYamlString(src.slice(inner.from, inner.to)).value;
  }
  return unquoteYamlString(src.slice(keyNode.from, keyNode.to)).value;
}

function getChildNodes(node: SyntaxNode): SyntaxNode[] {
  const list: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) {
    list.push(c);
  }
  return list;
}

function parsePairWithLezer(
  pairNode: SyntaxNode,
  src: string,
  comments: string[] | undefined,
): FrontmatterProperty | null {
  let keyNode: SyntaxNode | null = null;
  let valueNode: SyntaxNode | null = null;
  let inlineComment: string | undefined;

  for (let c = pairNode.firstChild; c; c = c.nextSibling) {
    if (c.name === "Key") {
      keyNode = c;
    } else if (c.name === ":" || c.name === "?") {
      continue;
    } else if (c.name === "Comment") {
      inlineComment = src.slice(c.from, c.to);
    } else if (!valueNode) {
      valueNode = c;
    } else {
      // Unexpected extra value structure -> preserve raw lines
      return {
        key: keyNode ? extractYamlKey(keyNode, src) : "",
        type: "complex",
        value: "",
        rawLines: src.slice(pairNode.from, pairNode.to).split("\n"),
        comments,
      };
    }
  }

  if (!keyNode) return null;
  const key = extractYamlKey(keyNode, src);

  if (!valueNode) {
    return { key, type: "text", value: "", comments, inlineComment };
  }

  if (valueNode.name === "QuotedLiteral") {
    return {
      key,
      type: "text",
      value: unquoteYamlString(src.slice(valueNode.from, valueNode.to)).value,
      comments,
      inlineComment,
    };
  }

  if (valueNode.name === "Literal") {
    const raw = src.slice(valueNode.from, valueNode.to);
    if (raw.includes("\n")) {
      const normalized = raw
        .split("\n")
        .map((line, idx) => (idx === 0 ? line.trimEnd() : line.trim()))
        .join(" ");
      return { key, type: "text", value: normalized, comments, inlineComment };
    }
    const scalar = classifyScalar(raw);
    return { key, type: scalar.type, value: scalar.value, comments, inlineComment };
  }

  if (valueNode.name === "BlockSequence" || valueNode.name === "FlowSequence") {
    const items: string[] = [];
    const isFlow = valueNode.name === "FlowSequence";
    for (const child of getChildNodes(valueNode)) {
      if (
        child.name === "-" ||
        child.name === "[" ||
        child.name === "]" ||
        child.name === "," ||
        child.name === "Comment"
      ) {
        continue;
      }
      if (child.name !== "Item") {
        return {
          key,
          type: "complex",
          value: "",
          rawLines: src.slice(pairNode.from, pairNode.to).split("\n"),
          comments,
        };
      }
      const itemChildren = getChildNodes(child).filter((ch) => ch.name !== "Comment");
      if (itemChildren.length === 0) {
        items.push("");
        continue;
      }
      if (itemChildren.length !== 1) {
        return {
          key,
          type: "complex",
          value: "",
          rawLines: src.slice(pairNode.from, pairNode.to).split("\n"),
          comments,
        };
      }
      const valChild = itemChildren[0];
      if (valChild.name !== "Literal" && valChild.name !== "QuotedLiteral") {
        return {
          key,
          type: "complex",
          value: "",
          rawLines: src.slice(pairNode.from, pairNode.to).split("\n"),
          comments,
        };
      }
      items.push(unquoteYamlString(src.slice(valChild.from, valChild.to)).value);
    }
    return {
      key,
      type: "list",
      value: items,
      listStyle: isFlow ? "inline" : "block",
      comments,
      inlineComment,
    };
  }

  return {
    key,
    type: "complex",
    value: "",
    rawLines: src.slice(pairNode.from, pairNode.to).split("\n"),
    comments,
  };
}

export function parseYamlFrontmatter(bodyText: string): ParsedFrontmatter {
  if (bodyText.trim() === "") {
    const leadingComments = bodyText
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("#"));
    return { valid: true, properties: [], leadingComments, trailingComments: [] };
  }

  const tree = yamlParser.parse(bodyText);
  let errorMsg: string | null = null;
  tree.iterate({
    enter(node) {
      if (node.type.isError) {
        const lineNum = bodyText.slice(0, node.from).split("\n").length;
        errorMsg = `Syntax error at line ${lineNum}`;
        return false;
      }
    },
  });
  if (errorMsg) {
    return {
      valid: false,
      properties: [],
      leadingComments: [],
      trailingComments: [],
      error: errorMsg,
    };
  }

  const streamChildren = getChildNodes(tree.topNode);
  const docs = streamChildren.filter((c) => c.name === "Document");
  const leadingComments: string[] = [];
  const trailingComments: string[] = [];

  for (const ch of streamChildren) {
    if (ch.name === "Comment") {
      if (docs.length === 0 || ch.from < docs[0].from) {
        leadingComments.push(bodyText.slice(ch.from, ch.to));
      } else {
        trailingComments.push(bodyText.slice(ch.from, ch.to));
      }
    }
  }

  if (docs.length === 0) {
    return { valid: true, properties: [], leadingComments, trailingComments };
  }
  if (docs.length > 1) {
    return {
      valid: false,
      properties: [],
      leadingComments: [],
      trailingComments: [],
      error: "Multiple YAML documents in frontmatter",
    };
  }

  const docChildren = getChildNodes(docs[0]);
  const nonCommentDocChildren = docChildren.filter((c) => c.name !== "Comment");
  if (nonCommentDocChildren.length === 0) {
    for (const c of docChildren) {
      if (c.name === "Comment") leadingComments.push(bodyText.slice(c.from, c.to));
    }
    return { valid: true, properties: [], leadingComments, trailingComments };
  }

  if (nonCommentDocChildren.length !== 1 || nonCommentDocChildren[0].name !== "BlockMapping") {
    return {
      valid: false,
      properties: [],
      leadingComments: [],
      trailingComments: [],
      error: "Frontmatter must be a YAML mapping",
    };
  }

  for (const c of docChildren) {
    if (c.name === "Comment") {
      if (c.from < nonCommentDocChildren[0].from) {
        leadingComments.push(bodyText.slice(c.from, c.to));
      } else {
        trailingComments.unshift(bodyText.slice(c.from, c.to));
      }
    }
  }

  const properties: FrontmatterProperty[] = [];
  let pendingComments: string[] = [];
  let lastPairTo = -1;

  for (const child of getChildNodes(nonCommentDocChildren[0])) {
    if (child.name === "Comment") {
      const commentText = bodyText.slice(child.from, child.to);
      if (
        properties.length > 0 &&
        lastPairTo >= 0 &&
        !bodyText.slice(lastPairTo, child.from).includes("\n")
      ) {
        const prev = properties[properties.length - 1];
        if (!prev.inlineComment) {
          prev.inlineComment = commentText;
          continue;
        }
      }
      if (properties.length === 0) {
        leadingComments.push(commentText);
      } else {
        pendingComments.push(commentText);
      }
      continue;
    }

    if (child.name !== "Pair") {
      return {
        valid: false,
        properties: [],
        leadingComments: [],
        trailingComments: [],
        error: `Unsupported YAML node: ${child.name}`,
      };
    }

    const comments = pendingComments.length > 0 ? pendingComments : undefined;
    pendingComments = [];
    const parsedProp = parsePairWithLezer(child, bodyText, comments);
    if (!parsedProp) {
      return {
        valid: false,
        properties: [],
        leadingComments: [],
        trailingComments: [],
        error: "Invalid YAML key-value pair",
      };
    }
    properties.push(parsedProp);
    lastPairTo = child.to;
  }

  if (pendingComments.length > 0) {
    trailingComments.unshift(...pendingComments);
  }

  return { valid: true, properties, leadingComments, trailingComments };
}

function needsYamlQuotes(str: string, isKey = false): boolean {
  if (str === "") return isKey;
  if (/^\s|\s$/.test(str)) return true;
  if (/^[-?:[\]{}#&*!|>'"%@`]/.test(str)) return true;
  if (str.includes(": ") || str.endsWith(":") || str.includes(" #") || str.includes("\n")) {
    return true;
  }
  if (!isKey) {
    if (
      BOOL_RE.test(str) ||
      NULL_RE.test(str) ||
      NUMBER_RE.test(str) ||
      DATE_RE.test(str) ||
      DATETIME_RE.test(str)
    ) {
      return true;
    }
  }
  return false;
}

export function formatYamlScalar(str: string, isKey = false): string {
  if (!needsYamlQuotes(str, isKey)) return str;
  const escaped = str
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
  return `"${escaped}"`;
}

export function serializeYamlFrontmatter(parsed: ParsedFrontmatter): string {
  const out: string[] = ["---"];
  for (const c of parsed.leadingComments) {
    out.push(c);
  }

  for (const prop of parsed.properties) {
    if (prop.comments) {
      for (const c of prop.comments) out.push(c);
    }

    if (prop.type === "complex" && prop.rawLines && prop.rawLines.length > 0) {
      const firstLine = prop.rawLines[0];
      const existingKv = parseKeyValueLine(firstLine);
      if (existingKv && existingKv.key !== prop.key) {
        const colonIdx = firstLine.indexOf(":");
        const rest = colonIdx >= 0 ? firstLine.slice(colonIdx) : ":";
        out.push(`${formatYamlScalar(prop.key, true)}${rest}`);
        for (let k = 1; k < prop.rawLines.length; k++) out.push(prop.rawLines[k]);
      } else {
        out.push(...prop.rawLines);
      }
      continue;
    }

    const keyStr = formatYamlScalar(prop.key, true);
    const suffix = prop.inlineComment ? ` ${prop.inlineComment}` : "";

    if (prop.type === "list") {
      const items = Array.isArray(prop.value) ? prop.value : [];
      if (items.length === 0) {
        out.push(`${keyStr}: []${suffix}`);
      } else if (prop.listStyle === "inline") {
        out.push(`${keyStr}: [${items.map((item) => formatYamlScalar(item)).join(", ")}]${suffix}`);
      } else {
        out.push(`${keyStr}:${suffix}`);
        for (const item of items) {
          out.push(`  - ${formatYamlScalar(item)}`);
        }
      }
      continue;
    }

    if (prop.type === "boolean") {
      out.push(`${keyStr}: ${prop.value ? "true" : "false"}${suffix}`);
      continue;
    }

    if (prop.type === "number") {
      const num = typeof prop.value === "number" ? prop.value : Number(prop.value);
      out.push(`${keyStr}: ${Number.isFinite(num) ? String(num) : "0"}${suffix}`);
      continue;
    }

    if (prop.type === "date" || prop.type === "datetime") {
      const s = String(prop.value ?? "").trim();
      if (!s) {
        out.push(`${keyStr}:${suffix}`);
      } else if (DATE_RE.test(s) || DATETIME_RE.test(s)) {
        out.push(`${keyStr}: ${s}${suffix}`);
      } else {
        out.push(`${keyStr}: ${formatYamlScalar(s)}${suffix}`);
      }
      continue;
    }

    const text = String(prop.value ?? "");
    if (text === "") {
      out.push(`${keyStr}:${suffix}`);
    } else {
      out.push(`${keyStr}: ${formatYamlScalar(text)}${suffix}`);
    }
  }

  for (const c of parsed.trailingComments) {
    out.push(c);
  }

  out.push("---");
  return out.join("\n");
}

const DECO_FM_KEYWORD = Decoration.mark({ class: "myedit-hl-keyword" });
const DECO_FM_OPERATOR = Decoration.mark({ class: "myedit-hl-operator" });
const DECO_FM_STRING = Decoration.mark({ class: "myedit-hl-string" });
const DECO_FM_CONSTANT = Decoration.mark({ class: "myedit-hl-constant" });
const DECO_FM_COMMENT = Decoration.mark({ class: "myedit-hl-comment" });
const DECO_FM_DELIMITER = Decoration.mark({ class: "myedit-syntax-marker" });

const YAML_TOKEN_RE =
  /("([^"\\]|\\.)*"|'([^']|'')*')|(\b(?:true|false|null|~)\b|-?\b\d+(?:\.\d+)?\b|\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?)|([[\]{},])/gi;

export function addYamlSourceHighlights(
  decorations: Range<Decoration>[],
  lineFrom: number,
  text: string,
  isDelimiter: boolean,
): void {
  if (isDelimiter) {
    if (text.length > 0) {
      decorations.push(DECO_FM_DELIMITER.range(lineFrom, lineFrom + text.length));
    }
    return;
  }

  const trimmed = text.trim();
  if (!trimmed) return;
  if (trimmed.startsWith("#")) {
    decorations.push(DECO_FM_COMMENT.range(lineFrom, lineFrom + text.length));
    return;
  }

  let cursor = 0;

  // Highlight block list dash
  const listPrefix = /^([ \t]*)(-)([ \t]|$)/.exec(text);
  if (listPrefix) {
    const dashFrom = lineFrom + listPrefix[1].length;
    decorations.push(DECO_FM_OPERATOR.range(dashFrom, dashFrom + 1));
    cursor = listPrefix[1].length + 1;
  } else {
    // Highlight YAML mapping key before colon
    const keyMatch =
      /^([ \t]*)("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:#\s][^:]*?)([ \t]*:)(?=[ \t]|$)/.exec(text);
    if (keyMatch) {
      const kFrom = lineFrom + keyMatch[1].length;
      const kTo = kFrom + keyMatch[2].length;
      const colonFrom = kTo + keyMatch[3].length - 1;
      decorations.push(DECO_FM_KEYWORD.range(kFrom, kTo));
      decorations.push(DECO_FM_OPERATOR.range(colonFrom, colonFrom + 1));
      cursor = keyMatch[0].length;
    }
  }

  const rest = text.slice(cursor);
  const withoutComment = stripInlineComment(rest);
  const commentOffset = withoutComment.length;

  YAML_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = YAML_TOKEN_RE.exec(withoutComment)) !== null) {
    const tFrom = lineFrom + cursor + m.index;
    const tTo = tFrom + m[0].length;
    if (m[1]) decorations.push(DECO_FM_STRING.range(tFrom, tTo));
    else if (m[4]) decorations.push(DECO_FM_CONSTANT.range(tFrom, tTo));
    else if (m[5]) decorations.push(DECO_FM_OPERATOR.range(tFrom, tTo));
  }

  if (commentOffset < rest.length) {
    const hashPos = rest.indexOf("#", commentOffset);
    if (hashPos >= 0) {
      decorations.push(DECO_FM_COMMENT.range(lineFrom + cursor + hashPos, lineFrom + text.length));
    }
  }
}

const PROPERTY_TYPE_ICONS: Record<string, string> = {
  text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 6.1H3"/><path d="M21 12.1H3"/><path d="M15.1 18H3"/></svg>',
  tags: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/></svg>',
  number:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/></svg>',
  boolean:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/></svg>',
  date: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/></svg>',
  complex:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1"/><path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1"/></svg>',
};

function getPropertyIconSvg(prop: FrontmatterProperty): string {
  if (prop.type === "list" && /^(?:tags?|cssclass(?:es)?)$/i.test(prop.key)) {
    return PROPERTY_TYPE_ICONS.tags;
  }
  if (prop.type === "datetime") return PROPERTY_TYPE_ICONS.date;
  return PROPERTY_TYPE_ICONS[prop.type] ?? PROPERTY_TYPE_ICONS.text;
}

function convertPropertyType(
  prop: FrontmatterProperty,
  nextType: FrontmatterPropertyType,
): FrontmatterProperty {
  if (prop.type === nextType || prop.type === "complex") return prop;
  const rawStr = Array.isArray(prop.value) ? prop.value.join(", ") : String(prop.value ?? "");
  switch (nextType) {
    case "boolean": {
      const boolVal =
        typeof prop.value === "boolean"
          ? prop.value
          : rawStr.trim().toLowerCase() === "true" || rawStr.trim() === "1";
      return {
        key: prop.key,
        type: "boolean",
        value: boolVal,
        comments: prop.comments,
        inlineComment: prop.inlineComment,
      };
    }
    case "number": {
      const n = Number(rawStr);
      return {
        key: prop.key,
        type: "number",
        value: Number.isFinite(n) && rawStr.trim() !== "" ? n : 0,
        comments: prop.comments,
        inlineComment: prop.inlineComment,
      };
    }
    case "list": {
      const items = Array.isArray(prop.value)
        ? [...prop.value]
        : rawStr.trim() === ""
          ? []
          : rawStr
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
      return {
        key: prop.key,
        type: "list",
        value: items,
        listStyle: prop.listStyle ?? "block",
        comments: prop.comments,
        inlineComment: prop.inlineComment,
      };
    }
    case "date": {
      const dateStr = DATE_RE.test(rawStr.trim()) ? rawStr.trim() : "";
      return {
        key: prop.key,
        type: "date",
        value: dateStr,
        comments: prop.comments,
        inlineComment: prop.inlineComment,
      };
    }
    case "text":
    default:
      return {
        key: prop.key,
        type: "text",
        value: rawStr,
        comments: prop.comments,
        inlineComment: prop.inlineComment,
      };
  }
}

const ICON_CHEVRON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
const ICON_CHEVRON_LEFT =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>';
const ICON_CHEVRON_RIGHT =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';
const ICON_CALENDAR =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/></svg>';
const ICON_PLUS =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>';
const ICON_CLOSE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
const ICON_EXTERNAL =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>';

function parseIsoDateParts(raw: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const d = new Date(year, month, day);
  if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) return null;
  return { year, month, day };
}

function formatIsoDateParts(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function renderCalendarPopover(
  initialValue: string,
  onSelect: (nextDate: string) => void,
  onClose: () => void,
): HTMLElement {
  const now = new Date();
  const todayStr = formatIsoDateParts(now.getFullYear(), now.getMonth(), now.getDate());
  const selected = parseIsoDateParts(initialValue);
  let viewYear = selected ? selected.year : now.getFullYear();
  let viewMonth = selected ? selected.month : now.getMonth();

  const pop = document.createElement("div");
  pop.className = "myedit-fm-calendar";
  pop.addEventListener("mousedown", (e) => e.stopPropagation());

  const renderGrid = (): void => {
    pop.innerHTML = "";

    const nav = document.createElement("div");
    nav.className = "myedit-fm-cal-nav";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "myedit-fm-cal-nav-btn";
    prevBtn.setAttribute("aria-label", "Previous month");
    prevBtn.innerHTML = ICON_CHEVRON_LEFT;
    prevBtn.addEventListener("click", (e) => {
      e.preventDefault();
      if (viewMonth === 0) {
        viewMonth = 11;
        viewYear--;
      } else {
        viewMonth--;
      }
      renderGrid();
    });

    const title = document.createElement("span");
    title.className = "myedit-fm-cal-title";
    title.textContent = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}`;

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "myedit-fm-cal-nav-btn";
    nextBtn.setAttribute("aria-label", "Next month");
    nextBtn.innerHTML = ICON_CHEVRON_RIGHT;
    nextBtn.addEventListener("click", (e) => {
      e.preventDefault();
      if (viewMonth === 11) {
        viewMonth = 0;
        viewYear++;
      } else {
        viewMonth++;
      }
      renderGrid();
    });

    nav.appendChild(prevBtn);
    nav.appendChild(title);
    nav.appendChild(nextBtn);
    pop.appendChild(nav);

    const weekdays = document.createElement("div");
    weekdays.className = "myedit-fm-cal-weekdays";
    for (const wd of ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]) {
      const span = document.createElement("span");
      span.textContent = wd;
      weekdays.appendChild(span);
    }
    pop.appendChild(weekdays);

    const grid = document.createElement("div");
    grid.className = "myedit-fm-cal-grid";

    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();
    const totalCells = Math.ceil((firstDay + daysInMonth) / 7) * 7;

    for (let i = 0; i < totalCells; i++) {
      let cy = viewYear;
      let cm = viewMonth;
      let cd: number;
      let isOtherMonth = false;

      if (i < firstDay) {
        isOtherMonth = true;
        cd = prevMonthDays - firstDay + i + 1;
        if (cm === 0) {
          cm = 11;
          cy--;
        } else {
          cm--;
        }
      } else if (i >= firstDay + daysInMonth) {
        isOtherMonth = true;
        cd = i - (firstDay + daysInMonth) + 1;
        if (cm === 11) {
          cm = 0;
          cy++;
        } else {
          cm++;
        }
      } else {
        cd = i - firstDay + 1;
      }

      const iso = formatIsoDateParts(cy, cm, cd);
      const dayBtn = document.createElement("button");
      dayBtn.type = "button";
      dayBtn.className = "myedit-fm-cal-day";
      if (isOtherMonth) dayBtn.classList.add("is-other-month");
      if (iso === todayStr) dayBtn.classList.add("is-today");
      if (iso === initialValue.trim()) dayBtn.classList.add("is-selected");
      dayBtn.textContent = String(cd);
      dayBtn.addEventListener("click", (e) => {
        e.preventDefault();
        onSelect(iso);
        onClose();
      });
      grid.appendChild(dayBtn);
    }

    pop.appendChild(grid);

    const footer = document.createElement("div");
    footer.className = "myedit-fm-cal-footer";

    const todayBtn = document.createElement("button");
    todayBtn.type = "button";
    todayBtn.className = "myedit-fm-cal-action";
    todayBtn.textContent = "Today";
    todayBtn.addEventListener("click", (e) => {
      e.preventDefault();
      onSelect(todayStr);
      onClose();
    });

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "myedit-fm-cal-action";
    clearBtn.textContent = "Clear";
    clearBtn.addEventListener("click", (e) => {
      e.preventDefault();
      onSelect("");
      onClose();
    });

    footer.appendChild(todayBtn);
    footer.appendChild(clearBtn);
    pop.appendChild(footer);
  };

  renderGrid();
  return pop;
}

export class FrontmatterWidget extends WidgetType {
  constructor(
    private readonly fullText: string,
    private readonly bodyText: string,
    private readonly blockFrom: number,
    private readonly blockTo: number,
    private readonly readOnly: boolean,
  ) {
    super();
  }

  override eq(other: FrontmatterWidget): boolean {
    return (
      this.fullText === other.fullText &&
      this.blockFrom === other.blockFrom &&
      this.blockTo === other.blockTo &&
      this.readOnly === other.readOnly
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const card = document.createElement("details");
    card.className = "myedit-frontmatter-card myedit-hover-block";
    card.setAttribute("data-myedit-widget", "frontmatter");
    card.tabIndex = -1;

    const cleanups: Array<() => void> = [];
    const parsed = parseYamlFrontmatter(this.bodyText);
    const isCollapsed = collapsedViews.get(view) ?? false;
    card.open = !isCollapsed;
    if (parsed.valid && parsed.properties.length === 0) {
      card.classList.add("is-empty");
    }

    let openCalendarEl: HTMLElement | null = null;
    let openMenuEl: HTMLElement | null = null;
    const closeCalendar = (): void => {
      if (openCalendarEl) {
        openCalendarEl.remove();
        openCalendarEl = null;
      }
    };
    const closeTypeMenu = (): void => {
      if (openMenuEl) {
        openMenuEl.remove();
        openMenuEl = null;
      }
    };
    const onWindowMouseDown = (e: MouseEvent): void => {
      if (openCalendarEl && !openCalendarEl.contains(e.target as Node)) {
        closeCalendar();
      }
      if (openMenuEl && !openMenuEl.contains(e.target as Node)) {
        closeTypeMenu();
      }
    };
    window.addEventListener("mousedown", onWindowMouseDown);
    cleanups.push(() => {
      window.removeEventListener("mousedown", onWindowMouseDown);
      closeCalendar();
      closeTypeMenu();
    });

    const openSourceMode = (): void => {
      const height = Math.round(card.getBoundingClientRect().height);
      view.dispatch({
        effects: toggleSourceModeEffect.of({ line: 1, pos: this.blockFrom, height }),
        selection: { anchor: this.blockFrom },
      });
      view.focus();
    };

    const commitParsed = (next: ParsedFrontmatter): void => {
      if (view.state.readOnly) return;
      const nextYaml = serializeYamlFrontmatter(next);
      if (nextYaml === this.fullText) return;
      view.dispatch({
        changes: {
          from: this.blockFrom,
          to: this.blockTo,
          insert: nextYaml,
        },
        annotations: isolateHistory.of("full"),
      });
    };

    // Undo / Redo shortcut support when card itself has focus
    card.addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) redo(view);
        else undo(view);
        view.focus();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        e.stopPropagation();
        redo(view);
        view.focus();
      }
    });

    // Native <details>/<summary> style Properties toggle
    const summary = document.createElement("summary");
    summary.className = "myedit-fm-summary";

    const chevron = document.createElement("span");
    chevron.className = "myedit-fm-chevron";
    chevron.innerHTML = ICON_CHEVRON;

    const title = document.createElement("span");
    title.className = "myedit-fm-title";
    title.textContent = "Properties";

    summary.appendChild(chevron);
    summary.appendChild(title);
    card.appendChild(summary);

    card.addEventListener("toggle", () => {
      closeCalendar();
      closeTypeMenu();
      collapsedViews.set(view, !card.open);
    });

    // Floating </> source mode toggle button (outside top-right, matching Table/Math/Mermaid)
    card.appendChild(createCodeToggleButton(view, 1, this.blockFrom));

    // Body
    const body = document.createElement("div");
    body.className = "myedit-fm-body";

    if (!parsed.valid) {
      const errWrap = document.createElement("div");
      errWrap.className = "myedit-fm-error";
      const errMsg = document.createElement("span");
      errMsg.textContent = parsed.error
        ? `Invalid YAML: ${parsed.error}`
        : "Invalid YAML frontmatter";
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "myedit-fm-edit-yaml-btn";
      editBtn.textContent = "Edit YAML";
      editBtn.addEventListener("click", (e) => {
        e.preventDefault();
        openSourceMode();
      });
      errWrap.appendChild(errMsg);
      errWrap.appendChild(editBtn);
      body.appendChild(errWrap);
      card.appendChild(body);
      destroyCallbacks.set(card, () => {
        for (const fn of cleanups) fn();
      });
      return card;
    }

    const listEl = document.createElement("div");
    listEl.className = "myedit-fm-list";

    const keyInputs: HTMLInputElement[] = [];
    const valueFocusTargets: Array<HTMLElement | null> = [];
    const pillInputs: Array<HTMLInputElement | null> = [];

    const updateProperty = (index: number, nextProp: FrontmatterProperty): void => {
      const nextProps = parsed.properties.map((p, idx) => (idx === index ? nextProp : p));
      commitParsed({ ...parsed, properties: nextProps });
    };

    const deleteProperty = (index: number): void => {
      const nextProps = parsed.properties.filter((_, idx) => idx !== index);
      commitParsed({ ...parsed, properties: nextProps });
    };

    parsed.properties.forEach((prop, index) => {
      const row = document.createElement("div");
      row.className = "myedit-fm-row";

      // Key column
      const keyWrap = document.createElement("div");
      keyWrap.className = "myedit-fm-key-wrap";

      const typeBtn = document.createElement("button");
      typeBtn.type = "button";
      typeBtn.className = "myedit-fm-type-btn";
      typeBtn.title =
        prop.type === "complex" ? "Complex YAML (edit in source mode)" : `Type: ${prop.type}`;
      typeBtn.innerHTML = getPropertyIconSvg(prop);
      if (this.readOnly || prop.type === "complex") {
        typeBtn.disabled = true;
      } else {
        typeBtn.addEventListener("mousedown", (e) => {
          e.stopPropagation();
        });
        typeBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeCalendar();
          if (openMenuEl && openMenuEl.dataset.index === String(index)) {
            closeTypeMenu();
            return;
          }
          closeTypeMenu();
          const menu = document.createElement("div");
          menu.className = "myedit-fm-type-menu";
          menu.dataset.index = String(index);
          const choices: Array<{ type: FrontmatterPropertyType; label: string }> = [
            { type: "text", label: "Text" },
            { type: "list", label: "List" },
            { type: "number", label: "Number" },
            { type: "boolean", label: "Checkbox" },
            { type: "date", label: "Date" },
          ];
          for (const choice of choices) {
            const item = document.createElement("button");
            item.type = "button";
            item.className = `myedit-fm-type-option ${prop.type === choice.type ? "is-active" : ""}`;
            item.innerHTML = `<span class="myedit-fm-type-opt-icon">${PROPERTY_TYPE_ICONS[choice.type]}</span><span>${choice.label}</span>`;
            item.addEventListener("click", (ce) => {
              ce.preventDefault();
              ce.stopPropagation();
              closeTypeMenu();
              if (prop.type !== choice.type) {
                updateProperty(index, convertPropertyType(prop, choice.type));
              }
            });
            menu.appendChild(item);
          }
          keyWrap.appendChild(menu);
          openMenuEl = menu;
        });
      }

      const keyInput = document.createElement("input");
      keyInput.type = "text";
      keyInput.className = "myedit-fm-key-input";
      keyInput.value = prop.key;
      keyInput.readOnly = this.readOnly;
      keyInput.setAttribute("aria-label", `Property key ${prop.key}`);
      keyInputs.push(keyInput);

      const commitKey = (): void => {
        if (this.readOnly) return;
        const nextKey = keyInput.value.trim();
        if (!nextKey) {
          keyInput.value = prop.key;
          return;
        }
        if (nextKey !== prop.key) {
          updateProperty(index, { ...prop, key: nextKey });
        }
      };

      keyInput.addEventListener("blur", commitKey);
      keyInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          pendingFocusMap.set(view, { kind: "value", index });
          commitKey();
          if (keyInput.value.trim() === prop.key) {
            pendingFocusMap.delete(view);
            valueFocusTargets[index]?.focus();
          }
        } else if (e.key === "Escape") {
          e.preventDefault();
          keyInput.value = prop.key;
          keyInput.blur();
        }
      });

      keyWrap.appendChild(typeBtn);
      keyWrap.appendChild(keyInput);
      row.appendChild(keyWrap);

      // Value column
      const valWrap = document.createElement("div");
      valWrap.className = "myedit-fm-value-wrap";

      if (prop.type === "boolean") {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "myedit-fm-checkbox";
        cb.checked = Boolean(prop.value);
        cb.disabled = this.readOnly;
        cb.setAttribute("aria-label", prop.key);
        cb.addEventListener("change", () => {
          pendingFocusMap.set(view, { kind: "value", index });
          updateProperty(index, { ...prop, value: cb.checked });
        });
        valWrap.appendChild(cb);
        valueFocusTargets.push(cb);
        pillInputs.push(null);
      } else if (prop.type === "list") {
        const items = Array.isArray(prop.value) ? prop.value : [];
        const isTagLike = /^(?:tags?|cssclass(?:es)?)$/i.test(prop.key);
        const pillsWrap = document.createElement("div");
        pillsWrap.className = "myedit-fm-pills";

        items.forEach((item, itemIdx) => {
          const pill = document.createElement("span");
          pill.className = isTagLike ? "myedit-fm-pill myedit-fm-pill-tag" : "myedit-fm-pill";

          const pillText = document.createElement("span");
          pillText.className = "myedit-fm-pill-text";
          pillText.textContent = item;
          pill.appendChild(pillText);

          if (!this.readOnly) {
            const rmBtn = document.createElement("button");
            rmBtn.type = "button";
            rmBtn.className = "myedit-fm-pill-remove";
            rmBtn.setAttribute("aria-label", `Remove ${item}`);
            rmBtn.innerHTML = ICON_CLOSE;
            rmBtn.addEventListener("click", (e) => {
              e.preventDefault();
              pendingFocusMap.set(view, { kind: "pill-input", index });
              const nextItems = items.filter((_, idx) => idx !== itemIdx);
              updateProperty(index, { ...prop, value: nextItems });
            });
            pill.appendChild(rmBtn);
          }

          pillsWrap.appendChild(pill);
        });

        if (!this.readOnly) {
          const pillInput = document.createElement("input");
          pillInput.type = "text";
          pillInput.className = "myedit-fm-pill-input";
          pillInput.placeholder = items.length === 0 ? "Add..." : "";
          pillInput.setAttribute("aria-label", `Add item to ${prop.key}`);
          pillInputs.push(pillInput);
          valueFocusTargets.push(pillInput);

          const addPill = (): void => {
            const val = pillInput.value.trim();
            if (!val) return;
            pendingFocusMap.set(view, { kind: "pill-input", index });
            updateProperty(index, { ...prop, value: [...items, val] });
          };

          pillInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              addPill();
            } else if (e.key === "Backspace" && pillInput.value === "" && items.length > 0) {
              e.preventDefault();
              pendingFocusMap.set(view, { kind: "pill-input", index });
              updateProperty(index, { ...prop, value: items.slice(0, -1) });
            } else if (e.key === "Escape") {
              pillInput.value = "";
              pillInput.blur();
            }
          });
          pillInput.addEventListener("blur", addPill);

          pillsWrap.addEventListener("click", (e) => {
            if (e.target === pillsWrap) pillInput.focus();
          });
          pillsWrap.appendChild(pillInput);
        } else {
          pillInputs.push(null);
          valueFocusTargets.push(null);
        }

        valWrap.appendChild(pillsWrap);
      } else if (prop.type === "complex") {
        const badge = document.createElement("button");
        badge.type = "button";
        badge.className = "myedit-fm-complex-badge";
        const previewLines =
          prop.rawLines
            ?.slice(1)
            .map((l) => l.trim())
            .filter(Boolean) ?? [];
        badge.textContent = previewLines.length > 0 ? previewLines[0] : "{ YAML }";
        badge.title = "Edit nested YAML in source mode";
        badge.addEventListener("click", (e) => {
          e.preventDefault();
          openSourceMode();
        });
        valWrap.appendChild(badge);
        valueFocusTargets.push(badge);
        pillInputs.push(null);
      } else if (prop.type === "date") {
        const dateWrap = document.createElement("div");
        dateWrap.className = "myedit-fm-date-wrap";

        const input = document.createElement("input");
        input.type = "text";
        input.className = "myedit-fm-input myedit-fm-date-input";
        input.placeholder = "YYYY-MM-DD";
        input.value = String(prop.value ?? "");
        input.readOnly = this.readOnly;
        input.setAttribute("aria-label", prop.key);

        const commitDate = (nextVal: string): void => {
          if (this.readOnly) return;
          const trimmed = nextVal.trim();
          if (trimmed === "") {
            updateProperty(index, { ...prop, type: "text", value: "" });
            return;
          }
          if (!parseIsoDateParts(trimmed)) {
            input.value = String(prop.value ?? "");
            return;
          }
          if (trimmed !== String(prop.value ?? "")) {
            updateProperty(index, { ...prop, value: trimmed });
          }
        };

        input.addEventListener("blur", () => commitDate(input.value));
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commitDate(input.value);
            input.blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            input.value = String(prop.value ?? "");
            closeCalendar();
            input.blur();
          }
        });

        dateWrap.appendChild(input);

        if (!this.readOnly) {
          const calBtn = document.createElement("button");
          calBtn.type = "button";
          calBtn.className = "myedit-fm-date-btn";
          calBtn.setAttribute("aria-label", `Pick date for ${prop.key}`);
          calBtn.innerHTML = ICON_CALENDAR;
          calBtn.addEventListener("mousedown", (e) => e.stopPropagation());
          calBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (openCalendarEl && openCalendarEl.parentElement === dateWrap) {
              closeCalendar();
              return;
            }
            closeTypeMenu();
            closeCalendar();
            const pop = renderCalendarPopover(
              input.value,
              (picked) => {
                input.value = picked;
                commitDate(picked);
              },
              closeCalendar,
            );
            dateWrap.appendChild(pop);
            openCalendarEl = pop;
          });
          dateWrap.appendChild(calBtn);
        }

        valWrap.appendChild(dateWrap);
        valueFocusTargets.push(input);
        pillInputs.push(null);
      } else {
        const input = document.createElement("input");
        input.className = "myedit-fm-input";
        input.readOnly = this.readOnly;
        input.setAttribute("aria-label", prop.key);

        if (prop.type === "number") {
          input.type = "number";
          input.step = "any";
          input.value = String(prop.value);
        } else {
          input.type = "text";
          input.placeholder = "Empty";
          input.value = String(prop.value ?? "");
        }

        const commitValue = (): void => {
          if (this.readOnly) return;
          if (prop.type === "number") {
            const raw = input.value.trim();
            if (raw === "") {
              updateProperty(index, { ...prop, type: "text", value: "" });
              return;
            }
            const num = Number(raw);
            if (!Number.isFinite(num)) {
              input.value = String(prop.value);
              return;
            }
            if (num !== prop.value) {
              updateProperty(index, { ...prop, value: num });
            }
            return;
          }
          const nextVal = input.value;
          if (nextVal !== String(prop.value ?? "")) {
            updateProperty(index, { ...prop, value: nextVal });
          }
        };

        input.addEventListener("blur", commitValue);
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commitValue();
            input.blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            input.value = String(prop.value ?? "");
            input.blur();
          }
        });

        valWrap.appendChild(input);

        if (prop.type === "text") {
          const rawUrl = String(prop.value ?? "").trim();
          if (/^https?:\/\/\S+$/i.test(rawUrl)) {
            const safeUrl = resolveLinkUrl(rawUrl, view.state.facet(resolveUrlFacet));
            if (safeUrl) {
              const linkBtn = document.createElement("a");
              linkBtn.className = "myedit-fm-ext-link";
              linkBtn.href = safeUrl;
              linkBtn.target = "_blank";
              linkBtn.rel = "noopener noreferrer";
              linkBtn.title = safeUrl;
              linkBtn.innerHTML = ICON_EXTERNAL;
              valWrap.appendChild(linkBtn);
            }
          }
        }

        valueFocusTargets.push(input);
        pillInputs.push(null);
      }

      row.appendChild(valWrap);

      // Delete property button
      if (!this.readOnly) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "myedit-fm-row-delete";
        delBtn.setAttribute("aria-label", `Delete ${prop.key}`);
        delBtn.innerHTML = ICON_CLOSE;
        delBtn.addEventListener("click", (e) => {
          e.preventDefault();
          deleteProperty(index);
        });
        row.appendChild(delBtn);
      }

      listEl.appendChild(row);
    });

    body.appendChild(listEl);

    if (!this.readOnly) {
      const footer = document.createElement("div");
      footer.className = "myedit-fm-footer";

      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "myedit-fm-add-btn";
      addBtn.innerHTML = `${ICON_PLUS}<span>Add property</span>`;
      addBtn.addEventListener("click", (e) => {
        e.preventDefault();
        const existingKeys = new Set(parsed.properties.map((p) => p.key));
        let candidate = "property";
        let suffix = 2;
        while (existingKeys.has(candidate)) {
          candidate = `property_${suffix++}`;
        }
        const nextIndex = parsed.properties.length;
        pendingFocusMap.set(view, { kind: "key", index: nextIndex });
        commitParsed({
          ...parsed,
          properties: [...parsed.properties, { key: candidate, type: "text", value: "" }],
        });
      });

      footer.appendChild(addBtn);
      body.appendChild(footer);
    }

    card.appendChild(body);

    // Restore focus if a property addition/update triggered a re-render
    const pending = pendingFocusMap.get(view);
    if (pending) {
      pendingFocusMap.delete(view);
      requestAnimationFrame(() => {
        if (pending.kind === "key") {
          const target = keyInputs[pending.index];
          if (target) {
            target.focus();
            target.select();
          }
        } else if (pending.kind === "value") {
          valueFocusTargets[pending.index]?.focus();
        } else if (pending.kind === "pill-input") {
          pillInputs[pending.index]?.focus();
        }
      });
    }

    destroyCallbacks.set(card, () => {
      for (const fn of cleanups) fn();
    });

    return card;
  }

  override destroy(dom: HTMLElement): void {
    destroyCallbacks.get(dom)?.();
    destroyCallbacks.delete(dom);
  }

  override ignoreEvent(): boolean {
    return true;
  }
}
