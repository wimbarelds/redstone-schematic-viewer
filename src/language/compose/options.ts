import type {
  Diagnostic,
  ExprNode,
  OptionsBagNode,
  OverlapMode,
  OverlapPolicy,
  Plane,
  SignedAxis,
} from "../ast";
import { EvalError, describeValue, evalExpr, type EvalEnv } from "../expr";
import type { Vec } from "./types";

export function getOpt(bag: OptionsBagNode | undefined, key: string): ExprNode | undefined {
  return bag?.entries.find((e) => e.key === key)?.value;
}

export function readKeyword(node: ExprNode): string | null {
  if (node.kind === "ident") return node.name;
  if (node.kind === "string") return node.value;
  if (node.kind === "unary" && node.op === "-" && node.operand.kind === "ident") {
    return "-" + node.operand.name;
  }
  return null;
}

export function readPlane(node: ExprNode | undefined, errors: Diagnostic[]): Plane {
  if (!node) return "xy";
  const kw = readKeyword(node)?.toLowerCase();
  if (kw === "xy") return "xy";
  if (kw === "xz") return "xz";
  if (kw === "zy" || kw === "yz") return "zy";
  errors.push({
    message: `Invalid plane "${kw ?? ""}" (expected xy, xz, or zy).`,
    span: node.span,
  });
  return "xy";
}

export function readSignedAxis(node: ExprNode, errors: Diagnostic[]): SignedAxis | null {
  const kw = readKeyword(node)?.toLowerCase().replace(/^\+/, "");
  if (kw === "x" || kw === "-x" || kw === "y" || kw === "-y" || kw === "z" || kw === "-z") {
    return kw;
  }
  errors.push({
    message: `Invalid axis "${kw ?? ""}" (expected x, -x, y, -y, z, or -z).`,
    span: node.span,
  });
  return null;
}

/**
 * Whether the layers of a slice go the other way than they do without a `stack:`: `xy` to the south, `zy` to the east,
 * and `xz` from the top down, which is `y` as it is in a build.
 */
export function readLayersReversed(
  node: ExprNode | undefined,
  plane: Plane,
  errors: Diagnostic[],
): boolean {
  const written = node && readSignedAxis(node, errors);
  if (!written) return false;
  const axis = plane === "xy" ? "z" : plane === "xz" ? "y" : "x";
  if (written === axis) return false;
  if (written === `-${axis}`) return true;
  errors.push({
    message: `the layers of a slice with plane: ${plane} go along ${axis}, so its stack is ${axis} or -${axis}.`,
    span: node.span,
  });
  return false;
}

export function readRotate(
  node: ExprNode | undefined,
  env: EvalEnv,
  errors: Diagnostic[],
): 0 | 90 | 180 | 270 {
  if (!node) return 0;
  if (node.kind === "angle") return node.degrees;
  if (node.kind === "string") {
    const m = node.value.trim().match(/^(\d+)(ccw|cw)?$/i);
    if (m) {
      const deg = Number(m[1]);
      if (deg === 0 || deg === 90 || deg === 180 || deg === 270) {
        return (m[2]?.toLowerCase() === "ccw" ? (360 - deg) % 360 : deg) as 0 | 90 | 180 | 270;
      }
    }
    errors.push({
      message: `Invalid rotate "${node.value}" (expected 0, 90, 180, 270, 90cw, 90ccw, etc.).`,
      span: node.span,
    });
    return 0;
  }
  try {
    const v = evalExpr(node, env);
    if (typeof v === "number" && (v === 0 || v === 90 || v === 180 || v === 270)) {
      return v as 0 | 90 | 180 | 270;
    }
    errors.push({
      message: `rotate must be 0, 90, 180, or 270 (got ${describeValue(v)}).`,
      span: node.span,
    });
  } catch (e) {
    if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
  }
  return 0;
}

export function readFlips(node: ExprNode | undefined, errors: Diagnostic[]): Array<"x" | "z"> {
  if (!node) return [];
  const items = node.kind === "array" ? node.elements : [node];
  const out: Array<"x" | "z"> = [];
  for (const item of items) {
    const kw = readKeyword(item)?.toLowerCase();
    if (kw === "x" || kw === "z") out.push(kw);
    else {
      errors.push({
        message: `Invalid flip "${kw ?? ""}" (expected x, z, or [x, z]).`,
        span: item.span,
      });
    }
  }
  return out;
}

/** `true` or `false`, or undefined if it is not there. */
export function readFlag(
  bag: OptionsBagNode | undefined,
  key: string,
  env: EvalEnv,
  errors: Diagnostic[],
): boolean | undefined {
  const node = getOpt(bag, key);
  if (!node) return undefined;
  try {
    const value = evalExpr(node, env);
    if (typeof value === "boolean") return value;
    errors.push({
      message: `${key} must be true or false (got ${describeValue(value)}).`,
      span: node.span,
    });
  } catch (e) {
    if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
  }
  return undefined;
}

export function readOverlapPolicy(
  node: ExprNode | undefined,
  fallback: OverlapPolicy,
  errors: Diagnostic[],
): OverlapPolicy {
  if (!node) return fallback;
  const kw = readKeyword(node)?.toLowerCase();
  if (kw === "error" || kw === "replace" || kw === "keep") return kw;
  if (kw === "dont-replace") return "keep";
  errors.push({
    message: `Invalid overlap policy "${kw ?? ""}" (expected error, replace, or keep).`,
    span: node.span,
  });
  return fallback;
}

export function readOverlapMode(
  node: ExprNode | undefined,
  fallback: OverlapMode,
  errors: Diagnostic[],
): OverlapMode {
  if (!node) return fallback;
  const kw = readKeyword(node)?.toLowerCase();
  if (kw === "bounding-box" || kw === "non-air") return kw;
  errors.push({
    message: `Invalid overlap-mode "${kw ?? ""}" (expected bounding-box or non-air).`,
    span: node.span,
  });
  return fallback;
}

export function readVec3(
  node: ExprNode,
  env: EvalEnv,
  label: string,
  errors: Diagnostic[],
): Vec | null {
  try {
    const val = evalExpr(node, env);
    if (
      Array.isArray(val) &&
      val.length === 3 &&
      val.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      return [
        Math.round(val[0] as number),
        Math.round(val[1] as number),
        Math.round(val[2] as number),
      ];
    }
    errors.push({
      message: `${label} must be a 3-number coordinate [x, y, z].`,
      span: node.span,
    });
  } catch (e) {
    if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
  }
  return null;
}

export function placeOnStack(axis: SignedAxis, cursor: number, size: Vec): Vec {
  switch (axis) {
    case "x":
      return [cursor, 0, 0];
    case "-x":
      return [cursor - size[0] + 1, 0, 0];
    case "y":
      return [0, cursor, 0];
    case "-y":
      return [0, cursor - size[1] + 1, 0];
    case "z":
      return [0, 0, cursor];
    case "-z":
      return [0, 0, cursor - size[2] + 1];
  }
}

export function advanceStack(axis: SignedAxis, cursor: number, size: Vec): number {
  switch (axis) {
    case "x":
      return cursor + size[0];
    case "-x":
      return cursor - size[0];
    case "y":
      return cursor + size[1];
    case "-y":
      return cursor - size[1];
    case "z":
      return cursor + size[2];
    case "-z":
      return cursor - size[2];
  }
}
