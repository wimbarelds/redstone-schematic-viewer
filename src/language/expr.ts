import { readTagged } from "../minecraft/titles";
import type { BinaryOp, ExprNode, ObjectEntryNode, Span } from "./ast";

export interface InventorySlotValue {
  __slot: true;
  id: string;
  count: number;
}

export type Value =
  | number
  | string
  | boolean
  | null
  | InventorySlotValue
  | Value[]
  | { [key: string]: Value };

export function isSlotValue(v: Value): v is InventorySlotValue {
  return typeof v === "object" && v !== null && !Array.isArray(v) && "__slot" in v;
}

export interface ExprError {
  message: string;
  span: Span;
}

export interface ParseExprResult {
  node?: ExprNode;
  error?: ExprError;
  /** Offset where parsing stopped (useful when parsing embedded expressions). */
  endOffset: number;
}

// ---------------------------------------------------------------------------
// Line/column helper
// ---------------------------------------------------------------------------

export interface SourceMap {
  spanAt(start: number, end: number): Span;
}

export function createSourceMap(source: string): SourceMap {
  const lineStarts: number[] = [0];
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  const locate = (offset: number): { line: number; col: number } => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, col: offset - lineStarts[lo] + 1 };
  };
  return {
    spanAt(start: number, end: number): Span {
      const { line, col } = locate(start);
      return { start, end, line, col };
    },
  };
}

// ---------------------------------------------------------------------------
// Tokenizer (enforcing whitespace around all binary operators)
// ---------------------------------------------------------------------------

type TokenKind =
  | "number"
  | "angle"
  | "string"
  | "ident"
  | "cell"
  | "placeholder"
  | "op"
  | "pipe"
  | "unary-minus"
  | "bang"
  | "lparen"
  | "rparen"
  | "lbracket"
  | "rbracket"
  | "lbrace"
  | "rbrace"
  | "comma"
  | "colon"
  | "dot"
  | "question"
  | "eof";

interface Token {
  kind: TokenKind;
  text: string;
  start: number;
  end: number;
  spaceBefore: boolean;
  spaceAfter: boolean;
}

/** Does this start a text in which brackets, commas and so on mean nothing? Backticks do, in id`...` and item`...`. */
export const isQuoteMark = (ch: string | undefined) => ch === '"' || ch === "'" || ch === "`";

