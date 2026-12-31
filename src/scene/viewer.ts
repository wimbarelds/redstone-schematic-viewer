// A schematic on a canvas, with a camera that orbits or flies, or a flat (orthographic) 2D one.
import { mat4, vec3 } from "gl-matrix";
import { createProgram, Renderer, type Shading } from "../deepslate/renderer";
import type { Resources } from "../deepslate/resources";
import type { Vec } from "../minecraft/blocks";
import { hitboxOf } from "./hitboxes";
import {
  createMarkPainter,
  createMeasure,
  facesOf,
  createCover,
  MARK_SHADERS,
  type Box,
  type NoteMark,
} from "./note-marks";
import type { View } from "../language/cell";
import { seesAll, turnAround, viewOf, zoomTo, type Orbit } from "./orbit";
import { SceneModel, type ModelBlock } from "./scene-model";
import { takeApart } from "./take-apart";
import { createThinParts, type Facing } from "./thin-parts";
import { buildVoxelShellTriangles } from "./voxel-outline";

const FOV = (70 * Math.PI) / 180;
/** How near and how far away something can be and still be drawn. */
const [NEAR, FAR] = [0.1, 500];

/** The full cube of a block, the edges of its model, or a line around how it looks on screen. */
export type HoverStyle = "block" | "model" | "silhouette";

export type OutlineBlock = ModelBlock;

/** The sides that the 2D camera can look at. */
export type Side = "front" | "right" | "back" | "left" | "top";

/** How the 2D camera stands for each of them. */
const SIDES: Record<Side, { yaw: number; pitch: number }> = {
  front: { yaw: 0, pitch: 0 },
  right: { yaw: -Math.PI / 2, pitch: 0 },
  back: { yaw: Math.PI, pitch: 0 },
  left: { yaw: Math.PI / 2, pitch: 0 },
  top: { yaw: 0, pitch: Math.PI / 2 },
};

/** Where the camera is, to come back to. */
export interface Camera {
  side: Side | null;
  orbit: Orbit;
  /** It was moved by hand, or else it still shows all there is. */
  moved: boolean;
  zoomedIn: boolean;
}

export interface Showing<T extends ModelBlock> {
  /** What the camera frames and turns around, if that is not the whole. */
  bounds?: Box;
  /** Blocks with the same key stay together when the scene is taken apart. For copies, their number is after a tab. */
  groupOf?: (block: T) => string;
  /** These with those that are not on show now, so that what is taken apart stays in the same place without them. */
  all?: T[];
  /** Goes to what is on show from the same angle, rather than to stay where it is. */
  goThere?: boolean;
}

/** Blocks that stay together when the scene is taken apart. */
interface Group {
  /** The same for copies of one thing. */
  kind: string;
  blocks: ModelBlock[];
  /** Where its blocks are, also those that are not on show. */
  places: Vec[];
  /** How far it goes when the scene is fully apart, once that is known. */
  way?: Vec;
  middle: Vec;
  low: Vec;
  high: Vec;
  model?: SceneModel;
}

/** A part of an outline that moves along with its group. */
interface OutlinePiece {
  group: Group | undefined;
  model: SceneModel;
  glassBuffer: WebGLBuffer | null;
  glassVertexCount: number;
}

interface SilhouetteBatch {
  blocks: OutlineBlock[];
  pieces: OutlinePiece[];
  color: [number, number, number, number];
  /** Outline thickness in CSS pixels. */
  thickness: number;
}

interface MaskProgram {
  program: WebGLProgram;
  aPos: number;
  uProj: WebGLUniformLocation;
  uView: WebGLUniformLocation;
}

interface SilhouetteProgram {
  program: WebGLProgram;
  aQuad: number;
  uMask: WebGLUniformLocation;
  uTexel: WebGLUniformLocation;
  uRadius: WebGLUniformLocation;
  uColor: WebGLUniformLocation;
  quadBuffer: WebGLBuffer;
}

interface MaskTarget {
  fbo: WebGLFramebuffer;
  texture: WebGLTexture;
  width: number;
  height: number;
}

/** With more groups than this it is no longer clear what goes where, and it takes long to draw. */
const MOST_GROUPS = 400;
/** How long the camera takes to go somewhere else, in ms. */
const GLIDE = 250;

const ORIGIN: Vec = [0, 0, 0];
const plus = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const moveBox = (box: Box, by: Vec) => box.map((corner) => plus(corner, by)) as Box;
const middleOf = ([low, high]: Box) => low.map((n, i) => (n + high[i]!) / 2) as Vec;

const MIN_DISTANCE = 1.2;
/** Zooming and moving are slower for what is close, but no slower than for something this far away. */
const CLOSE = 2;
/** How much closer each pixel of scrolling comes. Two fingers on a touchpad scroll far fewer pixels to zoom. */
const ZOOM = { wheel: 0.002, touchpad: 0.01, most: 0.4 };
/** How many blocks away from the structure the camera can fly. */
const ROAM = 48;
/** The room that a label takes up on the side of a block, in pixels. */
const LABEL = { width: 22, height: 20, smallest: 0.6 };
/** Where along the side of a block to look whether it is in view. */
const GRID = [0.1, 0.3, 0.5, 0.7, 0.9];

/** Is a point in the cell of a block? */
const isWithin = (point: Vec, pos: Vec) =>
  pos.every((v, axis) => point[axis]! >= v && point[axis]! <= v + 1);

export class Viewer {
  private renderer: Renderer;
  private resources: Resources;
  private model: SceneModel;
  private blocks: ModelBlock[] = [];
  private hitboxes: Array<{ block: ModelBlock; box: Box }> = [];
  private showHitboxes = false;
  private gl: WebGLRenderingContext;
  private maskProg: MaskProgram;
  private silhouetteProg: SilhouetteProgram;
  private maskTarget: MaskTarget | null = null;
  private hoverOutline: SilhouetteBatch | null = null;
  private hoverKey = "";
  private selectOutline: SilhouetteBatch | null = null;
  private selectKey = "";
  private caretOutline: SilhouetteBatch | null = null;
  private caretKey = "";
  private measure: ReturnType<typeof createMeasure>;
  private painter: ReturnType<typeof createMarkPainter>;
  private marks: Array<NoteMark & { box: Box }> = [];
  /** Whether a block that is not see-through is in the way between two points. */
  private isCovered = createCover([]);
  private size: Vec = [1, 1, 1];
  private bounds: Box = [ORIGIN, [1, 1, 1]];
  private groups: Group[] = [];
  private groupOf = new Map<ModelBlock, Group>();
  /** How far the groups are apart, from 0 to 1. */
  private apart = 0;
  private thinParts: ReturnType<typeof createThinParts> | undefined;
  /** What the thin parts were last made for. */
  private thinFor = "";
  private changes = 0;
  /** Counts the ways that the camera went, so that one can stop when the next begins. */
  private glides = 0;
  private view: View = "side";
  private yaw = 0;
  private pitch = 0;
  private distance = 8;
  /** How much at the bottom has something over it, in pixels, so that what is framed stays clear of that. */
  covered = 0;
  private pan: Orbit["pan"] = [0, 0];
  /** How far away what the pointer took hold of is, which moves along with the pointer. */
  private grabbed = 8;
  /** What the camera turns around, if not the centre of the structure. */
  private pivot: Vec | null = null;
  /** Where the camera is while it flies. */
  private eye: Vec | null = null;
  /** Whether the user has moved the camera since it was last framed. */
  private moved = false;
  /** Whether they zoomed in on a part of it, rather than looking at the whole. */
  private zoomedIn = false;
  /** Frames the scene again the way it was last framed. */
  private frame = () => this.reset();
  private matrix = mat4.create();
  private projection = mat4.create();
  private queued = false;
  /** The side that the 2D camera looks at, or null for the 3D one. */
  private flatSide: Side | null = null;
  private hovered: OutlineBlock | null = null;
  private hoverStyle: HoverStyle = "block";
  private hoverWidth = 2;
  private shading: Shading = { sides: 1, corners: 1 };

