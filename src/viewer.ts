// A deepslate structure on a canvas, with a camera that orbits or flies, or a flat (orthographic) 2D one.
import { Mesh, Structure, StructureRenderer } from "deepslate";
import type { Quad, Resources } from "deepslate";
import { mat4, vec3 } from "gl-matrix";
import type { PlacedBlock, Vec } from "./blocks";
import { createMeshDrawer, MAX_U16_QUADS, type MeshRenderer } from "./draw-mesh";
import { hitboxOf } from "./hitboxes";
import { slopeLiquids } from "./liquids";
import {
  createMarkPainter,
  createMeasure,
  facesOf,
  isCovered,
  MARK_SHADERS,
  type Box,
  type NoteMark,
} from "./note-marks";
import type { View } from "./parser";
import { fallbackProperties } from "./resources";
import { buildVoxelShellTriangles } from "./voxel-outline";

const FOV = (70 * Math.PI) / 180; // matches deepslate's projection

interface TransparentBatch {
  mesh: Mesh;
  /** World-space quad centroids [x0, y0, z0, ...], used to sort back-to-front per frame. */
  centers: Float32Array;
  depths: Float32Array;
  order: Int32Array;
  indices: Uint16Array | Uint32Array;
  indexBuffer: WebGLBuffer;
  indexType: number;
}

interface InternalRenderer extends MeshRenderer {
  shaderProgram: WebGLProgram;
  atlasTexture: WebGLTexture;
  resources: Resources;
  chunkBuilder: {
    chunks: Array<Array<Array<{ mesh: Mesh; transparentMesh: Mesh } | undefined>>>;
  };
  setShader(shader: WebGLProgram): void;
  setTexture(texture: WebGLTexture, pixelSize?: number): void;
  prepareDraw(viewMatrix: mat4): void;
}

/** The full cube of a block, the edges of its model, or a line around how it looks on screen. */
export type HoverStyle = "block" | "model" | "silhouette";

export type OutlineBlock = Pick<PlacedBlock, "pos" | "id" | "properties">;

interface SilhouetteBatch {
  renderer: StructureRenderer;
  glassBuffer: WebGLBuffer | null;
  glassVertexCount: number;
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

const MIN_DISTANCE = 1.2;
/** How many blocks away from the structure the camera can fly. */
const ROAM = 48;
/** The room that a label takes up on the side of a block, in pixels. */
const LABEL = { width: 22, height: 20, smallest: 0.6 };
/** Where along the side of a block to look whether it is in view. */
const GRID = [0.1, 0.3, 0.5, 0.7, 0.9];

export class Viewer {
  private renderer: StructureRenderer;
  private resources: Resources;
  private structure = new Structure([1, 1, 1]);
  private hitboxes: Box[] = [];
  private showHitboxes = false;
  private gl: WebGLRenderingContext;
  private uint32Indices: boolean;
  private drawMesh: ReturnType<typeof createMeshDrawer>;
  private transparent: TransparentBatch | null = null;
  private maskProg: MaskProgram;
  private silhouetteProg: SilhouetteProgram;
  private maskTarget: MaskTarget | null = null;
  private hoverRenderer: StructureRenderer | null = null;
  private selectRenderer: StructureRenderer | null = null;
  private caretRenderer: StructureRenderer | null = null;
  private hoverOutline: SilhouetteBatch | null = null;
  private hoverKey = "";
  private selectOutline: SilhouetteBatch | null = null;
  private selectKey = "";
  private caretOutline: SilhouetteBatch | null = null;
  private caretKey = "";
  private measure: ReturnType<typeof createMeasure>;
  private painter: ReturnType<typeof createMarkPainter>;
  private marks: Array<NoteMark & { box: Box }> = [];
  /** The blocks that can hide what is behind them. */
  private solid: Box[] = [];
  private size: Vec = [1, 1, 1];
  private view: View = "side";
  private yaw = 0;
  private pitch = 0;
  private distance = 8;
  private pan = [0, 0];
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
  private queued = false;
  private orthographic = false;
  private hovered: OutlineBlock | null = null;
  private hoverStyle: HoverStyle = "block";
  private hoverWidth = 2;

  private canvas: HTMLCanvasElement;
  /** Called after every draw, so that HTML overlays can follow the camera. */
  private onDraw: () => void;

