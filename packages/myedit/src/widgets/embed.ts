import { EditorView, WidgetType } from "@codemirror/view";
import { indentBlockWidget } from "../extensions/block-indent.ts";
import { createCodeToggleButton, shouldIgnoreWidgetEvent } from "../extensions/source-toggle.ts";

export interface EmbedInfo {
  provider: string;
  embedUrl: string;
  tweetId?: string;
  aspectRatio?: string;
  defaultHeight: number;
}

const embedDestroyCallbacks = new WeakMap<HTMLElement, () => void>();

export function parseEmbedUrl(rawUrl: string): EmbedInfo | null {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) return null;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
  const path = parsed.pathname;

  // YouTube
  if (host === "youtube.com" || host === "m.youtube.com") {
    const v = parsed.searchParams.get("v");
    if (v) {
      return {
        provider: "YouTube",
        embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(v)}`,
        aspectRatio: "16 / 9",
        defaultHeight: 380,
      };
    }
    const shortsOrEmbed = /^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]+)/.exec(path);
    if (shortsOrEmbed) {
      return {
        provider: "YouTube",
        embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(shortsOrEmbed[1])}`,
        aspectRatio: "16 / 9",
        defaultHeight: 380,
      };
    }
  }
  if (host === "youtu.be") {
    const id = path.slice(1).split("/")[0];
    if (id) {
      return {
        provider: "YouTube",
        embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(id)}`,
        aspectRatio: "16 / 9",
        defaultHeight: 380,
      };
    }
  }

  // X (Twitter)
  if (host === "x.com" || host === "twitter.com") {
    const tweetMatch = /^\/[^/]+\/status\/(\d+)/.exec(path);
    if (tweetMatch) {
      return {
        provider: "X",
        embedUrl: url,
        tweetId: tweetMatch[1],
        defaultHeight: 260,
      };
    }
  }

  // Docswell
  if (host === "docswell.com") {
    const slideMatch = /^\/s\/[^/]+\/([A-Za-z0-9]+)/.exec(path);
    if (slideMatch) {
      return {
        provider: "Docswell",
        embedUrl: `https://www.docswell.com/slide/${encodeURIComponent(slideMatch[1])}/embed`,
        aspectRatio: "16 / 9",
        defaultHeight: 420,
      };
    }
    const directEmbed = /^\/slide\/([A-Za-z0-9]+)\/embed/.exec(path);
    if (directEmbed) {
      return {
        provider: "Docswell",
        embedUrl: url,
        aspectRatio: "16 / 9",
        defaultHeight: 420,
      };
    }
  }

  // SlideShare (direct embed URLs only)
  if (host === "slideshare.net") {
    const embedMatch = /^\/slideshow\/embed_code\/key\/([A-Za-z0-9]+)/.exec(path);
    if (embedMatch) {
      return {
        provider: "SlideShare",
        embedUrl: `https://www.slideshare.net/slideshow/embed_code/key/${embedMatch[1]}`,
        aspectRatio: "16 / 9",
        defaultHeight: 420,
      };
    }
  }

  // Speaker Deck
  if (host === "speakerdeck.com") {
    const playerMatch = /^\/player\/([A-Za-z0-9]+)/.exec(path);
    if (playerMatch) {
      return {
        provider: "Speaker Deck",
        embedUrl: `https://speakerdeck.com/player/${playerMatch[1]}`,
        aspectRatio: "16 / 9",
        defaultHeight: 420,
      };
    }
  }

  // CodePen
  if (host === "codepen.io") {
    const penMatch = /^\/([^/]+(?:\/[^/]+)?)\/pen\/([A-Za-z0-9_-]+)/.exec(path);
    if (penMatch) {
      return {
        provider: "CodePen",
        embedUrl: `https://codepen.io/${penMatch[1]}/embed/${penMatch[2]}?default-tab=result`,
        defaultHeight: 380,
      };
    }
  }

  // CodeSandbox
  if (host === "codesandbox.io") {
    const csbMatch = /^\/(?:s|p\/sandbox)\/([A-Za-z0-9_-]+)/.exec(path);
    if (csbMatch) {
      return {
        provider: "CodeSandbox",
        embedUrl: `https://codesandbox.io/embed/${csbMatch[1]}`,
        defaultHeight: 420,
      };
    }
  }

  // Figma
  if (host === "figma.com") {
    if (/^\/(?:file|design|proto|board)\//.test(path)) {
      return {
        provider: "Figma",
        embedUrl: `https://www.figma.com/embed?embed_host=myedit&url=${encodeURIComponent(url)}`,
        aspectRatio: "16 / 9",
        defaultHeight: 420,
      };
    }
  }

  // Spotify
  if (host === "open.spotify.com") {
    const spMatch = /^\/(track|album|playlist|episode|show)\/([A-Za-z0-9]+)/.exec(path);
    if (spMatch) {
      return {
        provider: "Spotify",
        embedUrl: `https://open.spotify.com/embed/${spMatch[1]}/${spMatch[2]}`,
        defaultHeight: spMatch[1] === "track" ? 80 : 352,
      };
    }
  }

  // Vimeo
  if (host === "vimeo.com") {
    const vimeoMatch = /^\/(\d+)/.exec(path);
    if (vimeoMatch) {
      return {
        provider: "Vimeo",
        embedUrl: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
        aspectRatio: "16 / 9",
        defaultHeight: 380,
      };
    }
  }

  // Loom
  if (host === "loom.com") {
    const loomMatch = /^\/share\/([A-Za-z0-9]+)/.exec(path);
    if (loomMatch) {
      return {
        provider: "Loom",
        embedUrl: `https://www.loom.com/embed/${loomMatch[1]}`,
        aspectRatio: "16 / 9",
        defaultHeight: 380,
      };
    }
  }

  return null;
}

