export type SpeedPoint = {
  t: number
  inSpeed: number
  outSpeed: number
}

export type SpeedSnapshot = {
  in: number
  out: number
  downloadSpeedHistory: number[]
  uploadSpeedHistory: number[]
}

function nonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

export function speedHistoryFromSnapshot(snapshot: SpeedSnapshot, now = Date.now()): SpeedPoint[] {
  const count = Math.min(60, snapshot.downloadSpeedHistory.length, snapshot.uploadSpeedHistory.length)
  const downloadStart = snapshot.downloadSpeedHistory.length - count
  const uploadStart = snapshot.uploadSpeedHistory.length - count
  const points: SpeedPoint[] = []
  for (let i = 0; i < count; i++) {
    points.push({
      t: now - (count - 1 - i) * 1000,
      inSpeed: nonNegative(snapshot.downloadSpeedHistory[downloadStart + i]),
      outSpeed: nonNegative(snapshot.uploadSpeedHistory[uploadStart + i]),
    })
  }
  return points
}

export function splitTrafficBytes(entry: { in: number; out: number; testBytes?: number }): {
  total: number
  test: number
  requests: number
} {
  const total = nonNegative(entry.in) + nonNegative(entry.out)
  const test = Math.min(total, nonNegative(entry.testBytes ?? 0))
  return { total, test, requests: total - test }
}

export function isUnknownPathBody(body?: string): boolean {
  if (!body) return false
  const text = body.trim()
  if (!text) return false
  try {
    const parsed = JSON.parse(text) as { error?: unknown; message?: unknown }
    for (const value of [parsed?.error, parsed?.message]) {
      if (typeof value === "string" && /unknown\s+path/i.test(value)) return true
    }
  } catch {}
  return /^\s*unknown\s+path\s*$/i.test(text)
}

export function keywordsToLines(items?: string[] | null): string {
  return Array.isArray(items) ? items.join("\n") : ""
}

export function formatCaptureFilterSummary(
  filter?: { type?: string | null; keywords?: string[] | null } | null
): string | undefined {
  if (!filter) return undefined
  const type = typeof filter.type === "string" && filter.type.trim() ? filter.type.trim() : undefined
  const keywords = Array.isArray(filter.keywords)
    ? filter.keywords.filter((item): item is string => typeof item === "string" && item.length > 0)
    : []
  if (!type && keywords.length === 0) return undefined
  if (!type) return keywords.join(", ")
  return keywords.length > 0 ? `${type}：${keywords.join(", ")}` : type
}

export function linesToKeywords(text: string): string[] {
  return text.split(/\r?\n/).map((item) => item.trim()).filter((item) => item.length > 0)
}

export function captureKeywordError(keywords: string[], disabledKeywords: string[]): string | null {
  const allowed = new Set(keywords)
  return disabledKeywords.some((item) => !allowed.has(item))
    ? "停用项必须同时存在于匹配项列表中"
    : null
}

export function parseLogFileSizeLimit(text: string): number | null {
  const value = text.trim()
  if (!/^(?:0|[1-9]\d*)$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

export function contentEncodingFromHeaders(headers?: string): string {
  if (!headers) return "identity"
  const match = /^content-encoding\s*:\s*([^\r\n]+)$/im.exec(headers)
  return match?.[1]?.trim().toLowerCase() || "identity"
}

export function instanceViewKey(
  activeId: string,
  config: { protocol: "http" | "https"; host: string; port: string }
): string {
  return [activeId, config.protocol, config.host.trim(), config.port.trim()].join("|")
}

export type BodyPreview = {
  kind: "text" | "hex"
  content: string
  encoding: string
  receivedBytes: number
}

export function buildBodyPreview(args: {
  encoding: string
  utf8Text: string | null
  hex: string
  receivedBytes: number
}): BodyPreview {
  return args.encoding === "identity" && args.utf8Text !== null
    ? { kind: "text", content: args.utf8Text, encoding: args.encoding, receivedBytes: args.receivedBytes }
    : { kind: "hex", content: args.hex, encoding: args.encoding, receivedBytes: args.receivedBytes }
}

export function nextCaptureOffset(page: {
  offset: number
  returned: number
  total: number
  matched?: number
}): number | null {
  const count = page.matched ?? page.total
  if (!Number.isFinite(page.offset) || !Number.isFinite(page.returned) || !Number.isFinite(count)) return null
  if (page.offset < 0 || page.returned <= 0 || count < 0) return null
  const next = page.offset + page.returned
  return next < count ? next : null
}
