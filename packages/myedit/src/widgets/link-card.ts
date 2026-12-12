import { Facet } from "@codemirror/state";
import { type EditorView, WidgetType } from "@codemirror/view";
import OCTICON_FORK_SVG from "../assets/icons/octicons/repo-forked.svg";
import OCTICON_REPO_SVG from "../assets/icons/octicons/repo.svg";
import OCTICON_STAR_SVG from "../assets/icons/octicons/star.svg";
import { indentBlockWidget } from "../extensions/block-indent.ts";
import { createCodeToggleButton, shouldIgnoreWidgetEvent } from "../extensions/source-toggle.ts";
import type { LinkMetadataResolver } from "../types.ts";

export const linkMetadataResolverFacet = Facet.define<
  LinkMetadataResolver,
  LinkMetadataResolver | undefined
>({ combine: (values) => values[values.length - 1] });

const destroyedLinkCards = new WeakSet<HTMLElement>();

interface GitHubRepoData {
  fullName: string;
  description: string | null;
  stars: number;
  forks: number;
  language: string | null;
}

const ghRepoCache = new Map<string, GitHubRepoData | null>();

// GitHub Linguist language colors
const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: "#3178c6",
  JavaScript: "#f1e05a",
  Python: "#3572A5",
  Rust: "#dea584",
  Go: "#00ADD8",
  Java: "#b07219",
  C: "#555555",
  "C++": "#f34b7d",
  "C#": "#178600",
  Ruby: "#701516",
  PHP: "#4F5D95",
  Swift: "#F05138",
  Kotlin: "#A97BFF",
  Dart: "#00B4AB",
  HTML: "#e34c26",
  CSS: "#563d7c",
  SCSS: "#c6538c",
  Shell: "#89e051",
  Vue: "#41b883",
  Svelte: "#ff3e00",
  Zig: "#ec915c",
  OCaml: "#ef7a08",
  Nix: "#7e7eff",
  Lua: "#000080",
  Elixir: "#6e4a7e",
  Haskell: "#5e5086",
  Scala: "#c22d40",
  R: "#198CE7",
  Markdown: "#083fa1",
  MoonBit: "#b92b82",
};

export function parseGitHubRepo(url: string): { owner: string; repo: string } | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host !== "github.com") return null;
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length !== 2) return null;
    const [owner, repo] = parts;
    const reserved = new Set([
      "settings",
      "notifications",
      "explore",
      "marketplace",
      "topics",
      "trending",
      "collections",
      "events",
      "sponsors",
      "orgs",
      "features",
      "enterprise",
      "pricing",
      "login",
      "signup",
      "search",
      "about",
    ]);
    if (reserved.has(owner.toLowerCase())) return null;
    return { owner, repo: repo.replace(/\.git$/, "") };
  } catch {
    return null;
  }
}

async function fetchGitHubRepo(owner: string, repo: string): Promise<GitHubRepoData | null> {
  const key = `${owner}/${repo}`;
  if (ghRepoCache.has(key)) {
    return ghRepoCache.get(key) ?? null;
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) {
      ghRepoCache.set(key, null);
      return null;
    }
    const json = (await res.json()) as {
      full_name?: string;
      description?: string | null;
      stargazers_count?: number;
      forks_count?: number;
      language?: string | null;
    };
    const data: GitHubRepoData = {
      fullName: json.full_name ?? key,
      description: json.description ?? null,
      stars: json.stargazers_count ?? 0,
      forks: json.forks_count ?? 0,
      language: json.language ?? null,
    };
    ghRepoCache.set(key, data);
    return data;
  } catch {
    ghRepoCache.set(key, null);
    return null;
  }
}