const isWs = (ch: string) => ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
const isDigit = (ch: string) => ch >= "0" && ch <= "9";
const isIdentStart = (ch: string) =>
  (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
const isIdentPart = (ch: string) => isIdentStart(ch) || isDigit(ch);

const BLOCK_PART =
  /([A-Za-z_]\w*(?:-\w+)*)((?::[\w*~=-]+)?(?:\[\s*\w+\s*=\s*\w+\s*(?:,\s*\w+\s*=\s*\w+\s*)*\])?)/;
const CELL = new RegExp(`${BLOCK_PART.source}(?:\\+${BLOCK_PART.source})?`, "y");

/**
 * Where a block ends that starts at `start` and is written as in a slice, such as `Sa:u`. Undefined for only a name,
 * which can be of anything.
 */
export function cellEnd(source: string, start: number, limit = source.length): number | undefined {
  CELL.lastIndex = start;
  const written = CELL.exec(source)?.[0] ?? "";
  return /[:[+]/.test(written) && start + written.length <= limit
    ? start + written.length
    : undefined;
}

const TAGGED = /([A-Za-z_]\w*)?`([^`\n]*)`/y;

const TWO_CHAR_OPS = new Set(["||", "&&", "==", "!=", "<=", ">=", ">>"]);
const ONE_CHAR_OPS = new Set(["+", "-", "*", "/", "%", "<", ">"]);

function tokenize(
  source: string,
  startOffset: number,
  endOffset: number,
  sourceMap: SourceMap,
): { tokens: Token[]; error?: ExprError } {
  const tokens: Token[] = [];
  let i = startOffset;
  /** The brackets that are open, as a name right after `{` or a comma in there is a key. */
  const open: string[] = [];

  while (i < endOffset) {
    // Skip whitespace and inline # comments inside multiline expressions.
    while (i < endOffset) {
      if (isWs(source[i])) {
        i++;
      } else if (source[i] === "#") {
        while (i < endOffset && source[i] !== "\n") i++;
      } else {
        break;
      }
    }
    if (i >= endOffset) break;

    const start = i;
    const spaceBefore = start > startOffset && isWs(source[start - 1]);
    const ch = source[i];
    const two = i + 1 < endOffset ? source.slice(i, i + 2) : "";
    if ("([{".includes(ch)) open.push(ch);
    else if (")]}".includes(ch)) open.pop();

    // An item by its id or title: id`...` or item`...`
    TAGGED.lastIndex = i;
    const tagged = TAGGED.exec(source);
    if (tagged && tagged.index + tagged[0].length <= endOffset) {
      i += tagged[0].length;
      const read = readTagged(tagged[1] ?? "", tagged[2]!);
      if ("error" in read)
        return { tokens, error: { message: read.error, span: sourceMap.spanAt(start, i) } };
      tokens.push({
        kind: "string",
        text: read.value,
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }

    // String literal ("..." or '...')
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let value = "";
      let closed = false;
      while (i < endOffset) {
        const c = source[i++];
        if (c === "\\") {
          if (i >= endOffset) break;
          const esc = source[i++];
          value += esc === "n" ? "\n" : esc === "t" ? "\t" : esc;
        } else if (c === quote) {
          closed = true;
          break;
        } else {
          value += c;
        }
      }
      if (!closed) {
        return {
          tokens,
          error: { message: "Unterminated string literal.", span: sourceMap.spanAt(start, i) },
        };
      }
      tokens.push({
        kind: "string",
        text: value,
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }

    // Two-character binary operators (including >>)
    if (TWO_CHAR_OPS.has(two)) {
      i += 2;
      tokens.push({
        kind: two === ">>" ? "pipe" : "op",
        text: two,
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }

    // Punctuation
    if (ch === "(") {
      i++;
      tokens.push({
        kind: "lparen",
        text: "(",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }
    if (ch === ")") {
      i++;
      tokens.push({
        kind: "rparen",
        text: ")",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }
    if (ch === "[") {
      i++;
      tokens.push({
        kind: "lbracket",
        text: "[",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }
    if (ch === "]") {
      i++;
      tokens.push({
        kind: "rbracket",
        text: "]",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }
    if (ch === "{") {
      i++;
      tokens.push({
        kind: "lbrace",
        text: "{",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }
    if (ch === "}") {
      i++;
      tokens.push({
        kind: "rbrace",
        text: "}",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }
    if (ch === ",") {
      i++;
      tokens.push({
        kind: "comma",
        text: ",",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }
    if (ch === ".") {
      i++;
      tokens.push({
        kind: "dot",
        text: ".",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }
    if (ch === "?") {
      i++;
      tokens.push({
        kind: "question",
        text: "?",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }
    if (ch === ":") {
      i++;
      tokens.push({
        kind: "colon",
        text: ":",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }
    if (ch === "!") {
      i++;
      tokens.push({
        kind: "bang",
        text: "!",
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }

    // '-' can be binary operator (if spaceAfter) or unary negation marker (if immediately followed by operand).
    if (ch === "-") {
      const next = i + 1 < endOffset ? source[i + 1] : "";
      i++;
      const spaceAfter = i < endOffset && isWs(source[i]);
      if (!spaceAfter && (isDigit(next) || isIdentStart(next) || next === "(")) {
        tokens.push({
          kind: "unary-minus",
          text: "-",
          start,
          end: i,
          spaceBefore,
          spaceAfter,
        });
      } else {
        tokens.push({
          kind: "op",
          text: "-",
          start,
          end: i,
          spaceBefore,
          spaceAfter,
        });
      }
      continue;
    }

    // Other single-character binary operators (+, *, /, %, <, >)
    if (ONE_CHAR_OPS.has(ch)) {
      i++;
      tokens.push({
        kind: "op",
        text: ch,
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }

    // Number or angle literal (e.g. 90cw, 90ccw, 270cw)
    if (isDigit(ch)) {
      while (i < endOffset && isDigit(source[i])) i++;
      if (i < endOffset && source[i] === "." && i + 1 < endOffset && isDigit(source[i + 1])) {
        i++;
        while (i < endOffset && isDigit(source[i])) i++;
        tokens.push({
          kind: "number",
          text: source.slice(start, i),
          start,
          end: i,
          spaceBefore,
          spaceAfter: i < endOffset && isWs(source[i]),
        });
        continue;
      }
      // Optional cw / ccw rotation unit directly attached to an integer
      const rem = source.slice(i, endOffset);
      const angleMatch = rem.match(/^(ccw|cw)(?![a-zA-Z0-9_-])/i);
      if (angleMatch) {
        i += angleMatch[1].length;
        tokens.push({
          kind: "angle",
          text: source.slice(start, i),
          start,
          end: i,
          spaceBefore,
          spaceAfter: i < endOffset && isWs(source[i]),
        });
        continue;
      }
      tokens.push({
        kind: "number",
        text: source.slice(start, i),
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }

    // Identifier (may contain internal hyphens, e.g. size-x, delay-ticks, repeat-index) or '_' placeholder
    if (isIdentStart(ch)) {
      // A key of `repeat:` can have a minus, as in `{ -z: 5 }`.
      const before = tokens.at(tokens.at(-1)?.text === "-" ? -2 : -1)?.kind;
      const isKey = open.at(-1) === "{" && (before === "lbrace" || before === "comma");
      const end = isKey || before === "dot" ? undefined : cellEnd(source, start, endOffset);
      if (end !== undefined) {
        i = end;
        tokens.push({
          kind: "cell",
          text: source.slice(start, i),
          start,
          end: i,
          spaceBefore,
          spaceAfter: i < endOffset && isWs(source[i]),
        });
        continue;
      }
      i++;
      while (i < endOffset) {
        if (isIdentPart(source[i])) {
          i++;
        } else if (source[i] === "-" && i + 1 < endOffset && isIdentPart(source[i + 1])) {
          i++;
        } else {
          break;
        }
      }
      const text = source.slice(start, i);
      tokens.push({
        kind: text === "_" ? "placeholder" : "ident",
        text,
        start,
        end: i,
        spaceBefore,
        spaceAfter: i < endOffset && isWs(source[i]),
      });
      continue;
    }

    return {
      tokens,
      error: {
        message: `Unexpected character "${ch}".`,
        span: sourceMap.spanAt(start, start + 1),
      },
    };
  }

  tokens.push({
    kind: "eof",
    text: "",
    start: endOffset,
    end: endOffset,
    spaceBefore: true,
    spaceAfter: true,
  });
  return { tokens };
}

// ---------------------------------------------------------------------------
// Recursive-descent parser
// ---------------------------------------------------------------------------

function parseAngleDegrees(raw: string): 0 | 90 | 180 | 270 | null {
  const m = raw.match(/^(\d+)(ccw|cw)$/i);
  if (!m) return null;
  const deg = Number(m[1]);
  if (deg !== 0 && deg !== 90 && deg !== 180 && deg !== 270) return null;
  if (m[2].toLowerCase() === "ccw") {
    return ((360 - deg) % 360) as 0 | 90 | 180 | 270;
  }
  return deg as 0 | 90 | 180 | 270;
}

class ExprParser {
  private pos = 0;

  constructor(
    private tokens: Token[],
    private sourceMap: SourceMap,
  ) {}

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  private next(): Token {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return tok;
  }

  private span(start: number, end: number): Span {
    return this.sourceMap.spanAt(start, end);
  }

  private fail(message: string, tok = this.peek()): never {
    throw { message, span: this.span(tok.start, Math.max(tok.end, tok.start + 1)) } as ExprError;
  }

  private expectBinarySpaces(tok: Token) {
    if (!tok.spaceBefore || !tok.spaceAfter) {
      this.fail(
        `Binary operator "${tok.text}" must have whitespace on both sides (e.g. "a ${tok.text} b").`,
        tok,
      );
    }
  }

  parseFull(): ExprNode {
    const expr = this.parseTernary();
    const rest = this.peek();
    if (rest.kind !== "eof") {
      if (rest.kind === "unary-minus") {
        this.fail(
          `Unexpected "${rest.text}" after expression. Put spaces around "-" for subtraction (e.g. "5 - 3").`,
          rest,
        );
      }
      this.fail(`Unexpected token "${rest.text || "end of expression"}".`, rest);
    }
    return expr;
  }

  parseObjectBody(): ObjectEntryNode[] {
    const entries: ObjectEntryNode[] = [];
    if (this.peek().kind === "rbrace") return entries;
    while (true) {
      const keyTok = this.peek();
      let key: string;
      let keyStart = keyTok.start;
      let keyEnd = keyTok.end;
      if (keyTok.kind === "ident" || keyTok.kind === "string") {
        this.next();
        key = keyTok.text;
      } else if (
        keyTok.kind === "unary-minus" &&
        this.peek(1).kind === "ident" &&
        !keyTok.spaceAfter
      ) {
        // Signed axis key like `-z: width`
        this.next();
        const axisTok = this.next();
        key = "-" + axisTok.text;
        keyEnd = axisTok.end;
      } else if (
        keyTok.kind === "op" &&
        keyTok.text === "+" &&
        this.peek(1).kind === "ident" &&
        !keyTok.spaceAfter
      ) {
        // Signed axis key like `+z: width`
        this.next();
        const axisTok = this.next();
        key = axisTok.text;
        keyEnd = axisTok.end;
      } else {
        this.fail(`Expected option key, got "${keyTok.text || "end of input"}".`, keyTok);
      }

      const colon = this.peek();
      if (colon.kind !== "colon") {
        this.fail(`Expected ":" after option key "${key}".`, colon);
      }
      this.next();

      const value = this.parseTernary();
      entries.push({
        key,
        keySpan: this.span(keyStart, keyEnd),
        value,
        span: this.span(keyStart, value.span.end),
      });

      if (this.peek().kind === "comma") {
        this.next();
        if (this.peek().kind === "rbrace") break;
      } else {
        break;
      }
    }
    return entries;
  }

  /** `condition ? then : otherwise`, which binds loosest of all (spaces required around `?` and `:`). */
  private parseTernary(): ExprNode {
    const condition = this.parseOr();
    if (this.peek().kind !== "question") return condition;
    const qTok = this.next();
    this.expectBinarySpaces(qTok);
    const whenTrue = this.parseTernary();
    const cTok = this.peek();
    if (cTok.kind !== "colon") this.fail('Expected ":" to finish "? :".', cTok);
    this.next();
    this.expectBinarySpaces(cTok);
    const whenFalse = this.parseTernary();
    return {
      kind: "conditional",
      condition,
      whenTrue,
      whenFalse,
      span: this.span(condition.span.start, whenFalse.span.end),
    };
  }

  private parseOr(): ExprNode {
    let left = this.parseAnd();
    while (this.peek().kind === "op" && this.peek().text === "||") {
      const op = this.next();
      this.expectBinarySpaces(op);
      const right = this.parseAnd();
      left = {
        kind: "binary",
        op: "||",
        left,
        right,
        span: this.span(left.span.start, right.span.end),
      };
    }
    return left;
  }

  private parseAnd(): ExprNode {
    let left = this.parseComparison();
    while (this.peek().kind === "op" && this.peek().text === "&&") {
      const op = this.next();
      this.expectBinarySpaces(op);
      const right = this.parseComparison();
      left = {
        kind: "binary",
        op: "&&",
        left,
        right,
        span: this.span(left.span.start, right.span.end),
      };
    }
    return left;
  }

  private parseComparison(): ExprNode {
    let left = this.parsePipe();
    while (
      this.peek().kind === "op" &&
      ["==", "!=", "<", "<=", ">", ">="].includes(this.peek().text)
    ) {
      const op = this.next();
      this.expectBinarySpaces(op);
      const right = this.parsePipe();
      left = {
        kind: "binary",
        op: op.text as BinaryOp,
        left,
        right,
        span: this.span(left.span.start, right.span.end),
      };
    }
    return left;
  }

  private parsePipe(): ExprNode {
    let left = this.parseAdditive();
    while (this.peek().kind === "pipe") {
      const op = this.next();
      this.expectBinarySpaces(op);
      const right = this.parseAdditive();
      left = {
        kind: "pipe",
        left,
        right,
        span: this.span(left.span.start, right.span.end),
      };
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative();
    while (this.peek().kind === "op" && (this.peek().text === "+" || this.peek().text === "-")) {
      const op = this.next();
      this.expectBinarySpaces(op);
      const right = this.parseMultiplicative();
      left = {
        kind: "binary",
        op: op.text as BinaryOp,
        left,
        right,
        span: this.span(left.span.start, right.span.end),
      };
    }
    return left;
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parseUnary();
    while (
      this.peek().kind === "op" &&
      (this.peek().text === "*" || this.peek().text === "/" || this.peek().text === "%")
    ) {
      const op = this.next();
      this.expectBinarySpaces(op);
      const right = this.parseUnary();
      left = {
        kind: "binary",
        op: op.text as BinaryOp,
        left,
        right,
        span: this.span(left.span.start, right.span.end),
      };
    }
    return left;
  }

  private parseUnary(): ExprNode {
    const tok = this.peek();
    if (tok.kind === "unary-minus") {
      this.next();
      const operand = this.parseUnary();
      return {
        kind: "unary",
        op: "-",
        operand,
        span: this.span(tok.start, operand.span.end),
      };
    }
    if (tok.kind === "bang") {
      this.next();
      const operand = this.parseUnary();
      return {
        kind: "unary",
        op: "!",
        operand,
        span: this.span(tok.start, operand.span.end),
      };
    }
    // Allow "+x", "+y", "+z" as signed axis convenience (no space after '+')
    if (tok.kind === "op" && tok.text === "+" && !tok.spaceAfter && this.peek(1).kind === "ident") {
      this.next();
      const ident = this.next();
      return {
        kind: "ident",
        name: "+" + ident.text,
        span: this.span(tok.start, ident.end),
      };
    }
    return this.parseIndexed();
  }

  /** `colors[0]`: one item of a list. */
  private parseIndexed(): ExprNode {
    let node = this.parsePrimary();
    while (this.peek().kind === "lbracket" && !this.peek().spaceBefore) {
      this.next();
      const index = this.parseTernary();
      const close = this.peek();
      if (close.kind !== "rbracket") this.fail('Expected "]" after the index.', close);
      this.next();
      node = { kind: "index", list: node, index, span: this.span(node.span.start, close.end) };
    }
    return node;
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek();
    if (tok.kind === "number") {
      this.next();
      return { kind: "number", value: Number(tok.text), span: this.span(tok.start, tok.end) };
    }
    if (tok.kind === "angle") {
      this.next();
      const degrees = parseAngleDegrees(tok.text);
      if (degrees === null) {
        this.fail(`Rotation "${tok.text}" must be 0, 90, 180, or 270 degrees (cw/ccw).`, tok);
      }
      return { kind: "angle", degrees, raw: tok.text, span: this.span(tok.start, tok.end) };
    }
    if (tok.kind === "string") {
      this.next();
      return { kind: "string", value: tok.text, span: this.span(tok.start, tok.end) };
    }
    if (tok.kind === "cell") {
      this.next();
      const blocks = [...tok.text.matchAll(new RegExp(BLOCK_PART, "g"))].map((part) => {
        const [written, name, state] = part as unknown as [string, string, string];
        const start = tok.start + part.index + written.length - state.length - name.length;
        return { name, nameSpan: this.span(start, start + name.length), state };
      });
      return { kind: "cell", blocks, span: this.span(tok.start, tok.end) };
    }
    if (tok.kind === "placeholder") {
      this.next();
      return { kind: "placeholder", span: this.span(tok.start, tok.end) };
    }
    if (tok.kind === "ident") {
      this.next();
      if (tok.text === "true") {
        return { kind: "boolean", value: true, span: this.span(tok.start, tok.end) };
      }
      if (tok.text === "false") {
        return { kind: "boolean", value: false, span: this.span(tok.start, tok.end) };
      }
      if (tok.text === "null") {
        return { kind: "null", span: this.span(tok.start, tok.end) };
      }
      // Function call: ident(arg1, arg2)
      if (this.peek().kind === "lparen" && !this.peek().spaceBefore) {
        this.next(); // '('
        const args: ExprNode[] = [];
        if (this.peek().kind !== "rparen") {
          while (true) {
            args.push(this.parseTernary());
            if (this.peek().kind === "comma") {
              this.next();
              if (this.peek().kind === "rparen") break;
            } else {
              break;
            }
          }
        }
        const close = this.peek();
        if (close.kind !== "rparen") {
          this.fail(`Expected ")" to close call to "${tok.text}".`, close);
        }
        this.next();
        return {
          kind: "call",
          callee: tok.text,
          calleeSpan: this.span(tok.start, tok.end),
          args,
          span: this.span(tok.start, close.end),
        };
      }
      if (this.peek().kind === "dot") {
        const dotTok = this.next();
        if (tok.text !== "inner" && tok.text !== "outer" && tok.text !== "global") {
          this.fail(
            `Unknown scope qualifier "${tok.text}" (expected inner, outer, or global).`,
            tok,
          );
        }
        if (dotTok.spaceBefore || dotTok.spaceAfter) {
          this.fail(`Scope qualifier "${tok.text}.name" cannot have spaces around ".".`, dotTok);
        }
        const member = this.peek();
        if (member.kind !== "ident") {
          this.fail(`Expected identifier after "${tok.text}.".`, member);
        }
        this.next();
        return {
          kind: "scoped-ident",
          scope: tok.text,
          name: member.text,
          span: this.span(tok.start, member.end),
        };
      }
      return { kind: "ident", name: tok.text, span: this.span(tok.start, tok.end) };
    }
    if (tok.kind === "lparen") {
      this.next();
      const inner = this.parseTernary();
      const close = this.peek();
      if (close.kind !== "rparen") {
        this.fail('Expected matching ")".', close);
      }
      this.next();
      return { ...inner, span: this.span(tok.start, close.end) };
    }
    if (tok.kind === "lbracket") {
      this.next();
      const elements: ExprNode[] = [];
      if (this.peek().kind !== "rbracket") {
        while (true) {
          elements.push(this.parseTernary());
          if (this.peek().kind === "comma") {
            this.next();
            if (this.peek().kind === "rbracket") break;
          } else {
            break;
          }
        }
      }
      const close = this.peek();
      if (close.kind !== "rbracket") {
        this.fail('Expected matching "]".', close);
      }
      this.next();
      return { kind: "array", elements, span: this.span(tok.start, close.end) };
    }
    if (tok.kind === "lbrace") {
      this.next();
      const entries = this.parseObjectBody();
      const close = this.peek();
      if (close.kind !== "rbrace") {
        this.fail('Expected matching "}".', close);
      }
      this.next();
      return { kind: "object", entries, span: this.span(tok.start, close.end) };
    }
    this.fail(`Expected an expression, got "${tok.text || "end of input"}".`, tok);
  }
}

export function parseExpr(
  source: string,
  startOffset = 0,
  endOffset = source.length,
  sourceMap = createSourceMap(source),
): ParseExprResult {
  const { tokens, error } = tokenize(source, startOffset, endOffset, sourceMap);
  if (error) return { error, endOffset };
  const parser = new ExprParser(tokens, sourceMap);
  try {
    const node = parser.parseFull();
    return { node, endOffset };
  } catch (err) {
    return { error: err as ExprError, endOffset };
  }
}

export function parseOptionsBag(
  source: string,
  startOffset: number,
  endOffset: number,
  sourceMap = createSourceMap(source),
): { bag?: { entries: ObjectEntryNode[]; span: Span }; error?: ExprError } {
  const res = parseExpr(source, startOffset, endOffset, sourceMap);
  if (res.error) return { error: res.error };
  if (!res.node || res.node.kind !== "object") {
    return {
      error: {
        message: 'Expected options object "{ ... }".',
        span: res.node?.span ?? sourceMap.spanAt(startOffset, endOffset),
      },
    };
  }
  return { bag: { entries: res.node.entries, span: res.node.span } };
}

/**
 * Finds the matching closing delimiter (`}`, `]`, `)`) starting at `openPos`,
 * skipping quoted strings and `# ...` line comments. Returns -1 if unclosed.
 */