  private canvas: HTMLCanvasElement;
  /** Called after every draw, so that HTML overlays can follow the camera. */
  private onDraw: () => void;

  constructor(canvas: HTMLCanvasElement, resources: Resources, onDraw: () => void = () => {}) {
    this.canvas = canvas;
    this.resources = resources;
    this.onDraw = onDraw;
    this.gl = canvas.getContext("webgl", { preserveDrawingBuffer: true })!;
    if (!this.gl) throw new Error("WebGL is not available in this browser.");
    this.renderer = new Renderer(this.gl, resources);
    this.model = new SceneModel(this.gl);
    this.maskProg = this.createMaskProgram();
    this.silhouetteProg = this.createSilhouetteProgram();
    this.measure = createMeasure(resources);
    this.painter = createMarkPainter(this.gl, createProgram(this.gl, ...MARK_SHADERS));
  }

  private get orthographic() {
    return this.flatSide !== null;
  }

  private createMaskProgram(): MaskProgram {
    const { gl } = this;
    const program = createProgram(
      gl,
      `attribute vec3 aPos;
       uniform mat4 uProj;
       uniform mat4 uView;
       void main() { gl_Position = uProj * uView * vec4(aPos, 1.0); }`,
      `precision mediump float;
       void main() { gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0); }`,
    );
    return {
      program,
      aPos: gl.getAttribLocation(program, "aPos"),
      uProj: gl.getUniformLocation(program, "uProj")!,
      uView: gl.getUniformLocation(program, "uView")!,
    };
  }

  private createSilhouetteProgram(): SilhouetteProgram {
    const { gl } = this;
    const program = createProgram(
      gl,
      `attribute vec2 aQuad;
       varying vec2 vUv;
       void main() {
         vUv = aQuad * 0.5 + 0.5;
         gl_Position = vec4(aQuad, 0.0, 1.0);
       }`,
      `precision mediump float;
       varying vec2 vUv;
       uniform sampler2D uMask;
       uniform vec2 uTexel;
       uniform float uRadius;
       uniform vec4 uColor;
       void main() {
         float center = texture2D(uMask, vUv).a;
         if (center > 0.08) discard;
         float edge = 0.0;
         for (int ring = 1; ring <= 3; ring++) {
           float r = uRadius * (float(ring) / 3.0);
           for (int i = 0; i < 16; i++) {
             float a = float(i) * 0.3926990817; // 2*PI / 16
             vec2 off = vec2(cos(a), sin(a)) * r * uTexel;
             edge = max(edge, texture2D(uMask, vUv + off).a);
           }
         }
         if (edge < 0.04) discard;
         float alpha = smoothstep(0.04, 0.25, edge) * uColor.a;
         gl_FragColor = vec4(uColor.rgb, alpha);
       }`,
    );
    const quadBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    return {
      program,
      aQuad: gl.getAttribLocation(program, "aQuad"),
      uMask: gl.getUniformLocation(program, "uMask")!,
      uTexel: gl.getUniformLocation(program, "uTexel")!,
      uRadius: gl.getUniformLocation(program, "uRadius")!,
      uColor: gl.getUniformLocation(program, "uColor")!,
      quadBuffer,
    };
  }

  private ensureMaskTarget(width: number, height: number): MaskTarget {
    const { gl } = this;
    if (this.maskTarget && this.maskTarget.width === width && this.maskTarget.height === height) {
      return this.maskTarget;
    }
    if (this.maskTarget) {
      gl.deleteFramebuffer(this.maskTarget.fbo);
      gl.deleteTexture(this.maskTarget.texture);
    }
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    // WebGL1 requires CLAMP_TO_EDGE + LINEAR/NEAREST for non-power-of-two textures.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.maskTarget = { fbo, texture, width, height };
    return this.maskTarget;
  }

  setResources(resources: Resources) {
    this.resources = resources;
    this.measure = createMeasure(resources);
    this.renderer.dispose();
    this.renderer = new Renderer(this.gl, resources);
    this.clearOutlineBatch("hover");
    this.clearOutlineBatch("select");
    this.clearOutlineBatch("caret");
    this.thinParts?.dispose();
    this.thinParts = undefined;
    this.changes++;
    this.model.update(resources, this.size, this.blocks);
    this.disposeGroupModels();
    this.draw();
  }

  setBlocks<T extends ModelBlock>(size: Vec, view: View, blocks: T[], showing: Showing<T> = {}) {
    const { bounds = [ORIGIN, size], groupOf, all = blocks, goThere = false } = showing;
    this.hitboxes = blocks.flatMap((block) => {
      const box = hitboxOf(block);
      return box ? [{ block, box }] : [];
    });
    const before = this.orbit;
    const resized = bounds.join() !== this.bounds.join();
    // Another kind of view has another head-on side, so the 2D camera has to start over.
    const reframe = this.moved
      ? this.orthographic && view !== this.view
      : resized || view !== this.view;
    const turns = view !== this.view && !goThere;
    this.size = size;
    if (resized && !reframe && !goThere) this.keepView(bounds);
    this.bounds = bounds;
    this.view = view;
    this.blocks = blocks;
    this.changes++;
    const shown = new Set<ModelBlock>(blocks);
    this.setGroups(groupOf ? all.map((block) => [block, groupOf(block)]) : [], shown);
    this.model.update(this.resources, size, blocks);
    this.setMarks([], []);
    this.hovered = null;
    this.clearOutlineBatch("hover");
    this.clearOutlineBatch("select");
    this.clearOutlineBatch("caret");
    if (goThere) this.goTo(bounds, before);
    else if (reframe && turns) this.reset();
    else if (reframe) this.frame();
    else this.draw();
  }

