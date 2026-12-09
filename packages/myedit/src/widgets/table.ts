import { isolateHistory, redo, undo } from "@codemirror/commands";
import { EditorView, WidgetType } from "@codemirror/view";
import { createTable, getCoreRowModel, type ColumnDef } from "@tanstack/table-core";
import { indentBlockWidget } from "../extensions/block-indent.ts";
import { createCodeToggleButton } from "../extensions/source-toggle.ts";
import { renderKatexCached } from "./math.ts";

type ColumnAlign = "left" | "center" | "right" | null;

interface ParsedTable {
  headers: string[];
  alignments: ColumnAlign[];
  rows: string[][];
}

// Preserves cell focus across CodeMirror re-renders per EditorView when navigating with arrow/Tab keys
const pendingFocusCells = new WeakMap<EditorView, { blockFrom: number; r: number; c: number }>();

const tableDestroyCallbacks = new WeakMap<HTMLElement, () => void>();

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = "";
  let escaped = false;
  let inCode = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseAlignments(delimiterLine: string): ColumnAlign[] {
  return splitTableRow(delimiterLine).map((cell) => {
    const t = cell.trim();
    const left = t.startsWith(":");
    const right = t.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return null;
  });
}

export function parseMarkdownTable(markdown: string): ParsedTable | null {
  const lines = markdown.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length < 2) return null;

  const headers = splitTableRow(lines[0]);
  const alignments = parseAlignments(lines[1]);
  const colCount = headers.length;
  const rows = lines.slice(2).map((line) => {
    const cells = splitTableRow(line);
    while (cells.length < colCount) cells.push("");
    return cells.slice(0, colCount);
  });

  while (alignments.length < colCount) alignments.push(null);

  return { headers, alignments, rows };
}

export function serializeMarkdownTable(table: ParsedTable): string {
  const escapeCell = (s: string): string => s.replace(/\|/g, "\\|");
  const headerLine = `| ${table.headers.map(escapeCell).join(" | ")} |`;
  const delimLine = `| ${table.alignments
    .map((a) => {
      if (a === "center") return ":---:";
      if (a === "right") return "---:";
      if (a === "left") return ":---";
      return "---";
    })
    .join(" | ")} |`;
  const bodyLines = table.rows.map((row) => `| ${row.map(escapeCell).join(" | ")} |`);
  return [headerLine, delimLine, ...bodyLines].join("\n");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function sanitizeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // Decode basic HTML entities created by escapeHtml before checking scheme
  const decoded = trimmed
    .replace(/&amp;/gi, "&")
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);?/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)));
  // Strip ASCII control characters and whitespace that browsers ignore in schemes
  let normalized = "";
  for (let i = 0; i < decoded.length; i++) {
    const code = decoded.charCodeAt(i);
    if (code > 0x20 && code !== 0x7f) {
      normalized += decoded[i];
    }
  }
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(normalized)) {
    return /^(?:https?|mailto|tel):/i.test(normalized) ? trimmed : null;
  }
  return trimmed;
}

export function renderInlineMarkdown(raw: string): string {
  const codePlaceholders: string[] = [];
  let text = raw.replace(/\uE000/g, "").replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(`<code class="myedit-inline-code">${escapeHtml(code)}</code>`);
    return `\uE000CODE${idx}\uE000`;
  });

  const mathPlaceholders: string[] = [];
  text = text.replace(/\$([^$\n]+?)\$/g, (_m, tex: string) => {
    const idx = mathPlaceholders.length;
    try {
      mathPlaceholders.push(renderKatexCached(tex.trim(), false));
    } catch {
      mathPlaceholders.push(escapeHtml(tex));
    }
    return `\uE000MATH${idx}\uE000`;
  });

  text = escapeHtml(text);

  const linkPlaceholders: string[] = [];
  text = text.replace(
    /\[([^\]]+)\]\(((?:[^()]+|\([^()]*\))+)\)/g,
    (_m, label: string, url: string) => {
      const safe = sanitizeHref(url);
      if (!safe) return label;
      const idx = linkPlaceholders.length;
      linkPlaceholders.push(
        `<a class="myedit-link" href="${safe}" target="_blank" rel="noopener noreferrer">${label}</a>`,
      );
      return `\uE000LINK${idx}\uE000`;
    },
  );
  text = text.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  text = text.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  text = text.replace(/_([^_]+)_/g, "<em>$1</em>");
  text = text.replace(/~~([^~]+)~~/g, "<del>$1</del>");

  text = text.replace(
    /\uE000LINK(\d+)\uE000/g,
    (_m, i: string) => linkPlaceholders[Number(i)] ?? "",
  );
  text = text.replace(
    /\uE000MATH(\d+)\uE000/g,
    (_m, i: string) => mathPlaceholders[Number(i)] ?? "",
  );
  text = text.replace(
    /\uE000CODE(\d+)\uE000/g,
    (_m, i: string) => codePlaceholders[Number(i)] ?? "",
  );

  return text;
}

