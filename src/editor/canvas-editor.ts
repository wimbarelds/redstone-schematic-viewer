// Canvas-backed syntax-highlighted code editor ported from highlight-poc's `draw` architecture.
// Keeps native <textarea> editing (caret, selection, undo, IME, clipboard, scrolling) while a
// <canvas> underneath renders only visible lines, inline error squiggles, and active AST bands.
import {
  DEFAULT_TEXT_COLOR,
  NO_CLASS,
  PALETTE,
  TOKEN_CLASSES,
  type HighlightTokens,
} from "../language/highlight";
import type { Box } from "../ui/tooltip";
import { applyChanges, caret, merge, type Edit, type Selection } from "./edits";
import { createHistory, type History, type Version } from "./history";

export interface EditorDiagnostic {
  start: number;
  end: number;
  severity: "error" | "warn";
}

export interface EditorSpan {
  start: number;
  end: number;
}

export interface CaretCoords {
  /** Viewport-relative coordinates (like getBoundingClientRect). */
  left: number;
  top: number;
  bottom: number;
  /** Container-relative coordinates. */
  localX: number;
  localY: number;
}

/** A text as it is open in the editor, to come back to later. */
export interface EditorState {
  text: string;
  selections: Selection[];
  scroll: [left: number, top: number];
  history: History;
}

export const newState = (text: string): EditorState => ({
  text,
  selections: [caret(0)],
  scroll: [0, 0],
  history: createHistory(),
});

export interface CanvasEditor {
  /** Outer wrapper element containing the canvas, textarea, and measurement probes. */
  readonly element: HTMLDivElement;
  readonly textarea: HTMLTextAreaElement;
  setTokens(tokens: HighlightTokens, diagnostics?: EditorDiagnostic[]): void;
  setActiveSpan(span: EditorSpan | null): void;
  /** Re-syncs line index and redraws after programmatic `textarea.value` writes. */
  refresh(): void;
  /** Puts another text in the editor, with a history of its own. */
  open(state: EditorState): void;
  /** What is open now. */
  state(): EditorState;
  undo(): void;
  redo(): void;
  /** Replaces the text at [start, end], as one step to undo. */
  replaceRange(start: number, end: number, text: string, selectEnd?: number): void;
  /** Returns exact screen & local coordinates of any character offset (defaults to caret). */
  getCaretCoords(offset?: number): CaretCoords;
  /** Scrolls the editor so `offset` is visible vertically and horizontally. */
  scrollToOffset(offset: number): void;
  /** Everything that is selected. The last one is the selection of the text area itself. */
  selections(): Selection[];
  select(selections: Selection[]): void;
  /** Changes the text in one step, for undo too. Without `focus` it leaves that where it is. */
  edit(edit: Edit, options?: { focus?: boolean }): void;
  /** Is the text changed by a command, or in several places? Then it is no time for suggestions. */
  isQuiet(): boolean;
  /** The character at a place in the window, if there is one. */
  offsetAt(x: number, y: number): number | undefined;
  /** Where a part of a line is in the window. */
  boxOf(span: EditorSpan): Box;
  /** Underlines what a click would follow. */
  setLink(span: EditorSpan | null): void;
}

// Must match `.code-textarea` in canvas-editor.css.
const FONT = "13px Consolas, 'Cascadia Mono', 'Courier New', monospace";
const LINE_HEIGHT = 19;
const PADDING = 8;
const TAB_SIZE = 2;
const MAX_LAYOUT_LINE = 5000;
const SELECTED = "rgb(64 196 255 / 28%)";
const LINK = "#40c4ff";

const plainAscii = /^[\x20-\x7e]*$/;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

interface LineLayout {
  xs: Float64Array;
  ends: Uint32Array;
  kind: Uint8Array;
}

function computeLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = source.indexOf("\n"); i !== -1; i = source.indexOf("\n", i + 1)) {
    starts.push(i + 1);
  }
  return starts;
}

function firstAbove(sorted: Uint32Array, x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! > x) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

