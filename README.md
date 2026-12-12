# myedit

A lightweight WYSIWYG Markdown editor library with an Obsidian-like live preview.

English | [日本語](README.ja.md)

myedit is a lightweight Markdown editor library featuring an Obsidian-like live preview. Built on CodeMirror 6, it provides a framework-agnostic core along with adapters for React, Preact, Vue, and Svelte.

## Features

- UI framework-agnostic
  - Adapters for React / Preact / Vue / Svelte
- GitHub Flavored Markdown (GFM) support
- Mermaid and math rendering support
- Interactive table editor
- Embeds for major services
  - YouTube / X (Twitter) / Docswell / SlideShare / Speaker Deck / CodePen / CodeSandbox / Figma / Spotify / Vimeo / Loom
- GitHub repository cards and generic link cards
- WikiLink syntax and `[[` autocompletion
- Slash command `/` autocompletion

## Packages

| Package          | npm                                                                                                 | Description                        |
| :--------------- | :-------------------------------------------------------------------------------------------------- | :--------------------------------- |
| `@myedit/core`   | [![npm](https://img.shields.io/npm/v/@myedit/core)](https://www.npmjs.com/package/@myedit/core)     | Framework-agnostic core library    |
| `@myedit/react`  | [![npm](https://img.shields.io/npm/v/@myedit/react)](https://www.npmjs.com/package/@myedit/react)   | Components & hooks for React       |
| `@myedit/preact` | [![npm](https://img.shields.io/npm/v/@myedit/preact)](https://www.npmjs.com/package/@myedit/preact) | Components & hooks for Preact      |
| `@myedit/vue`    | [![npm](https://img.shields.io/npm/v/@myedit/vue)](https://www.npmjs.com/package/@myedit/vue)       | Components & composables for Vue 3 |
| `@myedit/svelte` | [![npm](https://img.shields.io/npm/v/@myedit/svelte)](https://www.npmjs.com/package/@myedit/svelte) | Actions for Svelte                 |

## Installation

```bash
npm add @myedit/core

npm add @myedit/react
npm add @myedit/preact
npm add @myedit/vue
npm add @myedit/svelte
```

## Quick Start

### Vanilla TypeScript

```ts
import { createMyEdit } from "@myedit/core";
import "@myedit/core/styles.css";

const editor = createMyEdit(document.getElementById("editor")!, {
  value: "# Hello, myedit\n",
  theme: "auto",
  onChange: (markdown) => {
    console.log(markdown);
  },
});

// cleanup
// editor.destroy();
```

### React

```tsx
import { MyEditEditor } from "@myedit/react";
import "@myedit/core/styles.css";

export function App() {
  return <MyEditEditor value="# Hello React" theme="light" onChange={(md) => console.log(md)} />;
}
```

### Preact

```tsx
import { MyEditEditor } from "@myedit/preact";
import "@myedit/core/styles.css";

export function App() {
  return <MyEditEditor value="# Hello Preact" theme="light" onChange={(md) => console.log(md)} />;
}
```

### Vue 3

```vue
<script setup lang="ts">
import { ref } from "vue";
import { MyEditEditor } from "@myedit/vue";
import "@myedit/core/styles.css";

const content = ref("# Hello Vue");
</script>

<template>
  <MyEditEditor v-model="content" theme="light" />
</template>
```

### Svelte

```svelte
<script lang="ts">
  import { myedit } from '@myedit/svelte';
  import '@myedit/core/styles.css';

  let value = '# Hello Svelte';
</script>

<div use:myedit={{ value, theme: 'light', onChange: (v) => (value = v) }}></div>
```

## API Reference

### `createMyEdit(container, options?)`

#### `MyEditOptions`

| Option                | Type                            | Default                      | Description                                            |
| :-------------------- | :------------------------------ | :--------------------------- | :----------------------------------------------------- |
| `value`               | `string`                        | `''`                         | Markdown text                                          |
| `theme`               | `'light' \| 'dark' \| 'auto'`   | `'auto'`                     | Color theme                                            |
| `placeholder`         | `string`                        | `undefined`                  | Placeholder shown when empty                           |
| `readOnly`            | `boolean`                       | `false`                      | Read-only mode                                         |
| `indent`              | `IndentOptions`                 | `{ type: 'space', size: 4 }` | Indentation character (`'space'` \| `'tab'`) and width |
| `features`            | `MyEditFeatures`                | All `true`                   | Enable/disable syntax, commands, and features          |
| `wikilink`            | `WikiLinkOptions`               | `undefined`                  | WikiLink resolution, completion, and click config      |
| `embeds`              | `EmbedProvider[]`               | `undefined`                  | Custom embed providers                                 |
| `resolveUrl`          | `UrlResolver`                   | `undefined`                  | Rewrite image and link destinations for display        |
| `resolveLinkMetadata` | `LinkMetadataResolver`          | `undefined`                  | Fetch link card metadata                               |
| `extensions`          | `Extension`                     | `undefined`                  | Extra CodeMirror extensions                            |
| `onChange`            | `(value: string) => void`       | `undefined`                  | Callback fired when the document changes               |
| `onCursorChange`      | `(pos: CursorPosition) => void` | `undefined`                  | Callback fired when the cursor position changes        |

#### CodeMirror extensions

Pass a CodeMirror extension or an array of extensions when creating the editor. At the same precedence, supplied extensions come before the built-in extensions. Use CodeMirror's `Prec` to set an explicit priority.

```ts
createMyEdit(container, {
  extensions: [customSearchPanel, customKeymap],
});
```

#### `UrlResolver`

Use the synchronous resolver to map asset paths for images and links without changing the Markdown text. Return `undefined` to use the original URL.

```ts
createMyEdit(container, {
  resolveUrl: (url) => (url.startsWith("./assets/") ? resolveAssetUrl(url) : undefined),
});
```

#### `LinkMetadataResolver`

The resolver receives the card destination after `resolveUrl`. It may return a title immediately or asynchronously. Cards start with a title derived from the URL and keep it if the resolver returns no title or fails. Providing a resolver also replaces the built-in GitHub metadata lookup.

```ts
createMyEdit(container, {
  resolveLinkMetadata: async (url) => ({
    title: await fetchPageTitle(url),
  }),
});
```

#### `IndentOptions`

```ts
interface IndentOptions {
  type?: "space" | "tab"; // Default: "space"
  size?: number; // Default: 4
}
```

#### `MyEditFeatures`

```ts
interface MyEditFeatures {
  mermaid?: boolean;
  math?: boolean;
  table?: boolean;
  embeds?: boolean;
  linkCards?: boolean;
  wikilink?: boolean;
  highlight?: boolean;
  subSup?: boolean;
  slashCommands?: boolean;
  shortcuts?: boolean;
  search?: boolean;
}
```

#### `WikiLinkOptions`

```ts
interface WikiLinkOptions {
  resolve?: (target: string) => boolean;
  complete?: (query: string) => WikiLinkItem[] | Promise<WikiLinkItem[]>;
  onClick?: (target: string) => void;
}
```

#### `EmbedProvider`

Providers for embedding custom URLs or custom line syntaxes as an iframe or custom DOM element. Built-in embeds (`youtube`, `x`, `docswell`, `slideshare`, `speakerdeck`, `codepen`, `codesandbox`, `figma`, `spotify`, `vimeo`, `loom`) are implemented as `EmbedProvider`s as well; passing a provider with the same `name` replaces or disables (`match: () => null`) it. `builtinEmbeds` and `builtinEmbedProviders` are also exported.

```ts
interface EmbedProvider {
  name?: string;
  match: (line: string) => IframeEmbedResult | CustomEmbedResult | null | undefined;
}

interface IframeEmbedResult {
  provider?: string;
  embedUrl: string;
  aspectRatio?: string;
  defaultHeight?: number;
}

interface CustomEmbedResult {
  provider?: string;
  defaultHeight?: number;
  render: (
    container: HTMLElement,
    context: EmbedRenderContext,
  ) => HTMLElement | (() => void) | void;
  destroy?: (container: HTMLElement) => void;
}
```

#### `MyEdit`

| Method                                   | Description                                                  |
| :--------------------------------------- | :----------------------------------------------------------- |
| `getValue(): string`                     | Get the current Markdown text                                |
| `setValue(value: string): void`          | Set the Markdown text                                        |
| `setTheme(theme: MyEditTheme): void`     | Switch the theme                                             |
| `setReadOnly(readOnly: boolean): void`   | Toggle read-only mode                                        |
| `setIndent(indent: IndentOptions): void` | Update indentation style and width                           |
| `getCursorPosition(): CursorPosition`    | Get the current cursor position (`line`, `column`, `offset`) |
| `getSelection(): MyEditSelection`        | Get the current selection range (`from`, `to`, `text`)       |
| `insertText(text: string): void`         | Insert text at the current cursor position                   |
| `focus(): void`                          | Focus the editor                                             |
| `destroy(): void`                        | Destroy the editor and release DOM elements and listeners    |

## Shortcuts & Slash Commands

### Keyboard Shortcuts

| Key                                     | Action                    |
| :-------------------------------------- | :------------------------ |
| `Cmd/Ctrl + B`                          | Bold (`**...**`)          |
| `Cmd/Ctrl + I`                          | Italic (`*...*`)          |
| `Cmd/Ctrl + E`                          | Inline code (`` `...` ``) |
| `Cmd/Ctrl + Shift + S`                  | Strikethrough (`~~...~~`) |
| `Cmd/Ctrl + Shift + H`                  | Highlight (`==...==`)     |
| `Cmd/Ctrl + K`                          | Link (`[text](url)`)      |
| `Cmd/Ctrl + F`                          | Search & replace          |
| `Cmd/Ctrl + Z` / `Cmd/Ctrl + Shift + Z` | Undo / Redo               |

### Slash Commands (`/`)

`/h1`–`/h6`, `/bullet`, `/number`, `/task`, `/image`, `/code`, `/mermaid`, `/math`, `/table`, `/quote`, `/note`, `/tip`, `/important`, `/warning`, `/caution`, `/hr`

## Theme Customization

You can customize colors, fonts, and max width by overriding the CSS custom properties on `.myedit-root`.

```css
.myedit-root {
  --myedit-bg: #ffffff;
  --myedit-fg: #1c1c1e;
  --myedit-accent: #2563eb;
  --myedit-link: #2563eb;
  --myedit-max-width: 780px;
}
```

## License

myedit is released under the [MIT License](LICENSE).