type RowRecord = Record<string, string>;

export class TableWidget extends WidgetType {
  constructor(
    private readonly markdown: string,
    private readonly blockFrom: number,
    private readonly blockTo: number,
    private readonly lineNumber: number,
  ) {
    super();
  }

  override eq(other: TableWidget): boolean {
    return (
      this.markdown === other.markdown &&
      this.blockFrom === other.blockFrom &&
      this.blockTo === other.blockTo &&
      this.lineNumber === other.lineNumber
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const outer = document.createElement("div");
    outer.className = "myedit-table-wrapper myedit-hover-block";
    indentBlockWidget(outer, view.state, this.blockFrom);
    outer.setAttribute("data-myedit-widget", "table");

    const scroll = document.createElement("div");
    scroll.className = "myedit-table-scroll";

    const parsed = parseMarkdownTable(this.markdown);
    if (!parsed) {
      outer.textContent = this.markdown;
      return outer;
    }

    const allRows: string[][] = [parsed.headers, ...parsed.rows];
    const totalRows = allRows.length;
    const totalCols = parsed.headers.length;

    const cleanups: Array<() => void> = [];

    const commitTable = (next: ParsedTable): void => {
      if (view.state.readOnly) return;
      const nextMd = serializeMarkdownTable(next);
      if (nextMd === this.markdown) return;
      view.dispatch({
        changes: {
          from: this.blockFrom,
          to: this.blockTo,
          insert: nextMd,
        },
        annotations: isolateHistory.of("full"),
      });
      if (!pendingFocusCells.has(view)) {
        view.focus();
      }
    };

    // Build TanStack Table v8 instance (100% framework-agnostic)
    const columns: ColumnDef<RowRecord, string>[] = parsed.headers.map((headerText, colIdx) => ({
      id: `col_${colIdx}`,
      accessorFn: (row) => row[`col_${colIdx}`] ?? "",
      header: headerText,
    }));

    const data: RowRecord[] = parsed.rows.map((row) => {
      const rec: RowRecord = {};
      row.forEach((val, colIdx) => {
        rec[`col_${colIdx}`] = val;
      });
      return rec;
    });

    const tableInstance = createTable<RowRecord>({
      data,
      columns,
      getCoreRowModel: getCoreRowModel(),
      state: {},
      onStateChange: () => {},
      renderFallbackValue: "",
    });
    tableInstance.setOptions((prev) => ({
      ...prev,
      state: tableInstance.initialState,
    }));

    const layout = document.createElement("div");
    layout.className = "myedit-table-layout";

    const rowWrap = document.createElement("div");
    rowWrap.className = "myedit-table-row-wrap";
    rowWrap.tabIndex = -1;

    const tableEl = document.createElement("table");
    tableEl.className = "myedit-table";

    // 2D cell grid & row elements for keyboard nav, selection, and drag indicators
    const cellGrid: HTMLTableCellElement[][] = Array.from({ length: totalRows }, () => []);
    const trList: HTMLTableRowElement[] = [];

    // Selection state: unified rectangular range { r1, c1, r2, c2 } for row, col, or drag multi-cell selection
    let selRange: { r1: number; c1: number; r2: number; c2: number } | null = null;
    let isDraggingCells = false;

    const selectionBox = document.createElement("div");
    selectionBox.className = "myedit-table-selection-box";
    selectionBox.style.display = "none";

    const updateSelectionBox = (): void => {
      if (!selRange) {
        selectionBox.style.display = "none";
        return;
      }
      const minR = Math.min(selRange.r1, selRange.r2);
      const maxR = Math.max(selRange.r1, selRange.r2);
      const minC = Math.min(selRange.c1, selRange.c2);
      const maxC = Math.max(selRange.c1, selRange.c2);
      const topLeft = cellGrid[minR]?.[minC];
      const bottomRight = cellGrid[maxR]?.[maxC];
      if (!topLeft || !bottomRight) {
        selectionBox.style.display = "none";
        return;
      }
      const wrapRect = rowWrap.getBoundingClientRect();
      const tlRect = topLeft.getBoundingClientRect();
      const brRect = bottomRight.getBoundingClientRect();
      selectionBox.style.display = "block";
      selectionBox.style.left = `${tlRect.left - wrapRect.left}px`;
      selectionBox.style.top = `${tlRect.top - wrapRect.top}px`;
      selectionBox.style.width = `${brRect.right - tlRect.left}px`;
      selectionBox.style.height = `${brRect.bottom - tlRect.top}px`;
    };

    if (typeof ResizeObserver !== "undefined") {
      const tableRo = new ResizeObserver(() => {
        if (selRange) updateSelectionBox();
      });
      tableRo.observe(tableEl);
      cleanups.push(() => tableRo.disconnect());
    }

    const clearSelection = (): void => {
      selRange = null;
      selectionBox.style.display = "none";
    };

    const selectRow = (r: number): void => {
      selRange = { r1: r, c1: 0, r2: r, c2: totalCols - 1 };
      updateSelectionBox();
      rowWrap.focus();
    };

    const selectCol = (c: number): void => {
      selRange = { r1: 0, c1: c, r2: totalRows - 1, c2: c };
      updateSelectionBox();
      rowWrap.focus();
    };

    const attachCellDragSelect = (cellEl: HTMLTableCellElement, r: number, c: number): void => {
      cellEl.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (
          target?.closest("a, button, input, .myedit-table-col-handle, .myedit-table-row-handle")
        ) {
          return;
        }
        e.preventDefault();
        isDraggingCells = true;
        selRange = { r1: r, c1: c, r2: r, c2: c };

        const onMouseUp = (): void => {
          window.removeEventListener("mouseup", onMouseUp);
          isDraggingCells = false;
          if (selRange && (selRange.r1 !== selRange.r2 || selRange.c1 !== selRange.c2)) {
            rowWrap.focus();
          }
        };
        window.addEventListener("mouseup", onMouseUp);
      });

      cellEl.addEventListener("mouseenter", () => {
        if (!isDraggingCells || !selRange) return;
        selRange = { ...selRange, r2: r, c2: c };
        updateSelectionBox();
      });
    };

