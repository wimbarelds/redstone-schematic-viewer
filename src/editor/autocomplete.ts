// Floating autocomplete popup anchored directly to CanvasEditor's exact caret coordinates.
// Supports both standard flat completion lists and a grouped per-property blockstate popover
// inside `slice` pipe cells (with Tab switching between base and `+rider` when a rider is present).
import { setTip } from "../ui/tips";
import { applyCellProperty, type PropertySpec } from "../language/cell-props";
import {
  getCompletions,
  getSliceCellAutocomplete,
  type CompletionContext,
  type CompletionItem,
  type CompletionResult,
  type SliceCellCompletion,
  type SliceSegmentCompletion,
} from "../language/completions";
import { codeHtml } from "../ui/code";
import { escape } from "../ui/elements";
import { drawPictures } from "../ui/pictures";
import type { CanvasEditor } from "./canvas-editor";

export interface AutocompleteHandle {
  close(): void;
  isOpen(): boolean;
}

const KIND_BADGE: Record<CompletionItem["kind"], string> = {
  keyword: "kw",
  block: "blk",
  symbol: "sym",
  state: "dir",
  property: "opt",
  value: "val",
  component: "cmp",
  variable: "var",
  function: "fn",
  item: "itm",
};

const isPictured = ({ kind }: CompletionItem) => kind === "block" || kind === "item";

type NavRow =
  | { kind: "symbols"; count: number }
  | { kind: "prop"; prop: PropertySpec }
  | { kind: "more-toggle" };

function segmentTabLabel(seg: SliceSegmentCompletion): string {
  const prefix = seg.isRider ? "+" : "";
  if (seg.block) return `${prefix}${seg.block.symbol} · ${seg.block.blockId}`;
  if (seg.rawToken) return `${prefix}${seg.rawToken}`;
  return seg.isRider ? "+rider" : "block";
}

