# myedit

A lightweight WYSIWYG Markdown editor library with an Obsidian-like live preview.

[English](README.md) | 日本語

myeditはObsidian-likeなLive Previewを備えた、軽量なMarkdownエディタライブラリです。CodeMirror 6をベースとしたフレームワーク非依存のコアと、React / Preact / Vue / Svelte向けのアダプタを提供しています。

## 特徴

- UIフレームワーク非依存
  - React / Preact / Vue / Svelte対応のアダプタ
- GitHub Flavored Markdown (GFM) 対応
- Mermaid、数式のレンダリングに対応
- インタラクティブなテーブルエディタ
- 主要なサービスの埋め込み
  - YouTube / X (Twitter) / Docswell / SlideShare / Speaker Deck / CodePen / CodeSandbox / Figma / Spotify / Vimeo / Loom
- GitHubリポジトリのカード・汎用リンクカード
- WikiLink記法、 `[[` による補完
- スラッシュコマンド `/` による補完

## パッケージ構成

| パッケージ       | npm                                                                                                 | 説明                                    |
| :--------------- | :-------------------------------------------------------------------------------------------------- | :-------------------------------------- |
| `@myedit/core`   | [![npm](https://img.shields.io/npm/v/@myedit/core)](https://www.npmjs.com/package/@myedit/core)     | フレームワーク非依存のコアライブラリ    |
| `@myedit/react`  | [![npm](https://img.shields.io/npm/v/@myedit/react)](https://www.npmjs.com/package/@myedit/react)   | React 用コンポーネント & フック         |
| `@myedit/preact` | [![npm](https://img.shields.io/npm/v/@myedit/preact)](https://www.npmjs.com/package/@myedit/preact) | Preact 用コンポーネント & フック        |
| `@myedit/vue`    | [![npm](https://img.shields.io/npm/v/@myedit/vue)](https://www.npmjs.com/package/@myedit/vue)       | Vue 3 用コンポーネント & コンポーザブル |
| `@myedit/svelte` | [![npm](https://img.shields.io/npm/v/@myedit/svelte)](https://www.npmjs.com/package/@myedit/svelte) | Svelte 用アクション                     |

## インストール

```bash
npm add @myedit/core

npm add @myedit/react
npm add @myedit/preact
npm add @myedit/vue
npm add @myedit/svelte
```

## クイックスタート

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

## API リファレンス

### `createMyEdit(container, options?)`

#### `MyEditOptions`

| オプション            | 型                              | デフォルト                   | 説明                                       |
| :-------------------- | :------------------------------ | :--------------------------- | :----------------------------------------- |
| `value`               | `string`                        | `''`                         | Markdown テキスト                          |
| `theme`               | `'light' \| 'dark' \| 'auto'`   | `'auto'`                     | カラーテーマ                               |
| `placeholder`         | `string`                        | `undefined`                  | 空のときに表示するプレースホルダ           |
| `readOnly`            | `boolean`                       | `false`                      | 読み取り専用モード                         |
| `indent`              | `IndentOptions`                 | `{ type: 'space', size: 4 }` | インデント種別 (`'space'` \| `'tab'`) と幅 |
| `features`            | `MyEditFeatures`                | すべて `true`                | 各記法・コマンド・機能の有効 / 無効設定    |
| `wikilink`            | `WikiLinkOptions`               | `undefined`                  | WikiLink の解決・補完・クリック設定        |
| `embeds`              | `EmbedProvider[]`               | `undefined`                  | 独自形式の埋め込みプロバイダ               |
| `resolveUrl`          | `UrlResolver`                   | `undefined`                  | 表示時に画像とリンクの URL を変換          |
| `resolveLinkMetadata` | `LinkMetadataResolver`          | `undefined`                  | リンクカードのメタデータを取得             |
| `extensions`          | `Extension`                     | `undefined`                  | 追加の CodeMirror 拡張                     |
| `onChange`            | `(value: string) => void`       | `undefined`                  | ドキュメント変更時のコールバック           |
| `onCursorChange`      | `(pos: CursorPosition) => void` | `undefined`                  | カーソル位置変更時のコールバック           |

#### CodeMirror 拡張

エディタ作成時に CodeMirror 拡張を単体または配列で指定できます。同じ優先順位では、指定した拡張が組み込みの拡張より先に適用されます。優先順位を明示するには CodeMirror の `Prec` を使います。

```ts
createMyEdit(container, {
  extensions: [customSearchPanel, customKeymap],
});
```

#### `UrlResolver`

画像やリンクのパスを表示時に変換する同期コールバックです。Markdown の本文はそのまま保存されます。元の URL を使う場合は `undefined` を返します。

```ts
createMyEdit(container, {
  resolveUrl: (url) => (url.startsWith("./assets/") ? resolveAssetUrl(url) : undefined),
});
```

#### `LinkMetadataResolver`

`resolveUrl` 適用後のリンク先を受け取り、タイトルを同期または非同期で返せます。カードはまず URL から生成したタイトルを表示し、タイトルが得られない場合や取得に失敗した場合はその表示を使います。リゾルバを指定すると、GitHub カードのメタデータ取得もホスト側が担当します。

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
  type?: "space" | "tab"; // デフォルト: "space"
  size?: number; // デフォルト: 4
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

独自URLや独自記法をiframeまたは任意のDOM要素として埋め込むためのプロバイダです。組み込みの埋め込み（`youtube`, `x`, `docswell`, `slideshare`, `speakerdeck`, `codepen`, `codesandbox`, `figma`, `spotify`, `vimeo`, `loom`）も同じ仕組みで実装されており、同じ `name` を指定すると個別に差し替え・無効化（`match: () => null`）できます。`builtinEmbeds` / `builtinEmbedProviders` もエクスポートしています。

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

| メソッド                                 | 説明                                                   |
| :--------------------------------------- | :----------------------------------------------------- |
| `getValue(): string`                     | 現在の Markdown テキストを取得                         |
| `setValue(value: string): void`          | Markdown テキストを設定                                |
| `setTheme(theme: MyEditTheme): void`     | テーマを切替                                           |
| `setReadOnly(readOnly: boolean): void`   | 読み取り専用かどうかを切替                             |
| `setIndent(indent: IndentOptions): void` | インデント種別・幅を更新                               |
| `getCursorPosition(): CursorPosition`    | 現在のカーソル位置 (`line`, `column`, `offset`) を取得 |
| `getSelection(): MyEditSelection`        | 現在の選択範囲 (`from`, `to`, `text`) を取得           |
| `insertText(text: string): void`         | 現在のカーソル位置にテキストを挿入                     |
| `focus(): void`                          | エディタにフォーカスを当てる                           |
| `destroy(): void`                        | エディタを破棄し DOM・リスナーを解放                   |

## ショートカット & スラッシュコマンド

### キーボードショートカット

| キー                                    | 動作                           |
| :-------------------------------------- | :----------------------------- |
| `Cmd/Ctrl + B`                          | 太字 (`**...**`)               |
| `Cmd/Ctrl + I`                          | 斜体 (`*...*`)                 |
| `Cmd/Ctrl + E`                          | インラインコード (`` `...` ``) |
| `Cmd/Ctrl + Shift + S`                  | 取り消し線 (`~~...~~`)         |
| `Cmd/Ctrl + Shift + H`                  | ハイライト (`==...==`)         |
| `Cmd/Ctrl + K`                          | リンク (`[text](url)`)         |
| `Cmd/Ctrl + F`                          | 検索・置換                     |
| `Cmd/Ctrl + Z` / `Cmd/Ctrl + Shift + Z` | Undo / Redo                    |

### スラッシュコマンド (`/`)

`/h1`〜`/h6`, `/bullet`, `/number`, `/task`, `/image`, `/code`, `/mermaid`, `/math`, `/table`, `/quote`, `/note`, `/tip`, `/important`, `/warning`, `/caution`, `/hr`

## テーマのカスタマイズ

`.myedit-root` の CSS カスタムプロパティを上書きすることで、配色・フォント・最大幅をカスタマイズできます。

```css
.myedit-root {
  --myedit-bg: #ffffff;
  --myedit-fg: #1c1c1e;
  --myedit-accent: #2563eb;
  --myedit-link: #2563eb;
  --myedit-max-width: 780px;
}
```

## ライセンス

myeditは[MIT License](LICENSE)の下で公開されています。