  constructor(canvas: HTMLCanvasElement, resources: Resources, onDraw: () => void = () => {}) {
    this.canvas = canvas;
    this.resources = resources;
    this.onDraw = onDraw;
    this.gl = canvas.getContext("webgl", { preserveDrawingBuffer: true })!;
    if (!this.gl) throw new Error("WebGL is not available in this browser.");
    this.uint32Indices = Boolean(this.gl.getExtension("OES_element_index_uint"));
    this.drawMesh = createMeshDrawer(this.gl, this.uint32Indices);
    this.renderer = new StructureRenderer(this.gl, this.structure, resources, {
      useInvisibleBlockBuffer: false,
    });
    this.maskProg = this.createMaskProgram();
    this.silhouetteProg = this.createSilhouetteProgram();
    this.measure = createMeasure(resources);
    this.painter = createMarkPainter(this.gl, this.compileProgram(...MARK_SHADERS));
    this.rebuildTransparent();
  }

  private compileProgram(vsSrc: string, fsSrc: string): WebGLProgram {
    const { gl } = this;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return program;
  }

  private createMaskProgram(): MaskProgram {
    const { gl } = this;
    const program = this.compileProgram(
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
    const program = this.compileProgram(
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
    this.renderer = new StructureRenderer(this.gl, this.structure, resources, {
      useInvisibleBlockBuffer: false,
    });
    this.hoverRenderer = null;
    this.selectRenderer = null;
    this.caretRenderer = null;
    this.clearOutlineBatch("hover");
    this.clearOutlineBatch("select");
    this.clearOutlineBatch("caret");
    this.rebuildTransparent();
    this.draw();
  }

  setBlocks(size: Vec, view: View, blocks: Array<Pick<PlacedBlock, "pos" | "id" | "properties">>) {
    const structure = new Structure(size);
    for (const { pos, id, properties } of blocks) {
      structure.addBlock(pos, "minecraft:" + id, { ...fallbackProperties(id), ...properties });
    }
    this.hitboxes = blocks.map(hitboxOf).filter((box) => box !== undefined);
    const resized = size.join() !== this.size.join();
    // Another kind of view has another head-on side, so the 2D camera has to start over.
    const reframe = this.moved
      ? this.orthographic && view !== this.view
      : resized || view !== this.view;
    if (resized && !reframe) this.keepView(size);
    this.size = size;
    this.view = view;
    this.structure = structure;
    this.renderer.setStructure(structure);
    this.rebuildTransparent();
    this.marks = [];
    this.solid = [];
    this.hovered = null;
    this.clearOutlineBatch("hover");
    this.clearOutlineBatch("select");
    this.clearOutlineBatch("caret");
    if (reframe) this.reset();
    else this.draw();
  }

  get flat() {
    return this.orthographic;
  }

  get cameraYaw() {
    return this.yaw;
  }

  /** Switches between the 3D camera and the head-on 2D one. */
  setFlat(flat: boolean) {
    this.orthographic = flat;
    this.reset();
  }

  /** Half of the height of the structure's units that the 2D camera shows. */
  private get halfHeight() {
    return this.distance * Math.tan(FOV / 2);
  }

  /** Frames the schematic. The 3D angle is slightly raised, so flat things like dust show. */
  reset() {
    this.frame = () => this.reset();
    const flat = this.orthographic;
    this.yaw = flat ? 0 : this.view === "side" ? 0.45 : 0;
    this.pitch = this.view === "side" ? (flat ? 0 : 0.4) : flat ? Math.PI / 2 : 1.05;
    this.pan = [0, 0];
    this.pivot = this.eye = null;
    this.moved = this.zoomedIn = false;
    this.distance = this.framedDistance();
    this.draw();
  }

  /**
   * The closest camera distance at which all 8 corners of the structure are in view. `margin` is
   * the empty space around it, as a factor.
   */
  private fitDistance(yaw: number, pitch: number, aspect: number, margin: number) {
    const [w, h, d] = this.size;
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
      const half = Math.max(Math.abs(y), Math.abs(x) / aspect) * margin;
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

  /** The distance that frames the schematic from the current angle. */
  private framedDistance() {
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    return this.fitDistance(this.yaw, this.pitch, aspect || 1, 1.1);
  }

  /** Takes on a new size without turning the camera, once the user has chosen their own view. */
  private keepView(size: Vec) {
    const grown = size.map((n, i) => (n - this.size[i]) / 2) as Vec;
    this.size = size;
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

  /** Computes camera yaw, pitch, and distance to frame all 8 corners of this.size. */
  private computeFramedCamera(
    width: number,
    height: number,
  ): {
    yaw: number;
    pitch: number;
    distance: number;
  } {
    const [w, h, d] = this.size;
    const isSingle = w === 1 && h === 1 && d === 1;
    const yaw = isSingle ? 0.7 : 0.55;
    const pitch = isSingle ? 0.55 : this.view === "top" ? 0.92 : 0.42;

    const distance = this.fitDistance(yaw, pitch, width / Math.max(1, height), 1.15);
    return { yaw, pitch, distance };
  }

  /** Frames the schematic tightly in 3D (matching thumbnail framing), resetting pan and angle. */
  resetFramed() {
    this.frame = () => this.resetFramed();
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
    mat4.identity(this.matrix);
    if (!this.eye)
      mat4.translate(this.matrix, this.matrix, [
        this.pan[0],
        this.pan[1],
        // Zoom does not move the 2D camera, so it can stay well clear of the blocks.
        this.orthographic ? -100 : -this.distance,
      ]);
    mat4.rotateX(this.matrix, this.matrix, this.pitch);
    mat4.rotateY(this.matrix, this.matrix, this.yaw);
    const around = this.eye ?? this.pivot ?? (this.size.map((n) => n / 2) as Vec);
    mat4.translate(this.matrix, this.matrix, around.map((v) => -v) as Vec);
  }

  get flying() {
    return this.eye !== null;
  }

  /** Lets go of the structure, so that the camera can fly from where it is now. */
  startFlying() {
    if (this.orthographic) this.setFlat(false);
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
      const { pos } = this.hovered;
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
      this.renderer.setViewport(0, 0, width, height);
      if (this.orthographic) {
        // deepslate only offers a perspective projection, so replace its matrix.
        const half = this.halfHeight;
        const wide = (half * width) / height;
        const { projMatrix } = this.renderer as unknown as { projMatrix: mat4 };
        mat4.ortho(projMatrix, -wide, wide, -half, half, 0.1, 500);
      }

      this.placeCamera();

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.drawStructure(this.matrix);
      const { projMatrix: projection } = this.renderer as unknown as { projMatrix: mat4 };
      const flat = this.orthographic;
      const on = { projection, view: this.matrix, width, height, ratio, flat };
      if (this.showHitboxes) this.painter.hitboxes(this.hitboxes, on);
      if (this.marks.length) {
        this.painter.marks(this.marks, on);
      }
      if (this.caretOutline) this.drawSilhouetteBatch(this.caretOutline, width, height, ratio);
      if (this.hoverOutline) this.drawSilhouetteBatch(this.hoverOutline, width, height, ratio);
      if (this.selectOutline) this.drawSilhouetteBatch(this.selectOutline, width, height, ratio);
      if (!this.hoverOutline && this.hovered) {
        const lines = this.hoverStyle === "model" ? this.measure.lines(this.hovered) : undefined;
        this.painter.wireframe(this.hovered.pos, lines, this.hoverWidth, on);
      }
      this.onDraw();
    });
  }

  private clearOutlineBatch(kind: "hover" | "select" | "caret") {
    const batch =
      kind === "hover"
        ? this.hoverOutline
        : kind === "select"
          ? this.selectOutline
          : this.caretOutline;
    if (batch?.glassBuffer) this.gl.deleteBuffer(batch.glassBuffer);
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

    const sub = new Structure(this.size);
    const clearGlassPositions: Vec[] = [];
    for (const { pos, id, properties } of blocks) {
      sub.addBlock(pos, "minecraft:" + id, { ...fallbackProperties(id), ...properties });
      if (id === "glass") clearGlassPositions.push(pos);
    }

    let subRenderer =
      kind === "hover"
        ? this.hoverRenderer
        : kind === "select"
          ? this.selectRenderer
          : this.caretRenderer;
    if (!subRenderer) {
      subRenderer = new StructureRenderer(this.gl, sub, this.resources, {
        useInvisibleBlockBuffer: false,
      });
      if (kind === "hover") this.hoverRenderer = subRenderer;
      else if (kind === "select") this.selectRenderer = subRenderer;
      else this.caretRenderer = subRenderer;
    } else {
      subRenderer.setStructure(sub);
    }

    let glassBuffer: WebGLBuffer | null = null;
    let glassVertexCount = 0;
    if (clearGlassPositions.length > 0) {
      const verts = buildVoxelShellTriangles(clearGlassPositions);
      glassBuffer = this.gl.createBuffer()!;
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, glassBuffer);
      this.gl.bufferData(this.gl.ARRAY_BUFFER, verts, this.gl.STATIC_DRAW);
      glassVertexCount = verts.length / 3;
    }

    const batch: SilhouetteBatch = {
      renderer: subRenderer,
      glassBuffer,
      glassVertexCount,
      color,
      thickness,
    };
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
    const { gl, maskProg, silhouetteProg } = this;
    const mainProj = (this.renderer as unknown as { projMatrix: mat4 }).projMatrix;
    const target = this.ensureMaskTarget(width, height);

    // Sync viewport & projection matrix (including orthographic 2D mode) on the sub-renderer.
    batch.renderer.setViewport(0, 0, width, height);
    const subProj = (batch.renderer as unknown as { projMatrix: mat4 }).projMatrix;
    mat4.copy(subProj, mainProj);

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

    const subInternal = batch.renderer as unknown as InternalRenderer;
    const chunks = subInternal.chunkBuilder.chunks.flatMap((x) =>
      (x ?? []).flatMap((y) => (y ?? []).flatMap((chunk) => (chunk ? [chunk] : []))),
    );
    subInternal.setShader(subInternal.shaderProgram);
    subInternal.setTexture(subInternal.atlasTexture, subInternal.resources.getPixelSize?.());
    subInternal.prepareDraw(this.matrix);
    for (const chunk of chunks) {
      this.drawMesh(subInternal, chunk.mesh);
      this.drawMesh(subInternal, chunk.transparentMesh);
    }

    // Fill clear glass interiors so clear glass cubes get an outer contour rather than hollow frames.
    if (batch.glassBuffer && batch.glassVertexCount > 0) {
      gl.useProgram(maskProg.program);
      gl.uniformMatrix4fv(maskProg.uProj, false, mainProj);
      gl.uniformMatrix4fv(maskProg.uView, false, this.matrix);
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.glassBuffer);
      gl.enableVertexAttribArray(maskProg.aPos);
      gl.vertexAttribPointer(maskProg.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, batch.glassVertexCount);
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

  private disposeTransparent() {
    const batch = this.transparent;
    if (!batch) return;
    const { gl } = this;
    const m = batch.mesh;
    if (m.posBuffer) gl.deleteBuffer(m.posBuffer);
    if (m.colorBuffer) gl.deleteBuffer(m.colorBuffer);
    if (m.textureBuffer) gl.deleteBuffer(m.textureBuffer);
    if (m.textureLimitBuffer) gl.deleteBuffer(m.textureLimitBuffer);
    if (m.normalBuffer) gl.deleteBuffer(m.normalBuffer);
    if (m.indexBuffer) gl.deleteBuffer(m.indexBuffer);
    gl.deleteBuffer(batch.indexBuffer);
    this.transparent = null;
  }

  /** Merges all chunks' semi-transparent quads into one sortable batch across chunk boundaries. */
  private rebuildTransparent() {
    this.disposeTransparent();
    const { gl } = this;
    const renderer = this.renderer as unknown as InternalRenderer;
    const quads: Quad[] = [];
    for (const x of renderer.chunkBuilder.chunks) {
      if (!x) continue;
      for (const y of x) {
        if (!y) continue;
        for (const chunk of y) {
          if (!chunk) continue;
          slopeLiquids(chunk.transparentMesh.quads, this.structure);
          // Lava is not see-through, so it is in a mesh that is ready to be drawn.
          if (slopeLiquids(chunk.mesh.quads, this.structure)) {
            chunk.mesh.rebuild(gl, { pos: true, color: true, texture: true, normal: true });
          }
          if (!chunk.transparentMesh.isEmpty()) {
            for (const q of chunk.transparentMesh.quads) quads.push(q);
          }
        }
      }
    }
    if (quads.length === 0) return;

    const useU32 = this.uint32Indices && quads.length > MAX_U16_QUADS;
    const capped =
      !this.uint32Indices && quads.length > MAX_U16_QUADS ? quads.slice(0, MAX_U16_QUADS) : quads;
    const count = capped.length;
    const mesh = new Mesh(capped);
    mesh.rebuild(gl, { pos: true, color: true, texture: true, normal: true });
    if (mesh.indexBuffer) {
      gl.deleteBuffer(mesh.indexBuffer);
      mesh.indexBuffer = undefined;
    }

    const centers = new Float32Array(count * 3);
    const order = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      const { v1, v2, v3, v4 } = capped[i];
      centers[i * 3] = (v1.pos.x + v2.pos.x + v3.pos.x + v4.pos.x) * 0.25;
      centers[i * 3 + 1] = (v1.pos.y + v2.pos.y + v3.pos.y + v4.pos.y) * 0.25;
      centers[i * 3 + 2] = (v1.pos.z + v2.pos.z + v3.pos.z + v4.pos.z) * 0.25;
      order[i] = i;
    }

    const indices = useU32 ? new Uint32Array(count * 6) : new Uint16Array(count * 6);
    const indexBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices.byteLength, gl.DYNAMIC_DRAW);

    this.transparent = {
      mesh,
      centers,
      depths: new Float32Array(count),
      order,
      indices,
      indexBuffer,
      indexType: useU32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
    };
  }

