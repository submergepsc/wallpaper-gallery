import { LIMIT } from "./schema.mjs";

const uniforms = new Map([
  ["u_time", "float"], ["u_resolution", "vec2"], ["u_mouse", "vec2"],
  ["u_intensity", "float"], ["u_speed", "float"], ["u_dim", "float"],
  ["u_audio", "float"], ["u_energy", "float"], ["u_chorus", "float"], ["u_accent", "vec3"],
  ["iTime", "float"], ["iResolution", "vec3"], ["iMouse", "vec4"],
]);

export function validateShader(source) {
  if (typeof source !== "string" || !source.trim()) return "请输入 GLSL 片段源码。";
  if (new TextEncoder().encode(source).byteLength > LIMIT.shader) return "GLSL 源码最多 16 KB。";
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, "");
  if (!/\bvoid\s+main\s*\(\s*(?:void\s*)?\)\s*\{/.test(code)) return "GLSL 需要 void main() 入口。";
  if (/[#\\]/.test(code) || /\b(?:for|while|do|sampler\w*|texture\w*)\b/.test(code)) {
    return "自定义 GLSL 支持无循环的片段表达式，不能使用预处理指令或外部纹理。";
  }
  for (const match of code.matchAll(/\buniform\b/g)) {
    const declaration = /^uniform\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*;/.exec(code.slice(match.index));
    if (!declaration || uniforms.get(declaration[2]) !== declaration[1]) {
      return "GLSL 包含未经支持的 uniform 声明。";
    }
  }
  return "";
}
