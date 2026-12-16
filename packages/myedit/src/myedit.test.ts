import { CompletionContext } from "@codemirror/autocomplete";
import { history, indentWithTab, undo, undoDepth } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { yamlFrontmatter } from "@codemirror/lang-yaml";
import { EditorSelection, EditorState } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { GFM } from "@lezer/markdown";
import { describe, expect, test } from "vite-plus/test";
import {
  indentConfigFacet,
  markdownCommandsKeymap,
  resolveIndentConfig,
  slashCommandSource,
} from "./extensions/commands.ts";
import {
  collectListIndentTargets,
  compositionStateEffect,
  editorFocusedEffect,
  embedsConfigFacet,
  featuresConfigFacet,
  initialFocusFacet,
  livePreviewField,
  refreshWikiLinksEffect,
  replacedBlockDeleteKeymap,
  wikilinkConfigFacet,
} from "./extensions/live-preview.ts";
import { toggleSourceModeEffect } from "./extensions/source-toggle.ts";
import { resolveUrlFacet, sanitizeHref } from "./extensions/url.ts";
import { externalValueUpdate, valueUpdate } from "./extensions/value-sync.ts";
import {
  builtinEmbeds,
  EmbedWidget,
  matchEmbed,
  parseEmbedUrl,
  resolveEmbedProviders,
} from "./widgets/embed.ts";
import {
  detectYamlFrontmatter,
  parseYamlFrontmatter,
  serializeYamlFrontmatter,
} from "./widgets/frontmatter.ts";
import { ImageWidget } from "./widgets/image.ts";
import { deriveTitleFromUrl, LinkCardWidget, parseGitHubRepo } from "./widgets/link-card.ts";
import { renderKatexCached } from "./widgets/math.ts";
import {
  parseMarkdownTable,
  renderInlineMarkdown,
  serializeMarkdownTable,
} from "./widgets/table.ts";

function createMockView(state: EditorState): {
  view: EditorView;
  getState: () => EditorState;
} {
  let current = state;
  const view = {
    get state() {
      return current;
    },
    dispatch(spec: Parameters<EditorState["update"]>[0]) {
      current = current.update(spec).state;
    },
  } as unknown as EditorView;
  return { view, getState: () => current };
}

describe("external value synchronization", () => {
  test("maps the selection and existing Undo history across an external change", () => {
    const initial = EditorState.create({ doc: "one two", extensions: [history()] });
    const edited = initial.update({
      changes: { from: 7, insert: "!" },
      selection: { anchor: 7, head: 4 },
    }).state;
    const sync = valueUpdate(edited, "prefix one two!", true)!;
    const transaction = edited.update(sync);
    expect(transaction.annotation(externalValueUpdate)).toBe(true);
    expect(transaction.state.selection.main.anchor).toBe(14);
    expect(transaction.state.selection.main.head).toBe(11);
    expect(undoDepth(transaction.state)).toBe(1);
    const { view, getState } = createMockView(transaction.state);
    expect(undo(view)).toBe(true);
    expect(getState().doc.toString()).toBe("prefix one two");
  });

  test("skips equal values and keeps explicit programmatic changes undoable", () => {
    const initial = EditorState.create({ doc: "one\ntwo", extensions: [history()] });
    expect(valueUpdate(initial, "one\r\ntwo", true)).toBeUndefined();
    const transaction = initial.update(valueUpdate(initial, "one\nnew", false)!);
    expect(transaction.annotation(externalValueUpdate)).toBeUndefined();
    expect(undoDepth(transaction.state)).toBe(1);
  });
});

describe("parseEmbedUrl", () => {
  test("parses YouTube watch and short URLs", () => {
    const watch = parseEmbedUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(watch?.provider).toBe("YouTube");
    expect(watch?.embedUrl).toBe("https://www.youtube.com/embed/dQw4w9WgXcQ");

    const short = parseEmbedUrl("https://youtu.be/dQw4w9WgXcQ");
    expect(short?.provider).toBe("YouTube");
    expect(short?.embedUrl).toBe("https://www.youtube.com/embed/dQw4w9WgXcQ");
  });

  test("parses X / Twitter status URLs", () => {
    const x = parseEmbedUrl("https://x.com/jack/status/20");
    expect(x?.provider).toBe("X");
    expect(x?.tweetId).toBe("20");
  });

  test("parses CodePen user and team pen URLs", () => {
    const userPen = parseEmbedUrl("https://codepen.io/chriscoyier/pen/gfdDu");
    expect(userPen?.provider).toBe("CodePen");
    expect(userPen?.embedUrl).toContain("/chriscoyier/embed/gfdDu");

    const teamPen = parseEmbedUrl("https://codepen.io/team/codepen/pen/PNaGbb");
    expect(teamPen?.provider).toBe("CodePen");
    expect(teamPen?.embedUrl).toContain("/team/codepen/embed/PNaGbb");
  });

  test("parses Spotify, Vimeo, Docswell, and valid SlideShare embed URLs", () => {
    expect(parseEmbedUrl("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT")?.provider).toBe(
      "Spotify",
    );
    expect(parseEmbedUrl("https://vimeo.com/76979871")?.provider).toBe("Vimeo");
    expect(parseEmbedUrl("https://www.docswell.com/s/user/ABC123-title")?.provider).toBe(
      "Docswell",
    );
    expect(
      parseEmbedUrl("https://www.slideshare.net/slideshow/embed_code/key/AbCdEf123")?.provider,
    ).toBe("SlideShare");
  });

  test("returns null for SlideShare presentation page URLs and generic URLs", () => {
    expect(parseEmbedUrl("https://www.slideshare.net/username/my-presentation")).toBeNull();
    expect(parseEmbedUrl("https://viteplus.dev/")).toBeNull();
    expect(parseEmbedUrl("https://github.com/obsidianmd/pele")).toBeNull();
  });
});

describe("renderKatexCached", () => {
  test("renders inline and display math and caches results", () => {
    const first = renderKatexCached("e^{i\\pi} + 1 = 0", false);
    const second = renderKatexCached("e^{i\\pi} + 1 = 0", false);
    expect(first).toContain("katex");
    expect(second).toBe(first);
  });
});

describe("table helpers & XSS sanitization", () => {
  test("sanitizeHref rejects dangerous schemes including obfuscated variants", () => {
    expect(sanitizeHref("javascript:alert(1)")).toBeNull();
    expect(sanitizeHref("  JavaScript:alert(1)")).toBeNull();
    expect(sanitizeHref("java\tscript:alert(1)")).toBeNull();
    expect(sanitizeHref("&#106;avascript:alert(1)")).toBeNull();
    expect(sanitizeHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeHref("vbscript:msgbox(1)")).toBeNull();

    expect(sanitizeHref("https://example.com/a?x=1&amp;y=2")).toBe(
      "https://example.com/a?x=1&amp;y=2",
    );
    expect(sanitizeHref("mailto:user@example.com")).toBe("mailto:user@example.com");
    expect(sanitizeHref("/docs/intro")).toBe("/docs/intro");
  });

  test("renderInlineMarkdown strips unsafe links and formats safe markdown", () => {
    const xss = renderInlineMarkdown("[click](javascript:alert(1))");
    expect(xss).toBe("click");
    expect(xss).not.toContain("javascript:");

    const safe = renderInlineMarkdown(
      "**Bold** and [Wiki](https://en.wikipedia.org/wiki/Foo_(bar)) and `x`",
    );
    expect(safe).toContain("<strong>Bold</strong>");
    expect(safe).toContain('<a class="myedit-link" href="https://en.wikipedia.org/wiki/Foo_(bar)"');
    expect(safe).toContain('<code class="myedit-inline-code">x</code>');
  });

  test("resolves table links before escaping the destination attribute", () => {
    expect(
      renderInlineMarkdown("[Guide](guide.md)", () => 'asset://local/guide?name="a"&v=1'),
    ).toContain('href="asset://local/guide?name=&quot;a&quot;&amp;v=1"');
    expect(renderInlineMarkdown("[Guide](guide.md)", () => "java\tscript:alert(1)")).toBe("Guide");
  });

  test("parseMarkdownTable and serializeMarkdownTable round-trip cleanly", () => {
    const md = "| A | B | C |\n| :--- | :---: | ---: |\n| 1 | 2 | 3 |";
    const parsed = parseMarkdownTable(md);
    expect(parsed).not.toBeNull();
    expect(parsed?.alignments).toEqual(["left", "center", "right"]);
    expect(serializeMarkdownTable(parsed!)).toBe(md);
  });
});

