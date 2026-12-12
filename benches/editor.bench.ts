import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { GFM } from "@lezer/markdown";
import { Bench } from "tinybench";
import { livePreviewField } from "../packages/myedit/src/extensions/live-preview.ts";
import { parseEmbedUrl } from "../packages/myedit/src/widgets/embed.ts";
import { renderKatexCached } from "../packages/myedit/src/widgets/math.ts";

function generateMarkdown(sections: number): string {
  const blocks: string[] = [];
  for (let i = 0; i < sections; i++) {
    blocks.push(`## Section ${i + 1}

Paragraph with **bold**, *italic*, ~~strike~~, \`code\`, [link](https://github.com), and inline math $e^{i\\pi} + 1 = 0$.

- [x] Task item ${i + 1}
- [ ] Pending item ${i + 1}
- Bullet item A
  - Nested bullet B

> [!NOTE]
> Callout line inside section ${i + 1}

| Col A | Col B | Col C |
| :--- | :---: | ---: |
| **Cell 1** | \`val\` | $100\\%$ |
| *Cell 2* | text | ${i + 1} |

\`\`\`typescript
const value_${i} = ${i} * 2;
\`\`\`
`);
  }
  return blocks.join("\n");
}

const smallDoc = generateMarkdown(5);
const mediumDoc = generateMarkdown(40);
const largeDoc = generateMarkdown(150);

const extensions = [markdown({ base: markdownLanguage, extensions: [GFM] }), livePreviewField];

const mediumState = EditorState.create({ doc: mediumDoc, extensions });
const largeState = EditorState.create({ doc: largeDoc, extensions });
const line10From = mediumState.doc.line(10).from;
const proseFrom = mediumState.doc.line(3).from;

// Prime KaTeX cache
renderKatexCached("e^{i\\pi} + 1 = 0", false);

const bench = new Bench({ time: 300 });

bench
  .add("initial parse + decoration (small ~120 lines)", () => {
    EditorState.create({ doc: smallDoc, extensions });
  })
  .add("initial parse + decoration (medium ~960 lines)", () => {
    EditorState.create({ doc: mediumDoc, extensions });
  })
  .add("initial parse + decoration (large ~3600 lines)", () => {
    EditorState.create({ doc: largeDoc, extensions });
  })
  .add("same-line cursor move (O(1) fast path, large doc)", () => {
    largeState.update({ selection: { anchor: 5 } }).state.field(livePreviewField);
  })
  .add("cross-line cursor move (medium doc)", () => {
    mediumState.update({ selection: { anchor: line10From } }).state.field(livePreviewField);
  })
  .add("single char insert (medium doc)", () => {
    mediumState.update({ changes: { from: proseFrom, insert: "a" } }).state.field(livePreviewField);
  })
  .add("KaTeX cached render hit", () => {
    renderKatexCached("e^{i\\pi} + 1 = 0", false);
  })
  .add("parseEmbedUrl (YouTube + X + generic)", () => {
    parseEmbedUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    parseEmbedUrl("https://x.com/jack/status/20");
    parseEmbedUrl("https://viteplus.dev/");
  });

await bench.run();
console.table(bench.table());
