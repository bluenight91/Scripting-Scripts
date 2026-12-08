// 桌面 / 锁屏小组件纯逻辑（无 scripting / Storage 依赖，可在 Node 直接单测）
import { formatBytesParts } from "./metrics"
import type { FeatureKey, OutboundMode, TrafficEntry, TrafficSnapshot } from "./surgeApi"

export type WidgetGroupSelection = {
  group: string
  selected: string
}

export type WidgetConnectorTraffic = {
  name: string
  bytes: number
}

export type WidgetTrafficTotals = {
  inBytes: number
  outBytes: number
  totalBytes: number
}

export type WidgetSnapshot = {
  instanceId: string
  instanceName: string
  fetchedAt: number
  outboundMode: OutboundMode | null
  features: Record<FeatureKey, boolean> | null
  traffic: WidgetTrafficTotals | null
  memoryBytes: number | null
  uptimeSec: number | null
  version: string | null
  groups: WidgetGroupSelection[]
  activeRequests?: number | null
  dnsCacheEntries?: number | null
  topConnectors?: WidgetConnectorTraffic[]
}

export type WidgetPrefs = {
  defaultInstanceId: string
  pinnedGroups: string[]
}

export type ParsedWidgetParam = {
  instanceQuery: string | null
  pinnedGroups: string[]
}

export type ResolvedWidgetInstance<T> = {
  instance: T | null
  notFoundQuery: string | null
}

export const DEFAULT_WIDGET_PREFS: WidgetPrefs = {
  defaultInstanceId: "",
  pinnedGroups: [],
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of items) {
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function splitGroupNames(raw: string): string[] {
  return dedupeStrings(raw.split(/[,，;；]/))
}

/** 解析小组件 Parameter：支持 "实例名"、"实例名|组1,组2"、"|组1,组2" 或 JSON */
export function parseWidgetParameter(raw: string | null | undefined): ParsedWidgetParam {
  const text = (raw ?? "").trim()
  if (!text) return { instanceQuery: null, pinnedGroups: [] }

  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as { instance?: unknown; groups?: unknown }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const instanceQuery =
          typeof parsed.instance === "string" && parsed.instance.trim()
            ? parsed.instance.trim()
            : null
        const pinnedGroups = Array.isArray(parsed.groups)
          ? dedupeStrings(parsed.groups.filter((g): g is string => typeof g === "string"))
          : typeof parsed.groups === "string"
            ? splitGroupNames(parsed.groups)
            : []
        return { instanceQuery, pinnedGroups }
      }
    } catch {
      // 非合法 JSON 时按普通文本参数继续解析
    }
  }

  const sep = text.indexOf("|")
  if (sep < 0) return { instanceQuery: text, pinnedGroups: [] }

  const left = text.slice(0, sep).trim()
  const right = text.slice(sep + 1).trim()
  return {
    instanceQuery: left || null,
    pinnedGroups: right ? splitGroupNames(right) : [],
  }
}

export function resolveWidgetInstance<T extends { id: string; name: string }>(
  instances: T[],
  activeId: string,
  defaultInstanceId: string,
  instanceQuery: string | null
): ResolvedWidgetInstance<T> {
  const q = instanceQuery?.trim() ?? ""
  if (q) {
    const ql = q.toLowerCase()
    const match =
      instances.find((i) => i.id === q) ??
      instances.find((i) => i.name.trim() === q) ??
      instances.find((i) => i.name.trim().toLowerCase() === ql) ??
      instances.find((i) => i.name.toLowerCase().includes(ql)) ??
      null
    return match ? { instance: match, notFoundQuery: null } : { instance: null, notFoundQuery: q }
  }

  const byDefault = defaultInstanceId ? instances.find((i) => i.id === defaultInstanceId) : undefined
  if (byDefault) return { instance: byDefault, notFoundQuery: null }

  const byActive = activeId ? instances.find((i) => i.id === activeId) : undefined
  if (byActive) return { instance: byActive, notFoundQuery: null }

  return { instance: instances[0] ?? null, notFoundQuery: null }
}

function nonNeg(n: number | undefined): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0
}

export function summarizeTrafficTotals(snap: TrafficSnapshot | null | undefined): WidgetTrafficTotals | null {
  if (!snap || typeof snap !== "object") return null
  const ifaceEntries = snap.interface && typeof snap.interface === "object" ? Object.values(snap.interface) : []
  const connEntries = snap.connector && typeof snap.connector === "object" ? Object.values(snap.connector) : []
  const entries: TrafficEntry[] = ifaceEntries.length > 0 ? ifaceEntries : connEntries
  if (entries.length === 0) return null

  let inBytes = 0
  let outBytes = 0
  for (const e of entries) {
    if (!e || typeof e !== "object") continue
    inBytes += nonNeg(e.in)
    outBytes += nonNeg(e.out)
  }
  return { inBytes, outBytes, totalBytes: inBytes + outBytes }
}