describe("link-card helpers", () => {
  test("parseGitHubRepo parses repo URLs and rejects reserved paths", () => {
    expect(parseGitHubRepo("https://github.com/torvalds/linux")).toEqual({
      owner: "torvalds",
      repo: "linux",
    });
    expect(parseGitHubRepo("https://github.com/settings/profile")).toBeNull();
    expect(parseGitHubRepo("https://github.com/torvalds/linux/issues")).toBeNull();
  });

  test("deriveTitleFromUrl produces readable title and hostname", () => {
    expect(deriveTitleFromUrl("https://www.npmjs.com/package/my-edit.html")).toEqual({
      title: "my edit",
      hostname: "npmjs.com",
    });
  });
});

describe("livePreviewField & featuresConfigFacet", () => {
  const baseExtensions = [
    markdown({ base: markdownLanguage, extensions: [GFM] }),
    livePreviewField,
  ];

  test("uses resolved image and link destinations while preserving the Markdown source", () => {
    const doc = [
      "![](photo.png)",
      "[Guide](guide.md)",
      "<https://example.com/inline>",
      "https://example.com/card",
    ].join("\n\n");
    const state = EditorState.create({
      doc,
      extensions: [
        ...baseExtensions,
        resolveUrlFacet.of((url) => {
          if (url === "photo.png" || url === "guide.md") return `asset://local/${url}`;
          if (url.endsWith("/card")) return "/docs/card";
          return undefined;
        }),
      ],
    });

    const hrefs: string[] = [];
    let image: ImageWidget | undefined;
    let card: LinkCardWidget | undefined;
    state.field(livePreviewField).decorations.between(0, doc.length, (_from, _to, { spec }) => {
      if (spec.attributes?.["data-href"]) hrefs.push(spec.attributes["data-href"]);
      if (spec.widget instanceof ImageWidget) image = spec.widget;
      if (spec.widget instanceof LinkCardWidget) card = spec.widget;
    });
    expect(image?.eq(new ImageWidget("asset://local/photo.png", "", 0, 1, true))).toBe(true);
    expect(hrefs).toContain("asset://local/guide.md");
    expect(hrefs).toContain("https://example.com/inline");
    expect(card?.eq(new LinkCardWidget("/docs/card", state.doc.line(7).from, 7))).toBe(true);
    expect(state.doc.toString()).toBe(doc);
  });

  test("tracks replaced blocks and atomicRanges for math, mermaid, tables, and embeds", () => {
    const doc = ["# Title", "", "$$", "x = 1", "$$", "", "https://viteplus.dev/"].join("\n");

    const state = EditorState.create({ doc, extensions: baseExtensions });
    const lp = state.field(livePreviewField);
    expect(lp.replacedBlocks.length).toBe(2);
    expect(lp.atomicRanges.size).toBe(2);
  });

  test("ignores $$ block math inside fenced code blocks", () => {
    const doc = ["```markdown", "$$", "x = 1", "$$", "```"].join("\n");
    const state = EditorState.create({ doc, extensions: baseExtensions });
    const lp = state.field(livePreviewField);
    expect(lp.replacedBlocks.length).toBe(0);
  });

  test("keeps block offsets after blank lines and UTF-16 text", () => {
    const math = "  $$\nx = 1\n  $$";
    const embed = "  https://youtu.be/dQw4w9WgXcQ";
    const prefix = "📚\n\n```markdown\n$$\n```\n" + "\n".repeat(40);
    const doc = `${prefix}${math}\n\n${embed}\n`;
    const state = EditorState.create({ doc, extensions: baseExtensions });
    const blocks = state.field(livePreviewField).replacedBlocks;
    expect(blocks.map(({ from, to }) => doc.slice(from, to))).toEqual([math, embed]);
  });

  test("skips inline regexes inside inline code, URLs, and currency text", () => {
    const doc = [
      "first line",
      "Code `[[NotWiki]]` and `$x$` and `==not-highlight==`",
      "Currency $5 and $10 here",
      "[link](https://example.com/a~b~c)",
    ].join("\n");
    const state = EditorState.create({ doc, extensions: baseExtensions });
    const lp = state.field(livePreviewField);
    const classes: string[] = [];
    lp.decorations.between(0, doc.length, (_from, _to, value) => {
      const cls = value.spec.class as string | undefined;
      if (cls) classes.push(cls);
    });
    expect(classes).not.toContain("myedit-wikilink");
    expect(classes).not.toContain("myedit-highlight");
    expect(classes).not.toContain("myedit-sub");
    expect(classes).not.toContain("myedit-math-source");
  });

  test("respects disabled features in featuresConfigFacet", () => {
    const doc = ["$$", "x = 1", "$$", "", "https://viteplus.dev/"].join("\n");
    const state = EditorState.create({
      doc,
      extensions: [
        ...baseExtensions,
        featuresConfigFacet.of({ math: false, linkCards: false, embeds: false }),
      ],
    });
    const lp = state.field(livePreviewField);
    expect(lp.replacedBlocks.length).toBe(0);
  });

  test("resolves valid vs broken wikilinks via wikilinkConfigFacet", () => {
    const doc = "line 1\n[[Exists]] and [[Missing]]";
    const state = EditorState.create({
      doc,
      extensions: [
        ...baseExtensions,
        wikilinkConfigFacet.of({
          resolve: (target) => target === "Exists",
        }),
      ],
    });
    const lp = state.field(livePreviewField);
    const classes: string[] = [];
    lp.decorations.between(0, doc.length, (_from, _to, value) => {
      const cls = value.spec.class as string | undefined;
      if (cls) classes.push(cls);
    });
    expect(classes).toContain("myedit-wikilink");
    expect(classes).toContain("myedit-wikilink myedit-wikilink-broken");
  });

  test("refreshes WikiLink marks after target changes without rebuilding other decorations", () => {
    const doc = "[[Old|caption]] [[New]] `[[Code]]`\n\n![](photo.png)";
    let targets = new Set(["Old"]);
    const resolved: string[] = [];
    const state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length - 1),
      extensions: [
        ...baseExtensions,
        wikilinkConfigFacet.of({
          resolve(target) {
            resolved.push(target);
            return targets.has(target);
          },
        }),
      ],
    });
    const preview = state.field(livePreviewField);
    resolved.length = 0;
    targets = new Set(["New"]);
    const refresh = { effects: refreshWikiLinksEffect.of(undefined) };
    const transaction = state.update(refresh);
    const next = transaction.state.field(livePreviewField);
    const collect = (decorations: typeof preview.decorations) => {
      const links: [string, string, string][] = [];
      const other: unknown[] = [];
      decorations.between(0, state.doc.length, (from, to, decoration) => {
        const target = decoration.spec.attributes?.["data-wikilink"];
        if (target === undefined) other.push(decoration);
        else links.push([target, state.sliceDoc(from, to), decoration.spec.class]);
      });
      return { links, other };
    };
    const before = collect(preview.decorations);
    const after = collect(next.decorations);

    expect(transaction.docChanged).toBe(false);
    expect(transaction.state.selection.eq(state.selection)).toBe(true);
    expect(resolved).toEqual(["Old", "New"]);
    expect(after.links).toEqual([
      ["Old", "caption", "myedit-wikilink myedit-wikilink-broken"],
      ["New", "New", "myedit-wikilink"],
    ]);
    expect(after.other).toHaveLength(before.other.length);
    after.other.forEach((decoration, index) => expect(decoration).toBe(before.other[index]));
    expect(next.atomicRanges).toBe(preview.atomicRanges);
    expect(transaction.state.update(refresh).state.field(livePreviewField)).toBe(next);
  });

  test("renders standalone images as block widgets and inline images as span widgets", () => {
    const doc = [
      "![standalone](https://example.com/standalone.svg)",
      "",
      "Before ![inline](https://example.com/inline.svg) after",
      "",
      "- ![list-item](https://example.com/list.svg)",
    ].join("\n");
    const state = EditorState.create({ doc, extensions: baseExtensions });
    const lp = state.field(livePreviewField);

    const images: Array<{ from: number; to: number; block: boolean; widget: ImageWidget }> = [];
    lp.decorations.between(0, doc.length, (from, to, value) => {
      if (value.spec.widget instanceof ImageWidget) {
        images.push({
          from,
          to,
          block: Boolean(value.spec.block),
          widget: value.spec.widget,
        });
      }
    });

    expect(images.length).toBe(3);
    expect(images[0].block).toBe(true);
    expect(images[1].block).toBe(false);
    expect(images[2].block).toBe(false);

    const standaloneWidget = images[0].widget;
    const inlineSameCoords = new ImageWidget(
      "https://example.com/standalone.svg",
      "standalone",
      images[0].from,
      1,
      false,
    );
    expect(standaloneWidget.eq(inlineSameCoords)).toBe(false);

    const origDocument = globalThis.document;
    const makeEl = (tag: string) => ({
      tagName: tag.toUpperCase(),
      className: "",
      type: "",
      src: "",
      alt: "",
      loading: "",
      innerHTML: "",
      attributes: new Map<string, string>(),
      children: [] as unknown[],
      setAttribute(name: string, val: string) {
        this.attributes.set(name, val);
      },
      appendChild(child: unknown) {
        this.children.push(child);
        return child;
      },
      addEventListener() {},
    });
    (globalThis as unknown as { document: { createElement: (tag: string) => unknown } }).document =
      {
        createElement: makeEl,
      };
    try {
      const mockView = createMockView(state).view;
      const blockEl = images[0].widget.toDOM(mockView) as unknown as ReturnType<typeof makeEl>;
      const inlineEl = images[1].widget.toDOM(mockView) as unknown as ReturnType<typeof makeEl>;
      expect(blockEl.tagName).toBe("DIV");
      expect(blockEl.className).toContain("myedit-image-block");
      expect(inlineEl.tagName).toBe("SPAN");
      expect(inlineEl.className).not.toContain("myedit-image-block");
    } finally {
      (globalThis as unknown as { document: typeof origDocument }).document = origDocument;
    }
  });
});

