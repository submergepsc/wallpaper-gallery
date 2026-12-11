import { validateShader } from "../shared/shader-source.mjs";
import { cleanShaderUniforms, defaultShaderUniforms } from "../shared/schema.mjs";

const vertex = "attribute vec2 position; void main() { gl_Position = vec4(position, 0.0, 1.0); }";
const options = { alpha: false, antialias: false, powerPreference: "low-power" };

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  const message = gl.getShaderInfoLog(shader) || "着色器编译失败。";
  gl.deleteShader(shader);
  throw new Error(message.trim());
}

export function shaderLayer(shader, { onError = () => {} } = {}) {
  if (shader.source !== "builtin-shader") {
    const issue = validateShader(shader.fragmentSource);
    if (issue) throw new Error(issue);
  }
  const canvas = document.createElement("canvas");
  canvas.className = "shader-canvas";
  const gl = canvas.getContext("webgl", options);
  if (!gl) throw new Error("此浏览器的 WebGL 暂时不可用。");
  const lose = gl.getExtension("WEBGL_lose_context");
  const resources = { program: null, vertices: null, vertex: null, fragment: null };
  let released = false;
  const lost = (event) => { event.preventDefault(); if (!released) onError("WebGL 上下文已丢失。"); };
  const release = () => {
    if (released) return;
    released = true;
    canvas.removeEventListener("webglcontextlost", lost);
    if (resources.vertices) gl.deleteBuffer(resources.vertices);
    if (resources.program) gl.deleteProgram(resources.program);
    if (resources.vertex) gl.deleteShader(resources.vertex);
    if (resources.fragment) gl.deleteShader(resources.fragment);
    lose?.loseContext();
    canvas.remove();
  };
  let position;
  let locations;
  try {
    resources.vertex = compile(gl, gl.VERTEX_SHADER, vertex);
    const fragment = /^\s*precision\b/m.test(shader.fragmentSource)
      ? shader.fragmentSource : "precision mediump float;\n#line 1\n" + shader.fragmentSource;
    resources.fragment = compile(gl, gl.FRAGMENT_SHADER, fragment);
    resources.program = gl.createProgram();
    gl.attachShader(resources.program, resources.vertex);
    gl.attachShader(resources.program, resources.fragment);
    gl.linkProgram(resources.program);
    if (!gl.getProgramParameter(resources.program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(resources.program) || "GLSL 链接失败。");
    gl.useProgram(resources.program);
    resources.vertices = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, resources.vertices);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    position = gl.getAttribLocation(resources.program, "position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const names = ["u_time", "iTime", "u_resolution", "iResolution", "u_mouse", "iMouse",
      "u_energy", "u_chorus", "u_intensity", "u_speed", "u_dim", "u_audio", "u_accent"];
    locations = Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(resources.program, name)]));
  } catch (error) {
    release();
    throw error;
  }

  canvas.addEventListener("webglcontextlost", lost);
  let uniforms;
  let accent;
  function setUniforms(value) {
    uniforms = { ...defaultShaderUniforms, ...cleanShaderUniforms(value) };
    accent = uniforms.accent.slice(1).match(/../g).map((channel) => parseInt(channel, 16) / 255);
  }
  setUniforms(shader.uniforms);
  let consecutiveSlow = 0;
  return {
    canvas, setUniforms,
    draw(time = 0, pointer = [0.5, 0.5]) {
      if (released) return;
      const start = performance.now();
      const w = Math.max(1, canvas.clientWidth || 680);
      const h = Math.max(1, canvas.clientHeight || 380);
      const ratio = Math.min(1, 960 / w, 540 / h);
      const width = Math.max(1, Math.floor(w * ratio));
      const height = Math.max(1, Math.floor(h * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      const [x, y] = uniforms.pointer ? pointer : [0.5, 0.5];
      gl.uniform1f(locations.u_time, time * uniforms.speed);
      gl.uniform1f(locations.iTime, time * uniforms.speed);
      gl.uniform2f(locations.u_resolution, width, height);
      gl.uniform3f(locations.iResolution, width, height, 1);
      gl.uniform2f(locations.u_mouse, x, y);
      gl.uniform4f(locations.iMouse, x * width, y * height, 0, 0);
      gl.uniform1f(locations.u_energy, uniforms.energy);
      gl.uniform1f(locations.u_chorus, 0);
      gl.uniform1f(locations.u_intensity, uniforms.intensity);
      gl.uniform1f(locations.u_speed, uniforms.speed);
      gl.uniform1f(locations.u_dim, 0);
      gl.uniform1f(locations.u_audio, 0);
      gl.uniform3f(locations.u_accent, ...accent);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      consecutiveSlow = performance.now() - start > 50 ? consecutiveSlow + 1 : 0;
      if (consecutiveSlow >= 5) onError("着色器超过渲染时间预算。");
    },
    dispose: release,
  };
}

export function tryShaderLayer(shader, options, createLayer = shaderLayer) {
  try {
    return { layer: createLayer(shader, options), error: "" };
  } catch (error) {
    return { layer: null, error: error.message || "无法启动 WebGL 预览。" };
  }
}

export function mountShaderPreview(host, report) {
  let layer;
  let frame = null;
  let time = 0;
  let lastDraw;
  let pointer = [0.5, 0.5];

  function syncVisibility() {
    if (document.hidden) {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      lastDraw = undefined;
    } else if (layer && frame === null) frame = requestAnimationFrame(draw);
  }

  function stop() {
    document.removeEventListener("visibilitychange", syncVisibility);
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    layer?.dispose();
    layer = undefined;
  }

  function fail(message) {
    stop();
    report(message);
  }

  function draw(now) {
    frame = null;
    if (!layer || document.hidden) return;
    if (lastDraw === undefined || now - lastDraw >= 30) {
      time += lastDraw === undefined ? 0 : (now - lastDraw) / 1000;
      lastDraw = now;
      try { layer.draw(time, pointer); }
      catch (error) { fail(error.message || "WebGL 预览已停止。"); }
    }
    syncVisibility();
  }

  host.addEventListener("pointermove", (event) => {
    const { x, y, width, height } = host.getBoundingClientRect();
    if (width && height) pointer = [(event.clientX - x) / width, 1 - (event.clientY - y) / height];
  });
  host.addEventListener("pointerleave", () => { pointer = [0.5, 0.5]; });

  return {
    stop,
    setUniforms: (uniforms) => layer?.setUniforms(uniforms),
    start(shader) {
      stop();
      report("");
      const result = tryShaderLayer(shader, { onError: fail });
      if (!result.layer) { report(result.error); return false; }
      layer = result.layer;
      layer.canvas.setAttribute("aria-label", "GLSL 预览");
      host.append(layer.canvas);
      time = 0;
      lastDraw = undefined;
      document.addEventListener("visibilitychange", syncVisibility);
      syncVisibility();
      return true;
    },
  };
}
