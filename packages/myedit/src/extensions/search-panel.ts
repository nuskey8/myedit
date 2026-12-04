import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import type { EditorView, Panel, ViewUpdate } from "@codemirror/view";

function countMatches(view: EditorView, query: SearchQuery): { current: number; total: number } {
  if (!query.search || !query.valid) return { current: 0, total: 0 };
  const cursor = query.getCursor(view.state.doc);
  const head = view.state.selection.main.head;
  let total = 0;
  let current = 0;
  let next = cursor.next();
  while (!next.done) {
    total++;
    if (next.value.from <= head && head <= next.value.to) {
      current = total;
    } else if (current === 0 && next.value.from >= head) {
      current = total;
    }
    if (total > 9999) break;
    next = cursor.next();
  }
  return { current, total };
}

export function createZedSearchPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "myedit-search-panel";

  let showReplace = false;

  // --- Row 1: Search ---
  const searchRow = document.createElement("div");
  searchRow.className = "myedit-search-row";

  const searchInputWrap = document.createElement("div");
  searchInputWrap.className = "myedit-search-input-wrap";

  const searchInput = document.createElement("input");
  searchInput.type = "text";
  searchInput.className = "myedit-search-input";
  searchInput.placeholder = "Search...";
  searchInput.setAttribute("main-field", "true");

  const caseBtn = document.createElement("button");
  caseBtn.type = "button";
  caseBtn.className = "myedit-search-opt-btn";
  caseBtn.textContent = "Aa";

  const wordBtn = document.createElement("button");
  wordBtn.type = "button";
  wordBtn.className = "myedit-search-opt-btn myedit-search-opt-word";
  wordBtn.textContent = "wd";

  const regexBtn = document.createElement("button");
  regexBtn.type = "button";
  regexBtn.className = "myedit-search-opt-btn";
  regexBtn.textContent = ".*";

  searchInputWrap.append(searchInput, caseBtn, wordBtn, regexBtn);

  const controls = document.createElement("div");
  controls.className = "myedit-search-controls";

  const toggleReplaceBtn = document.createElement("button");
  toggleReplaceBtn.type = "button";
  toggleReplaceBtn.className = "myedit-search-icon-btn";
  toggleReplaceBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4a2 2 0 0 1 2-2"/><path d="M16 10a2 2 0 0 1-2-2"/><path d="M20 2a2 2 0 0 1 2 2"/><path d="M22 8a2 2 0 0 1-2 2"/><path d="m3 7 3 3 3-3"/><path d="M6 10V5a3 3 0 0 1 3-3h1"/><rect x="2" y="14" width="8" height="8" rx="2"/></svg>';

  const divider = document.createElement("span");
  divider.className = "myedit-search-divider";

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "myedit-search-icon-btn";
  prevBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>';

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "myedit-search-icon-btn";
  nextBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';

  const countEl = document.createElement("span");
  countEl.className = "myedit-search-count";
  countEl.textContent = "0/0";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "myedit-search-icon-btn myedit-search-close";
  closeBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

  controls.append(toggleReplaceBtn, divider, prevBtn, nextBtn, countEl, closeBtn);
  searchRow.append(searchInputWrap, controls);

  // --- Row 2: Replace ---
  const replaceRow = document.createElement("div");
  replaceRow.className = "myedit-search-row myedit-replace-row";
  replaceRow.style.display = "none";

  const replaceInputWrap = document.createElement("div");
  replaceInputWrap.className = "myedit-search-input-wrap";

  const replaceInput = document.createElement("input");
  replaceInput.type = "text";
  replaceInput.className = "myedit-search-input";
  replaceInput.placeholder = "Replace with...";
  replaceInputWrap.appendChild(replaceInput);

  const replaceControls = document.createElement("div");
  replaceControls.className = "myedit-search-controls";

  const replaceOneBtn = document.createElement("button");
  replaceOneBtn.type = "button";
  replaceOneBtn.className = "myedit-search-text-btn";
  replaceOneBtn.textContent = "Replace";

  const replaceAllBtn = document.createElement("button");
  replaceAllBtn.type = "button";
  replaceAllBtn.className = "myedit-search-text-btn";
  replaceAllBtn.textContent = "All";

  replaceControls.append(replaceOneBtn, replaceAllBtn);
  replaceRow.append(replaceInputWrap, replaceControls);

  dom.append(searchRow, replaceRow);

  // --- State sync ---
  let caseSensitive = false;
  let wholeWord = false;
  let regexp = false;

  const commitQuery = (): void => {
    const query = new SearchQuery({
      search: searchInput.value,
      replace: replaceInput.value,
      caseSensitive,
      wholeWord,
      regexp,
    });
    if (!query.eq(getSearchQuery(view.state))) {
      view.dispatch({ effects: setSearchQuery.of(query) });
    }
    syncUI();
  };

  const syncUI = (): void => {
    const q = getSearchQuery(view.state);
    if (document.activeElement !== searchInput && searchInput.value !== q.search) {
      searchInput.value = q.search;
    }
    if (document.activeElement !== replaceInput && replaceInput.value !== q.replace) {
      replaceInput.value = q.replace;
    }
    caseSensitive = q.caseSensitive;
    wholeWord = q.wholeWord;
    regexp = q.regexp;

    const isReadOnly = view.state.readOnly;
    if (isReadOnly && showReplace) {
      showReplace = false;
    }
    toggleReplaceBtn.disabled = isReadOnly;
    toggleReplaceBtn.style.display = isReadOnly ? "none" : "";

    caseBtn.classList.toggle("is-active", caseSensitive);
    wordBtn.classList.toggle("is-active", wholeWord);
    regexBtn.classList.toggle("is-active", regexp);
    toggleReplaceBtn.classList.toggle("is-active", showReplace);
    replaceRow.style.display = showReplace && !isReadOnly ? "flex" : "none";

    const { current, total } = countMatches(view, q);
    countEl.textContent = `${current}/${total}`;
  };

  // --- Events ---
  searchInput.addEventListener("input", commitQuery);
  replaceInput.addEventListener("input", commitQuery);

  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) findPrevious(view);
      else findNext(view);
      syncUI();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearchPanel(view);
      view.focus();
    }
  });

  replaceInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      replaceNext(view);
      syncUI();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearchPanel(view);
      view.focus();
    }
  });

  caseBtn.addEventListener("click", () => {
    caseSensitive = !caseSensitive;
    commitQuery();
  });
  wordBtn.addEventListener("click", () => {
    wholeWord = !wholeWord;
    commitQuery();
  });
  regexBtn.addEventListener("click", () => {
    regexp = !regexp;
    commitQuery();
  });
  toggleReplaceBtn.addEventListener("click", () => {
    showReplace = !showReplace;
    syncUI();
    if (showReplace) replaceInput.focus();
  });
  prevBtn.addEventListener("click", () => {
    findPrevious(view);
    syncUI();
  });
  nextBtn.addEventListener("click", () => {
    findNext(view);
    syncUI();
  });
  replaceOneBtn.addEventListener("click", () => {
    replaceNext(view);
    syncUI();
  });
  replaceAllBtn.addEventListener("click", () => {
    replaceAll(view);
    syncUI();
  });
  closeBtn.addEventListener("click", () => {
    closeSearchPanel(view);
    view.focus();
  });

  syncUI();

  return {
    top: true,
    dom,
    mount() {
      searchInput.focus();
      searchInput.select();
    },
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.transactions.some((t) => t.effects.length > 0)
      ) {
        syncUI();
      }
    },
  };
}
