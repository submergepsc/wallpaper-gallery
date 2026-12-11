export async function apiRequest(path, method = "GET", body, { credentials = "same-origin", keepalive = false } = {}) {
  const options = { method, cache: "no-store", credentials, keepalive };
  if (method !== "GET" && method !== "HEAD") {
    options.body = JSON.stringify(body ?? {});
    options.headers = { "Content-Type": "application/json" };
  }
  const response = await fetch(path, options);
  const result = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(result?.error || "请求失败，请稍后重试。");
    error.status = response.status;
    throw error;
  }
  return result;
}
