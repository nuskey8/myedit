export const SAMPLE_MARKDOWN = `---
title: MyEdit Demo
date: 2026-12-06
tags:
  - markdown
  - obsidian
  - codemirror
draft: false
rating: 5
---

# Heading 1
## Heading 2
### Heading 3
#### Heading 4
##### Heading 5
###### Heading 6

---

## Text Formatting

**Bold** / *Italic* / ***Bold Italic*** / ~~Strikethrough~~ / ==Highlight== / \`Inline Code\` / H~2~O / X^2^

## Links & Autolinks

[GitHub](https://github.com) / https://obsidian.md / [[WikiLink]] / [[WikiLink|Custom Alias]] / [[BrokenLink]]

## Lists

- Unordered item 1
    - Nested item 1-1

        \`\`\`rust
        println!("Hello from a nested code block");
        \`\`\`

        > A blockquote inside a nested list item.

    - Nested item 1-2
- Unordered item 2

1. Ordered item 1
2. Ordered item 2
3. Ordered item 3

## Task Lists

- [x] Completed task
- [ ] Incomplete task

## Blockquotes

> Standard blockquote line 1
> Standard blockquote line 2

## GitHub Alerts

> [!NOTE]
> Note content

> [!TIP]
> Tip content

> [!IMPORTANT]
> Important content

> [!WARNING]
> Warning content

> [!CAUTION]
> Caution content

## Math (KaTeX)

Inline: $e^{i\\pi} + 1 = 0$, $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$

$$
\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}
$$

## Mermaid (Pele)

\`\`\`mermaid
flowchart LR
    A[Start] --> B{Condition}
    B -->|Yes| C[Done]
    B -->|No| A
\`\`\`

\`\`\`mermaid
sequenceDiagram
    Alice->>Bob: Request
    Bob-->>Alice: Response
\`\`\`

## Tables

| Left | Center | Right |
| :--- | :---: | ---: |
| **Bold** | \`code\` | $100\\%$ |
| *Italic* | ~~Strike~~ | [Link](https://github.com) |

## Code Blocks

\`\`\`typescript
const add = (a: number, b: number): number => a + b;
\`\`\`

\`\`\`json
{
  "name": "myedit",
  "version": "0.1.0"
}
\`\`\`

## Images

![GitHub Octocat](https://github.com/octocat.png)

## Embeds

### YouTube
https://www.youtube.com/watch?v=dQw4w9WgXcQ

### X (Twitter)
https://x.com/jack/status/20

### CodePen
https://codepen.io/chriscoyier/pen/gfdDu

### Spotify
https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT

### Vimeo
https://vimeo.com/76979871

## Link Cards

### GitHub Repository
https://github.com/torvalds/linux

### URL
https://www.npmjs.com/

## Footnotes

Reference[^1]

[^1]: Footnote definition
`;
