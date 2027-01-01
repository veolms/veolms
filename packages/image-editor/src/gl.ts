/** The look (colour.ts) on the graphics card. */
import { SHARPEN_REACH, TONE_REACH, type Look } from "./colour.ts";

export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

const VERTEX = `
attribute vec2 corner;
varying vec2 at;
void main() {
  at = corner * 0.5 + 0.5;
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const FRAGMENT = `
precision highp float;
varying vec2 at;
uniform sampler2D picture;
uniform vec2 pixel;
uniform vec4 rowR;
uniform vec4 rowG;
uniform vec4 rowB;
uniform float shadows;
uniform float highlights;
uniform float sharpen;
void main() {
  vec4 here = texture2D(picture, at);
  vec3 c = here.rgb;
  if (sharpen > 0.0) {
    vec3 near = texture2D(picture, at + vec2(pixel.x, 0.0)).rgb
      + texture2D(picture, at - vec2(pixel.x, 0.0)).rgb
      + texture2D(picture, at + vec2(0.0, pixel.y)).rgb
      + texture2D(picture, at - vec2(0.0, pixel.y)).rgb;
    c += sharpen * (c - near * 0.25);
  }
  vec4 full = vec4(c, 1.0);
  c = vec3(dot(rowR, full), dot(rowG, full), dot(rowB, full));
  float l = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
  c += ${TONE_REACH.toFixed(3)} * (shadows * 4.0 * l * (1.0 - l) * (1.0 - l)
    + highlights * 4.0 * l * l * (1.0 - l));
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), here.a);
}`;

const UNIFORMS = [
  "pixel",
  "rowR",
  "rowG",
  "rowB",
  "shadows",
  "highlights",
  "sharpen",
] as const;
type UniformName = (typeof UNIFORMS)[number];

export interface GlLook {
  /** The largest side it can draw. */
  maxSize: number;
  /**
   * Draws `source` with the look; the result until the next call. With
   * `same`, it is the last call's source (only the look has changed).
   */
  draw: (
    source: TexImageSource,
    width: number,
    height: number,
    look: Look,
    radius: number,
    same?: boolean,
  ) => AnyCanvas | null;
  dispose: () => void;
}

/**
 * Null when there is no WebGL here. `checked` makes sure of every draw (a
 * card out of memory draws nothing): it waits for the card, so it is for
 * the copy that is sent, not for a slider being dragged.
 */
export function createGlLook(
  canvas: AnyCanvas,
  checked: boolean,
): GlLook | null {
  const gl = (canvas as HTMLCanvasElement).getContext("webgl", {
    alpha: true,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl) return null;

  const compile = (type: number, code: string) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
  };
  const vertex = compile(gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  const corners = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW,
  );
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.disable(gl.BLEND);
  const spots = Object.fromEntries(
    UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
  ) as Record<UniformName, WebGLUniformLocation | null>;
  const maxSize = Math.min(
    gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    (gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array)[0] ?? 2048,
  );

  return {
    maxSize,
    draw(source, width, height, look, radius, same = false) {
      if (gl.isContextLost() || width > maxSize || height > maxSize) {
        return null;
      }
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      // A browser short of memory gives a smaller surface than asked.
      if (
        gl.drawingBufferWidth !== width ||
        gl.drawingBufferHeight !== height
      ) {
        return null;
      }
      gl.viewport(0, 0, width, height);
      if (!same) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          source,
        );
      }
      const m = look.matrix;
      gl.uniform2f(spots.pixel, radius / width, radius / height);
      gl.uniform4f(spots.rowR, m[0]!, m[1]!, m[2]!, m[3]!);
      gl.uniform4f(spots.rowG, m[4]!, m[5]!, m[6]!, m[7]!);
      gl.uniform4f(spots.rowB, m[8]!, m[9]!, m[10]!, m[11]!);
      gl.uniform1f(spots.shadows, look.shadows);
      gl.uniform1f(spots.highlights, look.highlights);
      gl.uniform1f(spots.sharpen, look.sharpness * SHARPEN_REACH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return checked && gl.getError() !== gl.NO_ERROR ? null : canvas;
    },
    dispose() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}
