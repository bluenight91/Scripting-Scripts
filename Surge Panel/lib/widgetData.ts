// 桌面小组件数据拉取、偏好设置与离线快照缓存（独立于 store.ts，保持扩展进程轻量）
import { Widget } from "scripting"
import {
  instanceIsReady,
  instanceToConfig,
  loadInstanceState,
  type SurgeInstance,
} from "./instances"
import { buildInfo, gaugeValue, uptimeSecondsFromStartTime } from "./metrics"
import {
  fetchMetrics,
  getFeature,
  getOutboundMode,
  getPolicyGroups,
  getPolicyGroupSelection,
  getTraffic,
  surgeApiErrorKind,
  type FeatureKey,
  type OutboundMode,
  type SurgeConfig,
} from "./surgeApi"
import {
  applySnapshotPatch,
  DEFAULT_WIDGET_PREFS,
  parseWidgetParameter,
  pickWidgetGroupNames,
  resolveWidgetInstance,
  summarizeTopConnectors,
  summarizeTrafficTotals,
  type WidgetGroupSelection,
  type WidgetPrefs,
  type WidgetSnapshot,
} from "./widgetCore"

export const WIDGET_PREFS_KEY = "surge_panel_widget_prefs"
export const WIDGET_CACHE_KEY = "surge_panel_widget_cache"
export const WIDGET_FETCH_TIMEOUT_SEC = 4
export const WIDGET_INTENT_TIMEOUT_SEC = 5

const FEATURE_KEYS: FeatureKey[] = ["mitm", "capture", "rewrite", "scripting"]

export function loadWidgetPrefs(): WidgetPrefs {
  const raw = Storage.get<Partial<WidgetPrefs>>(WIDGET_PREFS_KEY)
  if (!raw || typeof raw !== "object") return { ...DEFAULT_WIDGET_PREFS }
  return {
    defaultInstanceId: typeof raw.defaultInstanceId === "string" ? raw.defaultInstanceId : "",
    pinnedGroups: Array.isArray(raw.pinnedGroups)
      ? raw.pinnedGroups.filter((g): g is string => typeof g === "string" && g.trim().length > 0)
      : [],
  }
}

export function saveWidgetPrefs(prefs: WidgetPrefs): void {
  Storage.set(WIDGET_PREFS_KEY, {
    defaultInstanceId: prefs.defaultInstanceId,
    pinnedGroups: prefs.pinnedGroups.map((g) => g.trim()).filter(Boolean),
  })
}

export function loadWidgetCache(instanceId: string): WidgetSnapshot | null {
  if (!instanceId) return null
  const all = Storage.get<Record<string, WidgetSnapshot>>(WIDGET_CACHE_KEY)
  if (!all || typeof all !== "object") return null
  const snap = all[instanceId]
  return snap && typeof snap === "object" ? snap : null
}

export function saveWidgetCache(snapshot: WidgetSnapshot): void {
  if (!snapshot.instanceId) return
  const all = Storage.get<Record<string, WidgetSnapshot>>(WIDGET_CACHE_KEY)
  const next: Record<string, WidgetSnapshot> = all && typeof all === "object" ? { ...all } : {}
  next[snapshot.instanceId] = snapshot
  Storage.set(WIDGET_CACHE_KEY, next)
}

export function patchWidgetCache(
  instanceId: string,
  patch: { outboundMode?: OutboundMode; feature?: [FeatureKey, boolean] }
): void {
  const updated = applySnapshotPatch(loadWidgetCache(instanceId), patch)
  if (updated) saveWidgetCache(updated)
}

export function safeReloadWidgets(): void {
  try {
    if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
      Widget.reloadAll()
    }
  } catch {
    // 非 Widget/主 App 预览环境忽略
  }
}

export type WidgetTarget = {
  instance: SurgeInstance | null
  config: SurgeConfig | null
  configured: boolean
  notFoundQuery: string | null
  pinnedGroups: string[]
  instancesCount: number
}

export function resolveWidgetTarget(parameter?: string | null): WidgetTarget {
  const { instances, activeId } = loadInstanceState()
  const prefs = loadWidgetPrefs()
  const parsed = parseWidgetParameter(parameter)
  const resolved = resolveWidgetInstance(instances, activeId, prefs.defaultInstanceId, parsed.instanceQuery)
  const instance = resolved.instance
  const config = instance ? instanceToConfig(instance) : null
  const configured = !!instance && instanceIsReady(instance)
  const pinnedGroups = parsed.pinnedGroups.length > 0 ? parsed.pinnedGroups : prefs.pinnedGroups

  return {
    instance,
    config,
    configured,
    notFoundQuery: resolved.notFoundQuery,
    pinnedGroups,
    instancesCount: instances.length,
  }
}

