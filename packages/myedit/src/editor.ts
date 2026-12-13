import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { yamlFrontmatter } from "@codemirror/lang-yaml";
import { languages } from "@codemirror/language-data";
import { search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder as cmPlaceholder } from "@codemirror/view";
import { GFM } from "@lezer/markdown";
import {
  blockSelectionPlugin,
  compositionSyncPlugin,
  editorFocusPlugin,
  embedsConfigFacet,
  featuresConfigFacet,
  initialFocusFacet,
  linkClickHandler,
  listIndentPlugin,
  livePreviewField,
  refreshWikiLinksEffect,
  replacedBlockDeleteKeymap,
  smoothMouseSelectionStyle,
  wikilinkConfigFacet,
} from "./extensions/live-preview.ts";
import {
  indentConfigFacet,
  markdownCommandsKeymap,
  resolveIndentConfig,
  slashCommandSource,
  smartEditHandlers,
} from "./extensions/commands.ts";
import { myEditBaseTheme, myEditSyntaxHighlighting } from "./extensions/theme.ts";
import { linkMetadataResolverFacet } from "./widgets/link-card.ts";
import { resolveUrlFacet } from "./extensions/url.ts";
import { externalValueUpdate, valueUpdate } from "./extensions/value-sync.ts";
import type {
  CursorPosition,
  IndentOptions,
  MyEditOptions,
  MyEditSelection,
  MyEditTheme,
} from "./types.ts";

function buildIndentExtensions(options?: IndentOptions) {
  const resolved = resolveIndentConfig(options);
  return [
    indentConfigFacet.of(options ?? {}),
    indentUnit.of(resolved.unit),
    EditorState.tabSize.of(resolved.size),
  ];
}