  private setGroups(keys: Array<[ModelBlock, string]>, shown: ReadonlySet<ModelBlock>) {
    this.disposeGroupModels();
    const groups = new Map<string, Group>();
    this.groupOf.clear();
    for (const [block, key] of keys) {
      let group = groups.get(key);
      if (!group) {
        group = {
          kind: key.split("\t")[0]!,
          blocks: [],
          places: [],
          middle: ORIGIN,
          low: [...block.pos],
          high: [...block.pos],
        };
        groups.set(key, group);
      }
      if (shown.has(block)) group.blocks.push(block);
      group.places.push(block.pos);
      this.groupOf.set(block, group);
      block.pos.forEach((v, i) => {
        group.low[i] = Math.min(group.low[i]!, v);
        group.high[i] = Math.max(group.high[i]!, v + 1);
      });
    }
    this.groups = [...groups.values()];
    if (groups.size < 2 || groups.size > MOST_GROUPS) {
      this.groups = [];
      this.groupOf.clear();
    }
    for (const group of this.groups) group.middle = middleOf([group.low, group.high]);
  }

  private disposeGroupModels() {
    for (const group of this.groups) {
      group.model?.dispose();
      group.model = undefined;
    }
  }

  /** Whether there is anything to take apart. */
  get comesApart() {
    return this.groups.length > 0;
  }

  /** Moves the groups away from each other: from 0, where they belong, to 1. */
  setApart(amount: number) {
    if (amount === this.apart) return;
    this.apart = amount;
    this.placeMarks();
    // Someone who has a place to look from keeps it.
    if (!this.moved && !this.eye) this.distance = this.framedDistance();
    this.draw();
  }

  /** How far a block is from where it belongs, while the scene is taken apart. */
  private offsetOf = (block: ModelBlock): Vec => this.offsetOfGroup(this.groupOf.get(block));

  private offsetOfGroup(group: Group | undefined): Vec {
    if (!group || !this.apart) return ORIGIN;
    if (!group.way) {
      const ways = takeApart(
        this.groups.map(({ places }) => places),
        this.groups.map(({ kind }) => kind),
      );
      this.groups.forEach((one, i) => (one.way = ways[i]));
    }
    return group.way!.map((n) => n * this.apart) as Vec;
  }

  get flat() {
    return this.orthographic;
  }

  /** The side that is on show in 2D, if it is. */
  get side() {
    return this.flatSide;
  }

  get camera(): Camera {
    const { orbit, flatSide: side, zoomedIn } = this;
    return { side, orbit, zoomedIn, moved: this.moved || this.pivot !== null };
  }

  /** Puts it back where it was, for the same scene. */
  set camera({ side, orbit, moved, zoomedIn }: Camera) {
    this.flatSide = side;
    if (!moved) {
      this.reset();
      return;
    }
    this.glides++;
    const { yaw, pitch, distance, pan, pivot } = orbit;
    Object.assign(this, { yaw, pitch, distance, pan, pivot, moved, zoomedIn, eye: null });
    this.draw();
  }

  get cameraYaw() {
    return this.yaw;
  }

  /** Switches to the 2D camera that looks at a side, or back to the 3D one. */
  setSide(side: Side | null) {
    this.flatSide = side;
    this.reset();
  }

  /** Has the 2D camera look at the middle of a box from any angle, with this many blocks from top to bottom. */
  frameFlat({ yaw, pitch }: { yaw: number; pitch: number }, box: Box, high: number) {
    this.frame = () => this.frameFlat({ yaw, pitch }, box, high);
    this.glides++;
    this.flatSide ??= "front";
    this.yaw = yaw;
    this.pitch = pitch;
    this.pan = [0, 0];
    this.eye = null;
    this.pivot = middleOf(box);
    this.moved = this.zoomedIn = false;
    this.distance = high / 2 / Math.tan(FOV / 2);
    this.draw();
  }

  /** Half of the height of the structure's units that the 2D camera shows. */
  private get halfHeight() {
    return this.distance * Math.tan(FOV / 2);
  }

  /** Frames the schematic. The 3D angle is slightly raised, so flat things like dust show. */
  reset() {
    this.frame = () => this.reset();
    this.glides++;
    const isSide = this.view === "side";
    const { yaw, pitch } = this.flatSide
      ? SIDES[this.flatSide]
      : { yaw: isSide ? 0.45 : 0, pitch: isSide ? 0.4 : 1.05 };
    this.yaw = yaw;
    this.pitch = pitch;
    this.pan = [0, 0];
    this.pivot = this.eye = null;
    this.moved = this.zoomedIn = false;
    this.distance = this.framedDistance();
    this.draw();
  }

  /** Goes to look at a box, or at all there is, from the angle that the camera has now. */
  goTo(box = this.bounds, from = this.orbit, glides = true) {
    this.frame = () => this.goTo(box, undefined, false);
    const target = middleOf(box);
    const isWhole = box === this.bounds;
    const start = turnAround(from, target);
    // In 2D the distance is how far it is zoomed out.
    if (this.orthographic) start.distance = from.distance;
    this.eye = null;
    this.pivot = isWhole ? null : target;
    this.zoomedIn = !isWhole;
    const end = isWhole ? this.framedDistance() : this.framedDistance(minus(box[1], box[0]), 1.4);
    const nr = ++this.glides;
    const begun = performance.now();
    const isStill = !glides || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const step = (now: number) => {
      if (nr !== this.glides) return;
      const part = isStill ? 1 : Math.min(1, Math.max(0, now - begun) / GLIDE);
      const left = (1 - part) ** 3;
      this.distance = end + (start.distance - end) * left;
      this.pan = [start.pan[0] * left, start.pan[1] * left];
      this.draw();
      if (part < 1) requestAnimationFrame(step);
      else this.moved = !isWhole;
    };
    step(begun);
  }

  /** The box around blocks, by default where they are while the scene is taken apart. */
  boxAround(blocks: ModelBlock[], isApart = true): Box | undefined {
    if (!blocks.length) return undefined;
    const low: Vec = [Infinity, Infinity, Infinity];
    const high: Vec = [-Infinity, -Infinity, -Infinity];
    for (const block of blocks) {
      const at = isApart ? plus(block.pos, this.offsetOf(block)) : block.pos;
      at.forEach((v, i) => {
        low[i] = Math.min(low[i]!, v);
        high[i] = Math.max(high[i]!, v + 1);
      });
    }
    return [low, high];
  }

  /** How long, high and deep the structure is around its centre, also when it is taken apart. */
  private get extent(): Vec {
    const { bounds, centre } = this;
    const size = minus(bounds[1], bounds[0]);
    if (!this.apart) return size;
    for (const group of this.groups) {
      const offset = this.offsetOfGroup(group);
      for (const corner of [group.low, group.high])
        corner.forEach((v, i) => {
          size[i] = Math.max(size[i]!, 2 * Math.abs(v + offset[i]! - centre[i]!));
        });
    }
    return size;
  }

