import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export const myEditHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--myedit-code-keyword)" },
  { tag: [tags.name, tags.deleted, tags.character, tags.macroName], color: "var(--myedit-fg)" },
  { tag: [tags.function(tags.variableName), tags.labelName], color: "var(--myedit-code-function)" },
  {
    tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)],
    color: "var(--myedit-code-constant)",
  },
  { tag: [tags.definition(tags.name), tags.separator], color: "var(--myedit-fg)" },
  {
    tag: [
      tags.typeName,
      tags.className,
      tags.number,
      tags.changed,
      tags.annotation,
      tags.modifier,
      tags.self,
      tags.namespace,
    ],
    color: "var(--myedit-code-type)",
  },
  {
    tag: [
      tags.operator,
      tags.operatorKeyword,
      tags.url,
      tags.escape,
      tags.regexp,
      tags.link,
      tags.special(tags.string),
    ],
    color: "var(--myedit-code-operator)",
  },
  { tag: [tags.meta, tags.comment], color: "var(--myedit-muted)", fontStyle: "italic" },
  { tag: tags.string, color: "var(--myedit-code-string)" },
  { tag: tags.atom, color: "var(--myedit-code-constant)" },
  { tag: tags.bool, color: "var(--myedit-code-constant)" },
  { tag: tags.processingInstruction, color: "var(--myedit-muted)" },
  { tag: tags.invalid, color: "var(--myedit-danger)" },
]);

export const myEditBaseTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--myedit-bg)",
    color: "var(--myedit-fg)",
    fontFamily: "var(--myedit-font-sans)",
    fontSize: "var(--myedit-font-size)",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    fontFamily: "inherit",
    lineHeight: "var(--myedit-line-height)",
    overflow: "auto",
    padding: "0 32px",
    boxSizing: "border-box",
  },
  ".cm-content": {
    caretColor: "var(--myedit-accent)",
    padding: "24px 0",
    maxWidth: "var(--myedit-max-width)",
    margin: "0 auto",
  },
  ".cm-line": {
    padding: "1px 0",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--myedit-accent)",
    borderLeftWidth: "2px",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
    {
      backgroundColor: "var(--myedit-selection)",
    },
  ".cm-gutters": {
    backgroundColor: "var(--myedit-bg)",
    color: "var(--myedit-muted)",
    border: "none",
    paddingRight: "8px",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--myedit-bg)",
    border: "1px solid var(--myedit-border)",
    borderRadius: "8px",
    boxShadow: "0 6px 20px rgba(0, 0, 0, 0.08)",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete": {
    padding: "4px",
    minWidth: "220px",
    fontFamily: "var(--myedit-font-sans)",
    fontSize: "13.5px",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--myedit-font-sans)",
    maxHeight: "220px",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "16px",
    padding: "6px 10px",
    borderRadius: "5px",
    color: "var(--myedit-fg)",
    lineHeight: "1.4",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--myedit-surface-alt)",
    color: "var(--myedit-fg)",
  },
  ".cm-completionIcon": {
    display: "none",
  },
  ".cm-completionLabel": {
    fontWeight: "500",
  },
  ".cm-completionMatchedText": {
    textDecoration: "none",
    color: "var(--myedit-accent)",
    fontWeight: "600",
  },
  ".cm-completionDetail": {
    color: "var(--myedit-muted)",
    fontSize: "12px",
    fontStyle: "normal",
    marginLeft: "auto",
  },
  ".cm-panels": {
    backgroundColor: "var(--myedit-bg)",
    color: "var(--myedit-fg)",
    borderBottom: "1px solid var(--myedit-border)",
  },
});

export const myEditSyntaxHighlighting = syntaxHighlighting(myEditHighlightStyle);