describe("commands & readOnly guards", () => {
  test("slashCommandSource returns options when editable and null when readOnly", () => {
    const editableState = EditorState.create({ doc: "/h1" });
    const ctx1 = new CompletionContext(editableState, 3, true);
    const res1 = slashCommandSource(ctx1);
    expect(res1).not.toBeNull();
    expect(res1?.options.some((o) => o.label === "/h1")).toBe(true);

    const roState = EditorState.create({
      doc: "/h1",
      extensions: [EditorState.readOnly.of(true)],
    });
    const ctx2 = new CompletionContext(roState, 3, true);
    expect(slashCommandSource(ctx2)).toBeNull();
  });

  test("markdownCommandsKeymap toggles bold when editable and blocks when readOnly", () => {
    const bindings = EditorState.create({ extensions: [markdownCommandsKeymap] })
      .facet(keymap)
      .flat();
    const modB = bindings.find((b) => b.key === "Mod-b")?.run;
    expect(modB).toBeDefined();

    const editable = createMockView(
      EditorState.create({
        doc: "hello",
        selection: EditorSelection.range(0, 5),
      }),
    );
    expect(modB!(editable.view)).toBe(true);
    expect(editable.getState().doc.toString()).toBe("**hello**");

    const ro = createMockView(
      EditorState.create({
        doc: "hello",
        selection: EditorSelection.range(0, 5),
        extensions: [EditorState.readOnly.of(true)],
      }),
    );
    expect(modB!(ro.view)).toBe(false);
    expect(ro.getState().doc.toString()).toBe("hello");
  });

  test("markdownCommandsKeymap resets ordered list numbers and renumbers following items on Tab and Shift-Tab", () => {
    const bindings = EditorState.create({ extensions: [markdownCommandsKeymap] })
      .facet(keymap)
      .flat();
    const tab = bindings.find((b) => b.key === "Tab")?.run;
    const shiftTab = bindings.find((b) => b.key === "Shift-Tab")?.run;
    expect(tab).toBeDefined();
    expect(shiftTab).toBeDefined();

    // Indent "2. foo" in 1..3 list -> becomes "    1. foo" and renumbers "3. foo" to "2. foo"
    const indentDoc = "1. goo\n2. foo\n3. foo";
    const indentView = createMockView(
      EditorState.create({
        doc: indentDoc,
        selection: EditorSelection.cursor("1. goo\n2. foo".length),
      }),
    );
    expect(tab!(indentView.view)).toBe(true);
    expect(indentView.getState().doc.toString()).toBe("1. goo\n    1. foo\n2. foo");

    // Indent "3. " under an existing nested item "    1. Sub" -> continues as "    2. "
    const nestedDoc = "1. First\n    1. Sub\n3. ";
    const nestedView = createMockView(
      EditorState.create({
        doc: nestedDoc,
        selection: EditorSelection.cursor(nestedDoc.length),
      }),
    );
    expect(tab!(nestedView.view)).toBe(true);
    expect(nestedView.getState().doc.toString()).toBe("1. First\n    1. Sub\n    2. ");

    // Outdent "    1. foo" with following sibling "    2. bar" and outer "2. baz"
    const outdentDoc = "1. goo\n    1. foo\n    2. bar\n2. baz";
    const outdentView = createMockView(
      EditorState.create({
        doc: outdentDoc,
        selection: EditorSelection.cursor("1. goo\n    1. foo".length),
      }),
    );
    expect(shiftTab!(outdentView.view)).toBe(true);
    expect(outdentView.getState().doc.toString()).toBe("1. goo\n2. foo\n    1. bar\n3. baz");

    // Bullet list indent uses 4 spaces
    const bulletDoc = "- item";
    const bulletView = createMockView(
      EditorState.create({
        doc: bulletDoc,
        selection: EditorSelection.cursor(bulletDoc.length),
      }),
    );
    expect(tab!(bulletView.view)).toBe(true);
    expect(bulletView.getState().doc.toString()).toBe("    - item");
    expect(shiftTab!(bulletView.view)).toBe(true);
    expect(bulletView.getState().doc.toString()).toBe("- item");
  });

  test("markdownCommandsKeymap indents and outdents all selected list lines on Tab and Shift-Tab", () => {
    const bindings = EditorState.create({ extensions: [markdownCommandsKeymap] })
      .facet(keymap)
      .flat();
    const tab = bindings.find((b) => b.key === "Tab")?.run;
    const shiftTab = bindings.find((b) => b.key === "Shift-Tab")?.run;
    if (!tab || !shiftTab) throw new Error("Tab/Shift-Tab bindings missing");

    // Forward and backward multi-line bullet list selection preserves range across repeated Tab / Shift-Tab
    const bulletDoc = "- item 1\n- item 2\n- item 3";
    const forwardBullet = createMockView(
      EditorState.create({
        doc: bulletDoc,
        selection: EditorSelection.range(0, bulletDoc.length),
      }),
    );
    expect(tab(forwardBullet.view)).toBe(true);
    expect(forwardBullet.getState().doc.toString()).toBe(
      "    - item 1\n    - item 2\n    - item 3",
    );
    expect(tab(forwardBullet.view)).toBe(true);
    expect(forwardBullet.getState().doc.toString()).toBe(
      "        - item 1\n        - item 2\n        - item 3",
    );
    expect(shiftTab(forwardBullet.view)).toBe(true);
    expect(forwardBullet.getState().doc.toString()).toBe(
      "    - item 1\n    - item 2\n    - item 3",
    );
    expect(shiftTab(forwardBullet.view)).toBe(true);
    expect(forwardBullet.getState().doc.toString()).toBe(bulletDoc);

    const backwardBullet = createMockView(
      EditorState.create({
        doc: bulletDoc,
        selection: EditorSelection.range(bulletDoc.length, 0),
      }),
    );
    expect(tab(backwardBullet.view)).toBe(true);
    expect(backwardBullet.getState().doc.toString()).toBe(
      "    - item 1\n    - item 2\n    - item 3",
    );
    expect(backwardBullet.getState().selection.main.anchor).toBeGreaterThan(
      backwardBullet.getState().selection.main.head,
    );
    expect(shiftTab(backwardBullet.view)).toBe(true);
    expect(backwardBullet.getState().doc.toString()).toBe(bulletDoc);

    // Multi-line task list selection
    const taskDoc = "- [ ] task 1\n- [x] task 2";
    const taskView = createMockView(
      EditorState.create({
        doc: taskDoc,
        selection: EditorSelection.range(0, taskDoc.length),
      }),
    );
    expect(tab(taskView.view)).toBe(true);
    expect(taskView.getState().doc.toString()).toBe("    - [ ] task 1\n    - [x] task 2");
    expect(shiftTab(taskView.view)).toBe(true);
    expect(taskView.getState().doc.toString()).toBe(taskDoc);

    // Multi-line ordered list selection renumbers selected and following items
    const orderedDoc = "1. one\n2. two\n3. three\n4. four";
    const orderedView = createMockView(
      EditorState.create({
        doc: orderedDoc,
        selection: EditorSelection.range("1. one\n".length, "1. one\n2. two\n3. three".length),
      }),
    );
    expect(tab(orderedView.view)).toBe(true);
    expect(orderedView.getState().doc.toString()).toBe("1. one\n    1. two\n    2. three\n2. four");
    expect(shiftTab(orderedView.view)).toBe(true);
    expect(orderedView.getState().doc.toString()).toBe(orderedDoc);

    // Selection ending at column 0 of the next line excludes that trailing line
    const trailingZeroView = createMockView(
      EditorState.create({
        doc: "- a\n- b\n- c",
        selection: EditorSelection.range(0, "- a\n- b\n".length),
      }),
    );
    expect(tab(trailingZeroView.view)).toBe(true);
    expect(trailingZeroView.getState().doc.toString()).toBe("    - a\n    - b\n- c");

    // Mixed selection with continuation and blank line indents non-empty lines without polluting blank lines
    const mixedDoc = "- item 1\n  detail\n\n- item 2";
    const mixedView = createMockView(
      EditorState.create({
        doc: mixedDoc,
        selection: EditorSelection.range(0, mixedDoc.length),
      }),
    );
    expect(tab(mixedView.view)).toBe(true);
    expect(mixedView.getState().doc.toString()).toBe("    - item 1\n      detail\n\n    - item 2");
    expect(shiftTab(mixedView.view)).toBe(true);
    expect(mixedView.getState().doc.toString()).toBe(mixedDoc);

    // Shift-Tab ignores tab characters inside item content when checking leading indent
    const innerTabDoc = "- item\twith tab";
    const innerTabView = createMockView(
      EditorState.create({
        doc: innerTabDoc,
        selection: EditorSelection.cursor(innerTabDoc.length),
      }),
    );
    expect(shiftTab(innerTabView.view)).toBe(true);
    expect(innerTabView.getState().doc.toString()).toBe(innerTabDoc);
  });

  test("non-list multi-line selection falls through to indentWithTab for Tab and Shift-Tab", () => {
    const state = EditorState.create({
      doc: "alpha\nbeta\ngamma",
      selection: EditorSelection.range(0, "alpha\nbeta\ngamma".length),
      extensions: [keymap.of([indentWithTab]), markdownCommandsKeymap],
    });
    const mock = createMockView(state);
    const bindings = mock.getState().facet(keymap).flat();
    const dispatchKey = (shift: boolean): void => {
      for (const b of bindings) {
        if (!shift && b.key === "Tab" && b.run?.(mock.view)) return;
        if (
          shift &&
          (b.key === "Shift-Tab" ? b.run : b.key === "Tab" ? b.shift : undefined)?.(mock.view)
        ) {
          return;
        }
      }
    };

    dispatchKey(false);
    expect(mock.getState().doc.toString()).toBe("  alpha\n  beta\n  gamma");
    dispatchKey(true);
    expect(mock.getState().doc.toString()).toBe("alpha\nbeta\ngamma");
  });

  test("indentConfigFacet configures space count and tab indentation for lists and plain lines", () => {
    expect(resolveIndentConfig()).toEqual({ type: "space", size: 4, unit: "    " });
    expect(resolveIndentConfig({ type: "space", size: 2 })).toEqual({
      type: "space",
      size: 2,
      unit: "  ",
    });
    expect(resolveIndentConfig({ type: "tab" })).toEqual({
      type: "tab",
      size: 4,
      unit: "\t",
    });
    expect(resolveIndentConfig({ type: "space", size: 0 })).toEqual({
      type: "space",
      size: 4,
      unit: "    ",
    });

    const runWithConfig = (
      doc: string,
      anchor: number,
      head: number,
      indent: { type?: "space" | "tab"; size?: number },
      actions: Array<"tab" | "shiftTab">,
    ): string => {
      const resolved = resolveIndentConfig(indent);
      const state = EditorState.create({
        doc,
        selection: EditorSelection.range(anchor, head),
        extensions: [
          keymap.of([indentWithTab]),
          markdownCommandsKeymap,
          indentConfigFacet.of(indent),
          indentUnit.of(resolved.unit),
          EditorState.tabSize.of(resolved.size),
        ],
      });
      const mock = createMockView(state);
      const bindings = mock.getState().facet(keymap).flat();
      for (const action of actions) {
        for (const b of bindings) {
          if (action === "tab" && b.key === "Tab" && b.run?.(mock.view)) break;
          if (
            action === "shiftTab" &&
            (b.key === "Shift-Tab" ? b.run : b.key === "Tab" ? b.shift : undefined)?.(mock.view)
          ) {
            break;
          }
        }
      }
      return mock.getState().doc.toString();
    };

    // 2-space indent for bullet list and ordered list
    expect(
      runWithConfig("- a\n- b", 0, 7, { type: "space", size: 2 }, ["tab", "tab", "shiftTab"]),
    ).toBe("  - a\n  - b");
    expect(runWithConfig("1. a\n2. b\n3. c", 5, 9, { type: "space", size: 2 }, ["tab"])).toBe(
      "1. a\n  1. b\n2. c",
    );

    // 2-space outdent from 4 spaces removes 2 spaces
    expect(runWithConfig("    - a\n    - b", 0, 15, { type: "space", size: 2 }, ["shiftTab"])).toBe(
      "  - a\n  - b",
    );

    // Tab character indent & outdent for bullet list, ordered list, and plain text
    expect(runWithConfig("- a\n- b", 0, 7, { type: "tab", size: 4 }, ["tab"])).toBe("\t- a\n\t- b");
    expect(runWithConfig("\t- a\n\t- b", 0, 9, { type: "tab", size: 4 }, ["shiftTab"])).toBe(
      "- a\n- b",
    );
    expect(runWithConfig("1. a\n2. b\n3. c", 5, 9, { type: "tab", size: 4 }, ["tab"])).toBe(
      "1. a\n\t1. b\n2. c",
    );
    expect(runWithConfig("alpha\nbeta", 0, 10, { type: "tab", size: 2 }, ["tab", "shiftTab"])).toBe(
      "alpha\nbeta",
    );
    expect(runWithConfig("alpha\nbeta", 0, 10, { type: "tab", size: 2 }, ["tab"])).toBe(
      "\talpha\n\tbeta",
    );
  });

  test("vertical arrows cannot skip a paragraph or blank line beside a callout", () => {
    const doc = "> [!NOTE]\n> Note text\n\nFirst paragraph\n\nSecond paragraph";
    const state = EditorState.create({
      doc,
      selection: { anchor: doc.indexOf("Second paragraph") - 1 },
      extensions: [markdown(), livePreviewField, replacedBlockDeleteKeymap],
    });
    const { view } = createMockView(state);
    const run = (key: string) =>
      state
        .facet(keymap)
        .flat()
        .find((b) => b.key === key)!.run!(view);
    view.coordsAtPos = () => null;
    view.moveVertically = () => EditorSelection.cursor(doc.indexOf("Note text"));
    expect(run("ArrowUp")).toBe(true);
    expect(view.state.selection.main.head).toBe(doc.indexOf("First paragraph"));
    view.moveVertically = () => EditorSelection.cursor(doc.indexOf("Second paragraph"));
    expect(run("ArrowDown")).toBe(true);
    expect(view.state.selection.main.head).toBe(doc.indexOf("Second paragraph") - 1);
  });

  test.each([
    ["consecutive blanks down", "A\n\n\nB", "ArrowDown", 0, 4, 2],
    ["consecutive blanks up", "A\n\n\nB", "ArrowUp", 4, 0, 3],
    ["short line", "abcd\nx\nabcd", "ArrowDown", 3, 10, 6],
    ["Japanese text", "あいう\nかきく\nさしす", "ArrowUp", 10, 2, 6],
    ["wrapped row before math", "abcdef\n$$\nx\n$$\nB", "ArrowDown", 0, 3, 3],
    ["enter math from above", "A\n$$\nx\n$$\nB", "ArrowDown", 0, 10, 2],
    ["enter math from below", "A\n$$\nx\n$$\nB", "ArrowUp", 10, 0, 2],
    ["leave math below", "A\n$$\nx\n$$\nB", "ArrowDown", 2, 0, 10],
    ["leave math above", "A\n$$\nx\n$$\nB", "ArrowUp", 2, 10, 0],
  ] as const)("vertical arrows: %s", (_, doc, key, anchor, moved, expected) => {
    const state = EditorState.create({
      doc,
      selection: { anchor },
      extensions: [markdown(), livePreviewField, replacedBlockDeleteKeymap],
    });
    const { view } = createMockView(state);
    view.coordsAtPos = () => null;
    view.moveVertically = () => EditorSelection.cursor(moved, 0, undefined, 40);
    const binding = state
      .facet(keymap)
      .flat()
      .find((b) => b.key === key)!;
    expect(binding.run!(view)).toBe(true);
    expect(view.state.selection.main.head).toBe(expected);
    if (!doc.includes("$$")) expect(view.state.selection.main.goalColumn).toBe(40);
  });

  test("replacedBlockDeleteKeymap does not delete blocks when readOnly", () => {
    const bindings = EditorState.create({ extensions: [replacedBlockDeleteKeymap] })
      .facet(keymap)
      .flat();
    const backspace = bindings.find((b) => b.key === "Backspace")?.run;
    expect(backspace).toBeDefined();

    const doc = "$$\nx = 1\n$$";
    const ro = createMockView(
      EditorState.create({
        doc,
        selection: EditorSelection.cursor(doc.length),
        extensions: [
          markdown({ base: markdownLanguage, extensions: [GFM] }),
          livePreviewField,
          EditorState.readOnly.of(true),
        ],
      }),
    );
    expect(backspace!(ro.view)).toBe(false);
    expect(ro.getState().doc.toString()).toBe(doc);
  });

  test("slashCommandSource offers /frontmatter only on line 1 without existing frontmatter", () => {
    const line1State = EditorState.create({ doc: "/front" });
    const res1 = slashCommandSource(new CompletionContext(line1State, 6, true));
    expect(res1?.options.some((o) => o.label === "/frontmatter")).toBe(true);

    const line2State = EditorState.create({ doc: "hello\n/front" });
    const res2 = slashCommandSource(
      new CompletionContext(line2State, "hello\n/front".length, true),
    );
    expect(res2?.options.some((o) => o.label === "/frontmatter")).toBe(false);

    const hasFmDoc = "---\ntitle: test\n---\n/front";
    const hasFmState = EditorState.create({ doc: hasFmDoc });
    const res3 = slashCommandSource(new CompletionContext(hasFmState, hasFmDoc.length, true));
    expect(res3?.options.some((o) => o.label === "/frontmatter")).toBe(false);
  });
});