export function findMatchingDelimiter(
  source: string,
  openPos: number,
  limit = source.length,
): number {
  const open = source[openPos];
  const close = open === "{" ? "}" : open === "[" ? "]" : open === "(" ? ")" : "";
  if (!close) return -1;
  let depth = 0;
  let i = openPos;
  while (i < limit) {
    const ch = source[i];
    if (isQuoteMark(ch)) {
      const q = ch;
      i++;
      while (i < limit) {
        if (source[i] === "\\") i += 2;
        else if (source[i] === q) {
          i++;
          break;
        } else i++;
      }
      continue;
    }
    if (ch === "#") {
      while (i < limit && source[i] !== "\n") i++;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Evaluator
// ---------------------------------------------------------------------------

export interface EvalEnv {
  vars: Record<string, Value>;
  /** Local/inner scope bindings (defaults to `vars` when omitted). */
  innerVars?: Record<string, Value>;
  /** Enclosing/outer scope bindings (for `outer.<name>` lookups). */
  outerVars?: Record<string, Value>;
  /** Global Minecraft block ID validator (treats valid block IDs as global bindings). */
  isBlock?: (id: string) => boolean;
  /** Other names for blocks, such as redstone_dust. */
  aliases?: Record<string, string>;
  /** The blocks that the symbols of the legend stand for. */
  legend?: ReadonlyMap<string, string>;
  placeholder?: Value;
}

export class EvalError extends Error {
  span: Span;
  constructor(message: string, span: Span) {
    super(message);
    this.span = span;
  }
}

function asNumber(v: Value, label: string, span: Span): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new EvalError(`${label} expected a number, got ${describeValue(v)}.`, span);
  }
  return v;
}

function asString(v: Value, label: string, span: Span): string {
  if (typeof v !== "string") {
    throw new EvalError(`${label} expected a string, got ${describeValue(v)}.`, span);
  }
  return v;
}

export function asBoolean(v: Value, label: string, span: Span): boolean {
  if (typeof v !== "boolean") {
    throw new EvalError(`${label} expected a boolean, got ${describeValue(v)}.`, span);
  }
  return v;
}

export function describeValue(v: Value): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (isSlotValue(v)) return `slot(${v.id}:${v.count})`;
  if (typeof v === "object") return "object";
  return typeof v;
}

