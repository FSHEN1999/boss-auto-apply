import { useEffect, useRef } from "react";

import { useReducedMotion } from "./useReducedMotion";

export interface AuroraProps {
  /** Three hex stops, low → high along the ramp. */
  colors?: [string, string, string];
  /** How far the ribbons rise into the frame, 0–1. */
  height?: number;
  speed?: number;
  /** 0 = still, 1 = normal drift. */
  opacity?: number;
  className?: string;
}

const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uStops[3];
uniform float uHeight;
uniform float uOpacity;
out vec4 outColor;

vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m; m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float smootherstep(float a, float b, float x) {
  float t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

vec3 ramp(float t) {
  float x = clamp(t, 0.0, 1.0) * 2.0;
  float i = min(floor(x), 1.0);
  float f = x - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(uStops[int(i)], uStops[int(i) + 1], f);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  float y = frag.y / uRes.y;
  float X = (frag.x - uRes.x * 0.5) / uRes.y;
  float t = uTime;

  vec3 glow = vec3(0.0);
  float cover = 0.0;

  for (int k = 0; k < 3; k++) {
    float layer = float(k);
    float seed = layer * 13.7;
    float pace = t * (1.0 - layer * 0.18);
    float warp = snoise(vec2(X * 0.45 + pace * 0.02 + seed, pace * 0.05 + seed));
    float wave = snoise(vec2(X * 0.75 + warp * 0.35 - pace * 0.03 + seed, pace * 0.07 - seed)) * 0.72
      + snoise(vec2(X * 1.6 + warp * 0.5 + pace * 0.04 - seed, pace * 0.1 + seed * 0.5)) * 0.28;
    float hem = uHeight + layer * 0.07 + wave * 0.13;

    float soft = 0.04 * (1.0 + layer * 0.9);
    float rise = hem - y;
    float body = pow(smootherstep(-soft, 0.26 + soft * 0.6, rise), 1.9);
    float lobes = 0.86 + 0.14 * snoise(vec2(X * 0.9 - pace * 0.025 + seed, y * 0.3 + pace * 0.04));
    float alpha = body * lobes * (layer < 0.5 ? 1.0 : 0.32 / layer);

    vec3 tint = ramp(fract(X * 0.35 + 0.5) * 0.55 + layer * 0.12 + max(rise, 0.0) * 0.08);
    glow = 1.0 - (1.0 - glow) * (1.0 - tint * alpha);
    cover = 1.0 - (1.0 - cover) * (1.0 - alpha);
  }

  float dither = (fract(sin(dot(frag, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  vec3 tint = cover > 0.0001 ? glow / cover : vec3(0.0);
  float alpha = cover * uOpacity;
  outColor = vec4(tint * alpha + dither, clamp(alpha + dither, 0.0, 1.0));
}`;

const hexToRgb = (hex: string): [number, number, number] => {
  const clean = hex.replace("#", "");
  const int = parseInt(clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean, 16);
  return [((int >> 16) & 255) / 255, ((int >> 8) & 255) / 255, (int & 255) / 255];
};

/**
 * Animated ribbon background.
 *
 * Adapted from the React Bits `Aurora` component (MIT + Commons Clause, David
 * Haz): same simplex-noise ribbon idea, cut down to one canvas, three stops,
 * and a hard stop on `prefers-reduced-motion` (the original keeps drifting).
 */
export function Aurora({
  colors = ["#c9f45f", "#3f7d52", "#0b1210"],
  height = 0.34,
  speed = 0.55,
  opacity = 0.55,
  className,
}: AuroraProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
    if (!gl) return;

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };

    const vert = compile(gl.VERTEX_SHADER, VERT);
    const frag = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vert || !frag) return;

    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(program, "uRes");
    const uTime = gl.getUniformLocation(program, "uTime");
    const uHeight = gl.getUniformLocation(program, "uHeight");
    const uOpacity = gl.getUniformLocation(program, "uOpacity");
    const uStops = gl.getUniformLocation(program, "uStops");
    gl.uniform3fv(uStops, new Float32Array(colors.flatMap(hexToRgb)));
    gl.uniform1f(uHeight, height);
    gl.uniform1f(uOpacity, opacity);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    let raf = 0;
    let width = 0;
    let height2 = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width * dpr));
      height2 = Math.max(1, Math.round(rect.height * dpr));
      canvas.width = width;
      canvas.height = height2;
      gl.viewport(0, 0, width, height2);
      gl.uniform2f(uRes, width, height2);
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const start = performance.now();
    const render = (now: number) => {
      gl.uniform1f(uTime, ((now - start) / 1000) * speed);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!reduced) raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);

    const onVisibility = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(render);
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      gl.deleteProgram(program);
      gl.deleteShader(vert);
      gl.deleteShader(frag);
      gl.deleteBuffer(buffer);
    };
  }, [colors, height, speed, opacity, reduced]);

  return <canvas ref={canvasRef} className={className ? `aurora-canvas ${className}` : "aurora-canvas"} aria-hidden="true" />;
}