describe("YAML frontmatter detection, parsing, serialization & live preview", () => {
  const baseExtensions = [
    markdown({ base: markdownLanguage, extensions: [GFM] }),
    livePreviewField,
  ];

  test("detectYamlFrontmatter detects frontmatter only when starting at line 1 and closed", () => {
    const valid = EditorState.create({
      doc: "---\ntitle: Hello\ntags:\n  - a\n---\n\n# Body",
    });
    const fm = detectYamlFrontmatter(valid.doc);
    expect(fm).not.toBeNull();
    expect(fm?.from).toBe(0);
    expect(fm?.endLine).toBe(5);
    expect(fm?.bodyText).toBe("title: Hello\ntags:\n  - a");

    const emptyFm = EditorState.create({ doc: "---\n---\nBody" });
    expect(detectYamlFrontmatter(emptyFm.doc)?.bodyText).toBe("");

    const unclosed = EditorState.create({ doc: "---\ntitle: Hello\n# Body" });
    expect(detectYamlFrontmatter(unclosed.doc)).toBeNull();

    const notFirstLine = EditorState.create({ doc: "# Title\n---\ntitle: Hello\n---" });
    expect(detectYamlFrontmatter(notFirstLine.doc)).toBeNull();
  });

  test("parseYamlFrontmatter and serializeYamlFrontmatter handle types and round-trip cleanly", () => {
    const body = [
      "title: My Note",
      'quoted: "true"',
      'with_colon: "foo: bar"',
      "count: 42",
      "draft: true",
      "date: 2026-12-06",
      "empty:",
      "tags:",
      "  - alpha",
      "  - beta",
      "aliases: [One, Two]",
      "nested:",
      "  a: 1",
      "  b: 2",
    ].join("\n");

    const parsed = parseYamlFrontmatter(body);
    expect(parsed.valid).toBe(true);
    expect(parsed.properties.map((p) => [p.key, p.type, p.value])).toEqual([
      ["title", "text", "My Note"],
      ["quoted", "text", "true"],
      ["with_colon", "text", "foo: bar"],
      ["count", "number", 42],
      ["draft", "boolean", true],
      ["date", "date", "2026-12-06"],
      ["empty", "text", ""],
      ["tags", "list", ["alpha", "beta"]],
      ["aliases", "list", ["One", "Two"]],
      ["nested", "complex", ""],
    ]);

    const serialized = serializeYamlFrontmatter(parsed);
    expect(serialized).toBe(`---\n${body}\n---`);
  });

  test("parseYamlFrontmatter supports multiline flow lists, multiline strings, and comments via @lezer/yaml", () => {
    const body = [
      "# header comment",
      "flow: [",
      "  alpha,",
      "  beta",
      "]",
      "draft: true # keep inline",
      'quoted_ml: "line 1',
      '  line 2"',
      "plain_ml: first",
      "  second",
      "# footer comment",
    ].join("\n");

    const parsed = parseYamlFrontmatter(body);
    expect(parsed.valid).toBe(true);
    expect(parsed.leadingComments).toEqual(["# header comment"]);
    expect(parsed.trailingComments).toEqual(["# footer comment"]);
    expect(parsed.properties.map((p) => [p.key, p.type, p.value, p.inlineComment])).toEqual([
      ["flow", "list", ["alpha", "beta"], undefined],
      ["draft", "boolean", true, "# keep inline"],
      ["quoted_ml", "text", "line 1\n  line 2", undefined],
      ["plain_ml", "text", "first second", undefined],
    ]);

    const serialized = serializeYamlFrontmatter(parsed);
    expect(serialized).toContain("# header comment");
    expect(serialized).toContain("draft: true # keep inline");
    expect(serialized).toContain("# footer comment");
  });

  test("parseYamlFrontmatter reports invalid YAML when top-level is not a mapping", () => {
    expect(parseYamlFrontmatter("- item 1\n- item 2").valid).toBe(false);
    expect(parseYamlFrontmatter("just plain prose").valid).toBe(false);
    expect(parseYamlFrontmatter("  a: 1\nb: 2").valid).toBe(false);
    expect(parseYamlFrontmatter("broken: [1, 2").valid).toBe(false);
  });

  test("livePreviewField works seamlessly with yamlFrontmatter language wrapper", () => {
    const doc = ["---", "title: Hello", "tags:", "  - a", "---", "", "# Body"].join("\n");
    const state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: [
        yamlFrontmatter({ content: markdown({ base: markdownLanguage, extensions: [GFM] }) }),
        livePreviewField,
      ],
    });
    const lp = state.field(livePreviewField);
    expect(lp.replacedBlocks).toEqual([{ from: 0, to: doc.indexOf("\n\n# Body") }]);
  });

  test("hides heading # marker on line 1 when editor is unfocused", () => {
    const doc = "# Heading 1\nBody";
    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(0),
      extensions: [...baseExtensions, initialFocusFacet.of(false)],
    });

    const getLine1Classes = (s: EditorState): string[] => {
      const classes: string[] = [];
      s.field(livePreviewField).decorations.between(0, "# Heading 1".length, (_f, _t, val) => {
        const cls = val.spec.class as string | undefined;
        if (cls) classes.push(cls);
      });
      return classes;
    };

    expect(getLine1Classes(state)).not.toContain("myedit-syntax-marker");
    expect(getLine1Classes(state)).toContain("myedit-heading myedit-h1");

    // Focus editor -> active line # reveals
    state = state.update({ effects: editorFocusedEffect.of(true) }).state;
    expect(getLine1Classes(state)).toContain("myedit-syntax-marker");

    // Blur editor -> # hides again
    state = state.update({ effects: editorFocusedEffect.of(false) }).state;
    expect(getLine1Classes(state)).not.toContain("myedit-syntax-marker");
  });

  test("livePreviewField replaces frontmatter as atomic block and suppresses Markdown inside it", () => {
    const doc = [
      "---",
      "title: Hello ==World== $x$",
      "tags:",
      "  - [[WikiLink]]",
      "---",
      "",
      "# Body Heading",
    ].join("\n");

    const state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: baseExtensions,
    });
    const lp = state.field(livePreviewField);
    const fmEnd = doc.indexOf("\n\n# Body Heading");
    expect(lp.replacedBlocks).toEqual([{ from: 0, to: fmEnd }]);
    expect(lp.atomicRanges.size).toBe(1);

    const fmClasses: string[] = [];
    lp.decorations.between(0, fmEnd, (_from, _to, value) => {
      const cls = value.spec.class as string | undefined;
      if (cls) fmClasses.push(cls);
    });
    expect(fmClasses).not.toContain("myedit-highlight");
    expect(fmClasses).not.toContain("myedit-wikilink");
    expect(fmClasses).not.toContain("myedit-syntax-marker");

    const bodyClasses: string[] = [];
    lp.decorations.between(fmEnd + 1, doc.length, (_from, _to, value) => {
      const cls = value.spec.class as string | undefined;
      if (cls) bodyClasses.push(cls);
    });
    expect(bodyClasses).toContain("myedit-heading myedit-h1");
  });

  test("livePreviewField keeps frontmatter source mode active across lines 1..endLine and exits when leaving", () => {
    const doc = ["---", "title: Hello", "draft: false", "---", "", "# Body"].join("\n");
    const line2Pos = doc.indexOf("title: Hello");
    const bodyPos = doc.indexOf("# Body");

    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: baseExtensions,
    });
    expect(state.field(livePreviewField).replacedBlocks.length).toBe(1);

    // Toggle source mode and move cursor to line 1
    state = state.update({
      effects: toggleSourceModeEffect.of({ line: 1, pos: 0, height: 80 }),
      selection: EditorSelection.cursor(0),
    }).state;
    expect(state.field(livePreviewField).replacedBlocks.length).toBe(0);
    expect(state.field(livePreviewField).sourceModeLines.has(1)).toBe(true);

    // Move cursor to line 2 inside YAML frontmatter -> stays in source mode with YAML highlights
    state = state.update({
      selection: EditorSelection.cursor(line2Pos),
    }).state;
    expect(state.field(livePreviewField).replacedBlocks.length).toBe(0);
    expect(state.field(livePreviewField).sourceModeLines.has(1)).toBe(true);

    const fmClasses: string[] = [];
    state.field(livePreviewField).decorations.between(0, line2Pos + 12, (_f, _t, val) => {
      const cls = val.spec.class as string | undefined;
      if (cls) fmClasses.push(cls);
    });
    expect(fmClasses.some((c) => c.includes("myedit-frontmatter-source-line"))).toBe(true);
    expect(fmClasses).toContain("myedit-hl-keyword");

    // Move cursor outside frontmatter to body -> exits source mode and restores Properties widget
    state = state.update({
      selection: EditorSelection.cursor(bodyPos),
    }).state;
    expect(state.field(livePreviewField).replacedBlocks.length).toBe(1);
    expect(state.field(livePreviewField).sourceModeLines.has(1)).toBe(false);
  });

  test("respects features.frontmatter = false", () => {
    const doc = "---\ntitle: Hello\n---\n";
    const state = EditorState.create({
      doc,
      extensions: [...baseExtensions, featuresConfigFacet.of({ frontmatter: false })],
    });
    expect(state.field(livePreviewField).replacedBlocks.length).toBe(0);
  });
});

