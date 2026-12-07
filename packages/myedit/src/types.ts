export type MyEditTheme = "light" | "dark" | "auto";

export type IndentType = "space" | "tab";

export interface IndentOptions {
  /** Indentation style: spaces or tab characters (default: "space") */
  type?: IndentType;
  /** Number of spaces per indent level and tab display width (default: 4) */
  size?: number;
}

export type AlertType = "note" | "tip" | "important" | "warning" | "caution";

export interface CursorPosition {
  /** 1-based line number */
  line: number;
  /** 1-based column number */
  column: number;
  /** 0-based document offset */
  offset: number;
}

export interface MyEditSelection {
  from: number;
  to: number;
  text: string;
}

export interface WikiLinkItem {
  /** Target page name (inserted inside [[...]]) */
  title: string;
  /** Optional subtitle / path shown in autocomplete */
  detail?: string;
}

export interface WikiLinkOptions {
  /** Resolve whether a wikilink target exists (true -> blue, false -> red) */
  resolve?: (target: string) => boolean;
  /** Return completion candidates when typing `[[query` */
  complete?: (query: string) => WikiLinkItem[] | Promise<WikiLinkItem[]>;
  /** Called when a wikilink is clicked */
  onClick?: (target: string) => void;
}

export interface MyEditFeatures {
  /** YAML frontmatter properties editor (default: true) */
  frontmatter?: boolean;
  /** Mermaid diagram rendering via Pele (default: true) */
  mermaid?: boolean;
  /** KaTeX math rendering for $...$ and $$...$$ (default: true) */
  math?: boolean;
  /** Interactive TanStack Table editor for GFM tables (default: true) */
  table?: boolean;
  /** Rich iframe embeds for YouTube, X, CodePen, etc. (default: true) */
  embeds?: boolean;
  /** GitHub Repo & generic URL link cards (default: true) */
  linkCards?: boolean;
  /** WikiLink [[Page]] syntax & completion (default: true) */
  wikilink?: boolean;
  /** Highlight ==text== syntax (default: true) */
  highlight?: boolean;
  /** Subscript ~text~ and Superscript ^text^ syntax (default: true) */
  subSup?: boolean;
  /** Slash commands (/) for block insertion (default: true) */
  slashCommands?: boolean;
  /** Markdown formatting shortcuts, smart lists & wrap (default: true) */
  shortcuts?: boolean;
  /** Search & replace panel (Cmd/Ctrl+F) (default: true) */
  search?: boolean;
}

export interface MyEditOptions {
  /** Initial Markdown content */
  value?: string;
  /** Color theme: 'light', 'dark', or 'auto' (follows prefers-color-scheme) */
  theme?: MyEditTheme;
  /** Placeholder text when editor is empty */
  placeholder?: string;
  /** Whether the editor is read-only */
  readOnly?: boolean;
  /** Indentation style ('space' or 'tab') and width (default: { type: 'space', size: 4 }) */
  indent?: IndentOptions;
  /** Enable or disable specific syntax & editor features (all enabled by default) */
  features?: MyEditFeatures;
  /** External WikiLink resolution, completion, and click handling */
  wikilink?: WikiLinkOptions;
  /** Called whenever the document content changes */
  onChange?: (value: string) => void;
  /** Called whenever the cursor position changes */
  onCursorChange?: (pos: CursorPosition) => void;
}