export function summarizeTopConnectors(
  snap: TrafficSnapshot | null | undefined,
  maxCount = 4
): WidgetConnectorTraffic[] {
  if (!snap || typeof snap !== "object" || !snap.connector || typeof snap.connector !== "object" || maxCount <= 0) {
    return []
  }
  const items: WidgetConnectorTraffic[] = []
  for (const [name, entry] of Object.entries(snap.connector)) {
    if (!entry || typeof entry !== "object") continue
    const total = nonNeg(entry.in) + nonNeg(entry.out)
    const test = Math.min(total, nonNeg(entry.testBytes))
    const bytes = total - test
    if (bytes > 0) items.push({ name, bytes })
  }
  items.sort((a, b) => b.bytes - a.bytes)
  return items.slice(0, maxCount)
}

export function formatCompactCount(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—"
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(Math.round(n))
}

export function extraLargePortraitBudget(height: number | null | undefined): {
  groups: number
  connectors: number
} {
  const h = typeof height === "number" && Number.isFinite(height) && height > 0 ? height : 480
  if (h >= 560) return { groups: 5, connectors: 4 }
  if (h >= 500) return { groups: 5, connectors: 3 }
  if (h >= 440) return { groups: 4, connectors: 3 }
  return { groups: 3, connectors: 2 }
}

export function pickWidgetGroupNames(
  allGroups: Record<string, { name: string }[]>,
  pinned: string[],
  maxCount = 4
): string[] {
  const keys = Object.keys(allGroups)
  if (keys.length === 0 || maxCount <= 0) return []

  if (pinned.length > 0) {
    const exactSet = new Set(keys)
    const lowerMap = new Map<string, string>()
    for (const k of keys) {
      const kl = k.toLowerCase()
      if (!lowerMap.has(kl)) lowerMap.set(kl, k)
    }
    const picked: string[] = []
    const seen = new Set<string>()
    for (const raw of pinned) {
      const target = exactSet.has(raw) ? raw : lowerMap.get(raw.toLowerCase())
      if (!target || seen.has(target)) continue
      seen.add(target)
      picked.push(target)
      if (picked.length >= maxCount) break
    }
    return picked
  }

  return keys.filter((k) => Array.isArray(allGroups[k]) && allGroups[k].length > 0).slice(0, maxCount)
}

export function outboundModeLabel(mode: OutboundMode | null): string {
  switch (mode) {
    case "rule":
      return "规则"
    case "proxy":
      return "全局"
    case "direct":
      return "直连"
    default:
      return "—"
  }
}

export function outboundModeFullLabel(mode: OutboundMode | null): string {
  switch (mode) {
    case "rule":
      return "规则模式"
    case "proxy":
      return "全局代理"
    case "direct":
      return "直连模式"
    default:
      return "未知模式"
  }
}

export function outboundModeIcon(mode: OutboundMode | null): string {
  switch (mode) {
    case "rule":
      return "arrow.triangle.branch"
    case "proxy":
      return "globe"
    case "direct":
      return "arrow.right.circle"
    default:
      return "questionmark.circle"
  }
}

export function nextOutboundMode(mode: OutboundMode | null): OutboundMode {
  switch (mode) {
    case "rule":
      return "proxy"
    case "proxy":
      return "direct"
    default:
      return "rule"
  }
}

export function formatCompactBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "—"
  const { value, unit } = formatBytesParts(bytes)
  return unit ? `${value} ${unit}` : value
}

export function formatCompactUptime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "—"
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return `${d}天${h}时`
  if (h > 0) return `${h}时${m}分`
  return `${m}分`
}

export function formatShortClock(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "--:--"
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return "--:--"
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

export function applySnapshotPatch(
  snap: WidgetSnapshot | null,
  patch: { outboundMode?: OutboundMode; feature?: [FeatureKey, boolean] },
  now = Date.now()
): WidgetSnapshot | null {
  if (!snap) return null
  const nextFeatures = patch.feature && snap.features
    ? { ...snap.features, [patch.feature[0]]: patch.feature[1] }
    : snap.features
  return {
    ...snap,
    outboundMode: patch.outboundMode ?? snap.outboundMode,
    features: nextFeatures,
    fetchedAt: now,
  }
}