describe("collectListIndentTargets (hanging indent)", () => {
  const baseExtensions = [
    yamlFrontmatter({
      content: markdown({ base: markdownLanguage, extensions: [GFM] }),
    }),
    initialFocusFacet.of(false),
    livePreviewField,
  ];

  test("places indent guides under ancestor list markers", () => {
    const doc = "- parent\n  - child\n      1. grandchild\n- sibling";
    const state = EditorState.create({ doc, extensions: baseExtensions });
    const guides: [number, number][] = [];
    state.field(livePreviewField).decorations.between(0, doc.length, (from, _to, value) => {
      if (value.spec.class !== "myedit-list-guide") return;
      const line = state.doc.lineAt(from);
      guides.push([line.number, from - line.from]);
    });
    expect(guides).toEqual([
      [2, 0],
      [3, 0],
      [3, 2],
    ]);
  });

  test("continues list guides through blank lines, fenced code, and quotes", () => {
    const doc =
      "- parent\n    - child\n\n        ```js\n        example()\n        ```\n\n        > quote\n\n    - sibling\n- outside";
    const state = EditorState.create({ doc, extensions: baseExtensions });
    const lines: number[] = [];
    state.field(livePreviewField).decorations.between(0, doc.length, (from, _to, value) => {
      if (value.spec.class === "myedit-list-guide-continuation") {
        lines.push(state.doc.lineAt(from).number);
      }
    });
    expect(lines).toEqual([3, 4, 5, 6, 7, 8, 9]);
  });

  test("uses the opening indentation for all lines of nested block backgrounds", () => {
    const doc =
      "- parent\n\n    ```js\n      example()\n    ```\n\n    > quote\n\n```js\ntopLevel()\n```";
    const state = EditorState.create({ doc, extensions: baseExtensions });
    const indentedLines: [number, string][] = [];
    state.field(livePreviewField).decorations.between(0, doc.length, (from, _to, value) => {
      const style = value.spec.attributes?.style;
      if (style?.includes("--myedit-block-indent-columns")) {
        indentedLines.push([state.doc.lineAt(from).number, style]);
      }
    });
    expect(indentedLines).toEqual([
      ...[3, 4, 5].map((line) => [
        line,
        "--myedit-block-indent-columns: 4;--myedit-code-line-indent-columns: 4;",
      ]),
      [7, "--myedit-block-indent-columns: 4;"],
    ]);
  });

  test("caps the first-row offset at the indentation present on each fenced code line", () => {
    const doc = "  ```js\n oneSpace()\nnoSpace()\n\twithTab()\n  ```";
    const state = EditorState.create({ doc, extensions: baseExtensions });
    const styles: string[] = [];
    const tabPrefixes: string[] = [];
    state.field(livePreviewField).decorations.between(0, doc.length, (from, to, value) => {
      if (value.spec.class?.includes("myedit-codeblock-line")) {
        styles.push(value.spec.attributes?.style);
      }
      if (value.spec.class === "myedit-codeblock-tab-indent") {
        tabPrefixes.push(state.sliceDoc(from, to));
      }
    });
    const block = "--myedit-block-indent-columns: 2;";
    expect(styles).toEqual([
      block + "--myedit-code-line-indent-columns: 2;",
      block + "--myedit-code-line-indent-columns: 1;",
      block,
      block + "--myedit-code-line-indent-columns: 2;",
      block + "--myedit-code-line-indent-columns: 2;",
    ]);
    expect(tabPrefixes).toEqual(["\t"]);
  });

  test("identifies text start positions for bullet, nested, ordered, task, and quoted lists", () => {
    const doc = [
      "- Unordered item",
      "    * Nested item",
      "1. Ordered first",
      "10. Ordered tenth",
      "- [ ] Todo task",
      "- [x] Done task",
      "-   Multi-space item",
      "- **Bold** start",
      "> - Quoted list item",
    ].join("\n");

    const state = EditorState.create({ doc, extensions: baseExtensions });
    const targets = collectListIndentTargets(state, [{ from: 0, to: doc.length }]);

    expect(targets.length).toBe(9);

    const textAt = (idx: number) =>
      doc.slice(targets[idx].textStartPos, state.doc.line(targets[idx].lineNumber).to);

    expect(textAt(0)).toBe("Unordered item");
    expect(textAt(1)).toBe("Nested item");
    expect(textAt(2)).toBe("Ordered first");
    expect(textAt(3)).toBe("Ordered tenth");
    expect(textAt(4)).toBe("Todo task");
    expect(textAt(5)).toBe("Done task");
    expect(textAt(6)).toBe("Multi-space item");
    expect(textAt(7)).toBe("**Bold** start");
    expect(textAt(8)).toBe("Quoted list item");

    // Different ordered digit widths produce distinct cacheKeys
    expect(targets[2].cacheKey).not.toBe(targets[3].cacheKey);
    // Unordered preview tasks share the same cacheKey regardless of [ ] vs [x]
    expect(targets[4].cacheKey).toBe(targets[5].cacheKey);
  });

  test("shares cacheKey across equivalent preview bullets and differentiates active line", () => {
    const doc = ["- first", "* second", "+ third"].join("\n");
    const state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(2),
      extensions: [
        markdown({ base: markdownLanguage, extensions: [GFM] }),
        initialFocusFacet.of(true),
        livePreviewField,
      ],
    });

    const targets = collectListIndentTargets(state, [{ from: 0, to: doc.length }]);
    expect(targets.length).toBe(3);
    // Line 1 is active (`-`), lines 2 and 3 are preview (`*` and `+` both render as `•`)
    expect(targets[0].cacheKey).not.toBe(targets[1].cacheKey);
    expect(targets[1].cacheKey).toBe(targets[2].cacheKey);
  });

  test("handles indented continuation lines while ignoring lazy continuations, code blocks, and frontmatter", () => {
    const doc = [
      "---",
      "tags:",
      "  - yaml-item",
      "---",
      "",
      "- parent line",
      "  indented continuation",
      "lazy continuation",
      "",
      "```markdown",
      "- code fence item",
      "```",
    ].join("\n");

    const state = EditorState.create({ doc, extensions: baseExtensions });
    const targets = collectListIndentTargets(state, [{ from: 0, to: doc.length }]);

    const lines = targets.map((t) => state.doc.line(t.lineNumber).text);
    expect(lines).toEqual(["- parent line", "  indented continuation"]);
    expect(doc.slice(targets[1].textStartPos, state.doc.line(targets[1].lineNumber).to)).toBe(
      "indented continuation",
    );
  });
});