export function attachAutocomplete(
  editor: CanvasEditor,
  getContext: () => Omit<CompletionContext, "explicit">,
  picture: (image: HTMLImageElement) => string,
): AutocompleteHandle {
  const popup = document.createElement("div");
  popup.className = "ac-popup";
  popup.role = "listbox";
  popup.hidden = true;
  document.body.append(popup);

  let mode: "none" | "list" | "slice" = "none";
  let currentList: CompletionResult | null = null;
  let activeIndex = 0;

  let currentSlice: SliceCellCompletion | null = null;
  let expandedMore = false;
  let lastBlockKey = "";
  /** `-1` = passive (normal typing/arrows untouched); `>= 0` = row index inside grouped popover. */
  let navRow = -1;
  let navCol = 0;
  let preserveNavOnNextInput = false;

  function close() {
    mode = "none";
    currentList = null;
    currentSlice = null;
    activeIndex = 0;
    navRow = -1;
    navCol = 0;
    popup.hidden = true;
    popup.classList.remove("ac-grouped");
    popup.replaceChildren();
  }

  function positionPopup() {
    const coords = editor.getCaretCoords();
    const maxW = 420;
    const maxH = mode === "slice" ? 340 : 236;
    const left = Math.max(8, Math.min(coords.left, window.innerWidth - maxW - 8));
    const spaceBelow = window.innerHeight - coords.bottom - 8;
    const estH = Math.min(maxH, popup.offsetHeight || maxH);
    const top =
      spaceBelow >= Math.min(estH, 140) ? coords.bottom + 4 : Math.max(8, coords.top - estH - 4);
    popup.style.left = `${Math.round(left)}px`;
    popup.style.top = `${Math.round(top)}px`;
  }

  // ---------------------------------------------------------------------------
  // Standard flat list mode
  // ---------------------------------------------------------------------------

  /** Puts a suggestion in the text, and tells whether that changes anything. */
  function acceptList(index: number) {
    const item = currentList?.items[index];
    if (!currentList || !item) return false;
    const { replaceStart, replaceEnd } = currentList;
    const text = editor.textarea.value;
    // A name between quotes is complete once it is picked, so typing goes on after the closing quote.
    const closesQuote =
      ['"', "`"].includes(text[replaceStart - 1]!) && text[replaceEnd] === text[replaceStart - 1];
    const nextCursor =
      replaceStart + (item.cursorOffset ?? item.insertText.length + (closesQuote ? 1 : 0));
    close();
    // If all of it was already typed, there is nothing to do.
    const isTyped = text.slice(replaceStart, replaceEnd) === item.insertText;
    if (isTyped && editor.textarea.selectionStart === nextCursor) return false;
    editor.replaceRange(replaceStart, replaceEnd, item.insertText, nextCursor);
    return true;
  }

  function renderList() {
    if (!currentList || currentList.items.length === 0) {
      close();
      return;
    }
    popup.classList.remove("ac-grouped");
    const hasPictures = currentList.items.some(isPictured);
    const rows = currentList.items.map((item, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.role = "option";
      btn.className = `ac-item${idx === activeIndex ? " active" : ""}`;
      btn.ariaSelected = String(idx === activeIndex);

      const badge = document.createElement("span");
      badge.className = `ac-badge ac-kind-${item.kind}`;
      badge.textContent = KIND_BADGE[item.kind];

      const label = document.createElement("span");
      label.className = "ac-label";
      label.textContent = item.label;

      btn.append(badge);
      if (hasPictures) {
        // Names without a picture leave room for it, so that all of them line up.
        const image = document.createElement(isPictured(item) ? "img" : "span");
        image.className = "ac-picture";
        if (image instanceof HTMLImageElement) {
          image.alt = "";
          image.dataset[item.kind === "item" ? "item" : "icon"] = item.picture ?? item.label;
        }
        btn.append(image);
      }
      btn.append(label);
      if (item.detail || item.syntax) {
        const detail = document.createElement("span");
        detail.className = "ac-detail";
        detail.innerHTML = item.syntax ? codeHtml(item.syntax) : escape(item.detail!);
        btn.append(detail);
      }

      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        acceptList(idx);
      });
      return btn;
    });

    popup.replaceChildren(...rows);
    popup.hidden = false;
    drawPictures(popup, picture);
    positionPopup();
    rows[activeIndex]?.scrollIntoView({ block: "nearest" });
  }

  // ---------------------------------------------------------------------------
  // Grouped slice-cell blockstate popover mode
  // ---------------------------------------------------------------------------

  function visibleNavRows(seg: SliceSegmentCompletion): NavRow[] {
    const rows: NavRow[] = [];
    if (seg.symbols.length > 0) {
      rows.push({ kind: "symbols", count: seg.symbols.length });
    }
    if (seg.block) {
      for (const prop of seg.block.groups.primary) {
        rows.push({ kind: "prop", prop });
      }
      if (seg.block.groups.more.length > 0) {
        if (expandedMore) {
          for (const prop of seg.block.groups.more) {
            rows.push({ kind: "prop", prop });
          }
        }
        rows.push({ kind: "more-toggle" });
      }
    }
    return rows;
  }

  function colCountForRow(row: NavRow): number {
    if (row.kind === "symbols") return row.count;
    if (row.kind === "prop") return row.prop.values.length;
    return 1;
  }

  function defaultColForRow(row: NavRow, seg: SliceSegmentCompletion): number {
    if (row.kind === "prop" && seg.block) {
      const curVal = seg.block.activeValues[row.prop.name];
      const idx = row.prop.values.findIndex((v) => v.value === curVal);
      if (idx >= 0) return idx;
    }
    return 0;
  }

  function applySliceSymbol(symbol: string) {
    if (!currentSlice) return;
    const { tokenStart, tokenEnd } = currentSlice.active;
    preserveNavOnNextInput = false;
    editor.replaceRange(tokenStart, tokenEnd, symbol, tokenStart + symbol.length);
  }

  function applySliceProp(prop: PropertySpec, value: string) {
    if (!currentSlice?.active.block) return;
    const { tokenStart, tokenEnd, rawToken, block } = currentSlice.active;
    const nextToken = applyCellProperty(block.blockId, rawToken, block.schema, prop.name, value);
    if (nextToken === rawToken) return;
    preserveNavOnNextInput = true;
    editor.replaceRange(tokenStart, tokenEnd, nextToken, tokenStart + nextToken.length);
  }

  function switchToCompanion() {
    if (!currentSlice?.companion) return;
    const targetEnd = currentSlice.companion.tokenEnd;
    editor.textarea.focus({ preventScroll: true });
    editor.textarea.setSelectionRange(targetEnd, targetEnd);
    update(true);
  }

  function renderSlice() {
    if (!currentSlice) {
      close();
      return;
    }
    const { active: seg, companion } = currentSlice;
    const rows = visibleNavRows(seg);
    if (rows.length === 0 && !companion) {
      close();
      return;
    }
    if (navRow >= rows.length) navRow = rows.length - 1;
    if (navRow >= 0) {
      const maxCol = colCountForRow(rows[navRow]!) - 1;
      navCol = Math.max(0, Math.min(navCol, maxCol));
    }

    popup.classList.add("ac-grouped");
    const frag = document.createDocumentFragment();
    let rowIdx = 0;

    // 0. When a `+rider` is already present, render a Base / +Rider tab strip (switched with Tab or click).
    if (companion) {
      const baseSeg = seg.isRider ? companion : seg;
      const riderSeg = seg.isRider ? seg : companion;

      const tabBar = document.createElement("div");
      tabBar.className = "ac-seg-tabs";

      const makeTab = (targetSeg: SliceSegmentCompletion, isActive: boolean) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `ac-pill${isActive ? " is-active" : ""}`;
        btn.textContent = segmentTabLabel(targetSeg);
        btn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          if (!isActive) switchToCompanion();
        });
        return btn;
      };

      const kbd = document.createElement("kbd");
      kbd.textContent = "Tab";
      setTip(kbd, "Press Tab to switch between base block and +rider");

      tabBar.append(makeTab(baseSeg, !seg.isRider), makeTab(riderSeg, seg.isRider), kbd);
      frag.append(tabBar);
    }

    // 1. Optional matching symbols strip
    if (seg.symbols.length > 0) {
      const thisRow = rowIdx++;
      const symSection = document.createElement("div");
      symSection.className = `ac-sym-section${navRow === thisRow ? " is-row-active" : ""}`;

      const symTitle = document.createElement("div");
      symTitle.className = "small-title";
      symTitle.textContent = seg.isRider ? "Rider" : "Symbols";
      symSection.append(symTitle);

      const symRow = document.createElement("div");
      symRow.className = "ac-pills";
      seg.symbols.forEach((s, colIdx) => {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = `ac-pill ac-sym-pill${s.isExact ? " is-active" : ""}${navRow === thisRow && navCol === colIdx ? " is-focused" : ""}`;
        pill.innerHTML = `<span class="ac-sym-code"></span><span class="ac-sym-id"></span>`;
        pill.querySelector(".ac-sym-code")!.textContent = s.symbol;
        pill.querySelector(".ac-sym-id")!.textContent = s.blockId;
        pill.addEventListener("mousedown", (e) => {
          e.preventDefault();
          applySliceSymbol(s.symbol);
        });
        symRow.append(pill);
      });
      symSection.append(symRow);
      frag.append(symSection);
    }

    // 2. Grouped blockstate properties for the exact-matched block
    if (seg.block) {
      const { block } = seg;
      const head = document.createElement("div");
      head.className = "ac-block-head";

      const headLeft = document.createElement("span");
      const symTag = document.createElement("code");
      symTag.className = "ac-sym-code";
      symTag.textContent = seg.isRider ? `+${block.symbol}` : block.symbol;
      headLeft.append(symTag);
      if (block.symbol !== block.blockId) headLeft.append(` · ${block.blockId}`);

      const tokenPreview = document.createElement("code");
      tokenPreview.className = "ac-token-preview";
      tokenPreview.textContent = seg.isRider ? `+${seg.rawToken}` : seg.rawToken;

      head.append(headLeft, tokenPreview);
      frag.append(head);

      const propsWrap = document.createElement("div");
      propsWrap.className = "ac-props-list";

      const renderPropRow = (prop: PropertySpec) => {
        const thisRow = rowIdx++;
        const rowEl = document.createElement("div");
        rowEl.className = `ac-prop-row${navRow === thisRow ? " is-row-active" : ""}`;

        const nameEl = document.createElement("span");
        nameEl.className = "ac-prop-name";
        nameEl.textContent = prop.name;
        if (prop.shorthand) setTip(nameEl, "Uses compact shorthand notation");

        const pillsEl = document.createElement("div");
        pillsEl.className = `ac-pills${prop.numericGrid ? " is-num-grid" : ""}`;

        const activeVal = block.activeValues[prop.name];
        prop.values.forEach((opt, colIdx) => {
          const btn = document.createElement("button");
          btn.type = "button";
          const isActive = opt.value === activeVal;
          const isFocused = navRow === thisRow && navCol === colIdx;
          btn.className = `ac-pill${isActive ? " is-active" : ""}${isFocused ? " is-focused" : ""}`;
          btn.textContent = opt.label;
          if (opt.title) setTip(btn, opt.title);
          btn.addEventListener("mousedown", (e) => {
            e.preventDefault();
            navRow = thisRow;
            navCol = colIdx;
            applySliceProp(prop, opt.value);
          });
          pillsEl.append(btn);
        });

        rowEl.append(nameEl, pillsEl);
        propsWrap.append(rowEl);
      };

      for (const prop of block.groups.primary) renderPropRow(prop);
      if (block.groups.more.length > 0) {
        if (expandedMore) {
          for (const prop of block.groups.more) renderPropRow(prop);
        }
        const thisRow = rowIdx++;
        const moreBtn = document.createElement("button");
        moreBtn.type = "button";
        moreBtn.className = `ac-more-toggle${navRow === thisRow ? " is-focused" : ""}`;
        if (expandedMore) {
          moreBtn.textContent = `▾ Hide extra properties (${block.groups.more.length})`;
        } else {
          const previewNames = block.groups.more
            .slice(0, 3)
            .map((p) => p.name)
            .join(", ");
          const suffix = block.groups.more.length > 3 ? "…" : "";
          moreBtn.textContent = `▸ More (${block.groups.more.length}): ${previewNames}${suffix}`;
        }
        moreBtn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          expandedMore = !expandedMore;
          renderSlice();
        });
        propsWrap.append(moreBtn);
      }

      frag.append(propsWrap);
    } else if (companion && seg.symbols.length === 0) {
      const hint = document.createElement("div");
      hint.className = "muted empty-hint";
      hint.textContent = "No properties on this block. Press Tab to edit the other part.";
      frag.append(hint);
    }

    if (seg.block || companion) {
      const foot = document.createElement("div");
      foot.className = "ac-grouped-foot";
      foot.textContent = companion
        ? "Tab switch base/rider · ↓ then ←→ + Enter to apply · Esc close"
        : "Click a value, or ↓ to pick with ←→ + Enter · Esc close";
      frag.append(foot);
    }

    popup.replaceChildren(frag);
    popup.hidden = false;
    positionPopup();

    const focusedEl = popup.querySelector<HTMLElement>(".is-focused, .is-row-active");
    focusedEl?.scrollIntoView({ block: "nearest" });
  }

  // ---------------------------------------------------------------------------
  // Dispatcher & keyboard wiring
  // ---------------------------------------------------------------------------

  function update(explicit: boolean) {
    const { textarea } = editor;
    if (
      editor.isQuiet() ||
      document.activeElement !== textarea ||
      textarea.selectionStart !== textarea.selectionEnd
    ) {
      preserveNavOnNextInput = false;
      close();
      return;
    }

    const fullCtx: CompletionContext = { ...getContext(), explicit };
    const sliceRes = getSliceCellAutocomplete(textarea.value, textarea.selectionStart, fullCtx);
    if (sliceRes) {
      const keepNav = preserveNavOnNextInput;
      preserveNavOnNextInput = false;
      const seg = sliceRes.active;
      const nextBlockKey = seg.block
        ? `${seg.isRider ? "+" : ""}${seg.block.symbol}:${seg.block.blockId}`
        : "";
      if (nextBlockKey !== lastBlockKey) {
        lastBlockKey = nextBlockKey;
        expandedMore = Boolean(seg.block?.autoExpandMore);
      } else if (seg.block?.autoExpandMore) {
        expandedMore = true;
      }

      mode = "slice";
      currentList = null;
      currentSlice = sliceRes;

      if (!keepNav) {
        navRow = !seg.block && seg.symbols.length > 0 ? 0 : -1;
        navCol = 0;
      }
      renderSlice();
      return;
    }

    preserveNavOnNextInput = false;
    const listRes = getCompletions(textarea.value, textarea.selectionStart, fullCtx);
    if (!listRes || listRes.items.length === 0) {
      close();
      return;
    }
    mode = "list";
    currentSlice = null;
    currentList = listRes;
    activeIndex = 0;
    renderList();
  }

  const { textarea } = editor;

  textarea.addEventListener(
    "keydown",
    (event) => {
      if ((event.ctrlKey || event.metaKey) && event.code === "Space") {
        event.preventDefault();
        update(true);
        return;
      }
      // Those are for the text, such as Alt and an arrow to move a line.
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (mode === "none") return;

      if (mode === "list" && currentList) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          activeIndex = (activeIndex + 1) % currentList.items.length;
          renderList();
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          activeIndex = (activeIndex - 1 + currentList.items.length) % currentList.items.length;
          renderList();
        } else if (event.key === "Enter" || event.key === "Tab") {
          // Enter after a name that is already complete is for the text: it goes to the next line.
          if (acceptList(activeIndex) || event.key === "Tab") event.preventDefault();
        } else if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
        return;
      }

      if (mode === "slice" && currentSlice) {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
          return;
        }
        // When a `+rider` is present in the cell, Tab switches between the base block and the rider.
        if (
          event.key === "Tab" &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          currentSlice.companion
        ) {
          event.preventDefault();
          switchToCompanion();
          return;
        }

        const seg = currentSlice.active;
        const rows = visibleNavRows(seg);
        if (rows.length === 0) return;

        if (event.key === "ArrowDown") {
          event.preventDefault();
          navRow = navRow < 0 ? 0 : (navRow + 1) % rows.length;
          navCol = defaultColForRow(rows[navRow]!, seg);
          renderSlice();
          return;
        }
        if (event.key === "ArrowUp" && navRow >= 0) {
          event.preventDefault();
          if (navRow === 0) {
            navRow = -1;
            navCol = 0;
          } else {
            navRow--;
            navCol = defaultColForRow(rows[navRow]!, seg);
          }
          renderSlice();
          return;
        }

        // Only capture Left/Right/Enter/Tab once the user has stepped into a row (`navRow >= 0`).
        if (navRow >= 0) {
          const row = rows[navRow]!;
          const count = colCountForRow(row);
          if (event.key === "ArrowRight") {
            event.preventDefault();
            navCol = (navCol + 1) % count;
            renderSlice();
          } else if (event.key === "ArrowLeft") {
            event.preventDefault();
            navCol = (navCol - 1 + count) % count;
            renderSlice();
          } else if (event.key === "Enter" || event.key === "Tab") {
            event.preventDefault();
            if (row.kind === "symbols") {
              const s = seg.symbols[navCol];
              if (s) applySliceSymbol(s.symbol);
            } else if (row.kind === "prop") {
              const opt = row.prop.values[navCol];
              if (opt) applySliceProp(row.prop, opt.value);
            } else if (row.kind === "more-toggle") {
              expandedMore = !expandedMore;
              renderSlice();
            }
          }
        }
      }
    },
    true,
  );

  textarea.addEventListener("input", () => update(false));
  textarea.addEventListener("blur", () => close());
  textarea.addEventListener("scroll", () => {
    if (mode !== "none") positionPopup();
  });
  textarea.addEventListener("click", () => close());

  return {
    close,
    isOpen: () => mode !== "none",
  };
}