function lineIndexForOffset(lineStarts: number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function createCanvasEditor(textarea: HTMLTextAreaElement): CanvasEditor {
  const wrapper = document.createElement("div");
  wrapper.className = "code-editor";

  const canvas = document.createElement("canvas");
  canvas.className = "code-canvas";
  canvas.setAttribute("aria-hidden", "true");

  const probe = document.createElement("span");
  probe.className = "code-probe";
  probe.setAttribute("aria-hidden", "true");

  const probeBox = document.createElement("span");
  probeBox.className = "code-probe";
  probeBox.setAttribute("aria-hidden", "true");

  // Wrap textarea in-place so existing DOM slot placement is preserved.
  const parent = textarea.parentElement;
  if (parent) parent.insertBefore(wrapper, textarea);
  wrapper.append(canvas, textarea, probe, probeBox);

  textarea.classList.add("code-textarea");
  textarea.spellcheck = false;
  textarea.setAttribute("autocapitalize", "off");
  textarea.setAttribute("autocomplete", "off");
  textarea.setAttribute("autocorrect", "off");

  const ctx = canvas.getContext("2d")!;

  let text = textarea.value;
  let lineStarts = computeLineStarts(text);
  let tokens: HighlightTokens | null = null;
  let diagnostics: EditorDiagnostic[] = [];
  let activeSpan: EditorSpan | null = null;
  let link: EditorSpan | null = null;
  /** The selections besides that of the text area, which can only have one. */
  let others: Selection[] = [];
  /** Set while a command changes the text. */
  let editing = false;
  let history = createHistory();
  /** The text and what was selected before the change that is being made. */
  let before: Version | undefined;

  let charWidth = 7.15;
  let ascent = 10;
  let descent = 3;

  const graphemeWidths = new Map<string, number>();
  const layouts = new Map<string, LineLayout>();

  const lineEnd = (line: number) => {
    const end = line + 1 < lineStarts.length ? lineStarts[line + 1]! - 1 : text.length;
    return end > lineStarts[line]! && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
  };

  function measure() {
    ctx.font = FONT;
    const sample = "0".repeat(200);
    const metrics = ctx.measureText(sample);
    ascent = metrics.fontBoundingBoxAscent || 10;
    descent = metrics.fontBoundingBoxDescent || 3;
    probe.textContent = sample;
    const domW = probe.getBoundingClientRect().width / 200;
    const nextW = domW > 0 ? domW : metrics.width / 200;
    if (nextW > 0 && nextW !== charWidth) {
      charWidth = nextW;
      layouts.clear();
      graphemeWidths.clear();
    }
  }

  function measureGraphemes(graphemes: string[]) {
    const missing = [...new Set(graphemes)].filter((g) => !graphemeWidths.has(g));
    if (!missing.length) return;
    const spans = missing.map((g) => {
      const span = document.createElement("span");
      span.textContent = g;
      probeBox.appendChild(span);
      return span;
    });
    missing.forEach((g, i) => {
      const w = spans[i]!.getBoundingClientRect().width;
      graphemeWidths.set(g, w > 0 ? w : charWidth);
    });
    probeBox.replaceChildren();
  }

  function getLayout(lineText: string): LineLayout | null {
    if (plainAscii.test(lineText)) return null;
    const cached = layouts.get(lineText);
    if (cached) return cached;

    const parts = [...segmenter.segment(lineText)];
    measureGraphemes(
      parts
        .map((p) => p.segment)
        .filter((g) => g !== "\t" && !(g.length === 1 && g.charCodeAt(0) < 128)),
    );

    const xs = new Float64Array(lineText.length + 1);
    const ends = new Uint32Array(lineText.length);
    const kind = new Uint8Array(lineText.length);
    const tabStop = TAB_SIZE * charWidth;
    let x = 0;
    for (const { segment, index } of parts) {
      let k = 0;
      let advance = charWidth;
      if (segment === "\t") {
        k = 1;
        advance = (Math.floor(x / tabStop + 1e-6) + 1) * tabStop - x;
      } else if (segment.length > 1 || segment.charCodeAt(0) >= 128) {
        k = 2;
        advance = graphemeWidths.get(segment) ?? charWidth;
      }
      for (let u = 0; u < segment.length; u++) {
        xs[index + u] = x;
        ends[index + u] = index + segment.length;
        kind[index + u] = k;
      }
      x += advance;
    }
    xs[lineText.length] = x;

    if (layouts.size > 2000) layouts.clear();
    const layout = { xs, ends, kind };
    layouts.set(lineText, layout);
    return layout;
  }

  function xForCol(lineText: string, col: number): number {
    const clamped = Math.max(0, Math.min(col, lineText.length));
    const layout = lineText.length <= MAX_LAYOUT_LINE ? getLayout(lineText) : null;
    if (!layout) return clamped * charWidth;
    return layout.xs[clamped] ?? clamped * charWidth;
  }

  /** The column at `x`, or undefined past the end of the line. */
  function colForX(lineText: string, x: number): number | undefined {
    if (x < 0 || x >= xForCol(lineText, lineText.length)) return undefined;
    let col = Math.min(Math.floor(x / charWidth), lineText.length - 1);
    while (col > 0 && xForCol(lineText, col) > x) col--;
    while (xForCol(lineText, col + 1) <= x) col++;
    return col;
  }

  function boxOf({ start, end }: EditorSpan): Box {
    const line = lineIndexForOffset(lineStarts, start);
    const lineText = text.slice(lineStarts[line], lineEnd(line));
    const rect = textarea.getBoundingClientRect();
    const x = rect.left + PADDING - textarea.scrollLeft;
    const top = rect.top + PADDING + line * LINE_HEIGHT - textarea.scrollTop;
    return {
      left: x + xForCol(lineText, start - lineStarts[line]!),
      right: x + xForCol(lineText, end - lineStarts[line]!),
      top,
      bottom: top + LINE_HEIGHT,
    };
  }

  /** The selection of the text area. */
  function own(): Selection {
    const { selectionStart, selectionEnd, selectionDirection } = textarea;
    return selectionDirection === "backward"
      ? { anchor: selectionEnd, head: selectionStart }
      : { anchor: selectionStart, head: selectionEnd };
  }

  function setOthers(next: Selection[]) {
    if (!others.length && !next.length) return;
    others = next;
    textarea.classList.toggle("several", others.length > 0);
    scheduleDraw();
  }

  function select(selections: Selection[]) {
    const all = merge(selections);
    const { anchor, head } = all.pop()!;
    // First, as they go when the selection of the text area changes by itself.
    expected = { anchor, head };
    setOthers(all);
    textarea.setSelectionRange(
      Math.min(anchor, head),
      Math.max(anchor, head),
      head < anchor ? "backward" : "forward",
    );
    scrollToOffset(head);
  }
  /** What the text area should have selected, for the other selections to stay. */
  let expected: Selection | undefined;

  let drawQueued = false;
  function scheduleDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(draw);
  }

  function drawSquiggle(x0: number, x1: number, y: number, color: string) {
    const width = Math.max(x1 - x0, charWidth);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    const step = 3;
    const amp = 1.4;
    ctx.moveTo(x0, y);
    for (let x = x0, dir = 1; x < x0 + width; x += step, dir = -dir) {
      ctx.lineTo(Math.min(x + step, x0 + width), y + dir * amp);
    }
    ctx.stroke();
    ctx.restore();
  }

  function draw() {
    drawQueued = false;
    const width = textarea.clientWidth;
    const height = textarea.clientHeight;
    if (width <= 0 || height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const pxW = Math.round(width * dpr);
    const pxH = Math.round(height * dpr);
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.font = FONT;
    ctx.textBaseline = "alphabetic";

    const scrollTop = textarea.scrollTop;
    const scrollLeft = textarea.scrollLeft;
    const first = Math.max(0, Math.floor((scrollTop - PADDING) / LINE_HEIGHT));
    const last = Math.min(
      lineStarts.length - 1,
      Math.floor((scrollTop + height - PADDING) / LINE_HEIGHT),
    );
    const baseline = (LINE_HEIGHT - (ascent + descent)) / 2 + ascent;
    const viewLeft = scrollLeft - PADDING - 2 * charWidth;
    const viewRight = scrollLeft - PADDING + width + 2 * charWidth;

    const count = tokens?.cls.length ?? 0;
    let j = tokens ? firstAbove(tokens.to, lineStarts[first]!) : 0;

    for (let line = first; line <= last; line++) {
      const lineStart = lineStarts[line]!;
      const end = lineEnd(line);
      const lineText = text.slice(lineStart, end);
      const lineTop = PADDING + line * LINE_HEIGHT - scrollTop;
      const y = lineTop + baseline;
      const layout = end - lineStart <= MAX_LAYOUT_LINE ? getLayout(lineText) : null;

      // 1. Subtle background band behind the active caret AST span (if overlapping this line)
      if (activeSpan && activeSpan.end > lineStart && activeSpan.start <= end) {
        const a = Math.max(activeSpan.start, lineStart) - lineStart;
        const b = Math.min(activeSpan.end, end) - lineStart;
        const x0 = PADDING + xForCol(lineText, a) - scrollLeft;
        const x1 = PADDING + xForCol(lineText, b) - scrollLeft;
        ctx.fillStyle = "rgba(255, 193, 7, 0.14)";
        ctx.fillRect(x0 - 1, lineTop + 1, Math.max(x1 - x0 + 2, charWidth), LINE_HEIGHT - 2);
      }

      // Several selections, of which the browser would only draw one
      for (const [i, { anchor, head }] of (others.length ? [...others, own()] : []).entries()) {
        const [start, stop] = anchor < head ? [anchor, head] : [head, anchor];
        const x = (offset: number) => PADDING + xForCol(lineText, offset - lineStart) - scrollLeft;
        if (i < others.length && start < stop && start <= end && stop > lineStart) {
          ctx.fillStyle = SELECTED;
          const left = x(Math.max(start, lineStart));
          const right = stop > end ? x(end) + charWidth / 2 : x(stop);
          ctx.fillRect(left, lineTop, right - left, LINE_HEIGHT);
        }
        if (head < lineStart || head > end) continue;
        ctx.fillStyle = DEFAULT_TEXT_COLOR;
        ctx.fillRect(Math.round(x(head)), lineTop + 2, 1, LINE_HEIGHT - 4);
      }

      if (link && link.start >= lineStart && link.end <= end) {
        const [x0, x1] = [link.start, link.end].map((at) => xForCol(lineText, at - lineStart));
        ctx.fillStyle = LINK;
        ctx.fillRect(PADDING + x0! - scrollLeft, lineTop + LINE_HEIGHT - 3, x1! - x0!, 1);
      }

      // 2. Diagnostic squiggles
      for (const diag of diagnostics) {
        if (diag.end < lineStart || diag.start > end) continue;
        const a = Math.max(diag.start, lineStart) - lineStart;
        const b = Math.min(Math.max(diag.end, diag.start + 1), end) - lineStart;
        const x0 = PADDING + xForCol(lineText, a) - scrollLeft;
        const x1 = PADDING + xForCol(lineText, b) - scrollLeft;
        drawSquiggle(
          x0,
          x1,
          lineTop + LINE_HEIGHT - 2.5,
          diag.severity === "error" ? "#ef5350" : "#ffb300",
        );
      }

      // 3. Syntax-highlighted text runs
      const paintRun = (
        a: number,
        b: number,
        x0: number,
        x1: number,
        kind: number,
        color: string,
      ) => {
        if (x1 < viewLeft || x0 > viewRight) return;
        if (kind === 0) {
          if (x0 < viewLeft) {
            const cut = Math.floor((viewLeft - x0) / charWidth);
            a += cut;
            x0 += cut * charWidth;
          }
          if (x1 > viewRight) {
            const keep = Math.ceil((viewRight - x0) / charWidth);
            b = a + keep;
            x1 = x0 + keep * charWidth;
          }
        }
        ctx.fillStyle = color;
        ctx.fillText(text.slice(a, b), PADDING + x0 - scrollLeft, y);
      };

      const drawSegment = (a: number, b: number, color: string) => {
        if (!layout) {
          paintRun(a, b, (a - lineStart) * charWidth, (b - lineStart) * charWidth, 0, color);
          return;
        }
        const stop = b - lineStart;
        for (let i = a - lineStart; i < stop;) {
          const kind = layout.kind[i]!;
          if (kind === 1) {
            i++;
          } else if (kind === 0) {
            let r = i + 1;
            while (r < stop && layout.kind[r] === 0) r++;
            paintRun(lineStart + i, lineStart + r, layout.xs[i]!, layout.xs[r]!, 0, color);
            i = r;
          } else {
            const next = layout.ends[i]!;
            paintRun(lineStart + i, lineStart + next, layout.xs[i]!, layout.xs[next]!, kind, color);
            i = next;
          }
        }
      };

      let cursor = lineStart;
      while (tokens && j < count && tokens.from[j]! < end) {
        const from = Math.max(tokens.from[j]!, lineStart);
        const to = Math.min(tokens.to[j]!, end);
        if (to > from) {
          if (from > cursor) drawSegment(cursor, from, DEFAULT_TEXT_COLOR);
          const cls = tokens.cls[j]!;
          drawSegment(
            from,
            to,
            cls === NO_CLASS ? DEFAULT_TEXT_COLOR : PALETTE[TOKEN_CLASSES[cls]!],
          );
          cursor = to;
        }
        if (tokens.to[j]! > end) break;
        j++;
      }
      if (cursor < end) drawSegment(cursor, end, DEFAULT_TEXT_COLOR);
    }
  }

  function syncText() {
    if (textarea.value !== text) {
      text = textarea.value;
      lineStarts = computeLineStarts(text);
      link = null;
      if (!editing) setOthers([]);
    }
  }

  const version = (): Version => ({ text, selections: [...others, own()] });

  /** Puts in a changed text, and lets everything that follows the text know. */
  function write(next: string, selections: Selection[], isQuiet = true) {
    const { scrollLeft, scrollTop } = textarea;
    before = undefined;
    editing = true;
    try {
      textarea.value = next;
      textarea.scrollTo(scrollLeft, scrollTop);
      select(selections);
      editing = isQuiet;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    } finally {
      editing = false;
    }
  }

  function replaceRange(start: number, end: number, replacement: string, selectEnd?: number) {
    syncText();
    textarea.focus({ preventScroll: true });
    const selections = [caret(selectEnd ?? start + replacement.length)];
    const next = applyChanges(text, [{ start, end, text: replacement }]);
    history.record(version(), { text: next, selections });
    write(next, selections, false);
  }

  function edit({ changes, selections }: Edit, { focus = true } = {}) {
    syncText();
    if (focus) textarea.focus({ preventScroll: true });
    if (!changes.length) return select(selections);
    const next = applyChanges(text, changes);
    history.record(version(), { text: next, selections });
    write(next, selections);
  }

  function goTo(step: Version | undefined) {
    if (step) write(step.text, step.selections);
  }

  function scrollToOffset(offset: number) {
    syncText();
    const clamped = Math.max(0, Math.min(offset, text.length));
    const line = lineIndexForOffset(lineStarts, clamped);
    const ls = lineStarts[line]!;
    const le = lineEnd(line);
    const lineText = text.slice(ls, le);
    const targetX = PADDING + xForCol(lineText, clamped - ls);
    const targetY = PADDING + line * LINE_HEIGHT;

    const viewH = textarea.clientHeight;
    const viewW = textarea.clientWidth;
    if (viewH > 0) {
      if (
        targetY < textarea.scrollTop + LINE_HEIGHT ||
        targetY + LINE_HEIGHT > textarea.scrollTop + viewH - LINE_HEIGHT
      ) {
        textarea.scrollTop = Math.max(0, targetY - viewH / 2 + LINE_HEIGHT / 2);
      }
    }
    if (viewW > 0) {
      if (targetX < textarea.scrollLeft + 24 || targetX > textarea.scrollLeft + viewW - 24) {
        textarea.scrollLeft = Math.max(0, targetX - viewW / 2);
      }
    }
    scheduleDraw();
  }

  textarea.addEventListener("beforeinput", (event) => {
    const { inputType } = event;
    if (inputType !== "historyUndo" && inputType !== "historyRedo")
      return void (before = version());
    event.preventDefault();
    goTo(inputType === "historyUndo" ? history.undo() : history.redo());
  });
  textarea.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    goTo(key === "y" || event.shiftKey ? history.redo() : history.undo());
  });
  textarea.addEventListener("input", (event) => {
    syncText();
    if (!editing && before) {
      const { inputType } = event as InputEvent;
      const kind = /^(insertText|insertCompositionText|deleteContent)/.exec(inputType ?? "")?.[0];
      history.record(before, version(), kind);
      before = undefined;
    }
    scheduleDraw();
  });
  textarea.addEventListener("scroll", () => scheduleDraw());
  // Clicking, or a key that is not for several selections, goes on with that of the text area.
  document.addEventListener("selectionchange", () => {
    if (!others.length || editing) return;
    const { anchor, head } = own();
    if (anchor !== expected?.anchor || head !== expected.head) setOthers([]);
    // Another window can have the focus for a while.
    else if (document.activeElement !== textarea) setOthers([]);
  });
  textarea.addEventListener("mousedown", () => setOthers([]));
  textarea.addEventListener("blur", () => {
    if (document.activeElement !== textarea) setOthers([]);
  });

  new ResizeObserver(() => {
    measure();
    scheduleDraw();
  }).observe(textarea);

  measure();

  return {
    element: wrapper,
    textarea,
    setTokens(nextTokens: HighlightTokens, nextDiagnostics: EditorDiagnostic[] = []) {
      syncText();
      tokens = nextTokens;
      diagnostics = nextDiagnostics;
      scheduleDraw();
    },
    setActiveSpan(span: EditorSpan | null) {
      if (activeSpan?.start === span?.start && activeSpan?.end === span?.end) return;
      activeSpan = span;
      scheduleDraw();
    },
    refresh() {
      syncText();
      measure();
      scheduleDraw();
    },
    open(state) {
      history = state.history;
      before = undefined;
      textarea.value = state.text;
      syncText();
      setOthers([]);
      tokens = null;
      diagnostics = [];
      activeSpan = null;
      const { anchor, head } = state.selections.at(-1)!;
      textarea.setSelectionRange(Math.min(anchor, head), Math.max(anchor, head));
      textarea.scrollTo(...state.scroll);
      scheduleDraw();
    },
    state: () => ({
      ...version(),
      scroll: [textarea.scrollLeft, textarea.scrollTop],
      history,
    }),
    undo: () => goTo(history.undo()),
    redo: () => goTo(history.redo()),
    replaceRange,
    getCaretCoords(offset = textarea.selectionStart): CaretCoords {
      syncText();
      const clamped = Math.max(0, Math.min(offset, text.length));
      const line = lineIndexForOffset(lineStarts, clamped);
      const ls = lineStarts[line]!;
      const le = lineEnd(line);
      const lineText = text.slice(ls, le);
      const localX = PADDING + xForCol(lineText, clamped - ls) - textarea.scrollLeft;
      const localY = PADDING + line * LINE_HEIGHT - textarea.scrollTop;
      const rect = textarea.getBoundingClientRect();
      return {
        left: rect.left + localX,
        top: rect.top + localY,
        bottom: rect.top + localY + LINE_HEIGHT,
        localX,
        localY,
      };
    },
    scrollToOffset,
    selections: () => [...others, own()],
    select,
    edit,
    isQuiet: () => editing || others.length > 0,
    offsetAt(x: number, y: number) {
      const { left, top } = textarea.getBoundingClientRect();
      const [inX, inY] = [x - left, y - top];
      // Not on the scroll bars.
      if (inX < 0 || inY < 0 || inX >= textarea.clientWidth || inY >= textarea.clientHeight)
        return undefined;
      const line = Math.floor((inY + textarea.scrollTop - PADDING) / LINE_HEIGHT);
      if (line < 0 || line >= lineStarts.length) return undefined;
      const start = lineStarts[line]!;
      const col = colForX(text.slice(start, lineEnd(line)), inX + textarea.scrollLeft - PADDING);
      return col === undefined ? undefined : start + col;
    },
    boxOf,
    setLink(span: EditorSpan | null) {
      if (link?.start === span?.start && link?.end === span?.end) return;
      link = span;
      scheduleDraw();
    },
  };
}