function resolveTheme(theme: MyEditTheme): "light" | "dark" {
  if (theme === "auto") {
    if (typeof window !== "undefined" && window.matchMedia) {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    return "light";
  }
  return theme;
}

export class MyEdit {
  private readonly container: HTMLElement;
  private readonly root: HTMLDivElement;
  private readonly view: EditorView;
  private readonly readOnlyCompartment = new Compartment();
  private readonly indentCompartment = new Compartment();
  private theme: MyEditTheme;
  private mediaQuery: MediaQueryList | null = null;
  private pendingValue: string | undefined;
  private valueSyncTimer: number | undefined;
  private readonly onMediaChange = (): void => {
    if (this.theme === "auto") {
      this.applyThemeAttribute();
    }
  };

  constructor(container: HTMLElement, options: MyEditOptions = {}) {
    this.container = container;
    this.theme = options.theme ?? "auto";

    this.root = document.createElement("div");
    this.root.className = "myedit-root";
    this.applyThemeAttribute();
    this.container.appendChild(this.root);

    if (typeof window !== "undefined" && window.matchMedia) {
      this.mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      this.mediaQuery.addEventListener("change", this.onMediaChange);
    }

    const updateListener = EditorView.updateListener.of((update) => {
      if (
        update.docChanged &&
        options.onChange &&
        update.transactions.some((tr) => tr.docChanged && !tr.annotation(externalValueUpdate))
      ) {
        options.onChange(update.state.doc.toString());
      }
      if ((update.selectionSet || update.docChanged) && options.onCursorChange) {
        const head = update.state.selection.main.head;
        const line = update.state.doc.lineAt(head);
        options.onCursorChange({
          line: line.number,
          column: head - line.from + 1,
          offset: head,
        });
      }
    });

    const features = options.features ?? {};
    const enableFrontmatter = features.frontmatter ?? true;
    const enableSlashCommands = features.slashCommands ?? true;
    const enableShortcuts = features.shortcuts ?? true;
    const enableSearch = features.search ?? true;
    const enableWikilink = features.wikilink ?? true;

    const wikilinkOptions = options.wikilink ?? {};
    const completionSources: CompletionSource[] = [];
    if (enableSlashCommands) {
      completionSources.push(slashCommandSource);
    }
    if (enableWikilink && wikilinkOptions.complete) {
      completionSources.push(
        async (context: CompletionContext): Promise<CompletionResult | null> => {
          const match = context.matchBefore(/\[\[([^\]|\n]*)$/);
          if (!match) return null;
          const query = match.text.slice(2);
          const items = await wikilinkOptions.complete!(query);
          if (!items || items.length === 0) return null;

          const after = context.state.doc.sliceString(context.pos, context.pos + 2);
          const hasClosing = after === "]]";

          return {
            from: match.from + 2,
            options: items.map((item) => ({
              label: item.title,
              detail: item.detail,
              apply: hasClosing ? item.title : `${item.title}]]`,
            })),
          };
        },
      );
    }
    const completionExtension =
      completionSources.length > 0 ? autocompletion({ override: completionSources }) : [];

    const wikilinkClickHandler = wikilinkOptions.onClick
      ? EditorView.domEventHandlers({
          click(event) {
            const target = event.target as HTMLElement | null;
            const linkEl = target?.closest<HTMLElement>("[data-wikilink]");
            if (!linkEl) return false;
            const page = linkEl.dataset.wikilink;
            if (page) {
              wikilinkOptions.onClick!(page);
            }
            return false;
          },
        })
      : [];

    const extensions = [
      options.extensions ?? [],
      history(),
      drawSelection(),
      EditorView.lineWrapping,
      enableSearch ? search({ top: true }) : [],
      keymap.of([
        ...(enableSearch ? searchKeymap : []),
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
      ]),
      (() => {
        const mdSupport = markdown({
          base: markdownLanguage,
          codeLanguages: languages,
          extensions: [GFM],
        });
        return enableFrontmatter ? yamlFrontmatter({ content: mdSupport }) : mdSupport;
      })(),
      featuresConfigFacet.of(features),
      wikilinkConfigFacet.of(wikilinkOptions),
      embedsConfigFacet.of(options.embeds ?? []),
      options.resolveUrl ? resolveUrlFacet.of(options.resolveUrl) : [],
      options.resolveLinkMetadata ? linkMetadataResolverFacet.of(options.resolveLinkMetadata) : [],
      completionExtension,
      enableWikilink ? wikilinkClickHandler : [],
      enableShortcuts ? markdownCommandsKeymap : [],
      enableShortcuts ? smartEditHandlers : [],
      myEditBaseTheme,
      myEditSyntaxHighlighting,
      initialFocusFacet.of(false),
      livePreviewField,
      listIndentPlugin,
      compositionSyncPlugin,
      editorFocusPlugin,
      linkClickHandler,
      smoothMouseSelectionStyle,
      blockSelectionPlugin,
      replacedBlockDeleteKeymap,
      this.readOnlyCompartment.of(EditorState.readOnly.of(options.readOnly ?? false)),
      this.indentCompartment.of(buildIndentExtensions(options.indent)),
      updateListener,
    ];

    if (options.placeholder) {
      extensions.push(cmPlaceholder(options.placeholder));
    }

    const state = EditorState.create({
      doc: options.value ?? "",
      extensions,
    });

    this.view = new EditorView({
      state,
      parent: this.root,
    });
  }

  private applyThemeAttribute(): void {
    this.root.setAttribute("data-theme", resolveTheme(this.theme));
  }

  getValue(): string {
    return this.view.state.doc.toString();
  }

  /** Get the CodeMirror view owned by this editor. Use it until this editor is destroyed. */
  getEditorView(): EditorView {
    return this.view;
  }

  setValue(value: string): void {
    this.cancelValueSync();
    const update = valueUpdate(this.view.state, value);
    if (update) this.view.dispatch(update);
  }

  /** Apply a controlled value without echoing onChange or adding an undo step. */
  syncValue(value: string | undefined): void {
    if (value === undefined) {
      this.cancelValueSync();
      return;
    }
    if (this.view.compositionStarted || this.valueSyncTimer !== undefined) {
      if (value === this.getValue()) {
        this.cancelValueSync();
        return;
      }
      this.pendingValue = value;
      if (this.valueSyncTimer === undefined) this.scheduleValueSync();
      return;
    }
    this.pendingValue = undefined;
    const update = valueUpdate(this.view.state, value, true);
    if (update) this.view.dispatch(update);
  }

  private scheduleValueSync(waitForFlush = true): void {
    const win = this.view.dom.ownerDocument.defaultView ?? window;
    this.valueSyncTimer = win.setTimeout(() => {
      this.valueSyncTimer = undefined;
      if (this.view.compositionStarted) this.scheduleValueSync();
      // CodeMirror can also flush the committed DOM change in an animation frame.
      else if (waitForFlush) this.scheduleValueSync(false);
      else this.syncValue(this.pendingValue);
    }, 32);
  }

  private cancelValueSync(): void {
    this.pendingValue = undefined;
    if (this.valueSyncTimer !== undefined) {
      const win = this.view.dom.ownerDocument.defaultView ?? window;
      win.clearTimeout(this.valueSyncTimer);
      this.valueSyncTimer = undefined;
    }
  }

  setTheme(theme: MyEditTheme): void {
    this.theme = theme;
    this.applyThemeAttribute();
  }

  setReadOnly(readOnly: boolean): void {
    this.view.dispatch({
      effects: this.readOnlyCompartment.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }

  setIndent(indent: IndentOptions): void {
    this.view.dispatch({
      effects: this.indentCompartment.reconfigure(buildIndentExtensions(indent)),
    });
  }

  /** Recheck displayed WikiLinks using the current wikilink.resolve callback. */
  refreshWikiLinks(): void {
    this.view.dispatch({ effects: refreshWikiLinksEffect.of(undefined) });
  }

  getCursorPosition(): CursorPosition {
    const head = this.view.state.selection.main.head;
    const line = this.view.state.doc.lineAt(head);
    return {
      line: line.number,
      column: head - line.from + 1,
      offset: head,
    };
  }

  getSelection(): MyEditSelection {
    const { from, to } = this.view.state.selection.main;
    return {
      from,
      to,
      text: this.view.state.doc.sliceString(from, to),
    };
  }

  insertText(text: string): void {
    const { from, to } = this.view.state.selection.main;
    this.view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
    });
    this.view.focus();
  }

  focus(): void {
    this.view.focus();
  }

  destroy(): void {
    this.cancelValueSync();
    if (this.mediaQuery) {
      this.mediaQuery.removeEventListener("change", this.onMediaChange);
    }
    this.view.destroy();
    this.root.remove();
  }
}

export function createMyEdit(container: HTMLElement, options?: MyEditOptions): MyEdit {
  return new MyEdit(container, options);
}