async function fetchPolicySelections(
  config: SurgeConfig,
  pinnedGroups: string[],
  maxGroups: number
): Promise<WidgetGroupSelection[]> {
  const allGroups = await getPolicyGroups(config, WIDGET_FETCH_TIMEOUT_SEC)
  const names = pickWidgetGroupNames(allGroups, pinnedGroups, maxGroups)
  if (names.length === 0) return []
  const settled = await Promise.allSettled(
    names.map(async (group): Promise<WidgetGroupSelection> => {
      const sel = await getPolicyGroupSelection(config, group, 3)
      return { group, selected: sel.policy }
    })
  )
  const result: WidgetGroupSelection[] = []
  for (const item of settled) {
    if (item.status === "fulfilled" && item.value.selected) result.push(item.value)
  }
  return result
}

export async function fetchWidgetSnapshot(
  instance: SurgeInstance,
  config: SurgeConfig,
  opts?: { includeGroups?: boolean; pinnedGroups?: string[]; maxGroups?: number }
): Promise<WidgetSnapshot> {
  const prev = loadWidgetCache(instance.id)
  const includeGroups = opts?.includeGroups === true

  const [outboundRes, trafficRes, featuresRes, metricsRes, groupsRes] = await Promise.allSettled([
    getOutboundMode(config, WIDGET_FETCH_TIMEOUT_SEC),
    getTraffic(config, WIDGET_FETCH_TIMEOUT_SEC),
    Promise.all(
      FEATURE_KEYS.map(async (k) => {
        const r = await getFeature(config, k, WIDGET_FETCH_TIMEOUT_SEC)
        return [k, r.enabled] as const
      })
    ),
    fetchMetrics(config, WIDGET_FETCH_TIMEOUT_SEC),
    includeGroups
      ? fetchPolicySelections(config, opts?.pinnedGroups ?? [], opts?.maxGroups ?? 3)
      : Promise.resolve<WidgetGroupSelection[] | null>(null),
  ])

  if (outboundRes.status === "rejected" && trafficRes.status === "rejected") {
    const authErr = surgeApiErrorKind(trafficRes.reason) === "auth" ? trafficRes.reason : outboundRes.reason
    throw authErr
  }

  const samples = metricsRes.status === "fulfilled" ? metricsRes.value : null
  const trafficSnap = trafficRes.status === "fulfilled" ? trafficRes.value : null

  const outboundMode =
    outboundRes.status === "fulfilled" ? outboundRes.value.mode : (prev?.outboundMode ?? null)
  const features =
    featuresRes.status === "fulfilled"
      ? (Object.fromEntries(featuresRes.value) as Record<FeatureKey, boolean>)
      : (prev?.features ?? null)
  const traffic =
    trafficSnap !== null ? summarizeTrafficTotals(trafficSnap) : (prev?.traffic ?? null)

  const memoryBytes =
    samples !== null ? gaugeValue(samples, "surge_memory_bytes") : (prev?.memoryBytes ?? null)
  const metricsUptime = samples !== null ? gaugeValue(samples, "surge_uptime_seconds") : null
  const trafficUptime = trafficSnap ? uptimeSecondsFromStartTime(trafficSnap.startTime) : null
  const uptimeSec = metricsUptime ?? trafficUptime ?? prev?.uptimeSec ?? null

  const activeRequests =
    samples !== null ? gaugeValue(samples, "surge_active_requests") : (prev?.activeRequests ?? null)
  const dnsCacheEntries =
    samples !== null ? gaugeValue(samples, "surge_dns_cache_entries") : (prev?.dnsCacheEntries ?? null)
  const topConnectors =
    trafficSnap !== null ? summarizeTopConnectors(trafficSnap, 4) : (prev?.topConnectors ?? [])

  const infoVersion = samples !== null ? buildInfo(samples)?.version : null
  const version = (infoVersion && infoVersion.trim() ? infoVersion : null) ?? instance.version ?? prev?.version ?? null

  const groups = includeGroups
    ? groupsRes.status === "fulfilled" && Array.isArray(groupsRes.value)
      ? groupsRes.value
      : (prev?.groups ?? [])
    : (prev?.groups ?? [])

  const snapshot: WidgetSnapshot = {
    instanceId: instance.id,
    instanceName: instance.name,
    fetchedAt: Date.now(),
    outboundMode,
    features,
    traffic,
    memoryBytes,
    uptimeSec,
    version,
    groups,
    activeRequests,
    dnsCacheEntries,
    topConnectors,
  }
  saveWidgetCache(snapshot)
  return snapshot
}
