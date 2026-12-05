import { CompletionContext } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { GFM } from "@lezer/markdown";
import { describe, expect, test } from "vite-plus/test";
import { markdownCommandsKeymap, slashCommandSource } from "./extensions/commands.ts";
import {
  featuresConfigFacet,
  livePreviewField,
  replacedBlockDeleteKeymap,
  wikilinkConfigFacet,
} from "./extensions/live-preview.ts";
import { parseEmbedUrl } from "./widgets/embed.ts";
import { deriveTitleFromUrl, parseGitHubRepo } from "./widgets/link-card.ts";
import { renderKatexCached } from "./widgets/math.ts";
import {
  parseMarkdownTable,
  renderInlineMarkdown,
  sanitizeHref,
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
});