  /** Sorts all semi-transparent quads back-to-front for the current camera and draws them. */
  private drawTransparent(renderer: InternalRenderer, matrix: mat4) {
    const batch = this.transparent;
    if (!batch) return;
    const { gl } = this;
    const { mesh, centers, depths, order, indices, indexBuffer, indexType } = batch;
    const count = order.length;

    const m0 = matrix[0],
      m1 = matrix[1],
      m2 = matrix[2];
    const m4 = matrix[4],
      m5 = matrix[5],
      m6 = matrix[6];
    const m8 = matrix[8],
      m9 = matrix[9],
      m10 = matrix[10];
    const m12 = matrix[12],
      m13 = matrix[13],
      m14 = matrix[14];

    if (this.orthographic) {
      for (let i = 0; i < count; i++) {
        const c = i * 3;
        depths[i] = -(m2 * centers[c] + m6 * centers[c + 1] + m10 * centers[c + 2] + m14);
      }
    } else {
      for (let i = 0; i < count; i++) {
        const c = i * 3;
        const cx = centers[c],
          cy = centers[c + 1],
          cz = centers[c + 2];
        const ex = m0 * cx + m4 * cy + m8 * cz + m12;
        const ey = m1 * cx + m5 * cy + m9 * cz + m13;
        const ez = m2 * cx + m6 * cy + m10 * cz + m14;
        depths[i] = ex * ex + ey * ey + ez * ez;
      }
    }
    order.sort((a, b) => depths[b] - depths[a]);

    for (let k = 0; k < count; k++) {
      const base = order[k] * 4;
      const o = k * 6;
      indices[o] = base;
      indices[o + 1] = base + 1;
      indices[o + 2] = base + 2;
      indices[o + 3] = base;
      indices[o + 4] = base + 2;
      indices[o + 5] = base + 3;
    }

    renderer.setVertexAttr("vertPos", 3, mesh.posBuffer);
    renderer.setVertexAttr("vertColor", 3, mesh.colorBuffer);
    renderer.setVertexAttr("texCoord", 2, mesh.textureBuffer);
    renderer.setVertexAttr("texLimit", 4, mesh.textureLimitBuffer);
    renderer.setVertexAttr("normal", 3, mesh.normalBuffer);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, indices);
    gl.drawElements(gl.TRIANGLES, count * 6, indexType, 0);
  }