  /**
   * The closest camera distance at which all 8 corners of the structure are in view. `margin` is
   * the empty space around it, as a factor, and `above` that above and below it.
   */
  private fitDistance(
    yaw: number,
    pitch: number,
    aspect: number,
    margin: number,
    size = this.extent,
    above = margin,
  ) {
    const [w, h, d] = size;
    const rot = this.rotation(yaw, pitch);
    const tan = Math.tan(FOV / 2);
    let distance = 0;
    for (let mask = 0; mask < 8; mask++) {
      const corner = vec3.fromValues(
        mask & 1 ? w / 2 : -w / 2,
        mask & 2 ? h / 2 : -h / 2,
        mask & 4 ? d / 2 : -d / 2,
      );
      const [x, y, z] = vec3.transformMat4(corner, corner, rot);
      const half = Math.max(Math.abs(y) * above, (Math.abs(x) / aspect) * margin);
      // Nearer corners look bigger in 3D. In 2D, depth makes no difference.
      distance = Math.max(distance, half / tan + (this.orthographic ? 0 : z));
    }
    return distance;
  }

  private rotation(yaw: number, pitch: number) {
    const rot = mat4.create();
    mat4.rotateX(rot, rot, pitch);
    return mat4.rotateY(rot, rot, yaw);
  }

  /** The distance that frames the schematic, or something as big as `size`, from the current angle. */
  private framedDistance(size = this.extent, margin = 1.1) {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const aspect = width / Math.max(1, height) || 1;
    const clear = Math.max(height / 2, height - 2 * this.covered);
    const above = Math.max(margin, height / clear || 1);
    return this.fitDistance(this.yaw, this.pitch, aspect, margin, size, above);
  }

  /** Takes on a new size without turning the camera, once the user has chosen their own view. */
  private keepView(bounds: Box) {
    const grown = minus(middleOf(bounds), this.centre);
    this.bounds = bounds;
    // This place does not depend on the size.
    if (this.eye || this.pivot) return;
    if (!this.zoomedIn) {
      this.distance = Math.max(this.distance, this.framedDistance());
      return;
    }
    // Zoomed in on a detail: the camera turns around the centre, so make up for its shift.
    const [x, y, z] = vec3.transformMat4(vec3.create(), grown, this.rotation(this.yaw, this.pitch));
    this.pan = [this.pan[0] + x, this.pan[1] + y];
    if (!this.orthographic) this.distance = Math.max(MIN_DISTANCE, this.distance - z);
  }

  /** Computes camera yaw, pitch, and distance to frame all 8 corners of the structure. */
  private computeFramedCamera(
    width: number,
    height: number,
  ): {
    yaw: number;
    pitch: number;
    distance: number;
  } {
    const [w, h, d] = this.extent;
    const isSingle = w === 1 && h === 1 && d === 1;
    const yaw = isSingle ? 0.7 : 0.55;
    const pitch = isSingle ? 0.55 : this.view === "top" ? 0.92 : 0.42;

    const distance = this.fitDistance(yaw, pitch, width / Math.max(1, height), 1.15);
    return { yaw, pitch, distance };
  }

  /** Frames the schematic tightly in 3D (matching thumbnail framing), resetting pan and angle. */
  resetFramed() {
    this.frame = () => this.resetFramed();
    this.glides++;
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    const cam = this.computeFramedCamera(width, height);
    this.yaw = cam.yaw;
    this.pitch = cam.pitch;
    this.distance = cam.distance;
    this.pan = [0, 0];
    this.pivot = this.eye = null;
    this.moved = this.zoomedIn = false;
    this.draw();
  }

  private placeCamera() {
    const { orbit, eye } = this;
    // Zoom does not move the 2D camera, so it can stay well clear of the blocks.
    if (this.orthographic) orbit.distance = 100;
    this.matrix = viewOf(eye ? { ...orbit, pivot: eye, distance: 0, pan: [0, 0] } : orbit);
  }

  private get centre() {
    return middleOf(this.bounds);
  }

  private get orbit(): Orbit {
    const { yaw, pitch, distance, pan } = this;
    return { yaw, pitch, distance, pan, pivot: this.pivot ?? this.centre };
  }

  /** Turns around a point from now on, or else around the centre, without moving the camera. */
  private turnAround(point?: Vec) {
    const { distance, pan } = turnAround(this.orbit, point ?? this.centre);
    this.pivot = point ?? null;
    this.distance = distance;
    this.pan = pan;
  }

  /** How far to the right and up a point on the canvas is, for each block away from the camera. */
  private aimAt(x: number, y: number): [number, number] {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const scale = Math.tan(FOV / 2) / (height / 2);
    return [(x - width / 2) * scale, (height / 2 - y) * scale];
  }

  /** What is this far away at a point on the canvas. */
  private pointAt(x: number, y: number, distance: number) {
    const [right, up] = this.aimAt(x, y).map((v) => v * distance);
    const inverse = mat4.invert(mat4.create(), viewOf(this.orbit))!;
    return [...vec3.transformMat4(vec3.create(), [right, up, -distance], inverse)] as Vec;
  }

  /** How far the centre of the structure is in front of the camera. */
  private get centreDistance() {
    return turnAround(this.orbit, this.centre).distance;
  }

  /**
   * Whether they look at the structure as a whole, rather than at something in it. That its centre is in the middle of
   * the screen does not say so: what they look at can be right in front of it.
   */
  private get looksAtAll() {
    const { distance, pan } = turnAround(this.orbit, this.centre);
    if (Math.hypot(...pan) > (distance * Math.tan(FOV / 2)) / 4) return false;
    // From another angle some of it can be out of view, also for those who did not zoom in.
    if (!this.zoomedIn) return true;
    const { clientWidth, clientHeight } = this.canvas;
    const [right, down] = this.aimAt(clientWidth, clientHeight);
    return seesAll(this.orbit, this.centre, this.extent, [right, -down]);
  }

  /** Takes hold of what is at a point on the canvas, to turn around it or to move it. */
  private grab(x: number, y: number) {
    if (this.orthographic) return;
    this.placeCamera();
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const found = this.hit(x, y, this.blocks)?.distance;
    // Seen as a whole, a structure turns around its own centre.
    if (this.looksAtAll) this.turnAround();
    else if (found !== undefined) this.turnAround(this.pointAt(x, y, found));
    else {
      const ahead =
        this.hit(width / 2, height / 2, this.blocks)?.distance ?? Math.max(CLOSE, this.distance);
      this.turnAround(this.pointAt(width / 2, height / 2, ahead));
    }
    this.grabbed = Math.max(CLOSE, found ?? this.distance);
  }

  /** Has zooming go to what is at a point on the canvas, or to as far away as the centre if nothing is there. */
  private aimZoom(x: number, y: number) {
    if (this.orthographic) return;
    this.placeCamera();
    const found = this.hit(x, y, this.blocks)?.distance;
    const distance = found ?? Math.max(CLOSE, this.distance, this.centreDistance);
    this.turnAround(this.pointAt(x, y, distance));
    this.grabbed = Math.max(CLOSE, distance);
  }

