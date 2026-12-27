import type { mat4 } from "gl-matrix";
import type { Quad } from "./quad";
import type { Atlas } from "./resources";

const VERTEX_SHADER = `
  attribute vec4 vertPos;
  attribute vec2 texCoord;
  attribute vec4 texLimit;
  attribute vec3 vertColor;
  attribute vec3 normal;
  attribute float dark;

  uniform mat4 mView;
  uniform mat4 mProj;
  uniform float sides;
  uniform float corners;

  varying highp vec2 vTexCoord;
  varying highp vec4 vTexLimit;
  varying highp vec3 vTintColor;
  varying highp float vLighting;

  void main(void) {
    gl_Position = mProj * mView * vertPos;
    vTexCoord = texCoord;
    vTexLimit = texLimit;
    vTintColor = vertColor;
    // In the game, the top of a block is the brightest, then north and south, east and west, and last the bottom.
    vec3 part = normal * normal;
    float inWorld = part.x * 0.6 + part.y * (0.75 + 0.25 * normal.y) + part.z * 0.8;
    float even = normal.y * 0.2 + abs(normal.z) * 0.1 + 0.8;
    vLighting = sides < 0.0 ? even : max(0.0, mix(1.0, inWorld, sides));
    vLighting *= max(0.0, 1.0 - dark * corners);
  }
`;

const FRAGMENT_SHADER = `
  precision highp float;
  varying highp vec2 vTexCoord;
  varying highp vec4 vTexLimit;
  varying highp vec3 vTintColor;
  varying highp float vLighting;

  uniform sampler2D sampler;
  uniform highp float pixelSize;

  void main(void) {
    vec4 texColor = texture2D(sampler, clamp(vTexCoord,
      vTexLimit.xy + vec2(0.5, 0.5) * pixelSize,
      vTexLimit.zw - vec2(0.5, 0.5) * pixelSize
    ));
    if(texColor.a < 0.01) discard;
    gl_FragColor = vec4(texColor.xyz * vTintColor * vLighting, texColor.a);
  }
`;

export function createProgram(gl: WebGLRenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram()!;
  const shaders = [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const;
  for (const [type, source] of shaders) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(`Could not compile a shader: ${gl.getShaderInfoLog(shader)}`);
    gl.attachShader(program, shader);
    // It goes when the program does.
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(`Could not link the shaders: ${gl.getProgramInfoLog(program)}`);
  return program;
}

/** How dark the sides of blocks and the corners between them are, where 1 is like in the game. */
export interface Shading {
  sides: number;
  corners: number;
}

/** Draws quads with the textures of an atlas. */
export class Renderer {
  private readonly gl: WebGLRenderingContext;
  private readonly program: WebGLProgram;
  private readonly texture: WebGLTexture;
  private readonly pixelSize: number;

  constructor(gl: WebGLRenderingContext, atlas: Atlas) {
    this.gl = gl;
    this.program = createProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
    this.pixelSize = atlas.getPixelSize?.() ?? 0;

    this.texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    const image = atlas.getTextureAtlas();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
  }

  /**
   * Makes everything that is drawn from here on use its shader and textures. Without `shading`, the sides of blocks
   * only differ a little.
   */
  use(view: mat4, projection: mat4, shading: Shading = { sides: -1, corners: 0 }) {
    const { gl, program } = this;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniformMatrix4fv(gl.getUniformLocation(program, "mView"), false, view);
    gl.uniformMatrix4fv(gl.getUniformLocation(program, "mProj"), false, projection);
    gl.uniform1f(gl.getUniformLocation(program, "pixelSize"), this.pixelSize);
    gl.uniform1f(gl.getUniformLocation(program, "sides"), shading.sides);
    gl.uniform1f(gl.getUniformLocation(program, "corners"), shading.corners);
  }

  setVertexAttr(name: string, size: number, buffer: WebGLBuffer) {
    const { gl } = this;
    const location = gl.getAttribLocation(this.program, name);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(location);
  }

  /** Draws a few quads once. */
  drawQuads(quads: Quad[]) {
    const { gl } = this;
    const buffers: WebGLBuffer[] = [];
    const upload = (target: number, data: Float32Array | Uint16Array) => {
      const buffer = gl.createBuffer()!;
      buffers.push(buffer);
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, data as BufferSource, gl.STREAM_DRAW);
      return buffer;
    };
    const attribute = (name: string, size: number, corners: number[][]) =>
      this.setVertexAttr(name, size, upload(gl.ARRAY_BUFFER, new Float32Array(corners.flat())));

    attribute(
      "vertPos",
      3,
      quads.flatMap(({ vertices }) => vertices.map(({ pos }) => pos)),
    );
    attribute(
      "texCoord",
      2,
      quads.flatMap((q) => q.vertices.map(({ texture }) => texture)),
    );
    const forCorners = (of: (quad: Quad) => number[]) =>
      quads.flatMap((quad) => {
        const value = of(quad);
        return [value, value, value, value];
      });
    attribute(
      "vertColor",
      3,
      forCorners(({ color }) => color),
    );
    attribute(
      "texLimit",
      4,
      forCorners(({ limit }) => limit),
    );
    attribute(
      "normal",
      3,
      forCorners((quad) => quad.normal()),
    );

    const indices = quads.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner));
    upload(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices));
    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
    for (const buffer of buffers) gl.deleteBuffer(buffer);
  }

  dispose() {
    this.gl.deleteTexture(this.texture);
    this.gl.deleteProgram(this.program);
  }
}
