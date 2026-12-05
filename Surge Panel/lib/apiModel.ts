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

export function parseLogFileSizeLimit(text: string): number | null {
  const value = text.trim()
  if (!/^(?:0|[1-9]\d*)$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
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