  /** Draws opaque chunks first (depth writes on), then sorted semi-transparent quads (depth writes off). */
  private drawStructure(matrix: mat4) {
    const { gl } = this;
    const renderer = this.renderer as unknown as InternalRenderer;
    const chunks = renderer.chunkBuilder.chunks.flatMap((x) =>
      (x ?? []).flatMap((y) => (y ?? []).flatMap((chunk) => (chunk ? [chunk] : []))),
    );
    // Preserve premultiplied Porter-Duff alpha in the transparent WebGL framebuffer.
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    renderer.setShader(renderer.shaderProgram);
    renderer.setTexture(renderer.atlasTexture, renderer.resources.getPixelSize?.());
    renderer.prepareDraw(matrix);
    gl.depthMask(true);
    for (const chunk of chunks) {
      this.drawMesh(renderer, chunk.mesh);
    }
    gl.depthMask(false);
    this.drawTransparent(renderer, matrix);
    gl.depthMask(true);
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
    this.marks = marks.map((mark) => ({ ...mark, box: this.measure.box(mark.block) }));
    this.solid = marks.length
      ? blocks.filter(({ id }) => !id.endsWith("glass")).map(this.measure.box)
      : [];
    this.draw();
  }

  /**
   * Where on the canvas a label for a marked block goes: on the side that shows the most, or
   * nowhere if the camera is past it. `hidden` is for blocks that others are in front of.
   */
  labelSpot(block: NoteMark["block"]) {
    const box = this.measure.box(block);
    const inverse = mat4.invert(mat4.create(), this.matrix) ?? mat4.create();
    /** Where the point is seen from. In 2D, all lines of sight run in parallel. */
    const eyeOf = (point: Vec) => {
      const eye = vec3.create();
      if (this.orthographic) {
        vec3.transformMat4(eye, point, this.matrix);
        eye[2] = 0;
      }
      return [...vec3.transformMat4(eye, eye, inverse)] as Vec;
    };
    const visible = (point: Vec) => !isCovered(eyeOf(point), point, this.solid);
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

  /** How to show which block the pointer is on. The width is in pixels. */
  setHitboxes(show: boolean) {
    this.showHitboxes = show;
    this.draw();
  }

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
    // While flying through a block, what matters is what is ahead of it.
    const isAround = ({ pos }: T) =>
      this.flying && pos.every((v, axis) => from[axis] >= v && from[axis] <= v + 1);
    for (const block of blocks) {
      if (isAround(block)) continue;
      const at = this.measure.hit(from, ray, block);
      if (at !== undefined && at < nearest) [best, nearest] = [block, at];
    }
    return best;
  }