describe("IME composition safety around closing delimiters", () => {
  const focusedExtensions = [
    markdown({ base: markdownLanguage, extensions: [GFM] }),
    initialFocusFacet.of(true),
    livePreviewField,
  ];

  function collectDecoSummary(state: EditorState) {
    const classes: Array<{ from: number; to: number; cls: string }> = [];
    const replaces: Array<{ from: number; to: number; hasWidget: boolean }> = [];
    const lp = state.field(livePreviewField);
    lp.decorations.between(0, state.doc.length, (from, to, value) => {
      const cls = value.spec.class as string | undefined;
      if (cls) classes.push({ from, to, cls });
      if (value.spec.widget !== undefined || (from < to && !cls)) {
        replaces.push({ from, to, hasWidget: Boolean(value.spec.widget) });
      }
    });
    return { classes, replaces, lp };
  }

  test("keeps wikilink closing ]] active during IME composition and collapses after commit", () => {
    const doc = "[[WikiLink]]";
    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: focusedExtensions,
    });

    // Initially active at `]]` boundary
    let summary = collectDecoSummary(state);
    expect(summary.replaces.length).toBe(0);
    expect(summary.classes.filter((c) => c.cls === "myedit-syntax-marker").length).toBe(2);

    // Start IME composition right after `]]`
    state = state.update({
      changes: { from: doc.length, to: doc.length, insert: "あ" },
      selection: EditorSelection.cursor(doc.length + 1),
      userEvent: "input.type.compose.start",
    }).state;

    summary = collectDecoSummary(state);
    expect(summary.lp.composing).toBe(true);
    expect(summary.lp.composingRange).toEqual({ from: doc.length, to: doc.length + 1 });
    // Markers must NOT collapse into DECO_HIDE while composing
    expect(summary.replaces.length).toBe(0);
    expect(
      summary.classes.some((c) => c.from === 10 && c.to === 12 && c.cls === "myedit-syntax-marker"),
    ).toBe(true);

    // Commit IME composition
    state = state.update({
      effects: compositionStateEffect.of(false),
    }).state;

    summary = collectDecoSummary(state);
    expect(summary.lp.composing).toBe(false);
    expect(summary.lp.composingRange).toBeNull();
    // Now `[[` and `]]` collapse cleanly
    expect(summary.replaces).toEqual([
      { from: 0, to: 2, hasWidget: false },
      { from: 10, to: 12, hasWidget: false },
    ]);
  });

  test("keeps strong, link, highlight, and inline math delimiters intact while composing right after them", () => {
    const doc = "**bold** [lbl](https://example.com) ==hi== $x$";
    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: focusedExtensions,
    });

    // Start composing directly after `$x$`
    state = state.update({
      changes: { from: doc.length, to: doc.length, insert: "は" },
      selection: EditorSelection.cursor(doc.length + 1),
      userEvent: "input.type.compose.start",
    }).state;

    let summary = collectDecoSummary(state);
    // `$x$` must stay in math source mode rather than converting to MathWidget mid-composition
    expect(summary.classes.some((c) => c.cls === "myedit-math-source")).toBe(true);
    expect(summary.replaces.some((r) => r.hasWidget && r.from === doc.indexOf("$x$"))).toBe(false);

    // Commit -> `$x$` renders as MathWidget
    state = state.update({ effects: compositionStateEffect.of(false) }).state;
    summary = collectDecoSummary(state);
    expect(summary.replaces.some((r) => r.hasWidget && r.from === doc.indexOf("$x$"))).toBe(true);

    // Also test composing right after `**bold**`
    const boldEnd = "**bold**".length;
    state = state.update({
      selection: EditorSelection.cursor(boldEnd),
    }).state;
    state = state.update({
      changes: { from: boldEnd, to: boldEnd, insert: "と" },
      selection: EditorSelection.cursor(boldEnd + 1),
      userEvent: "input.type.compose.start",
    }).state;

    summary = collectDecoSummary(state);
    expect(summary.replaces.some((r) => r.from < boldEnd && r.to <= boldEnd)).toBe(false);
  });

  test("defers splitting inline tokens when closing delimiters are typed inside an active composition", () => {
    const base = "[[テスト";
    let state = EditorState.create({
      doc: base,
      selection: EditorSelection.cursor(base.length),
      extensions: focusedExtensions,
    });

    // User types `]]です` in a single uncommitted IME session
    state = state.update({
      changes: { from: base.length, to: base.length, insert: "]]です" },
      selection: EditorSelection.cursor(base.length + 4),
      userEvent: "input.type.compose.start",
    }).state;

    let summary = collectDecoSummary(state);
    expect(summary.classes.some((c) => c.cls === "myedit-wikilink")).toBe(false);
    expect(summary.replaces.length).toBe(0);

    // Once committed, WikiLink collapses cleanly
    state = state.update({ effects: compositionStateEffect.of(false) }).state;
    summary = collectDecoSummary(state);
    expect(summary.classes.some((c) => c.cls === "myedit-wikilink")).toBe(true);
    expect(summary.replaces).toEqual([
      { from: 0, to: 2, hasWidget: false },
      { from: 5, to: 7, hasWidget: false },
    ]);
  });
});