  /** Zooms in or out, with what is at a point on the canvas staying there. */
  private zoomBy(factor: number, x: number, y: number) {
    const before = this.distance;
    const away = this.orthographic ? before : this.centreDistance;
    const furthest = Math.max(120, this.framedDistance() * 1.5);
    const step = Math.max(this.orthographic ? 0 : CLOSE, before) * (factor - 1);
    // It stops in front of a block, but goes on through one that it has ended up in.
    const nearest = this.isInBlock() ? -Infinity : Math.min(before, MIN_DISTANCE);
    const after =
      before +
      (factor < 1
        ? Math.max(step, nearest - before)
        : Math.min(step, Math.max(0, furthest - away)));
    this.pan = zoomTo(this.orbit, after, this.aimAt(x, y)).pan;
    this.distance = after;
    this.grabbed = Math.max(CLOSE, this.grabbed + after - before);
    this.zoomedIn = away + after - before < this.framedDistance();
    if (!this.zoomedIn && !this.orthographic) this.turnAround();
  }

  get flying() {
    return this.eye !== null;
  }

  /** Whether the camera is inside a block, as it can turn or move into one. */
  private isInBlock() {
    if (this.orthographic) return false;
    const eye = this.pointAt(0, 0, 0);
    return this.blocks.some((block) => isWithin(minus(eye, this.offsetOf(block)), block.pos));
  }

  /** Lets go of the structure, so that the camera can fly from where it is now. */
  startFlying() {
    if (this.orthographic) this.setSide(null);
    this.glides++;
    this.placeCamera();
    const inverse = mat4.invert(mat4.create(), this.matrix)!;
    this.eye = [...vec3.transformMat4(vec3.create(), [0, 0, 0], inverse)] as Vec;
    this.moved = true;
    this.draw();
  }

  /** Moves the flying camera by this many blocks to the right, up and forward. */
  fly([right, up, forward]: Vec) {
    if (!this.eye) return;
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    const step = [right * cos + forward * sin, up, right * sin - forward * cos];
    // Not so far away that the structure is hard to find again.
    this.eye = this.eye.map((v, axis) =>
      Math.max(-ROAM, Math.min(this.size[axis] + ROAM, v + step[axis])),
    ) as Vec;
    this.draw();
  }