  enableControls() {
    const { canvas } = this;
    let last: [number, number] | null = null;
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    // Without this, a middle click starts the page's scroll-by-dragging mode.
    canvas.addEventListener("mousedown", (e) => e.button === 1 && e.preventDefault());
    canvas.addEventListener("pointerdown", (e) => {
      if (this.flying) return;
      canvas.setPointerCapture(e.pointerId);
      last = [e.clientX, e.clientY];
    });
    canvas.addEventListener("pointerup", () => (last = null));
    canvas.addEventListener("pointercancel", () => (last = null));
    canvas.addEventListener("pointermove", (e) => {
      if (!last) return;
      const dx = e.clientX - last[0];
      const dy = e.clientY - last[1];
      last = [e.clientX, e.clientY];
      if (dx || dy) this.moved = true;
      if (this.orthographic || e.buttons & 6 || e.shiftKey) {
        const unit = (2 * this.distance * Math.tan(FOV / 2)) / canvas.clientHeight;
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
        if (this.flying) return;
        this.moved = true;
        const furthest = Math.max(120, this.framedDistance() * 1.5);
        const distance = this.distance * Math.exp(e.deltaY * 0.001);
        this.distance = Math.max(MIN_DISTANCE, Math.min(furthest, distance));
        this.zoomedIn = this.distance < this.framedDistance();
        this.draw();
      },
      { passive: false },
    );
    new ResizeObserver(() => {
      if (!canvas.clientWidth || !canvas.clientHeight) return;
      if (!this.moved) return this.frame();
      if (!this.zoomedIn) this.distance = Math.max(this.distance, this.framedDistance());
      this.draw();
    }).observe(canvas);
  }

  /** A small picture of one block, for the legend. Small models are enlarged to fill it. */
  snapshot(id: string, properties: Record<string, string>) {
    const block = { pos: [0, 0, 0] as Vec, id, properties };
    return cropped(this.snapshotScene([1, 1, 1], "side", [block], 320, 320), 80);
  }

  /** Renders a framed 3D thumbnail of any composed schematic onto this offscreen canvas. */
  snapshotScene(
    size: Vec,
    view: View,
    blocks: Array<Pick<PlacedBlock, "pos" | "id" | "properties">>,
    width: number,
    height: number,
  ): HTMLCanvasElement {
    const structure = new Structure(size);
    for (const { pos, id, properties } of blocks) {
      structure.addBlock(pos, "minecraft:" + id, { ...fallbackProperties(id), ...properties });
    }
    this.size = size;
    this.view = view;
    this.structure = structure;
    this.renderer.setStructure(structure);
    this.rebuildTransparent();

    const { canvas, gl } = this;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    // deepslate takes the aspect ratio from the size on the page.
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    this.renderer.setViewport(0, 0, width, height);

    const [w, h, d] = size;
    const { yaw, pitch, distance: dist } = this.computeFramedCamera(width, height);

    const matrix = mat4.create();
    mat4.translate(matrix, matrix, [0, 0, -dist]);
    mat4.rotateX(matrix, matrix, pitch);
    mat4.rotateY(matrix, matrix, yaw);
    mat4.translate(matrix, matrix, [-w / 2, -h / 2, -d / 2]);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.drawStructure(matrix);
    return canvas;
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
