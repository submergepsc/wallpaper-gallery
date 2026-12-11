export const noCache = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export function json(body, status = 200) {
  return Response.json(body, { status, headers: noCache });
}

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function requireInput(condition, message, status) {
  if (!condition) throw new RequestError(message, status);
}

export function requireSameOrigin(request) {
  requireInput(request.headers.get("Origin") === new URL(request.url).origin, "请求来源无效。", 403);
}

export function requireJsonType(request) {
  const mediaType = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  requireInput(mediaType === "application/json", "请求必须使用 application/json。", 415);
}

export async function readBody(request, limit) {
  requireInput(Number(request.headers.get("Content-Length")) <= limit, "请求体过大。", 413);
  requireInput(request.body, "缺少请求体。");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let result = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return result + decoder.decode();
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new RequestError("请求体过大。", 413);
      }
      result += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function readJson(request, limit = 16 * 1024) {
  requireJsonType(request);
  const text = await readBody(request, limit);
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new RequestError("JSON 格式有误。");
  }
  requireInput(result && typeof result === "object" && !Array.isArray(result), "请求格式有误。");
  return result;
}
