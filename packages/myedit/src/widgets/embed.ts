import { EditorView, WidgetType } from "@codemirror/view";
import { indentBlockWidget } from "../extensions/block-indent.ts";
import { createCodeToggleButton, shouldIgnoreWidgetEvent } from "../extensions/source-toggle.ts";
import type { EmbedMatchResult, EmbedProvider, EmbedRenderContext } from "../types.ts";

export interface EmbedInfo {
  provider: string;
  embedUrl: string;
  tweetId?: string;
  aspectRatio?: string;
  defaultHeight: number;
}

const embedDestroyCallbacks = new WeakMap<HTMLElement, () => void>();

function tryParseHttpUrl(
  raw: string,
): { url: string; parsed: URL; host: string; path: string } | null {
  const url = raw.trim();
  if (!/^https?:\/\//i.test(url) || /\s/.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
  return { url, parsed, host, path: parsed.pathname };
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

function matchTweetId(line: string): string | null {
  const info = tryParseHttpUrl(line);
  if (!info || (info.host !== "x.com" && info.host !== "twitter.com")) return null;
  const tweetMatch = /^\/[^/]+\/status\/(\d+)/.exec(info.path);
  return tweetMatch ? tweetMatch[1] : null;
}

export const builtinEmbeds = {
  youtube: {
    name: "youtube",
    match(line: string) {
      const info = tryParseHttpUrl(line);
      if (!info) return null;
      if (info.host === "youtube.com" || info.host === "m.youtube.com") {
        const v = info.parsed.searchParams.get("v");
        if (v) {
          return {
            provider: "YouTube",
            embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(v)}`,
            aspectRatio: "16 / 9",
            defaultHeight: 380,
          };
        }
        const shortsOrEmbed = /^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]+)/.exec(info.path);
        if (shortsOrEmbed) {
          return {
            provider: "YouTube",
            embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(shortsOrEmbed[1])}`,
            aspectRatio: "16 / 9",
            defaultHeight: 380,
          };
        }
      }
      if (info.host === "youtu.be") {
        const id = info.path.slice(1).split("/")[0];
        if (id) {
          return {
            provider: "YouTube",
            embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(id)}`,
            aspectRatio: "16 / 9",
            defaultHeight: 380,
          };
        }
      }
      return null;
    },
  },
  x: {
    name: "x",
    match(line: string) {
      const tweetId = matchTweetId(line);
      if (!tweetId) return null;
      return {
        provider: "X",
        defaultHeight: 260,
        render(container: HTMLElement, context: EmbedRenderContext) {
          const tweetContainer = document.createElement("div");
          tweetContainer.className = "myedit-embed-tweet";
          container.appendChild(tweetContainer);

          void loadTwitterWidgets().then((twttr) => {
            if (container.isConnected && twttr?.widgets) {
              void twttr.widgets.createTweet(tweetId, tweetContainer, {
                dnt: true,
                theme: context.theme,
              });
            }
          });
        },
      };
    },
  },
  docswell: {
    name: "docswell",
    match(line: string) {
      const info = tryParseHttpUrl(line);
      if (!info || info.host !== "docswell.com") return null;
      const slideMatch = /^\/s\/[^/]+\/([A-Za-z0-9]+)/.exec(info.path);
      if (slideMatch) {
        return {
          provider: "Docswell",
          embedUrl: `https://www.docswell.com/slide/${encodeURIComponent(slideMatch[1])}/embed`,
          aspectRatio: "16 / 9",
          defaultHeight: 420,
        };
      }
      const directEmbed = /^\/slide\/([A-Za-z0-9]+)\/embed/.exec(info.path);
      if (directEmbed) {
        return {
          provider: "Docswell",
          embedUrl: info.url,
          aspectRatio: "16 / 9",
          defaultHeight: 420,
        };
      }
      return null;
    },
  },
  slideshare: {
    name: "slideshare",
    match(line: string) {
      const info = tryParseHttpUrl(line);
      if (!info || info.host !== "slideshare.net") return null;
      const embedMatch = /^\/slideshow\/embed_code\/key\/([A-Za-z0-9]+)/.exec(info.path);
      if (embedMatch) {
        return {
          provider: "SlideShare",
          embedUrl: `https://www.slideshare.net/slideshow/embed_code/key/${embedMatch[1]}`,
          aspectRatio: "16 / 9",
          defaultHeight: 420,
        };
      }
      return null;
    },
  },
  speakerdeck: {
    name: "speakerdeck",
    match(line: string) {
      const info = tryParseHttpUrl(line);
      if (!info || info.host !== "speakerdeck.com") return null;
      const playerMatch = /^\/player\/([A-Za-z0-9]+)/.exec(info.path);
      if (playerMatch) {
        return {
          provider: "Speaker Deck",
          embedUrl: `https://speakerdeck.com/player/${playerMatch[1]}`,
          aspectRatio: "16 / 9",
          defaultHeight: 420,
        };
      }
      return null;
    },
  },
  codepen: {
    name: "codepen",
    match(line: string) {
      const info = tryParseHttpUrl(line);
      if (!info || info.host !== "codepen.io") return null;
      const penMatch = /^\/([^/]+(?:\/[^/]+)?)\/pen\/([A-Za-z0-9_-]+)/.exec(info.path);
      if (penMatch) {
        return {
          provider: "CodePen",
          embedUrl: `https://codepen.io/${penMatch[1]}/embed/${penMatch[2]}?default-tab=result`,
          defaultHeight: 380,
        };
      }
      return null;
    },
  },
  codesandbox: {
    name: "codesandbox",
    match(line: string) {
      const info = tryParseHttpUrl(line);
      if (!info || info.host !== "codesandbox.io") return null;
      const csbMatch = /^\/(?:s|p\/sandbox)\/([A-Za-z0-9_-]+)/.exec(info.path);
      if (csbMatch) {
        return {
          provider: "CodeSandbox",
          embedUrl: `https://codesandbox.io/embed/${csbMatch[1]}`,
          defaultHeight: 420,
        };
      }
      return null;
    },
  },
  figma: {
    name: "figma",
    match(line: string) {
      const info = tryParseHttpUrl(line);
      if (!info || info.host !== "figma.com") return null;
      if (/^\/(?:file|design|proto|board)\//.test(info.path)) {
        return {
          provider: "Figma",
          embedUrl: `https://www.figma.com/embed?embed_host=myedit&url=${encodeURIComponent(info.url)}`,
          aspectRatio: "16 / 9",
          defaultHeight: 420,
        };
      }
      return null;
    },
  },
  spotify: {
    name: "spotify",
    match(line: string) {
      const info = tryParseHttpUrl(line);
      if (!info || info.host !== "open.spotify.com") return null;
      const spMatch = /^\/(track|album|playlist|episode|show)\/([A-Za-z0-9]+)/.exec(info.path);
      if (spMatch) {
        return {
          provider: "Spotify",
          embedUrl: `https://open.spotify.com/embed/${spMatch[1]}/${spMatch[2]}`,
          defaultHeight: spMatch[1] === "track" ? 80 : 352,
        };
      }
      return null;
    },
  },
  vimeo: {
    name: "vimeo",
    match(line: string) {
      const info = tryParseHttpUrl(line);
      if (!info || info.host !== "vimeo.com") return null;
      const vimeoMatch = /^\/(\d+)/.exec(info.path);
      if (vimeoMatch) {
        return {
          provider: "Vimeo",
          embedUrl: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
          aspectRatio: "16 / 9",
          defaultHeight: 380,
        };
      }
      return null;
    },
  },
  loom: {
    name: "loom",
    match(line: string) {
      const info = tryParseHttpUrl(line);
      if (!info || info.host !== "loom.com") return null;
      const loomMatch = /^\/share\/([A-Za-z0-9]+)/.exec(info.path);
      if (loomMatch) {
        return {
          provider: "Loom",
          embedUrl: `https://www.loom.com/embed/${loomMatch[1]}`,
          aspectRatio: "16 / 9",
          defaultHeight: 380,
        };
      }
      return null;
    },
  },
} satisfies Record<string, EmbedProvider>;

export const builtinEmbedProviders: readonly EmbedProvider[] = Object.values(builtinEmbeds);

export function resolveEmbedProviders(
  customProviders: readonly EmbedProvider[] = [],
): EmbedProvider[] {
  if (customProviders.length === 0) {
    return [...builtinEmbedProviders];
  }
  const overriddenNames = new Set<string>();
  for (const p of customProviders) {
    if (p.name) {
      overriddenNames.add(p.name);
    }
  }
  if (overriddenNames.size === 0) {
    return [...customProviders, ...builtinEmbedProviders];
  }
  return [
    ...customProviders,
    ...builtinEmbedProviders.filter((p) => !p.name || !overriddenNames.has(p.name)),
  ];
}

export interface EmbedMatch {
  providerIndex: number;
  providerName?: string;
  result: EmbedMatchResult;
}

export function matchEmbed(line: string, providers: readonly EmbedProvider[]): EmbedMatch | null {
  for (let i = 0; i < providers.length; i++) {
    const provider = providers[i];
    const result = provider.match(line);
    if (result) {
      return { providerIndex: i, providerName: provider.name, result };
    }
  }
  return null;
}

export function parseEmbedUrl(rawUrl: string): EmbedInfo | null {
  const url = rawUrl.trim();
  const tweetId = matchTweetId(url);
  if (tweetId) {
    return {
      provider: "X",
      embedUrl: url,
      tweetId,
      defaultHeight: 260,
    };
  }
  const matched = matchEmbed(url, builtinEmbedProviders);
  if (!matched || !("embedUrl" in matched.result)) return null;
  return {
    provider: matched.result.provider ?? matched.providerName ?? "Embed",
    embedUrl: matched.result.embedUrl,
    aspectRatio: matched.result.aspectRatio,
    defaultHeight: matched.result.defaultHeight ?? 360,
  };
}

export class EmbedWidget extends WidgetType {
  constructor(
    private readonly rawText: string,
    private readonly match: EmbedMatch,
    private readonly pos: number,
    private readonly lineNumber: number,
  ) {
    super();
  }

  override get estimatedHeight(): number {
    const { result } = this.match;
    if (typeof result.defaultHeight === "number") {
      return result.defaultHeight;
    }
    return "embedUrl" in result ? 360 : 200;
  }

  override eq(other: EmbedWidget): boolean {
    return (
      this.rawText === other.rawText &&
      this.pos === other.pos &&
      this.lineNumber === other.lineNumber &&
      this.match.providerIndex === other.match.providerIndex &&
      this.match.providerName === other.match.providerName
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "myedit-embed-block myedit-hover-block";
    indentBlockWidget(wrapper, view.state, this.pos);
    wrapper.setAttribute("data-myedit-widget", "embed");

    const cleanups: Array<() => void> = [];

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        if (wrapper.isConnected) {
          view.requestMeasure();
        }
      });
      ro.observe(wrapper);
      cleanups.push(() => ro.disconnect());
    }

    const { result } = this.match;
    if ("embedUrl" in result) {
      const frameWrap = document.createElement("div");
      frameWrap.className = "myedit-embed-frame-wrap";
      if (result.aspectRatio) {
        frameWrap.style.aspectRatio = result.aspectRatio;
      } else {
        frameWrap.style.height = `${result.defaultHeight ?? 360}px`;
      }

      const iframe = document.createElement("iframe");
      iframe.src = result.embedUrl;
      iframe.className = "myedit-embed-iframe";
      iframe.loading = "lazy";
      iframe.setAttribute("allowfullscreen", "true");
      iframe.setAttribute(
        "allow",
        "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture",
      );
      frameWrap.appendChild(iframe);
      wrapper.appendChild(frameWrap);
    } else {
      const customContainer = document.createElement("div");
      customContainer.className = "myedit-embed-custom";
      wrapper.appendChild(customContainer);

      const isDark = view.dom.closest(".myedit-root")?.getAttribute("data-theme") === "dark";
      const context: EmbedRenderContext = {
        text: this.rawText,
        theme: isDark ? "dark" : "light",
        pos: this.pos,
        lineNumber: this.lineNumber,
      };
      const rendered = result.render(customContainer, context);
      if (typeof rendered === "function") {
        cleanups.push(rendered);
      } else if (
        rendered &&
        typeof HTMLElement !== "undefined" &&
        rendered instanceof HTMLElement
      ) {
        if (rendered.parentNode !== customContainer) {
          customContainer.appendChild(rendered);
        }
      }
      if (result.destroy) {
        const destroyFn = result.destroy;
        cleanups.push(() => destroyFn(customContainer));
      }
    }

    wrapper.appendChild(createCodeToggleButton(view, this.lineNumber, this.pos));

    if (cleanups.length > 0) {
      embedDestroyCallbacks.set(wrapper, () => {
        for (const fn of cleanups) {
          fn();
        }
      });
    }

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