function formatCount(count: number): string {
  if (count >= 1000) {
    return `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(count);
}

export function deriveTitleFromUrl(url: string): { title: string; hostname: string } {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.replace(/^www\./, "");
    const path = parsed.pathname.replace(/\/+$/, "");
    if (!path || path === "/") {
      return { title: hostname, hostname };
    }
    const lastSegment = decodeURIComponent(path.split("/").pop() ?? hostname)
      .replace(/[-_]+/g, " ")
      .replace(/\.\w+$/, "");
    return { title: lastSegment || hostname, hostname };
  } catch {
    return { title: url, hostname: "" };
  }
}

export class LinkCardWidget extends WidgetType {
  constructor(
    private readonly url: string,
    private readonly pos: number,
    private readonly lineNumber: number,
  ) {
    super();
  }

  override eq(other: LinkCardWidget): boolean {
    return this.url === other.url && this.pos === other.pos && this.lineNumber === other.lineNumber;
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "myedit-linkcard-block myedit-hover-block";
    indentBlockWidget(wrapper, view.state, this.pos);
    wrapper.setAttribute("data-myedit-widget", "linkcard");
    const resolveMetadata = view.state.facet(linkMetadataResolverFacet);

    const gh = parseGitHubRepo(this.url);
    if (gh) {
      const card = document.createElement("a");
      card.className = "myedit-gh-card";
      card.href = this.url;
      card.target = "_blank";
      card.rel = "noopener noreferrer";
      card.draggable = false;

      const header = document.createElement("div");
      header.className = "myedit-gh-card-header";
      header.innerHTML = OCTICON_REPO_SVG;
      const nameEl = document.createElement("span");
      nameEl.className = "myedit-gh-card-name";
      nameEl.textContent = `${gh.owner}/${gh.repo}`;
      header.appendChild(nameEl);

      const descEl = document.createElement("div");
      descEl.className = "myedit-gh-card-desc";
      descEl.textContent = this.url;

      const footer = document.createElement("div");
      footer.className = "myedit-gh-card-footer";

      card.appendChild(header);
      card.appendChild(descEl);
      card.appendChild(footer);
      wrapper.appendChild(card);
      wrapper.appendChild(createCodeToggleButton(view, this.lineNumber, this.pos));

      if (resolveMetadata) {
        void this.resolveTitle(view, wrapper, nameEl, resolveMetadata);
        return wrapper;
      }

      void fetchGitHubRepo(gh.owner, gh.repo).then((data) => {
        if (!data || !wrapper.isConnected) return;
        nameEl.textContent = data.fullName;
        descEl.textContent = data.description ?? "";
        descEl.style.display = data.description ? "" : "none";

        footer.innerHTML = "";
        if (data.language) {
          const langItem = document.createElement("span");
          langItem.className = "myedit-gh-meta-item";
          const dot = document.createElement("span");
          dot.className = "myedit-gh-lang-dot";
          dot.style.backgroundColor = LANGUAGE_COLORS[data.language] ?? "#8b949e";
          const langText = document.createElement("span");
          langText.textContent = data.language;
          langItem.appendChild(dot);
          langItem.appendChild(langText);
          footer.appendChild(langItem);
        }

        const starItem = document.createElement("span");
        starItem.className = "myedit-gh-meta-item";
        starItem.innerHTML = `${OCTICON_STAR_SVG}<span>${formatCount(data.stars)}</span>`;
        footer.appendChild(starItem);

        const forkItem = document.createElement("span");
        forkItem.className = "myedit-gh-meta-item";
        forkItem.innerHTML = `${OCTICON_FORK_SVG}<span>${formatCount(data.forks)}</span>`;
        footer.appendChild(forkItem);
      });

      return wrapper;
    }

    // Minimal Generic Link Card (matching GitHub Repo card style: favicon + title on row 1, url on row 2)
    const anchor = document.createElement("a");
    anchor.className = "myedit-linkcard";
    anchor.href = this.url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.draggable = false;

    const { title, hostname } = deriveTitleFromUrl(this.url);

    const header = document.createElement("div");
    header.className = "myedit-linkcard-header";

    if (hostname) {
      const favicon = document.createElement("img");
      favicon.className = "myedit-linkcard-favicon";
      favicon.width = 16;
      favicon.height = 16;
      favicon.alt = "";
      favicon.loading = "lazy";
      favicon.src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=32`;
      header.appendChild(favicon);
    }

    const titleEl = document.createElement("span");
    titleEl.className = "myedit-linkcard-title";
    titleEl.textContent = title;

    header.appendChild(titleEl);

    const urlEl = document.createElement("div");
    urlEl.className = "myedit-linkcard-url";
    urlEl.textContent = this.url;

    anchor.appendChild(header);
    anchor.appendChild(urlEl);
    wrapper.appendChild(anchor);
    wrapper.appendChild(createCodeToggleButton(view, this.lineNumber, this.pos));

    if (resolveMetadata) void this.resolveTitle(view, wrapper, titleEl, resolveMetadata);
    return wrapper;
  }

  private async resolveTitle(
    view: EditorView,
    wrapper: HTMLElement,
    titleElement: HTMLElement,
    resolveMetadata: LinkMetadataResolver,
  ): Promise<void> {
    let title: string | undefined;
    try {
      title = (await resolveMetadata(this.url))?.title?.trim();
    } catch {
      return;
    }
    if (title && !destroyedLinkCards.has(wrapper)) {
      titleElement.textContent = title;
      view.requestMeasure();
    }
  }

  override destroy(dom: HTMLElement): void {
    destroyedLinkCards.add(dom);
  }

  override ignoreEvent(event: Event): boolean {
    return shouldIgnoreWidgetEvent(event);
  }
}
