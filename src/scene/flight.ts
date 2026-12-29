// Flying through a build, like a spectator in Minecraft: the mouse looks around and the keys move.
import type { Vec } from "../minecraft/blocks";
import type { Viewer } from "./viewer";

/** By their place on the keyboard, so that they sit together in every layout. */
const KEYS: Record<string, Vec> = {
  KeyW: [0, 0, 1],
  ArrowUp: [0, 0, 1],
  KeyS: [0, 0, -1],
  ArrowDown: [0, 0, -1],
  KeyD: [1, 0, 0],
  ArrowRight: [1, 0, 0],
  KeyA: [-1, 0, 0],
  ArrowLeft: [-1, 0, 0],
  Space: [0, 1, 0],
  ShiftLeft: [0, -1, 0],
  ShiftRight: [0, -1, 0],
};
/** In blocks per second. */
const SPEED = { start: 7, slowest: 1, fastest: 40 };
/** How quickly the camera gets up to speed and stops again. */
const GRIP = 12;

/** The direction these keys move in, to the right, up and forward, at most 1 long. */
export function directionOf(codes: Iterable<string>): Vec {
  const sum: Vec = [0, 0, 0];
  for (const code of new Set([...codes].map((c) => KEYS[c]?.join())))
    code?.split(",").forEach((v, axis) => (sum[axis] += Number(v)));
  const length = Math.max(1, Math.hypot(sum[0], sum[2]));
  return [sum[0] / length, sum[1], sum[2] / length];
}

interface FlightCallbacks {
  /** When flying starts or stops. */
  onChange: (flying: boolean) => void;
  /** When the keys are first used to move. */
  onFirstMove: () => void;
  /** After each step in which the camera moved or turned. */
  onStep: () => void;
  onSpeed: (blocksPerSecond: number) => void;
}

export function createFlight(viewer: Viewer, canvas: HTMLCanvasElement, on: FlightCallbacks) {
  const held = new Set<string>();
  let flying = false;
  let hasMoved = false;
  let turned = false;
  let dragging = false;
  let speed = SPEED.start;
  let velocity: Vec = [0, 0, 0];
  let last = 0;

  const isLocked = () => document.pointerLockElement === canvas;
  /** Captures the mouse. Until that works, dragging looks around. */
  function lock(retry = true) {
    Promise.resolve(canvas.requestPointerLock?.()).catch(() => {
      // Browsers refuse for a moment after Escape.
      if (retry) setTimeout(() => flying && !isLocked() && lock(false), 1300);
    });
  }

  function start() {
    if (flying) return;
    flying = true;
    hasMoved = false;
    turned = true;
    velocity = [0, 0, 0];
    held.clear();
    viewer.startFlying();
    canvas.focus({ preventScroll: true });
    lock();
    on.onChange(true);
    last = performance.now();
    requestAnimationFrame(step);
  }

  function stop() {
    if (!flying) return;
    flying = dragging = false;
    if (isLocked()) document.exitPointerLock();
    viewer.stopFlying();
    on.onChange(false);
  }

  function step(now: number) {
    if (!flying) return;
    // Something else took over the camera, such as another schematic.
    if (!viewer.flying) return stop();
    const seconds = Math.min(0.1, Math.max(0, now - last) / 1000);
    last = now;
    const wanted = directionOf(held);
    const change = 1 - Math.exp(-GRIP * seconds);
    velocity = velocity.map((v, axis) => {
      const next = v + (wanted[axis] * speed - v) * change;
      return !wanted[axis] && Math.abs(next) < 0.01 ? 0 : next;
    }) as Vec;
    if (velocity.some(Boolean) || turned) {
      turned = false;
      viewer.fly(velocity.map((v) => v * seconds) as Vec);
      on.onStep();
    }
    requestAnimationFrame(step);
  }

  canvas.addEventListener("keydown", (event) => {
    if (!flying || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") stop();
    else if (KEYS[event.code]) {
      held.add(event.code);
      if (!hasMoved) on.onFirstMove();
      hasMoved = true;
    } else return;
    // These keys do other things in the Composer.
    event.preventDefault();
    event.stopPropagation();
  });
  canvas.addEventListener("keyup", (event) => held.delete(event.code));
  canvas.addEventListener("blur", stop);

  document.addEventListener("pointerlockchange", () => {
    if (isLocked()) {
      if (!flying) document.exitPointerLock();
    } else stop();
  });
  canvas.addEventListener("pointerdown", () => {
    if (!flying || isLocked()) return;
    dragging = true;
    lock();
  });
  window.addEventListener("pointerup", () => (dragging = false));
  window.addEventListener("pointermove", (event) => {
    if (!flying || !(isLocked() || dragging)) return;
    viewer.look(event.movementX, event.movementY);
    turned = true;
  });
  canvas.addEventListener(
    "wheel",
    (event) => {
      if (!flying) return;
      const next = speed * Math.exp(-event.deltaY * 0.0015);
      speed = Math.max(SPEED.slowest, Math.min(SPEED.fastest, next));
      on.onSpeed(speed);
    },
    { passive: true },
  );

  return { start, stop, toggle: () => (flying ? stop() : start()) };
}