type BuiltinFn = (args: Value[], span: Span) => Value;

/** A shared schematic could otherwise ask for so many that the page hangs. */
export const MAX_SLOTS = 1000;

const BUILTINS: Record<string, BuiltinFn> = {
  round(args, span) {
    if (args.length !== 1) throw new EvalError("round() expects 1 argument.", span);
    return Math.round(asNumber(args[0], "round()", span));
  },
  floor(args, span) {
    if (args.length !== 1) throw new EvalError("floor() expects 1 argument.", span);
    return Math.floor(asNumber(args[0], "floor()", span));
  },
  ceil(args, span) {
    if (args.length !== 1) throw new EvalError("ceil() expects 1 argument.", span);
    return Math.ceil(asNumber(args[0], "ceil()", span));
  },
  abs(args, span) {
    if (args.length !== 1) throw new EvalError("abs() expects 1 argument.", span);
    return Math.abs(asNumber(args[0], "abs()", span));
  },
  sqrt(args, span) {
    if (args.length !== 1) throw new EvalError("sqrt() expects 1 argument.", span);
    const n = asNumber(args[0], "sqrt()", span);
    if (n < 0) throw new EvalError("sqrt() cannot take a negative number.", span);
    return Math.sqrt(n);
  },
  min(args, span) {
    if (args.length < 1) throw new EvalError("min() expects at least 1 argument.", span);
    return Math.min(...args.map((a) => asNumber(a, "min()", span)));
  },
  max(args, span) {
    if (args.length < 1) throw new EvalError("max() expects at least 1 argument.", span);
    return Math.max(...args.map((a) => asNumber(a, "max()", span)));
  },
  clamp(args, span) {
    if (args.length !== 3) {
      throw new EvalError("clamp() expects 3 arguments: clamp(value, min, max).", span);
    }
    const val = asNumber(args[0], "clamp()", span);
    const lo = asNumber(args[1], "clamp()", span);
    const hi = asNumber(args[2], "clamp()", span);
    if (lo > hi) throw new EvalError(`clamp() min (${lo}) cannot exceed max (${hi}).`, span);
    return Math.min(hi, Math.max(lo, val));
  },
  odd(args, span) {
    if (args.length !== 1) throw new EvalError("odd() expects 1 argument.", span);
    return Math.abs(asNumber(args[0], "odd()", span) % 2) === 1;
  },
  even(args, span) {
    if (args.length !== 1) throw new EvalError("even() expects 1 argument.", span);
    return asNumber(args[0], "even()", span) % 2 === 0;
  },
  mod(args, span) {
    if (args.length !== 2) throw new EvalError("mod() expects 2 arguments.", span);
    const a = asNumber(args[0], "mod()", span);
    const b = asNumber(args[1], "mod()", span);
    if (b === 0) throw new EvalError("Division by zero in mod().", span);
    return ((a % b) + b) % b;
  },
  pow(args, span) {
    if (args.length !== 2) throw new EvalError("pow() expects 2 arguments.", span);
    return Math.pow(asNumber(args[0], "pow()", span), asNumber(args[1], "pow()", span));
  },
  if(args, span) {
    if (args.length !== 3) {
      throw new EvalError("if() expects 3 arguments: if(condition, thenValue, elseValue).", span);
    }
    return asBoolean(args[0], "if()", span) ? args[1] : args[2];
  },
  /** Splits a total item count into Minecraft item stacks (default max stack size 64). */
  stack(args, span) {
    if (args.length < 2 || args.length > 3) {
      throw new EvalError(
        "stack() expects 2 or 3 arguments: stack(itemId, count, maxStack?).",
        span,
      );
    }
    const id = asString(args[0], "stack()", span).replace(/^minecraft:/, "");
    const total = Math.max(0, Math.floor(asNumber(args[1], "stack()", span)));
    const maxStack = args.length === 3 ? Math.floor(asNumber(args[2], "stack()", span)) : 64;
    if (maxStack < 1 || maxStack > 99) {
      throw new EvalError("stack() maxStack must be between 1 and 99.", span);
    }
    if (total / maxStack > MAX_SLOTS) throw new EvalError("stack() makes too many stacks.", span);
    const slots: InventorySlotValue[] = [];
    let rem = total;
    while (rem > 0) {
      const count = Math.min(rem, maxStack);
      slots.push({ __slot: true, id, count });
      rem -= count;
    }
    return slots;
  },
  /** Puts an item in that many more slots, or all slots of a list. */
  add(args, span) {
    if (args.length < 2 || args.length > 3) {
      throw new EvalError("add() expects 2 or 3 arguments: add(list, item, slots?).", span);
    }
    const [list, item, slots = 1] = args;
    if (!Array.isArray(list)) {
      throw new EvalError('add() adds to a list, such as [] >> add("stick", 4).', span);
    }
    const times = Math.max(0, Math.floor(asNumber(slots, "add()", span)));
    const items = Array.isArray(item) ? item : [item];
    if (list.length + times * items.length > MAX_SLOTS)
      throw new EvalError(`add() goes up to ${MAX_SLOTS} slots.`, span);
    return [...list, ...Array.from({ length: times }, () => items).flat()];
  },
  /** Pads an array of inventory slots to a target slot count with empty slots (""). */
  pad(args, span) {
    if (args.length < 2 || args.length > 3) {
      throw new EvalError("pad() expects 2 or 3 arguments: pad(list, length, fill?).", span);
    }
    const raw = args[0];
    const list: Value[] = Array.isArray(raw) ? [...raw] : [raw];
    const target = Math.max(0, Math.floor(asNumber(args[1], "pad()", span)));
    if (target > MAX_SLOTS) throw new EvalError(`pad() goes up to ${MAX_SLOTS} slots.`, span);
    const fill: Value = args.length === 3 ? args[2] : "";
    while (list.length < target) list.push(fill);
    return list;
  },
};