  /** Turns the flying camera, by a mouse movement in pixels. */
  look(dx: number, dy: number) {
    this.yaw += dx * 0.0025;
    this.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.pitch + dy * 0.0025));
  }

  /** Stays where the camera is, and has it turn around what it looks at from now on. */
  stopFlying() {
    if (!this.eye) return;
    const flat = Math.cos(this.pitch);
    const ahead = [Math.sin(this.yaw) * flat, -Math.sin(this.pitch), -Math.cos(this.yaw) * flat];
    const { eye } = this;
    let distance = 6;
    if (this.hovered) {
      const pos = plus(this.hovered.pos, this.offsetOf(this.hovered));
      distance = ahead.reduce((sum, v, axis) => sum + v * (pos[axis] + 0.5 - eye[axis]), 0);
    }
    this.distance = Math.max(MIN_DISTANCE, distance);
    this.pivot = eye.map((v, axis) => v + ahead[axis] * this.distance) as Vec;
    this.pan = [0, 0];
    this.zoomedIn = true;
    this.eye = null;
    this.draw();
  }

  draw() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      const { canvas, gl } = this;
      const ratio = window.devicePixelRatio || 1;
      const width = Math.round(canvas.clientWidth * ratio);
      const height = Math.round(canvas.clientHeight * ratio);
      if (width === 0 || height === 0) return;
      if (canvas.width !== width || canvas.height !== height)
        Object.assign(canvas, { width, height });
      gl.viewport(0, 0, width, height);
      const { projection } = this;
      if (this.orthographic) {
        const half = this.halfHeight;
        const wide = (half * width) / height;
        mat4.ortho(projection, -wide, wide, -half, half, NEAR, FAR);
      } else mat4.perspective(projection, FOV, width / height, NEAR, FAR);

      this.placeCamera();

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.drawScene();
      const flat = this.orthographic;
      const on = { projection, view: this.matrix, width, height, ratio, flat };
      if (this.showHitboxes) {
        const boxes = this.hitboxes.map(({ block, box }) => moveBox(box, this.offsetOf(block)));
        this.painter.hitboxes(boxes, on);
      }
      if (this.marks.length) {
        this.painter.marks(this.marks, on);
      }
      if (this.caretOutline) this.drawSilhouetteBatch(this.caretOutline, width, height, ratio);
      if (this.hoverOutline) this.drawSilhouetteBatch(this.hoverOutline, width, height, ratio);
      if (this.selectOutline) this.drawSilhouetteBatch(this.selectOutline, width, height, ratio);
      if (!this.hoverOutline && this.hovered) {
        const lines = this.hoverStyle === "model" ? this.measure.lines(this.hovered) : undefined;
        const at = plus(this.hovered.pos, this.offsetOf(this.hovered));
        this.painter.wireframe(at, lines, this.hoverWidth, on);
      }
      this.onDraw();
    });
  }

  private drawScene() {
    if (!this.apart || !this.groups.length) this.drawStructure(this.model, this.matrix);
    else {
      // From back to front, for what is see-through.
      const away = (group: Group) =>
        vec3.transformMat4(
          vec3.create(),
          plus(group.middle, this.offsetOfGroup(group)),
          this.matrix,
        )[2]!;
      for (const group of this.groups.toSorted((a, b) => away(a) - away(b))) {
        if (!group.model) {
          group.model = new SceneModel(this.gl);
          group.model.update(this.resources, this.size, group.blocks);
        }
        const offset = this.offsetOfGroup(group);
        this.drawStructure(group.model, mat4.translate(mat4.create(), this.matrix, offset));
      }
    }
    if (!this.orthographic) return;
    this.thinParts ??= createThinParts(this.gl, this.resources);
    const madeFor = [this.yaw, this.pitch, this.apart, this.changes].join();
    if (madeFor !== this.thinFor) this.thinParts.update(this.blocks, this.facing, this.offsetOf);
    this.thinFor = madeFor;
    this.thinParts.draw(this.projection, this.matrix);
  }

  /** The axes that the 2D camera has to the right, up and towards it. */
  private get facing(): Facing {
    const rot = this.rotation(this.yaw, this.pitch);
    const row = (i: number) => [rot[i], rot[i + 4], rot[i + 8]].map((v) => Math.round(v!)) as Vec;
    return { right: row(0), up: row(1), back: row(2) };
  }

  private clearOutlineBatch(kind: "hover" | "select" | "caret") {
    const batch =
      kind === "hover"
        ? this.hoverOutline
        : kind === "select"
          ? this.selectOutline
          : this.caretOutline;
    if (batch) this.freePieces(batch);
    if (kind === "hover") {
      this.hoverOutline = null;
      this.hoverKey = "";
    } else if (kind === "select") {
      this.selectOutline = null;
      this.selectKey = "";
    } else {
      this.caretOutline = null;
      this.caretKey = "";
    }
  }

  private freePieces(batch: SilhouetteBatch) {
    for (const { model, glassBuffer } of batch.pieces) {
      model.dispose();
      if (glassBuffer) this.gl.deleteBuffer(glassBuffer);
    }
    batch.pieces = [];
  }

  /** Makes the models of an outline: one, or one for each group, as those can be moved apart. */
  private makePieces(batch: SilhouetteBatch) {
    this.freePieces(batch);
    const { gl } = this;
    const groups = new Map<Group | undefined, OutlineBlock[]>();
    for (const block of batch.blocks) {
      const group = this.groupOf.get(block);
      const known = groups.get(group);
      if (known) known.push(block);
      else groups.set(group, [block]);
    }
    batch.pieces = [...groups].map(([group, blocks]) => {
      const model = new SceneModel(gl);
      model.update(this.resources, this.size, blocks);
      const clear = blocks.filter(({ id }) => id === "glass").map(({ pos }) => pos);
      const piece: OutlinePiece = {
        group,
        model,
        glassBuffer: null,
        glassVertexCount: 0,
      };
      if (clear.length > 0) {
        const verts = buildVoxelShellTriangles(clear);
        piece.glassBuffer = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, piece.glassBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
        piece.glassVertexCount = verts.length / 3;
      }
      return piece;
    });
  }

  private setOutlineBatch(
    kind: "hover" | "select" | "caret",
    key: string,
    blocks: OutlineBlock[],
    color: [number, number, number, number],
    thickness: number,
  ) {
    const prevKey =
      kind === "hover" ? this.hoverKey : kind === "select" ? this.selectKey : this.caretKey;
    if (key === prevKey) return;
    this.clearOutlineBatch(kind);
    if (blocks.length === 0) {
      this.draw();
      return;
    }

    const batch: SilhouetteBatch = { blocks, pieces: [], color, thickness };
    this.makePieces(batch);
    if (kind === "hover") {
      this.hoverOutline = batch;
      this.hoverKey = key;
    } else if (kind === "select") {
      this.selectOutline = batch;
      this.selectKey = key;
    } else {
      this.caretOutline = batch;
      this.caretKey = key;
    }
    this.draw();
  }

  /** Renders a crisp 2D screen-space silhouette contour around the actual 3D block models of a component. */
  private drawSilhouetteBatch(batch: SilhouetteBatch, width: number, height: number, dpr: number) {
    if (width <= 0 || height <= 0) return;
    const { gl, maskProg, silhouetteProg, renderer, projection } = this;
    const target = this.ensureMaskTarget(width, height);

    // Pass 1: Render the component's actual 3D block models into the offscreen mask texture,
    // accumulating alpha across all opaque and semi-transparent parts.
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    for (const { model, group, glassBuffer, glassVertexCount } of batch.pieces) {
      const view = mat4.translate(mat4.create(), this.matrix, this.offsetOfGroup(group));
      renderer.use(view, projection);
      model.draw(renderer, view, this.orthographic);

      // Fill clear glass interiors so clear glass cubes get an outer contour rather than hollow frames.
      if (!glassBuffer) continue;
      gl.useProgram(maskProg.program);
      gl.uniformMatrix4fv(maskProg.uProj, false, projection);
      gl.uniformMatrix4fv(maskProg.uView, false, view);
      gl.bindBuffer(gl.ARRAY_BUFFER, glassBuffer);
      gl.enableVertexAttribArray(maskProg.aPos);
      gl.vertexAttribPointer(maskProg.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, glassVertexCount);
      gl.disableVertexAttribArray(maskProg.aPos);
    }

    // Pass 2: Draw the 2D screen-space outer contour onto the main framebuffer.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.useProgram(silhouetteProg.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.uniform1i(silhouetteProg.uMask, 0);
    gl.uniform2f(silhouetteProg.uTexel, 1 / width, 1 / height);
    gl.uniform1f(silhouetteProg.uRadius, batch.thickness * dpr);
    const [r, g, b, a] = batch.color;
    gl.uniform4f(silhouetteProg.uColor, r, g, b, a);

    gl.bindBuffer(gl.ARRAY_BUFFER, silhouetteProg.quadBuffer);
    gl.enableVertexAttribArray(silhouetteProg.aQuad);
    gl.vertexAttribPointer(silhouetteProg.aQuad, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.disableVertexAttribArray(silhouetteProg.aQuad);

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
  }

  private drawStructure(model: SceneModel, matrix: mat4) {
    const { gl, renderer } = this;
    // Preserve premultiplied Porter-Duff alpha in the transparent WebGL framebuffer.
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // Seen head-on, nearly everything faces the same way, so darker sides would only make it all darker.
    renderer.use(matrix, this.projection, this.orthographic ? undefined : this.shading);
    model.draw(renderer, matrix, this.orthographic);
  }

  /** Where a point of the structure ends up on the canvas, in CSS pixels. */
  project([x, y, z]: Vec): [number, number] {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const point = vec3.transformMat4(vec3.create(), [x, y, z], this.matrix);
    const scale = this.orthographic
      ? height / 2 / this.halfHeight
      : height / 2 / Math.tan(FOV / 2) / -point[2];
    return [width / 2 + point[0] * scale, height / 2 - point[1] * scale];
  }

  /** Puts coloured frames around these blocks, of all the blocks on show. */
  setMarks(marks: NoteMark[], blocks: NoteMark["block"][]) {
    this.marked = { marks, blocks };
    this.placeMarks();
    this.draw();
  }
  private marked: { marks: NoteMark[]; blocks: NoteMark["block"][] } = { marks: [], blocks: [] };

  private placeMarks() {
    const { marks, blocks } = this.marked;
    this.marks = marks.map((mark) => ({ ...mark, box: this.boxOf(mark.block) }));
    const solid = marks.length ? blocks.filter(({ id }) => !id.endsWith("glass")) : [];
    this.isCovered = createCover(solid.map(this.boxOf));
  }

  /** The box around the model of a block, where it is now. */
  private boxOf = (block: ModelBlock) => moveBox(this.measure.box(block), this.offsetOf(block));

  /** Where the whole cell of a block is on the canvas, in CSS pixels. */
  outlineOf(block: ModelBlock) {
    const [x, y, z] = plus(block.pos, this.offsetOf(block));
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
      this.project([x + (i & 1), y + ((i >> 1) & 1), z + (i >> 2)]),
    );
    const xs = corners.map(([px]) => px);
    const ys = corners.map(([, py]) => py);
    return {
      left: Math.min(...xs),
      right: Math.max(...xs),
      top: Math.min(...ys),
      bottom: Math.max(...ys),
    };
  }

  /**
   * Where on the canvas a label for a marked block goes: on the side that shows the most, or
   * nowhere if the camera is past it. `hidden` is for blocks that others are in front of.
   */
  labelSpot(block: NoteMark["block"]) {
    const box = this.boxOf(block);
    const inverse = mat4.invert(mat4.create(), this.matrix) ?? mat4.create();
    const camera = [...vec3.transformMat4(vec3.create(), [0, 0, 0], inverse)] as Vec;
    /** Where the point is seen from. In 2D, all lines of sight run in parallel. */
    const eyeOf = (point: Vec) => {
      if (!this.orthographic) return camera;
      const eye = vec3.transformMat4(vec3.create(), point, this.matrix);
      eye[2] = 0;
      return [...vec3.transformMat4(eye, eye, inverse)] as Vec;
    };
    const visible = (point: Vec) => !this.isCovered(eyeOf(point), point);
    // What is beside or behind the camera has no place on the canvas.
    const isBehind = (point: Vec) =>
      !this.orthographic && vec3.transformMat4(vec3.create(), point, this.matrix)[2] > -0.1;
    if (facesOf(box).some(({ corners }) => corners.some(isBehind))) return undefined;

    const outline = facesOf(box).flatMap(({ corners }) => corners.map((c) => this.project(c)));
    const xs = outline.map(([x]) => x);
    const ys = outline.map(([, y]) => y);
    const [left, right, top, bottom] = [
      Math.min(...xs),
      Math.max(...xs),
      Math.min(...ys),
      Math.max(...ys),
    ];
    const faces = facesOf(box)
      .filter(({ axis, sign, centre }) => (eyeOf(centre)[axis] - centre[axis]) * sign > 1e-6)
      .map((face) => {
        const points = face.corners.map((c) => this.project(c));
        const area = points.reduce((sum, [x, y], i) => {
          const [nextX, nextY] = points[(i + 1) % 4];
          return sum + (x * nextY - nextX * y) / 2;
        }, 0);
        // A grid of points tells how much of the side is in view.
        const [from, along, , up] = face.corners;
        const inView = GRID.flatMap((u) => GRID.map((v) => [u, v]))
          .map(([u, v]) => from.map((n, i) => n + (along[i] - n) * u + (up[i] - n) * v) as Vec)
          .filter(visible);
        return { ...face, points, inView, seen: Math.abs(area) * inView.length };
      })
      .sort((a, b) => b.seen - a.seen);
    const largest = faces[0]?.seen ? faces[0] : undefined;

    if (!largest) return { x: (left + right) / 2, y: (top + bottom) / 2, scale: 1, hidden: true };

    const { corners, centre, points, inView } = largest;
    const middle = this.project(centre);
    const spots = corners
      .map((corner, i) => {
        const [dx, dy] = [middle[0] - points[i][0], middle[1] - points[i][1]];
        // Far enough from the corner for the label to stay on this side of the block.
        const inward = Math.min(1, Math.max(12 / Math.abs(dx || 1), 11 / Math.abs(dy || 1)));
        const spot = corner.map((v, axis) => v + (centre[axis] - v) * inward) as Vec;
        return { spot, order: points[i][0] + points[i][1] };
      })
      .sort((a, b) => a.order - b.order);
    const spot = spots.find((s) => visible(s.spot))?.spot ?? inView[inView.length >> 1];
    const [x, y] = this.project(spot);
    // Smaller on small sides, so that it is clear which one it is on.
    const [sideX, sideY] = [0, 1].map((i) => points.map((point) => point[i]));
    const room = Math.min(
      (Math.max(...sideX) - Math.min(...sideX)) / LABEL.width,
      (Math.max(...sideY) - Math.min(...sideY)) / LABEL.height,
    );
    return { x, y, scale: Math.max(LABEL.smallest, Math.min(1, room)), hidden: false };
  }

  setHitboxes(show: boolean) {
    this.showHitboxes = show;
    this.draw();
  }

  /** How dark the sides of blocks and the corners between them are in 3D. */
  setShading(shading: Shading) {
    this.shading = shading;
    this.draw();
  }

  /** How to show which block the pointer is on. The width is in pixels. */
  setHoverStyle(style: HoverStyle, width: number) {
    this.hoverStyle = style;
    this.hoverWidth = width;
    this.clearOutlineBatch("hover");
    this.hovered = null;
    this.draw();
  }

  /** Outlines this block, or none. */
  highlight(block: OutlineBlock | null) {
    if (block && this.hoverStyle === "silhouette")
      return this.highlightComponent(`block:${block.pos.join()}`, [block]);
    // Removing a component's outline needs a redraw, even if no block is highlighted either way.
    const outlined = !!this.hoverOutline;
    if (outlined) this.clearOutlineBatch("hover");
    if (!outlined && block?.pos.join() === this.hovered?.pos.join()) return;
    this.hovered = block;
    this.draw();
  }

  /** Draws a 2D silhouette outline around a hovered component's actual 3D block models. */
  highlightComponent(
    key: string,
    blocks: OutlineBlock[],
    color: [number, number, number, number] = [1, 1, 1, 0.85],
    thickness = this.hoverWidth,
  ) {
    this.hovered = null;
    this.setOutlineBatch("hover", key, blocks, color, thickness);
  }

  /** Draws a 2D silhouette outline around blocks referenced by the source editor caret. */
  highlightCaret(
    key: string,
    blocks: OutlineBlock[],
    color: [number, number, number, number] = [1, 0.76, 0.03, 0.95],
    thickness = 2.8,
  ) {
    this.setOutlineBatch("caret", key, blocks, color, thickness);
  }

  /** Draws a 2D silhouette outline around a selected component's actual 3D block models. */
  selectComponent(
    key: string,
    blocks: OutlineBlock[],
    color: [number, number, number, number] = [0.25, 0.77, 1, 1],
    thickness = 3.0,
  ) {
    this.setOutlineBatch("select", key, blocks, color, thickness);
  }

  /** The front-most of these blocks under a canvas point, going by the shape of its model. */
  pick<T extends OutlineBlock>(x: number, y: number, blocks: T[]): T | undefined {
    return this.hit(x, y, blocks)?.block;
  }

  /** The front-most block under a canvas point, and in 3D how far in front of the camera that is. */
  private hit<T extends OutlineBlock>(x: number, y: number, blocks: T[]) {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const flat = this.orthographic;
    const scale = (flat ? this.halfHeight : Math.tan(FOV / 2)) / (height / 2);
    const inverse = mat4.invert(mat4.create(), this.matrix);
    if (!inverse) return undefined;
    const right = (x - width / 2) * scale;
    const up = (height / 2 - y) * scale;
    // Rays fan out from the eye in 3D, and run parallel in 2D.
    const eye = (flat ? [right, up, 0] : [0, 0, 0]) as Vec;
    const origin = vec3.transformMat4(vec3.create(), eye, inverse);
    const through = [right, up, -1] as Vec;
    const target = vec3.transformMat4(vec3.create(), through, inverse);
    const from = [...origin] as Vec;
    const ray = [...vec3.subtract(vec3.create(), target, origin)] as Vec;

    let best: T | undefined;
    let nearest = Infinity;
    for (const block of blocks) {
      // With the camera inside a block, what matters is what is ahead of it.
      const start = this.apart ? minus(from, this.offsetOf(block)) : from;
      if (!flat && isWithin(start, block.pos)) continue;
      const at = this.measure.hit(start, ray, block);
      if (at !== undefined && at < nearest) [best, nearest] = [block, at];
    }
    return best && { block: best, distance: nearest };
  }

  enableControls() {
    const { canvas } = this;
    /** Where each finger is, or the mouse while a button is down. */
    const pointers = new Map<number, [x: number, y: number]>();
    /** The middle between them, and how far they are from it. */
    const grip = () => {
      const all = [...pointers.values()];
      const [x, y] = [0, 1].map((i) => all.reduce((sum, at) => sum + at[i]!, 0) / all.length);
      const spread = all.reduce((sum, at) => sum + Math.hypot(at[0] - x!, at[1] - y!), 0);
      return { x: x!, y: y!, spread: spread / all.length };
    };
    /** A place in the window as one on the canvas. */
    const onCanvas = ({ x, y }: { x: number; y: number }) => {
      const { left, top } = canvas.getBoundingClientRect();
      return [x - left, y - top] as const;
    };
    /** Where the pointer was at the last scroll, if nothing else happened since. */
    let scrolledAt = "";
    /** Starts over whenever another finger comes or goes. */
    const takeHold = () => {
      scrolledAt = "";
      if (this.flying || !pointers.size) return;
      if (pointers.size > 1) this.aimZoom(...onCanvas(grip()));
      else this.grab(...onCanvas(grip()));
    };
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    // Without this, a middle click starts the page's scroll-by-dragging mode.
    canvas.addEventListener("mousedown", (e) => e.button === 1 && e.preventDefault());
    canvas.addEventListener("pointerdown", (e) => {
      if (this.flying) return;
      this.glides++;
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      takeHold();
    });
    for (const end of ["pointerup", "pointercancel"] as const)
      canvas.addEventListener(end, (e) => pointers.delete(e.pointerId) && takeHold());
    canvas.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      const before = grip();
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      const after = grip();
      const dx = after.x - before.x;
      const dy = after.y - before.y;
      const pinches = pointers.size > 1;
      if (dx || dy || pinches) this.moved = true;
      if (pinches && before.spread && after.spread)
        this.zoomBy(before.spread / after.spread, ...onCanvas(before));
      if (pinches || this.orthographic || e.buttons & 6 || e.shiftKey) {
        const distance = this.orthographic ? this.distance : this.grabbed;
        const unit = (2 * distance * Math.tan(FOV / 2)) / canvas.clientHeight;
        this.pan = [this.pan[0] + dx * unit, this.pan[1] - dy * unit];
      } else {
        this.yaw += dx * 0.008;
        this.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.pitch + dy * 0.008));
      }
      this.draw();
    });
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        // With Alt it goes in and out of parts instead.
        if (this.flying || e.altKey) return;
        this.moved = true;
        this.glides++;
        const by = e.deltaY * (e.ctrlKey ? ZOOM.touchpad : ZOOM.wheel);
        const at = onCanvas(e);
        // Further and further out goes faster and faster, also through the walls on the way.
        if (by < 0 || scrolledAt !== at.join()) this.aimZoom(...at);
        scrolledAt = at.join();
        this.zoomBy(Math.exp(Math.max(-ZOOM.most, Math.min(ZOOM.most, by))), ...at);
        this.draw();
      },
      { passive: false },
    );
    new ResizeObserver(() => {
      if (!canvas.clientWidth || !canvas.clientHeight) return;
      if (!this.moved) return this.frame();
      if (!this.zoomedIn && !this.pivot)
        this.distance = Math.max(this.distance, this.framedDistance());
      this.draw();
    }).observe(canvas);
  }

  /** A small picture of one block, for the legend. Small models are enlarged to fill it. */
  snapshot(id: string, properties: Record<string, string>) {
    const block = { pos: [0, 0, 0] as Vec, id, properties };
    // Some mobs are taller than a block.
    const height = Math.ceil(hitboxOf(block)?.[1][1] ?? 1);
    const steps = this.snapshotSteps([1, height, 1], "side", [block], 320, 320);
    let step = steps.next();
    while (!step.done) step = steps.next();
    return cropped(step.value, 80);
  }

  /**
   * Renders a framed 3D thumbnail of any composed schematic onto this offscreen canvas. Large ones take a while, so it
   * stops after every section.
   */
  *snapshotSteps(
    size: Vec,
    view: View,
    blocks: ModelBlock[],
    width: number,
    height: number,
  ): Generator<void, HTMLCanvasElement> {
    const model = new SceneModel(this.gl);
    try {
      let resources: Resources;
      do {
        ({ resources } = this);
        yield* model.updateSteps(resources, size, blocks);
        // With another texture pack in the meantime, it has to be made again.
      } while (resources !== this.resources);
      this.size = size;
      this.bounds = [ORIGIN, size];
      this.view = view;

      const { canvas, gl } = this;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      mat4.perspective(this.projection, FOV, width / height, NEAR, FAR);

      const [w, h, d] = size;
      const { yaw, pitch, distance: dist } = this.computeFramedCamera(width, height);

      const matrix = mat4.create();
      mat4.translate(matrix, matrix, [0, 0, -dist]);
      mat4.rotateX(matrix, matrix, pitch);
      mat4.rotateY(matrix, matrix, yaw);
      mat4.translate(matrix, matrix, [-w / 2, -h / 2, -d / 2]);

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.drawStructure(model, matrix);
      return canvas;
    } finally {
      model.dispose();
    }
  }
}

/** A square picture of what is drawn on a canvas, without most of the empty space around it. */
function cropped(source: HTMLCanvasElement, side: number): string {
  const { width, height } = source;
  const copy = document.createElement("canvas");
  Object.assign(copy, { width, height });
  const pixels = copy.getContext("2d", { willReadFrequently: true })!;
  pixels.drawImage(source, 0, 0);
  const { data } = pixels.getImageData(0, 0, width, height);
  let [left, top, right, bottom] = [width, height, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!data[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  }
  const picture = document.createElement("canvas");
  picture.width = picture.height = side;
  if (right > left) {
    // Up to three times as large, so a button still looks smaller than a block.
    const size = Math.max((right - left) * 1.08, (bottom - top) * 1.08, width / 3);
    const x = (left + right - size) / 2;
    const y = (top + bottom - size) / 2;
    const context = picture.getContext("2d")!;
    context.imageSmoothingQuality = "high";
    context.drawImage(copy, x, y, size, size, 0, 0, side, side);
  }
  return picture.toDataURL();
}