describe("custom embeds (embedsConfigFacet & EmbedWidget)", () => {
  test("matchEmbed evaluates providers in order and returns first match", () => {
    const providers = [
      {
        name: "first",
        match: (line: string) =>
          line.startsWith("@card:")
            ? {
                provider: "Card",
                defaultHeight: 120,
                render: () => {},
              }
            : null,
      },
      {
        name: "second",
        match: (line: string) =>
          line.startsWith("https://custom.example.com/")
            ? {
                provider: "CustomIframe",
                embedUrl: `${line}/embed`,
                aspectRatio: "16 / 9",
              }
            : null,
      },
    ];

    const first = matchEmbed("@card:hello", providers);
    expect(first?.providerIndex).toBe(0);
    expect(first?.result.provider).toBe("Card");

    const second = matchEmbed("https://custom.example.com/123", providers);
    expect(second?.providerIndex).toBe(1);
    expect(second && "embedUrl" in second.result ? second.result.embedUrl : null).toBe(
      "https://custom.example.com/123/embed",
    );

    expect(matchEmbed("plain text", providers)).toBeNull();
  });

  test("resolveEmbedProviders replaces or disables built-in providers by name", () => {
    const disabledYoutube = resolveEmbedProviders([{ name: "youtube", match: () => null }]);
    expect(matchEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ", disabledYoutube)).toBeNull();
    // Other built-in providers still work
    expect(matchEmbed("https://vimeo.com/76979871", disabledYoutube)?.providerName).toBe("vimeo");

    const replacedYoutube = resolveEmbedProviders([
      {
        name: "youtube",
        match: (line: string) =>
          line.includes("youtube.com")
            ? { provider: "MyYT", embedUrl: "https://my-yt.example.com/embed" }
            : null,
      },
    ]);
    const matched = matchEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ", replacedYoutube);
    expect(matched?.result.provider).toBe("MyYT");
    expect(replacedYoutube.filter((p) => p.name === "youtube").length).toBe(1);
    expect(builtinEmbeds.youtube.name).toBe("youtube");
  });

  test("replaces custom embed syntax lines with EmbedWidget and supports source toggle", () => {
    const doc = "# Title\n\n@widget:demo\n\nParagraph";
    const providers = [
      {
        name: "demo-widget",
        match: (line: string) => {
          const m = /^@widget:([a-z0-9-]+)$/.exec(line);
          if (!m) return null;
          return {
            provider: "Demo",
            defaultHeight: 160,
            render: (container: HTMLElement) => {
              container.textContent = m[1];
            },
          };
        },
      },
    ];

    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(0),
      extensions: [
        markdown({ base: markdownLanguage, extensions: [GFM] }),
        embedsConfigFacet.of(providers),
        livePreviewField,
      ],
    });

    const preview = state.field(livePreviewField);
    const widgetLine = state.doc.line(3);
    expect(preview.replacedBlocks).toContainEqual({ from: widgetLine.from, to: widgetLine.to });

    const widgets: unknown[] = [];
    const cursor = preview.decorations.iter();
    while (cursor.value) {
      if (
        cursor.from === widgetLine.from &&
        cursor.to === widgetLine.to &&
        cursor.value.spec.widget
      ) {
        widgets.push(cursor.value.spec.widget);
      }
      cursor.next();
    }
    expect(widgets.length).toBe(1);
    expect(widgets[0]).toBeInstanceOf(EmbedWidget);

    // Toggle source mode on line 3
    state = state.update({
      selection: EditorSelection.cursor(widgetLine.from),
      effects: toggleSourceModeEffect.of({ line: 3, pos: widgetLine.from, height: 160 }),
    }).state;
    const afterToggle = state.field(livePreviewField);
    expect(afterToggle.replacedBlocks).not.toContainEqual({
      from: widgetLine.from,
      to: widgetLine.to,
    });
  });

  test("gives custom embeds priority over standalone images and preserves image fallback", () => {
    const media = ["![](data.csv)", "![](document.pdf)", "![](music.mp3)", "![](movie.mp4)"];
    const photo = "![](photo.png)";
    const doc = [...media, `  ${photo}`, "See ![](document.pdf) here."].join("\n\n");
    const candidates: string[] = [];
    const state = EditorState.create({
      doc,
      extensions: [
        markdown({ base: markdownLanguage, extensions: [GFM] }),
        embedsConfigFacet.of([
          {
            match(line) {
              candidates.push(line);
              return media.includes(line) ? { render: () => {}, defaultHeight: 160 } : null;
            },
          },
        ]),
        livePreviewField,
      ],
    });

    const widgets: unknown[] = [];
    state.field(livePreviewField).decorations.between(0, doc.length, (_from, _to, { spec }) => {
      if (spec.widget) widgets.push(spec.widget);
    });
    expect(widgets).toEqual([
      ...media.map(() => expect.any(EmbedWidget)),
      expect.any(ImageWidget),
      expect.any(ImageWidget),
    ]);
    expect(candidates).toEqual([...media, photo, "See ![](document.pdf) here."]);

    const source = state.update({
      effects: toggleSourceModeEffect.of({ line: 1, pos: 0, height: 160 }),
    }).state;
    const classes: string[] = [];
    source
      .field(livePreviewField)
      .decorations.between(0, media[0].length, (_from, _to, { spec }) => {
        if (spec.class) classes.push(spec.class);
        expect(spec.widget).toBeUndefined();
      });
    expect(classes).toContain("myedit-embed-source-line");
  });

  test("custom embed providers take precedence over built-in embeds and respect features.embeds = false", () => {
    const doc = "https://www.youtube.com/watch?v=dQw4w9WgXcQ\n\nParagraph";
    const overrideProvider = [
      {
        name: "youtube",
        match: (line: string) =>
          line.includes("youtube.com")
            ? {
                provider: "CustomYT",
                embedUrl: "https://custom-yt.example.com/embed",
                defaultHeight: 300,
              }
            : null,
      },
    ];

    const stateEnabled = EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: [
        markdown({ base: markdownLanguage, extensions: [GFM] }),
        embedsConfigFacet.of(overrideProvider),
        livePreviewField,
      ],
    });

    const line1 = stateEnabled.doc.line(1);
    let foundWidget: unknown = null;
    const cur = stateEnabled.field(livePreviewField).decorations.iter();
    while (cur.value) {
      if (cur.from === line1.from && cur.to === line1.to && cur.value.spec.widget) {
        foundWidget = cur.value.spec.widget;
      }
      cur.next();
    }
    expect(foundWidget).toBeInstanceOf(EmbedWidget);
    expect((foundWidget as EmbedWidget).estimatedHeight).toBe(300);

    const stateDisabled = EditorState.create({
      doc: "@widget:demo\n\nParagraph",
      selection: EditorSelection.cursor(0),
      extensions: [
        markdown({ base: markdownLanguage, extensions: [GFM] }),
        featuresConfigFacet.of({ embeds: false }),
        embedsConfigFacet.of([
          {
            match: (line: string) =>
              line === "@widget:demo" ? { render: () => {}, defaultHeight: 100 } : null,
          },
        ]),
        livePreviewField,
      ],
    });
    expect(stateDisabled.field(livePreviewField).replacedBlocks).toEqual([]);
  });
});