function hasPlaceholder(node: ExprNode): boolean {
  switch (node.kind) {
    case "placeholder":
      return true;
    case "unary":
      return hasPlaceholder(node.operand);
    case "binary":
      return hasPlaceholder(node.left) || hasPlaceholder(node.right);
    case "pipe":
      // An inner pipe binds its own placeholder on its right side.
      return hasPlaceholder(node.left);
    case "conditional":
      return [node.condition, node.whenTrue, node.whenFalse].some(hasPlaceholder);
    case "call":
      return node.args.some(hasPlaceholder);
    case "array":
      return node.elements.some(hasPlaceholder);
    case "index":
      return hasPlaceholder(node.list) || hasPlaceholder(node.index);
    case "object":
      return node.entries.some((e) => hasPlaceholder(e.value));
    default:
      return false;
  }
}

function unknownVarHint(name: string, vars: Record<string, Value>): string {
  if (name.includes("-")) {
    const parts = name.split("-");
    if (parts.length === 2 && (parts[0] in vars || /^\d+$/.test(parts[0]))) {
      return ` — did you mean "${parts[0]} - ${parts[1]}"?`;
    }
  }
  return "";
}

/** The block that a global name stands for, if any. */
function globalBlock(name: string, env: EvalEnv): string | undefined {
  const id = env.aliases && Object.hasOwn(env.aliases, name) ? env.aliases[name]! : name;
  return env.isBlock?.(id) ? id : undefined;
}