interface TwitterWidgets {
  widgets?: {
    createTweet: (
      id: string,
      el: HTMLElement,
      options?: Record<string, unknown>,
    ) => Promise<HTMLElement | undefined>;
  };
}

let twitterScriptPromise: Promise<TwitterWidgets | null> | null = null;

function loadTwitterWidgets(): Promise<TwitterWidgets | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const w = window as unknown as { twttr?: TwitterWidgets };
  if (w.twttr?.widgets) return Promise.resolve(w.twttr);
  if (twitterScriptPromise) return twitterScriptPromise;

  twitterScriptPromise = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://platform.twitter.com/widgets.js";
    script.async = true;
    script.onload = () => resolve((window as unknown as { twttr?: TwitterWidgets }).twttr ?? null);
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });
  return twitterScriptPromise;
}

export class EmbedWidget extends WidgetType {
  constructor(
    private readonly url: string,
    private readonly info: EmbedInfo,
    private readonly pos: number,
    private readonly lineNumber: number,
  ) {
    super();
  }

  override get estimatedHeight(): number {
    return this.info.defaultHeight;
  }

  override eq(other: EmbedWidget): boolean {
    return this.url === other.url && this.pos === other.pos && this.lineNumber === other.lineNumber;
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "myedit-embed-block myedit-hover-block";
    indentBlockWidget(wrapper, view.state, this.pos);
    wrapper.setAttribute("data-myedit-widget", "embed");

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        if (wrapper.isConnected) {
          view.requestMeasure();
        }
      });
      ro.observe(wrapper);
      embedDestroyCallbacks.set(wrapper, () => ro.disconnect());
    }

    if (this.info.tweetId) {
      const tweetContainer = document.createElement("div");
      tweetContainer.className = "myedit-embed-tweet";
      wrapper.appendChild(tweetContainer);
      wrapper.appendChild(createCodeToggleButton(view, this.lineNumber, this.pos));

      const isDark = view.dom.closest(".myedit-root")?.getAttribute("data-theme") === "dark";
      void loadTwitterWidgets().then((twttr) => {
        if (wrapper.isConnected && twttr?.widgets && this.info.tweetId) {
          void twttr.widgets.createTweet(this.info.tweetId, tweetContainer, {
            dnt: true,
            theme: isDark ? "dark" : "light",
          });
        }
      });
      return wrapper;
    }

    const frameWrap = document.createElement("div");
    frameWrap.className = "myedit-embed-frame-wrap";
    if (this.info.aspectRatio) {
      frameWrap.style.aspectRatio = this.info.aspectRatio;
    } else {
      frameWrap.style.height = `${this.info.defaultHeight}px`;
    }

    const iframe = document.createElement("iframe");
    iframe.src = this.info.embedUrl;
    iframe.className = "myedit-embed-iframe";
    iframe.loading = "lazy";
    iframe.setAttribute("allowfullscreen", "true");
    iframe.setAttribute(
      "allow",
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture",
    );
    frameWrap.appendChild(iframe);
    wrapper.appendChild(frameWrap);
    wrapper.appendChild(createCodeToggleButton(view, this.lineNumber, this.pos));

    return wrapper;
  }

  override destroy(dom: HTMLElement): void {
    embedDestroyCallbacks.get(dom)?.();
    embedDestroyCallbacks.delete(dom);
  }

  override ignoreEvent(event: Event): boolean {
    return shouldIgnoreWidgetEvent(event);
  }
}
