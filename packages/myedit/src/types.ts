import type { Extension } from "@codemirror/state";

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

export interface EmbedRenderContext {
  /** The matched line text (trimmed) */
  text: string;
  /** Current resolved theme ('light' or 'dark') */
  theme: "light" | "dark";
  /** Document offset of the start of the line */
  pos: number;
  /** 1-based line number */
  lineNumber: number;
}

export interface IframeEmbedResult {
  /** Optional display name of the embed provider */
  provider?: string;
  /** iframe src URL */
  embedUrl: string;
  /** CSS aspect-ratio (e.g. "16 / 9") */
  aspectRatio?: string;
  /** Fallback height in pixels (default: 360) */
  defaultHeight?: number;
}

export interface CustomEmbedResult {
  /** Optional display name of the embed provider */
  provider?: string;
  /** Estimated height in pixels for editor layout (default: 200) */
  defaultHeight?: number;
  /**
   * Render custom DOM into the embed container.
   * Return an HTMLElement to append it, or populate `container` directly.
   * Return a function to run cleanup when the widget is destroyed.
   */
  render: (
    container: HTMLElement,
    context: EmbedRenderContext,
  ) => HTMLElement | (() => void) | void;
  /** Optional cleanup callback invoked when the widget is destroyed */
  destroy?: (container: HTMLElement) => void;
}

export type EmbedMatchResult = IframeEmbedResult | CustomEmbedResult;

export interface EmbedProvider {
  /** Optional provider name */
  name?: string;
  /**
   * Match a standalone line (trimmed text) and return embed rendering info,
   * or null/undefined if this provider does not handle the line.
   */
  match: (line: string) => EmbedMatchResult | null | undefined;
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

/** Synchronously rewrites a URL for display. Return undefined to use the original. */
export type UrlResolver = (url: string) => string | undefined;

export interface LinkMetadata {
  title?: string;
}

export type LinkMetadataResolver = (
  url: string,
) => LinkMetadata | null | undefined | Promise<LinkMetadata | null | undefined>;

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
  /** Custom embed providers (evaluated before built-in embed providers) */
  embeds?: EmbedProvider[];
  /** Resolve image and link destinations before rendering. */
  resolveUrl?: UrlResolver;
  /** Retrieve link card metadata from the resolved destination URL. */
  resolveLinkMetadata?: LinkMetadataResolver;
  /** CodeMirror extensions to install when creating the editor. */
  extensions?: Extension;
  /** Called whenever the document content changes */
  onChange?: (value: string) => void;
  /** Called whenever the cursor position changes */
  onCursorChange?: (pos: CursorPosition) => void;
}