    // Delete selected row/col or clear selected cells on Backspace/Delete, plus Undo/Redo
    rowWrap.addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) redo(view);
        else undo(view);
        view.focus();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        e.stopPropagation();
        redo(view);
        view.focus();
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && selRange) {
        if (view.state.readOnly) return;
        e.preventDefault();
        e.stopPropagation();
        const minR = Math.min(selRange.r1, selRange.r2);
        const maxR = Math.max(selRange.r1, selRange.r2);
        const minC = Math.min(selRange.c1, selRange.c2);
        const maxC = Math.max(selRange.c1, selRange.c2);
        const isFullCols = minR === 0 && maxR === totalRows - 1;
        const isFullRows = minC === 0 && maxC === totalCols - 1;
        const colSpan = maxC - minC + 1;
        const rowSpan = maxR - minR + 1;

        if (isFullCols && !isFullRows && colSpan < totalCols) {
          const nextHeaders = parsed.headers.filter((_, idx) => idx < minC || idx > maxC);
          const nextAligns = parsed.alignments.filter((_, idx) => idx < minC || idx > maxC);
          const nextRows = parsed.rows.map((r) => r.filter((_, idx) => idx < minC || idx > maxC));
          commitTable({ headers: nextHeaders, alignments: nextAligns, rows: nextRows });
        } else if (isFullRows && !isFullCols && rowSpan < totalRows) {
          const nextAll = allRows.filter((_, idx) => idx < minR || idx > maxR);
          commitTable({
            headers: nextAll[0],
            alignments: parsed.alignments,
            rows: nextAll.slice(1),
          });
        } else {
          // Partial cell selection or entire table selected -> clear cell contents
          const nextAll = allRows.map((row, rIdx) =>
            row.map((val, cIdx) =>
              rIdx >= minR && rIdx <= maxR && cIdx >= minC && cIdx <= maxC ? "" : val,
            ),
          );
          commitTable({
            headers: nextAll[0],
            alignments: parsed.alignments,
            rows: nextAll.slice(1),
          });
        }
      } else if (e.key === "Escape") {
        clearSelection();
      }
    });

    // Helper to open inline cell editor at (r, c)
    const openCellEditor = (r: number, c: number): void => {
      if (view.state.readOnly) return;
      const cellEl = cellGrid[r]?.[c];
      if (!cellEl || cellEl.querySelector("input")) return;
      clearSelection();

      const contentSpan = cellEl.querySelector<HTMLElement>(".myedit-table-cell-content");
      if (!contentSpan) return;

      const initialValue = allRows[r]?.[c] ?? "";
      const input = document.createElement("input");
      input.type = "text";
      input.size = 1;
      input.className = "myedit-table-input";
      input.value = initialValue;

      const syncWidth = (): void => {
        contentSpan.dataset.value = input.value;
      };
      syncWidth();
      input.addEventListener("input", syncWidth);

      const prevHtml = contentSpan.innerHTML;
      cellEl.classList.add("myedit-table-cell-editing");
      contentSpan.innerHTML = "";
      contentSpan.appendChild(input);
      input.focus();
      input.select();

      let finished = false;
      const finish = (save: boolean, nextTarget?: { r: number; c: number }): void => {
        if (finished) return;
        finished = true;
        cellEl.classList.remove("myedit-table-cell-editing");
        delete contentSpan.dataset.value;
        const sanitized = input.value.replace(/\r?\n/g, " ");
        const changed = save && sanitized !== initialValue;

        if (changed) {
          if (nextTarget) {
            pendingFocusCells.set(view, { blockFrom: this.blockFrom, ...nextTarget });
          }
          const nextAll = allRows.map((row) => [...row]);
          nextAll[r][c] = sanitized;
          commitTable({
            headers: nextAll[0],
            alignments: parsed.alignments,
            rows: nextAll.slice(1),
          });
        } else {
          contentSpan.innerHTML = prevHtml;
          if (nextTarget) {
            openCellEditor(nextTarget.r, nextTarget.c);
          }
        }
      };

      input.addEventListener("blur", () => finish(true));
      input.addEventListener("keydown", (ke) => {
        if (ke.key === "Enter") {
          ke.preventDefault();
          const nextR = r + 1 < totalRows ? r + 1 : r;
          finish(true, nextR !== r ? { r: nextR, c } : undefined);
        } else if (ke.key === "Escape") {
          ke.preventDefault();
          finish(false);
        } else if (ke.key === "ArrowUp" && r > 0) {
          ke.preventDefault();
          finish(true, { r: r - 1, c });
        } else if (ke.key === "ArrowDown" && r + 1 < totalRows) {
          ke.preventDefault();
          finish(true, { r: r + 1, c });
        } else if (
          ke.key === "ArrowLeft" &&
          input.selectionStart === 0 &&
          input.selectionEnd === 0 &&
          c > 0
        ) {
          ke.preventDefault();
          finish(true, { r, c: c - 1 });
        } else if (
          ke.key === "ArrowRight" &&
          input.selectionStart === input.value.length &&
          input.selectionEnd === input.value.length &&
          c + 1 < totalCols
        ) {
          ke.preventDefault();
          finish(true, { r, c: c + 1 });
        } else if (ke.key === "Tab") {
          ke.preventDefault();
          if (ke.shiftKey) {
            if (c > 0) finish(true, { r, c: c - 1 });
            else if (r > 0) finish(true, { r: r - 1, c: totalCols - 1 });
          } else {
            if (c + 1 < totalCols) finish(true, { r, c: c + 1 });
            else if (r + 1 < totalRows) finish(true, { r: r + 1, c: 0 });
          }
        }
      });
    };

    // Pointer-based drag-and-drop state (live floating ghost with handle + crisp borders)
    let dropColTarget: { idx: number; after: boolean } | null = null;
    let dropRowTarget: { idx: number; after: boolean } | null = null;
    let dragGhost: HTMLElement | null = null;

    const clearDropIndicators = (): void => {
      cellGrid.forEach((row) =>
        row.forEach((cell) => {
          cell.classList.remove("myedit-table-drop-left", "myedit-table-drop-right");
        }),
      );
      trList.forEach((tr) => {
        tr.classList.remove("myedit-table-drop-top", "myedit-table-drop-bottom");
      });
    };

    const cleanupGhost = (): void => {
      if (dragGhost) {
        dragGhost.remove();
        dragGhost = null;
      }
    };

    const startRowPointerDrag = (e: MouseEvent, tr: HTMLTableRowElement, rIdx: number): void => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (view.state.readOnly) {
        selectRow(rIdx);
        return;
      }
      const startX = e.clientX;
      const startY = e.clientY;
      let dragging = false;
      const trRect = tr.getBoundingClientRect();
      const offsetX = e.clientX - trRect.left;
      const offsetY = e.clientY - trRect.top;

      const onMove = (me: MouseEvent): void => {
        if (!dragging && Math.hypot(me.clientX - startX, me.clientY - startY) < 4) {
          return;
        }
        if (!dragging) {
          dragging = true;
          clearSelection();
          const ghostTable = document.createElement("table");
          ghostTable.className = "myedit-table myedit-table-drag-ghost";
          const ghostTr = tr.cloneNode(true) as HTMLTableRowElement;
          const ghostHandle = ghostTr.querySelector<HTMLElement>(".myedit-table-row-handle");
          if (ghostHandle) ghostHandle.classList.add("is-dragging");
          ghostTr.querySelectorAll(".myedit-table-col-handle").forEach((n) => n.remove());
          ghostTable.appendChild(ghostTr);
          const ghostHost = view.dom.closest(".myedit-root") ?? document.body;
          ghostHost.appendChild(ghostTable);
          dragGhost = ghostTable;
        }
        if (dragGhost) {
          dragGhost.style.left = `${me.clientX - offsetX}px`;
          dragGhost.style.top = `${me.clientY - offsetY}px`;
        }
        clearDropIndicators();
        dropRowTarget = null;
        for (let i = 0; i < trList.length; i++) {
          const rect = trList[i].getBoundingClientRect();
          if (me.clientY >= rect.top && me.clientY <= rect.bottom) {
            const after = me.clientY > rect.top + rect.height / 2;
            dropRowTarget = { idx: i, after };
            trList[i].classList.add(after ? "myedit-table-drop-bottom" : "myedit-table-drop-top");
            break;
          }
        }
      };

      const onUp = (): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (!dragging) {
          selectRow(rIdx);
          return;
        }
        const target = dropRowTarget;
        dropRowTarget = null;
        clearDropIndicators();
        cleanupGhost();
        if (!target) return;
        let to = target.after ? target.idx + 1 : target.idx;
        if (rIdx < to) to--;
        if (rIdx === to) return;
        const nextAll = allRows.map((row) => [...row]);
        const [moved] = nextAll.splice(rIdx, 1);
        nextAll.splice(to, 0, moved);
        commitTable({
          headers: nextAll[0],
          alignments: parsed.alignments,
          rows: nextAll.slice(1),
        });
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      cleanups.push(() => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        cleanupGhost();
      });
    };

    const startColPointerDrag = (e: MouseEvent, th: HTMLTableCellElement, colIdx: number): void => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (view.state.readOnly) {
        selectCol(colIdx);
        return;
      }
      const startX = e.clientX;
      const startY = e.clientY;
      let dragging = false;
      const thRect = th.getBoundingClientRect();
      const offsetX = e.clientX - thRect.left;
      const offsetY = e.clientY - thRect.top;

      const onMove = (me: MouseEvent): void => {
        if (!dragging && Math.hypot(me.clientX - startX, me.clientY - startY) < 4) {
          return;
        }
        if (!dragging) {
          dragging = true;
          clearSelection();
          const ghostTable = document.createElement("table");
          ghostTable.className = "myedit-table myedit-table-drag-ghost";
          for (let r = 0; r < totalRows; r++) {
            const gTr = document.createElement("tr");
            const srcCell = cellGrid[r]?.[colIdx];
            if (srcCell) {
              const gCell = srcCell.cloneNode(true) as HTMLTableCellElement;
              gCell.querySelectorAll(".myedit-table-row-handle").forEach((n) => n.remove());
              const gHandle = gCell.querySelector<HTMLElement>(".myedit-table-col-handle");
              if (gHandle) gHandle.classList.add("is-dragging");
              gCell.style.width = `${srcCell.getBoundingClientRect().width}px`;
              gTr.appendChild(gCell);
            }
            ghostTable.appendChild(gTr);
          }
          const ghostHost = view.dom.closest(".myedit-root") ?? document.body;
          ghostHost.appendChild(ghostTable);
          dragGhost = ghostTable;
        }
        if (dragGhost) {
          dragGhost.style.left = `${me.clientX - offsetX}px`;
          dragGhost.style.top = `${me.clientY - offsetY}px`;
        }
        clearDropIndicators();
        dropColTarget = null;
        for (let c = 0; c < totalCols; c++) {
          const cell = cellGrid[0]?.[c];
          if (!cell) continue;
          const rect = cell.getBoundingClientRect();
          if (me.clientX >= rect.left && me.clientX <= rect.right) {
            const after = me.clientX > rect.left + rect.width / 2;
            dropColTarget = { idx: c, after };
            const cls = after ? "myedit-table-drop-right" : "myedit-table-drop-left";
            cellGrid.forEach((row) => row[c]?.classList.add(cls));
            break;
          }
        }
      };

      const onUp = (): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (!dragging) {
          selectCol(colIdx);
          return;
        }
        const target = dropColTarget;
        dropColTarget = null;
        clearDropIndicators();
        cleanupGhost();
        if (!target) return;
        let to = target.after ? target.idx + 1 : target.idx;
        if (colIdx < to) to--;
        if (colIdx === to) return;
        const nextHeaders = [...parsed.headers];
        const [movedH] = nextHeaders.splice(colIdx, 1);
        nextHeaders.splice(to, 0, movedH);
        const nextAligns = [...parsed.alignments];
        const [movedA] = nextAligns.splice(colIdx, 1);
        nextAligns.splice(to, 0, movedA);
        const nextRows = parsed.rows.map((r) => {
          const copy = [...r];
          const [movedC] = copy.splice(colIdx, 1);
          copy.splice(to, 0, movedC);
          return copy;
        });
        commitTable({ headers: nextHeaders, alignments: nextAligns, rows: nextRows });
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      cleanups.push(() => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        cleanupGhost();
      });
    };

    const attachRowHandleAndInsert = (
      firstCell: HTMLTableCellElement,
      tr: HTMLTableRowElement,
      rIdx: number,
    ): void => {
      const rowHandle = document.createElement("div");
      rowHandle.className = "myedit-table-row-handle";
      rowHandle.innerHTML = '<span class="myedit-table-grip-v"></span>';
      rowHandle.addEventListener("mousedown", (e) => startRowPointerDrag(e, tr, rIdx));
      firstCell.appendChild(rowHandle);
    };

    // Render thead (row 0) via TanStack Table headerGroups
    const thead = document.createElement("thead");
    for (const headerGroup of tableInstance.getHeaderGroups()) {
      const tr = document.createElement("tr");
      tr.className = "myedit-table-tr";
      trList.push(tr);

      headerGroup.headers.forEach((header, colIdx) => {
        const th = document.createElement("th");
        th.className = colIdx === 0 ? "myedit-table-th myedit-table-td-first" : "myedit-table-th";
        const align = parsed.alignments[colIdx];
        if (align) th.style.textAlign = align;
        const rawText = String(header.column.columnDef.header ?? "");

        const content = document.createElement("span");
        content.className = "myedit-table-cell-content";
        content.innerHTML = renderInlineMarkdown(rawText);
        th.appendChild(content);

        // Top pill drag handle for column (pointer-based drag with live ghost + handle)
        const colHandle = document.createElement("div");
        colHandle.className = "myedit-table-col-handle";
        colHandle.innerHTML = '<span class="myedit-table-grip-h"></span>';
        colHandle.addEventListener("mousedown", (e) => startColPointerDrag(e, th, colIdx));
        th.appendChild(colHandle);

        if (colIdx === 0) {
          attachRowHandleAndInsert(th, tr, 0);
        }

        attachCellDragSelect(th, 0, colIdx);
        th.addEventListener("click", (e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest("a, button, .myedit-table-col-handle, .myedit-table-row-handle"))
            return;
          if (selRange && (selRange.r1 !== selRange.r2 || selRange.c1 !== selRange.c2)) return;
          e.stopPropagation();
          openCellEditor(0, colIdx);
        });

        cellGrid[0][colIdx] = th;
        tr.appendChild(th);
      });
      thead.appendChild(tr);
    }
    tableEl.appendChild(thead);

    // Render tbody (rows 1..N) via TanStack Table rowModel
    const tbody = document.createElement("tbody");
    const rowModel = tableInstance.getRowModel();
    rowModel.rows.forEach((row, bodyIdx) => {
      const rIdx = bodyIdx + 1;
      const tr = document.createElement("tr");
      tr.className = "myedit-table-tr";
      trList.push(tr);

      row.getAllCells().forEach((cell, colIdx) => {
        const td = document.createElement("td");
        td.className = colIdx === 0 ? "myedit-table-td myedit-table-td-first" : "myedit-table-td";
        const align = parsed.alignments[colIdx];
        if (align) td.style.textAlign = align;
        const rawText = String(cell.getValue() ?? "");

        const content = document.createElement("span");
        content.className = "myedit-table-cell-content";
        content.innerHTML = renderInlineMarkdown(rawText);
        td.appendChild(content);

        if (colIdx === 0) {
          attachRowHandleAndInsert(td, tr, rIdx);
        }

        attachCellDragSelect(td, rIdx, colIdx);
        td.addEventListener("click", (e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest("a, button, .myedit-table-row-handle")) return;
          if (selRange && (selRange.r1 !== selRange.r2 || selRange.c1 !== selRange.c2)) return;
          e.stopPropagation();
          openCellEditor(rIdx, colIdx);
        });

        cellGrid[rIdx][colIdx] = td;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tableEl.appendChild(tbody);

    // Notion-style right bar: click to add 1 col, or drag left/right to smoothly add/remove columns
    const colResizeBar = document.createElement("div");
    colResizeBar.className = "myedit-table-edge-bar myedit-table-edge-right";
    colResizeBar.addEventListener("mousedown", (e) => {
      if (view.state.readOnly) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      let dragged = false;
      let currentTargetCols = parsed.headers.length;

      const applyColPreview = (targetCols: number): void => {
        // Update header & body rows live in DOM
        trList.forEach((tr, rIdx) => {
          const baseLen = parsed.headers.length;
          // Remove extra preview cells
          tr.querySelectorAll(".myedit-table-preview-cell").forEach((n) => n.remove());
          // Restore or hide existing cells
          for (let c = 0; c < baseLen; c++) {
            const cell = cellGrid[rIdx]?.[c];
            if (cell) cell.style.display = c < targetCols ? "" : "none";
          }
          // Append preview cells if expanding
          for (let c = baseLen; c < targetCols; c++) {
            const extra = document.createElement(rIdx === 0 ? "th" : "td");
            extra.className = "myedit-table-preview-cell";
            extra.innerHTML = "&nbsp;";
            tr.appendChild(extra);
          }
        });
      };

      const onMove = (me: MouseEvent): void => {
        if (Math.abs(me.clientX - startX) > 10) dragged = true;
        if (!dragged) return;
        const dCols = Math.round((me.clientX - startX) / 64);
        const nextTarget = Math.max(1, parsed.headers.length + dCols);
        if (nextTarget !== currentTargetCols) {
          currentTargetCols = nextTarget;
          applyColPreview(currentTargetCols);
        }
      };
      const onUp = (): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        const targetCols = dragged ? currentTargetCols : parsed.headers.length + 1;
        if (targetCols === parsed.headers.length) return;
        const nextHeaders = [...parsed.headers];
        const nextAligns = [...parsed.alignments];
        while (nextHeaders.length < targetCols) {
          nextHeaders.push("");
          nextAligns.push(null);
        }
        nextHeaders.length = targetCols;
        nextAligns.length = targetCols;
        const nextRows = parsed.rows.map((r) => {
          const copy = [...r];
          while (copy.length < targetCols) copy.push("");
          copy.length = targetCols;
          return copy;
        });
        commitTable({ headers: nextHeaders, alignments: nextAligns, rows: nextRows });
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });

    // Notion-style bottom bar: click to add 1 row, or drag up/down to smoothly add/remove rows
    const rowResizeBar = document.createElement("div");
    rowResizeBar.className = "myedit-table-edge-bar myedit-table-edge-bottom";
    rowResizeBar.addEventListener("mousedown", (e) => {
      if (view.state.readOnly) return;
      e.preventDefault();
      e.stopPropagation();
      const startY = e.clientY;
      let dragged = false;
      let currentTargetRows = parsed.rows.length;

      const applyRowPreview = (targetRows: number): void => {
        tbody.querySelectorAll(".myedit-table-preview-row").forEach((n) => n.remove());
        const baseLen = parsed.rows.length;
        for (let r = 0; r < baseLen; r++) {
          const tr = trList[r + 1];
          if (tr) tr.style.display = r < targetRows ? "" : "none";
        }
        for (let r = baseLen; r < targetRows; r++) {
          const extraTr = document.createElement("tr");
          extraTr.className = "myedit-table-preview-row";
          for (let c = 0; c < totalCols; c++) {
            const td = document.createElement("td");
            td.innerHTML = "&nbsp;";
            extraTr.appendChild(td);
          }
          tbody.appendChild(extraTr);
        }
      };

      const onMove = (me: MouseEvent): void => {
        if (Math.abs(me.clientY - startY) > 10) dragged = true;
        if (!dragged) return;
        const dRows = Math.round((me.clientY - startY) / 32);
        const nextTarget = Math.max(1, parsed.rows.length + dRows);
        if (nextTarget !== currentTargetRows) {
          currentTargetRows = nextTarget;
          applyRowPreview(currentTargetRows);
        }
      };
      const onUp = (): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        const targetRows = dragged ? currentTargetRows : parsed.rows.length + 1;
        if (targetRows === parsed.rows.length) return;
        const nextRows = parsed.rows.map((r) => [...r]);
        while (nextRows.length < targetRows) {
          nextRows.push(Array.from({ length: totalCols }, () => ""));
        }
        nextRows.length = targetRows;
        commitTable({ ...parsed, rows: nextRows });
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });

    rowWrap.appendChild(tableEl);
    rowWrap.appendChild(selectionBox);
    rowWrap.appendChild(colResizeBar);

    layout.appendChild(rowWrap);
    layout.appendChild(rowResizeBar);
    scroll.appendChild(layout);
    outer.appendChild(scroll);
    // Code toggle button placed outside the scroll container to the top-right of the table
    outer.appendChild(createCodeToggleButton(view, this.lineNumber, this.blockFrom));

    // Restore pending cell focus after keyboard-triggered commit
    const pendingFocus = pendingFocusCells.get(view);
    if (pendingFocus && pendingFocus.blockFrom === this.blockFrom) {
      pendingFocusCells.delete(view);
      requestAnimationFrame(() => openCellEditor(pendingFocus.r, pendingFocus.c));
    }

    tableDestroyCallbacks.set(outer, () => {
      for (const fn of cleanups) fn();
    });

    return outer;
  }

  override destroy(dom: HTMLElement): void {
    tableDestroyCallbacks.get(dom)?.();
    tableDestroyCallbacks.delete(dom);
  }

  override ignoreEvent(): boolean {
    return true;
  }
}
