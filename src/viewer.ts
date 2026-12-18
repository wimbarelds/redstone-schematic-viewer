// A deepslate structure on a canvas, with an orbit camera or a flat (orthographic) 2D one.
import { Structure, StructureRenderer } from "deepslate";
import type { Resources } from "deepslate";
import { mat4, vec3 } from "gl-matrix";
import type { PlacedBlock, Vec } from "./blocks";
import type { View } from "./parser";
import { fallbackProperties } from "./resources";

const FOV = (70 * Math.PI) / 180; // matches deepslate's projection

export class Viewer {
  private renderer: StructureRenderer;
  private gl: WebGLRenderingContext;
  private size: Vec = [1, 1, 1];
  private view: View = "side";
  private yaw = 0;
  private pitch = 0;
  private distance = 8;
  private pan = [0, 0];
  private matrix = mat4.create();
  private queued = false;
  private orthographic = false;
  private hovered: Vec | null = null;

  private canvas: HTMLCanvasElement;
  /** Called after every draw, so that HTML overlays can follow the camera. */
  private onDraw: () => void;

  constructor(canvas: HTMLCanvasElement, resources: Resources, onDraw: () => void = () => {}) {
    this.canvas = canvas;
    this.onDraw = onDraw;
    this.gl = canvas.getContext("webgl", { preserveDrawingBuffer: true })!;
    if (!this.gl) throw new Error("WebGL is not available in this browser.");
    this.renderer = new StructureRenderer(this.gl, new Structure([1, 1, 1]), resources, {
      useInvisibleBlockBuffer: false,
    });
  }

  setBlocks(size: Vec, view: View, blocks: Array<Pick<PlacedBlock, "pos" | "id" | "properties">>) {
    const structure = new Structure(size);
    for (const { pos, id, properties } of blocks) {
      structure.addBlock(pos, "minecraft:" + id, { ...fallbackProperties(id), ...properties });
    }
    const reframe = view !== this.view || size.join() !== this.size.join();
    this.size = size;
    this.view = view;
    this.renderer.setStructure(structure);
    this.hovered = null;
    if (reframe) this.reset();
    else this.draw();
  }

  get flat() {
    return this.orthographic;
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
    const flat = this.orthographic;
    this.yaw = flat ? 0 : this.view === "side" ? 0.45 : 0;
    this.pitch = this.view === "side" ? (flat ? 0 : 0.4) : flat ? Math.PI / 2 : 1.05;
    this.pan = [0, 0];
    this.fit();
    this.draw();
  }

  private fit() {
    const [w, h, d] = this.size;
    const tall = this.view === "side" ? h : d;
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    const half = Math.max(tall, w / aspect) / 2 + 0.6;
    const depth = this.orthographic ? 0 : (this.view === "side" ? d : h) / 2 + 0.5;
    this.distance = half / Math.tan(FOV / 2) + depth;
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

      const [w, h, d] = this.size;
      mat4.identity(this.matrix);
      mat4.translate(this.matrix, this.matrix, [
        this.pan[0],
        this.pan[1],
        // Zoom does not move the 2D camera, so it can stay well clear of the blocks.
        this.orthographic ? -100 : -this.distance,
      ]);
      mat4.rotateX(this.matrix, this.matrix, this.pitch);
      mat4.rotateY(this.matrix, this.matrix, this.yaw);
      mat4.translate(this.matrix, this.matrix, [-w / 2, -h / 2, -d / 2]);

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.renderer.drawStructure(this.matrix);
      if (this.hovered) this.drawHover(this.hovered);
      this.onDraw();
    });
  }

  /** The wireframe of a block, faint where something is in front of it. */
  private drawHover(pos: Vec) {
    const { gl } = this;
    // A hair larger than the block, so that edges lying on a face count as in front of it.
    const middle = pos.map((v) => v + 0.5) as Vec;
    const matrix = mat4.translate(mat4.create(), this.matrix, middle);
    mat4.scale(matrix, matrix, [1.006, 1.006, 1.006]);
    mat4.translate(matrix, matrix, middle.map((v) => -v) as Vec);
    // All of it faintly first. deepslate's line shader has no alpha, so blend by a constant.
    gl.disable(gl.DEPTH_TEST);
    gl.blendColor(0, 0, 0, 0.25);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    this.renderer.drawOutline(matrix, pos);
    // Then the edges that nothing covers, at full strength.
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    this.renderer.drawOutline(matrix, pos);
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

  /** Outlines the block at this position, or none. */
  highlight(pos: Vec | null) {
    if (pos?.join() === this.hovered?.join()) return;
    this.hovered = pos;
    this.draw();
  }

  /** Index of the front-most of these blocks under a canvas point, or -1. */
  pick(x: number, y: number, positions: Vec[]) {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const flat = this.orthographic;
    const scale = (flat ? this.halfHeight : Math.tan(FOV / 2)) / (height / 2);
    const inverse = mat4.invert(mat4.create(), this.matrix);
    if (!inverse) return -1;
    const right = (x - width / 2) * scale;
    const up = (height / 2 - y) * scale;
    // Rays fan out from the eye in 3D, and run parallel in 2D.
    const eye = (flat ? [right, up, 0] : [0, 0, 0]) as Vec;
    const origin = vec3.transformMat4(vec3.create(), eye, inverse);
    const through = [right, up, -1] as Vec;
    const target = vec3.transformMat4(vec3.create(), through, inverse);
    const ray = vec3.subtract(vec3.create(), target, origin);

    let best = -1;
    let bestEnter = Infinity;
    positions.forEach((pos, index) => {
      // Slab test against the block's unit cube.
      let enter = 0;
      let leave = Infinity;
      for (let axis = 0; axis < 3; axis++) {
        const a = (pos[axis] - origin[axis]) / ray[axis];
        const b = (pos[axis] + 1 - origin[axis]) / ray[axis];
        enter = Math.max(enter, Math.min(a, b));
        leave = Math.min(leave, Math.max(a, b));
      }
      if (enter <= leave && enter < bestEnter) [best, bestEnter] = [index, enter];
    });
    return best;
  }

  enableControls() {
    const { canvas } = this;
    let last: [number, number] | null = null;
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    // Without this, a middle click starts the page's scroll-by-dragging mode.
    canvas.addEventListener("mousedown", (e) => e.button === 1 && e.preventDefault());
    canvas.addEventListener("pointerdown", (e) => {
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
        this.distance = Math.max(2, Math.min(80, this.distance * Math.exp(e.deltaY * 0.001)));
        this.draw();
      },
      { passive: false },
    );
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  /** A small picture of one block, for the legend. */
  snapshot(id: string, properties: Record<string, string>) {
    this.setBlocks([1, 1, 1], "side", [{ pos: [0, 0, 0], id, properties }]);
    const { canvas, gl } = this;
    this.renderer.setViewport(0, 0, canvas.width, canvas.height);
    const matrix = mat4.create();
    mat4.translate(matrix, matrix, [0, 0, -1.7]);
    mat4.rotateX(matrix, matrix, 0.55);
    mat4.rotateY(matrix, matrix, 0.7);
    mat4.translate(matrix, matrix, [-0.5, -0.5, -0.5]);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.renderer.drawStructure(matrix);
    return canvas.toDataURL();
  }
}