export function evalExpr(node: ExprNode, env: EvalEnv): Value {
  switch (node.kind) {
    case "number":
      return node.value;
    case "string":
      return node.value;
    case "boolean":
      return node.value;
    case "null":
      return null;
    case "angle":
      return node.degrees;
    case "placeholder":
      if (env.placeholder === undefined) {
        throw new EvalError(
          'Placeholder "_" can only be used on the right side of ">>".',
          node.span,
        );
      }
      return env.placeholder;
    case "ident":
      if (Object.hasOwn(env.vars, node.name)) return env.vars[node.name];
      {
        const symbol = env.legend?.get(node.name);
        if (symbol !== undefined) return symbol;
        const block = globalBlock(node.name, env);
        if (block !== undefined) return block;
      }
      throw new EvalError(
        `Unknown variable "${node.name}"${unknownVarHint(node.name, env.vars)}.`,
        node.span,
      );
    case "cell": {
      const { blocks } = node;
      if (blocks.length > 1 && blocks.every(({ state }) => !state))
        for (const { name } of blocks)
          if (Object.hasOwn(env.vars, name) || !(env.legend?.has(name) || globalBlock(name, env)))
            throw new EvalError(
              'Binary operator "+" must have whitespace on both sides (e.g. "a + b").',
              node.span,
            );
      return blocks
        .map(({ name, nameSpan, state }) => {
          const id = evalExpr({ kind: "ident", name, span: nameSpan }, env);
          return asString(id, `"${name}${state}"`, nameSpan) + state;
        })
        .join("+");
    }
    case "scoped-ident": {
      if (node.scope === "inner") {
        const inner = env.innerVars ?? env.vars;
        if (Object.hasOwn(inner, node.name)) return inner[node.name];
        throw new EvalError(`Unknown variable "${node.name}" in inner scope.`, node.span);
      }
      if (node.scope === "outer") {
        if (env.outerVars && Object.hasOwn(env.outerVars, node.name)) {
          return env.outerVars[node.name];
        }
        throw new EvalError(`Unknown variable "${node.name}" in outer scope.`, node.span);
      }
      const block = globalBlock(node.name, env);
      if (block !== undefined) return block;
      throw new EvalError(`"${node.name}" is not a global Minecraft block id.`, node.span);
    }
    case "unary": {
      const val = evalExpr(node.operand, env);
      if (node.op === "-") return -asNumber(val, 'Unary "-"', node.span);
      return !asBoolean(val, 'Unary "!"', node.span);
    }
    case "binary": {
      if (node.op === "&&") {
        const left = asBoolean(evalExpr(node.left, env), '"&&"', node.left.span);
        return left ? asBoolean(evalExpr(node.right, env), '"&&"', node.right.span) : false;
      }
      if (node.op === "||") {
        const left = asBoolean(evalExpr(node.left, env), '"||"', node.left.span);
        return left ? true : asBoolean(evalExpr(node.right, env), '"||"', node.right.span);
      }
      const left = evalExpr(node.left, env);
      const right = evalExpr(node.right, env);
      if (node.op === "==") return left === right;
      if (node.op === "!=") return left !== right;
      const isText = (v: Value) => typeof v === "string" || typeof v === "number";
      if (node.op === "+" && (typeof left === "string" || typeof right === "string")) {
        if (isText(left) && isText(right)) return `${left as string}${right as string}`;
      }
      const l = asNumber(left, `"${node.op}"`, node.left.span);
      const r = asNumber(right, `"${node.op}"`, node.right.span);
      switch (node.op) {
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          if (r === 0) throw new EvalError("Division by zero.", node.span);
          return l / r;
        case "%":
          if (r === 0) throw new EvalError("Division by zero in modulo.", node.span);
          return l % r;
        case "<":
          return l < r;
        case "<=":
          return l <= r;
        case ">":
          return l > r;
        case ">=":
          return l >= r;
      }
    }
    case "conditional": {
      const test = asBoolean(evalExpr(node.condition, env), '"? :"', node.condition.span);
      return evalExpr(test ? node.whenTrue : node.whenFalse, env);
    }
    case "pipe": {
      const piped = evalExpr(node.left, env);
      if (hasPlaceholder(node.right)) {
        return evalExpr(node.right, { ...env, placeholder: piped });
      }
      if (node.right.kind === "ident") {
        const fn = BUILTINS[node.right.name];
        if (!fn) {
          throw new EvalError(`Unknown pipe function "${node.right.name}".`, node.right.span);
        }
        return fn([piped], node.right.span);
      }
      if (node.right.kind === "call") {
        const fn = BUILTINS[node.right.callee];
        if (!fn) {
          throw new EvalError(`Unknown function "${node.right.callee}".`, node.right.calleeSpan);
        }
        const args = node.right.args.map((a) => evalExpr(a, env));
        return fn([piped, ...args], node.right.span);
      }
      throw new EvalError(
        'Right side of ">>" must be a function name, function call, or expression containing "_".',
        node.right.span,
      );
    }
    case "call": {
      const fn = BUILTINS[node.callee];
      if (!fn) {
        throw new EvalError(`Unknown function "${node.callee}".`, node.calleeSpan);
      }
      const args = node.args.map((a) => evalExpr(a, env));
      return fn(args, node.span);
    }
    case "array":
      return node.elements.map((el) => evalExpr(el, env));
    case "index": {
      const list = evalExpr(node.list, env);
      if (!Array.isArray(list)) {
        throw new EvalError(
          `Only a list has items to pick with "[...]", not ${describeValue(list)}.`,
          node.list.span,
        );
      }
      const index = asNumber(evalExpr(node.index, env), "An index", node.index.span);
      const item = list[index];
      if (item === undefined) {
        const range = list.length ? `they go from 0 to ${list.length - 1}` : "it is empty";
        throw new EvalError(`The list has no item ${index}: ${range}.`, node.index.span);
      }
      return item;
    }
    case "object": {
      const out: Record<string, Value> = {};
      for (const entry of node.entries) {
        out[entry.key] = evalExpr(entry.value, env);
      }
      return out;
    }
  }
}
