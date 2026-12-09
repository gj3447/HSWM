/** Private loopback study transport. No redirects, retries, credentials or unbounded responses. */
export const studyModelRoot = "http://127.0.0.1:18801/v1"
const endpoints = new Map([
  [studyModelRoot + "/models", "GET"],
  ["http://127.0.0.1:18801/tokenize", "POST"],
  [studyModelRoot + "/chat/completions", "POST"],
])

export async function fetchStudyBytes({url, method, body, headers, timeoutMs, maximumResponseBytes}, send = fetch) {
  if (!endpoints.has(url) || endpoints.get(url) !== method || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 ||
      !Number.isSafeInteger(maximumResponseBytes) || maximumResponseBytes <= 0) throw new Error("Invalid study transport or bounds")
  const response = await send(url, {method, body, headers, credentials:"omit", redirect:"error", signal:AbortSignal.timeout(timeoutMs)})
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(`Study endpoint returned HTTP ${response.status}`)
  }
  const chunks = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.byteLength
    if (length > maximumResponseBytes) throw new Error("Study response exceeds byte budget")
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, length)
}
