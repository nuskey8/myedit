import { useRef, useState } from "preact/hooks";
import { MyEditEditor } from "@myedit/preact";
import type { CursorPosition, MyEdit, MyEditTheme } from "@myedit/core";
import "@myedit/core/styles.css";
import { SAMPLE_MARKDOWN } from "./sample.ts";

function IconLock({ locked }: { locked: boolean }) {
  return locked ? (
    <svg
      class="demo-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  ) : (
    <svg
      class="demo-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 9.9-1" />
    </svg>
  );
}

function IconRotateCcw() {
  return (
    <svg
      class="demo-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function IconTheme({ dark }: { dark: boolean }) {
  return dark ? (
    <svg
      class="demo-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </svg>
  ) : (
    <svg
      class="demo-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}

const DEMO_PAGES = [
  { title: "WikiLink", detail: "docs/wikilink.md" },
  { title: "Getting Started", detail: "docs/getting-started.md" },
  { title: "Architecture", detail: "docs/architecture.md" },
  { title: "Shortcuts", detail: "docs/shortcuts.md" },
];

const DEMO_PAGE_SET = new Set(DEMO_PAGES.map((p) => p.title.toLowerCase()));

export function App() {
  const editorRef = useRef<MyEdit | null>(null);

  const [theme, setTheme] = useState<MyEditTheme>("light");
  const [readOnly, setReadOnly] = useState(false);
  const [cursor, setCursor] = useState<CursorPosition>({ line: 1, column: 1, offset: 0 });
  const [stats, setStats] = useState(() => ({
    chars: SAMPLE_MARKDOWN.length,
    lines: SAMPLE_MARKDOWN.split("\n").length,
  }));

  const toggleTheme = () => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  };

  const toggleReadOnly = () => {
    setReadOnly((prev) => !prev);
  };

  const resetSample = () => {
    editorRef.current?.setValue(SAMPLE_MARKDOWN);
    editorRef.current?.focus();
  };

  return (
    <div class={`demo-shell ${theme === "dark" ? "demo-dark" : "demo-light"}`}>
      <header class="demo-header">
        <span class="demo-title">myedit</span>
        <div class="demo-actions">
          <button
            type="button"
            class={`demo-icon-btn ${readOnly ? "is-active" : ""}`}
            onClick={toggleReadOnly}
            aria-label="Toggle read-only"
          >
            <IconLock locked={readOnly} />
          </button>
          <button
            type="button"
            class="demo-icon-btn"
            onClick={resetSample}
            aria-label="Reset sample"
          >
            <IconRotateCcw />
          </button>
          <button
            type="button"
            class="demo-icon-btn"
            onClick={toggleTheme}
            aria-label="Toggle theme"
          >
            <IconTheme dark={theme === "dark"} />
          </button>
        </div>
      </header>

      <main class="demo-editor-host">
        <MyEditEditor
          class="demo-editor-inner"
          editorRef={editorRef}
          defaultValue={SAMPLE_MARKDOWN}
          theme={theme}
          readOnly={readOnly}
          placeholder="Write Markdown here..."
          wikilink={{
            resolve: (target) => DEMO_PAGE_SET.has(target.toLowerCase()),
            complete: (query) => {
              const q = query.toLowerCase();
              return DEMO_PAGES.filter((p) => p.title.toLowerCase().includes(q));
            },
          }}
          onChange={(value) => {
            setStats({
              chars: value.length,
              lines: value.split("\n").length,
            });
          }}
          onCursorChange={(pos) => {
            setCursor(pos);
          }}
        />
      </main>

      <footer class="demo-statusbar">
        <span>
          Ln {cursor.line}, Col {cursor.column}
        </span>
        <span>
          {stats.lines} lines · {stats.chars} chars
        </span>
      </footer>
    </div>
  );
}
