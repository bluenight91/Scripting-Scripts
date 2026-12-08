// Surge HTTP API 封装（端点文档：https://manual.nssurge.com/tools/http-api.html）
import { fetch } from "scripting"
import { hostForUrl } from "./connection"
import { isUnknownPathBody, type SpeedSnapshot } from "./apiModel"
import {
  buildPolicyLatencyScript,
  chunk,
  parseEngineInfo,
  parseExternalPolicies,
  parsePolicyLatencyResults,
  parsePrometheus,
  uptimeSecondsFromStartTime,
  type ExternalPolicy,
  type MetricSample,
} from "./metrics"

export type { ExternalPolicy }
export type { SpeedSnapshot } from "./apiModel"

export type SurgeConfig = {
  protocol: "http" | "https"
  host: string
  port: string
  key: string
}

export const DEFAULT_CONFIG: SurgeConfig = {
  // Surge 默认 http-api-tls = false；HTTPS 需在控制端安装并信任 Surge MITM CA
  protocol: "http",
  host: "127.0.0.1",
  port: "6166",
  key: "",
}

export type SurgeApiErrorKind =
  | "validation"
  | "auth"
  | "timeout"
  | "refused"
  | "tls"
  | "protocol"
  | "unsupported"
  | "notFound"
  | "http"
  | "network"

export class SurgeApiError extends Error {
  kind: SurgeApiErrorKind
  status?: number
  /** 非 2xx 响应体前 300 字，便于排查端点不存在 / 参数错误 */
  body?: string

  constructor(kind: SurgeApiErrorKind, message: string, status?: number, body?: string) {
    super(message)
    this.name = "SurgeApiError"
    this.kind = kind
    this.status = status
    this.body = body
  }
}

export function surgeApiErrorKind(error: unknown): SurgeApiErrorKind {
  return error instanceof SurgeApiError ? error.kind : "network"
}

export function surgeApiErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isUnsupportedApiError(error: unknown): boolean {
  if (!(error instanceof SurgeApiError)) return false
  return error.kind === "unsupported" || (error.status === 400 && isUnknownPathBody(error.body))
}

/** Scripting 的此选项只允许明文 HTTP，不会跳过 HTTPS 证书校验。 */
function allowInsecure(c: SurgeConfig): boolean {
  return c.protocol === "http"
}

function httpStatusError(status: number): SurgeApiError {
  if (status === 401 || status === 403) {
    return new SurgeApiError("auth", "API Key 无效或没有访问权限", status)
  }
  if (status === 404 || status === 405 || status === 501) {
    return new SurgeApiError("unsupported", `当前 Surge 不支持此端点（HTTP ${status}）`, status)
  }
  return new SurgeApiError("http", `Surge 返回 HTTP ${status}`, status)
}

function wrapFetchError(e: unknown): SurgeApiError {
  if (e instanceof SurgeApiError) return e
  const s = String(e)
  if (/wrong version|unexpected.*response|SSL.*record|plain HTTP|protocol error/i.test(s)) {
    return new SurgeApiError("protocol", "HTTP/HTTPS 协议可能与 Surge 的 http-api-tls 设置不一致")
  }
  if (/TLS|TlsHandler|证书|certificate/i.test(s)) {
    return new SurgeApiError(
      "tls",
      "HTTPS 证书验证失败。请在本机安装并信任 Surge MITM CA，并确认访问地址与证书匹配"
    )
  }
  if (/401|unauthorized/i.test(s)) {
    return new SurgeApiError("auth", "API Key 无效或没有访问权限")
  }
  if (/timeout|timed?\s*out|ETIMEDOUT|超时/i.test(s)) {
    return new SurgeApiError("timeout", "连接超时")
  }
  if (/ECONNREFUSED|connection refused|无法连接|拒绝连接/i.test(s)) {
    return new SurgeApiError("refused", "连接被拒绝")
  }
  return new SurgeApiError("network", e instanceof Error ? e.message : s)
}

/** 400 时 Surge 会在 body 里说明原因（未知资源 key、非法 IP 等） */
function badRequestDetail(text: string): string | null {
  if (!text) return null
  try {
    const body = JSON.parse(text) as { error?: unknown; message?: unknown }
    const msg = body?.error ?? body?.message
    if (typeof msg === "string" && msg) return msg
  } catch {}
  return text.length <= 200 ? text : null
}

export function urlOf(c: SurgeConfig, path: string): string {
  const port = c.port.trim()
  const portPart = port ? `:${port}` : ""
  return `${c.protocol}://${hostForUrl(c.host)}${portPart}${path}`
}

async function request<T>(
  c: SurgeConfig,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  timeoutSec = 30,
  notFoundMessage?: string
): Promise<T> {
  const res = await fetch(urlOf(c, path), {
    method,
    headers: {
      "X-Key": c.key,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    timeout: timeoutSec,
    allowInsecureRequest: allowInsecure(c),
    debugLabel: `surge-panel ${method} ${path}`,
  }).catch((e) => {
    throw wrapFetchError(e)
  })
  if (!res.ok) {
    const body = await res.text().then((t: string) => t.trim().slice(0, 300)).catch(() => "")
    if (res.status === 404 && notFoundMessage) {
      throw new SurgeApiError("notFound", notFoundMessage, 404, body)
    }
    if (res.status === 400) {
      if (isUnknownPathBody(body)) {
        throw new SurgeApiError("unsupported", "当前 Surge 不支持此端点（unknown path）", 400, body)
      }
      const detail = badRequestDetail(body)
      if (detail) throw new SurgeApiError("http", detail, 400, body)
    }
    const err = httpStatusError(res.status)
    err.body = body || undefined
    throw err
  }
  const text = await res.text()
  if (!text || text === "OK") return undefined as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new SurgeApiError("protocol", "响应不是 Surge HTTP API 的 JSON，请检查协议、主机与端口")
  }
}

function get<T>(c: SurgeConfig, path: string, notFoundMessage?: string, timeoutSec = 30): Promise<T> {
  return request<T>(c, "GET", path, undefined, timeoutSec, notFoundMessage)
}
function post<T>(c: SurgeConfig, path: string, body?: unknown, timeoutSec?: number): Promise<T> {
  return request<T>(c, "POST", path, body, timeoutSec)
}

// ---------- Metrics ----------

/** iOS 5.22+ / Mac 6.9+；商店版与 Mac 6.8 返回 404 或 400 unknown path。没有端点时返回 null，不视为连接失败。 */
export async function fetchMetrics(c: SurgeConfig, timeoutSec = 15): Promise<MetricSample[] | null> {
  const res = await fetch(urlOf(c, "/v1/metrics"), {
    headers: { "X-Key": c.key },
    timeout: timeoutSec,
    allowInsecureRequest: allowInsecure(c),
    debugLabel: "surge-panel metrics",
  }).catch((e) => {
    throw wrapFetchError(e)
  })
  if (res.status === 404 || res.status === 405 || res.status === 501) return null
  if (res.status === 400) {
    const errText = await res.text().catch(() => "")
    if (isUnknownPathBody(errText)) return null
    throw httpStatusError(400)
  }
  if (!res.ok) throw httpStatusError(res.status)
  const text = (await res.text()).trim()
  if (!text || text.startsWith("{") || text.startsWith("[")) return null
  const samples = parsePrometheus(text)
  return samples.length > 0 ? samples : null
}

// ---------- 类型 ----------

export type PolicyOption = {
  isGroup: boolean
  name: string
  typeDescription: string
  lineHash: string
  enabled: boolean
}

export type PolicyTestResult = Record<
  string,
  { tfo?: boolean; tcp?: number; receive?: number; available?: number; "round-one-total"?: number }
>

export type GroupTestResult = Record<
  string,
  (string | { policy: string; score?: number; "available-total"?: number })[]
>

export type TimingRecord = {
  name: string
  durationInMillisecond: number
}

export type SurgeRequest = {
  id: number
  URL: string
  method?: string
  policyName: string
  originalPolicyName?: string
  rule?: string
  inCurrentSpeed?: number
  outCurrentSpeed?: number
  inMaxSpeed?: number
  outMaxSpeed?: number
  inBytes?: number
  outBytes?: number
  startDate?: number
  completedDate?: number
  completed?: boolean
  failed?: boolean
  rejected?: boolean
  status?: string
  deviceName?: string
  remoteHost?: string
  remoteAddress?: string
  localAddress?: string
  sourceAddress?: string
  sourcePort?: number
  interface?: string
  takeoverMode?: string
  notes?: string[]
  source?: string
  timingRecords?: TimingRecord[]
}

export type SurgeEvent = {
  identifier: string
  /** ISO 日期字符串，如 "2026-08-13T14:00:00+0800" */
  date: string
  /** -1 / 0 / 1 等级 */
  type: number
  allowDismiss?: boolean
  content?: string
}

export type DnsEntry = {
  domain: string
  server?: string | null
  interface?: string
  data?: string | string[] | null
  logs?: string[]
  path?: string
  timeCost?: number
  expiresTime?: number
  comment?: string | null
  source?: string | null
}

// ---------- 请求与事件 ----------

export const getActiveRequests = (c: SurgeConfig) =>
  get<{ requests: SurgeRequest[] }>(c, "/v1/requests/active")

export const getRecentRequests = (c: SurgeConfig) =>
  get<{ requests: SurgeRequest[] }>(c, "/v1/requests/recent")

export const killRequest = (c: SurgeConfig, id: number) =>
  post<void>(c, "/v1/requests/kill", { id })

export const getEvents = (c: SurgeConfig) => get<{ events: SurgeEvent[] }>(c, "/v1/events")

// ---------- 策略 ----------

export const getPolicies = (c: SurgeConfig) => get<{ proxies: string[] }>(c, "/v1/policies")

export async function getAvoidedPolicies(c: SurgeConfig): Promise<string[]> {
  const r = await get<{ policies?: string[] }>(c, "/v1/policies/avoided")
  return r.policies ?? []
}

export async function setPolicyAvoided(c: SurgeConfig, policyName: string, avoided: boolean): Promise<string[]> {
  const r = await post<{ policies?: string[] }>(c, "/v1/policies/avoided", {
    policy_name: policyName,
    avoided,
  })
  return r.policies ?? []
}

export async function clearAvoidedPolicies(c: SurgeConfig): Promise<string[]> {
  const r = await post<{ policies?: string[] }>(c, "/v1/policies/avoided", { clear: true })
  return r.policies ?? []
}

/**
 * include_external=true（iOS 6.0+ / Mac 6.11+）：额外返回 policy-path 外部策略组里的节点。
 * 旧版本忽略该参数，external 为 null，调用方按「不支持」处理即可。
 */
export async function getPoliciesWithExternal(
  c: SurgeConfig
): Promise<{ proxies: string[]; external: ExternalPolicy[] | null }> {
  const r = await get<Record<string, unknown>>(c, "/v1/policies?include_external=true")
  const proxies = Array.isArray(r?.proxies) ? (r.proxies as unknown[]).map(String) : []
  return { proxies, external: parseExternalPolicies(r) }
}

const LATENCY_URL = "http://www.gstatic.com/generate_204"
const LATENCY_BATCH = 8
const LATENCY_TIMEOUT_SEC = 5

/**
 * 外部策略无法按名称交给 /v1/policies/test，只能在脚本里用 $httpClient 的 policy: identifier 发请求计时。
 * 数值是完整 HTTP 往返耗时，与 Surge 基准测试口径不同；需要 Surge 开启脚本功能。
 */
export async function testPoliciesByIdentifier(
  c: SurgeConfig,
  identifiers: string[],
  onBatch?: (partial: Record<string, number | null>) => void
): Promise<Record<string, number | null>> {
  const all: Record<string, number | null> = {}
  for (const batch of chunk(identifiers, LATENCY_BATCH)) {
    const raw = await evaluateScript(
      c,
      buildPolicyLatencyScript(batch, LATENCY_URL, LATENCY_TIMEOUT_SEC),
      "generic",
      LATENCY_TIMEOUT_SEC + 3
    )
    const parsed = parsePolicyLatencyResults(raw)
    if (!parsed) throw new SurgeApiError("protocol", "脚本未返回测速结果，请确认 Surge 已开启脚本功能")
    for (const id of batch) all[id] = parsed[id] ?? null
    onBatch?.({ ...all })
  }
  return all
}

// Surge 自身的基准测试缓存（iOS ≥4.9.5）：按 lineHash 覆盖所有节点（含组内嵌/链式节点）
export type PolicyBenchmarkResult = {
  lastTestErrorMessage: string | null
  lastTestScoreInMS: number
  testing?: number
  lastTestDate?: number
}

export const getPolicyBenchmarks = (c: SurgeConfig) =>
  get<Record<string, PolicyBenchmarkResult>>(c, "/v1/policies/benchmark_results")

export const getPolicyGroups = (c: SurgeConfig, timeoutSec?: number) =>
  get<Record<string, PolicyOption[]>>(c, "/v1/policy_groups", undefined, timeoutSec)

export const getPolicyGroupSelection = (c: SurgeConfig, groupName: string, timeoutSec?: number) =>
  get<{ policy: string }>(
    c,
    `/v1/policy_groups/select?group_name=${encodeURIComponent(groupName)}`,
    undefined,
    timeoutSec
  )

export const selectPolicyGroup = (c: SurgeConfig, groupName: string, policy: string) =>
  post<void>(c, "/v1/policy_groups/select", { group_name: groupName, policy })

export const testPolicyGroup = (c: SurgeConfig, groupName: string, url?: string) =>
  post<{ available?: string[] }>(c, "/v1/policy_groups/test", {
    group_name: groupName,
    url: url ?? "http://www.gstatic.com/generate_204",
  })

export const getGroupTestResults = (c: SurgeConfig) =>
  get<GroupTestResult>(c, "/v1/policy_groups/test_results")

export const testPolicies = (c: SurgeConfig, names: string[], url?: string) =>
  post<PolicyTestResult>(c, "/v1/policies/test", {
    policy_names: names,
    url: url ?? "http://www.gstatic.com/generate_204",
  })

// ---------- 出站模式 ----------

export type OutboundMode = "rule" | "proxy" | "direct"

export const getOutboundMode = (c: SurgeConfig, timeoutSec?: number) =>
  get<{ mode: OutboundMode }>(c, "/v1/outbound", undefined, timeoutSec)

export type ProbeResult = {
  mode?: OutboundMode
  deviceName?: string
  version?: string
  build?: string
  latencyMs: number
}

function headerGet(headers: unknown, name: string): string | undefined {
  if (!headers) return undefined
  const h = headers as { get?: (k: string) => string | null; [k: string]: unknown }
  if (typeof h.get === "function") {
    const v = h.get(name) ?? h.get(name.toLowerCase())
    return v ?? undefined
  }
  const v = h[name] ?? h[name.toLowerCase()]
  return typeof v === "string" ? v : undefined
}

/** 连通性探针：读 /v1/outbound，尽量带上版本头 */
export async function probeOutbound(c: SurgeConfig): Promise<ProbeResult> {
  const t0 = Date.now()
  const res = await fetch(urlOf(c, "/v1/outbound"), {
    method: "GET",
    headers: { "X-Key": c.key },
    timeout: 10,
    allowInsecureRequest: allowInsecure(c),
    debugLabel: "surge-panel probe",
  }).catch((e) => {
    throw wrapFetchError(e)
  })
  const latencyMs = Date.now() - t0
  if (!res.ok) {
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      throw new SurgeApiError(
        "protocol",
        `目标不是可用的 Surge HTTP API（HTTP ${res.status}），请检查协议、主机与端口`,
        res.status
      )
    }
    throw httpStatusError(res.status)
  }
  let mode: OutboundMode | undefined
  try {
    const body = (await res.json()) as { mode?: OutboundMode }
    mode = body?.mode
  } catch {
    throw new SurgeApiError("protocol", "响应不是 Surge HTTP API 的 JSON，请检查协议、主机与端口")
  }
  return {
    mode,
    version: headerGet(res.headers, "x-surge-version"),
    build: headerGet(res.headers, "x-surge-build"),
    latencyMs,
  }
}

export const getEnvironment = (c: SurgeConfig) =>
  get<{ deviceName?: string }>(c, "/v1/environment")

export const setOutboundMode = (c: SurgeConfig, mode: string, timeoutSec?: number) =>
  post<void>(c, "/v1/outbound", { mode }, timeoutSec)

export const getOutboundGlobal = (c: SurgeConfig) =>
  get<{ policy: string }>(c, "/v1/outbound/global")

export const setOutboundGlobal = (c: SurgeConfig, policy: string) =>
  post<void>(c, "/v1/outbound/global", { policy })

// ---------- 流量（实时速度） ----------

export type TrafficEntry = {
  in: number
  out: number
  inCurrentSpeed: number
  outCurrentSpeed: number
  inMaxSpeed: number
  outMaxSpeed: number
  testBytes?: number
  lineHash?: string
}

export type TrafficSnapshot = {
  connector: Record<string, TrafficEntry>
  interface: Record<string, TrafficEntry>
  startTime: number
}

export const getTraffic = (c: SurgeConfig, timeoutSec?: number) =>
  get<TrafficSnapshot>(c, "/v1/traffic", undefined, timeoutSec)

export const getTrafficSpeed = (c: SurgeConfig) => get<SpeedSnapshot>(c, "/v1/traffic/speed")

// ---------- 规则 ----------

export const getRules = (c: SurgeConfig) =>
  get<{ rules: string[]; "available-policies": string[] }>(c, "/v1/rules")

// ---------- 脚本 ----------

export type SurgeScript = {
  name: string
  path: string
  type: string
  enabled: boolean
  parameters?: Record<string, string>
}

export const getScripts = (c: SurgeConfig) =>
  get<{ scripts: SurgeScript[] }>(c, "/v1/scripting")

export const runCronScript = (c: SurgeConfig, scriptName: string) =>
  post<unknown>(c, "/v1/scripting/cron/evaluate", { script_name: scriptName })

export const evaluateScript = (
  c: SurgeConfig,
  scriptText: string,
  mockType = "cron",
  timeout = 5
) =>
  post<unknown>(c, "/v1/scripting/evaluate", {
    script_text: scriptText,
    mock_type: mockType,
    timeout,
  })

// ---------- 策略详情 ----------

export const getPolicyDetail = (c: SurgeConfig, policyName: string) =>
  get<Record<string, string>>(
    c,
    `/v1/policies/detail?policy_name=${encodeURIComponent(policyName)}`
  )

// ---------- 日志级别 / 配置 ----------

export const setLogLevel = (c: SurgeConfig, level: string) =>
  post<void>(c, "/v1/log/level", { level })

export type DiagnosticSettings = {
  "log-level": string
  "log-file-size-limit": number
  "debug-cpu-usage": boolean
  "ponte-debug-notification": boolean
}

export const getDiagnosticSettings = (c: SurgeConfig) =>
  get<DiagnosticSettings>(c, "/v1/diagnostic-settings")

export const updateDiagnosticSettings = (c: SurgeConfig, patch: Partial<DiagnosticSettings>) =>
  post<DiagnosticSettings>(c, "/v1/diagnostic-settings", patch)

export const getCurrentProfile = (c: SurgeConfig, sensitive = false) =>
  get<{ profile?: string } | string>(c, `/v1/profiles/current?sensitive=${sensitive ? 1 : 0}`)

export type ProfileSectionDescriptor = {
  name: string
  file?: string
  editable: boolean
  reason?: string
  revision: string
  lineCount?: number
}

export type ProfileSectionContent = {
  content: string
  revision: string
  file?: string
  editable: boolean
  exists: boolean
}

type RawProfileSectionDescriptor = Omit<ProfileSectionDescriptor, "lineCount"> & {
  lineCount?: number
  lines?: number
}

export async function getProfileSections(c: SurgeConfig): Promise<ProfileSectionDescriptor[]> {
  const r = await get<{ sections?: RawProfileSectionDescriptor[] }>(c, "/v1/profiles/sections")
  return (r.sections ?? []).map((item) => {
    const lineCount = item.lineCount ?? item.lines
    return {
      name: item.name,
      ...(item.file !== undefined ? { file: item.file } : {}),
      editable: item.editable === true,
      ...(item.reason !== undefined ? { reason: item.reason } : {}),
      revision: String(item.revision ?? ""),
      ...(lineCount !== undefined ? { lineCount } : {}),
    }
  })
}

export async function getProfileSection(c: SurgeConfig, name: string): Promise<ProfileSectionContent> {
  const r = await get<{
    content: string
    revision: string
    file?: string
    editable: boolean
    exists: boolean
  }>(c, `/v1/profiles/section?name=${encodeURIComponent(name)}`)
  return {
    content: r.content,
    revision: String(r.revision ?? ""),
    ...(r.file !== undefined ? { file: r.file } : {}),
    editable: r.editable === true,
    exists: r.exists !== false,
  }
}

export const replaceProfileSection = (
  c: SurgeConfig,
  { name, content, revision }: { name: string; content: string; revision: string }
) => post<{ changed: boolean; revision: string; file?: string }>(c, "/v1/profiles/section", {
  name,
  content,
  revision,
})

export type ProfileLine =
  | { kind: "kv"; key: string; value: string }
  | { kind: "text"; text: string }

export type ProfileSection = {
  name: string
  lines: ProfileLine[]
}

/** 把 Surge 配置按 [Section] 切开，便于列表展示 */
export function parseProfileSections(profile: string): ProfileSection[] {
  const sections: ProfileSection[] = []
  let current: ProfileSection = { name: "", lines: [] }

  const pushCurrent = () => {
    if (current.name !== "" || current.lines.length > 0) sections.push(current)
  }

  for (const raw of profile.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (/^\[.+\]$/.test(line)) {
      pushCurrent()
      current = { name: line.slice(1, -1).trim(), lines: [] }
      continue
    }
    const eq = line.indexOf("=")
    if (eq > 0 && !line.startsWith("#") && !line.startsWith(";") && !line.startsWith("//")) {
      current.lines.push({
        kind: "kv",
        key: line.slice(0, eq).trim(),
        value: line.slice(eq + 1).trim(),
      })
      continue
    }
    current.lines.push({ kind: "text", text: line })
  }
  pushCurrent()
  return sections
}

/** 逗号分隔的长值拆成多行，避免挤成一块 */
export function formatProfileValue(value: string): string {
  if (!value.includes(",")) return value
  const parts = value.split(",").map((s) => s.trim()).filter((s) => s.length > 0)
  if (parts.length < 3 && value.length < 60) return value
  return parts.join(",\n")
}

// [Proxy Group] 顺序优先只读分段，旧版回退到脱敏整份配置。
// 缓存到内存：面板内重载配置会失效；Surge 侧改配置后可下拉刷新强制重取。
let proxyGroupOrderCache: { key: string; order: string[] } | null = null

function configCacheKey(c: SurgeConfig): string {
  return `${c.protocol}://${c.host.trim()}:${c.port.trim()}`
}

export function invalidateProfileCache() {
  proxyGroupOrderCache = null
}

export async function getProxyGroupOrder(c: SurgeConfig, force = false): Promise<string[]> {
  const key = configCacheKey(c)
  if (!force && proxyGroupOrderCache?.key === key) return proxyGroupOrderCache.order
  try {
    const section = await getProfileSection(c, "Proxy Group")
    const order = parseProxyGroupOrder(`[Proxy Group]\n${section.content}`)
    proxyGroupOrderCache = { key, order }
    return order
  } catch (e) {
    if (!isUnsupportedApiError(e)) throw e
  }
  const raw = await getCurrentProfile(c)
  const profile = typeof raw === "string" ? raw : (raw.profile ?? "")
  const order = parseProxyGroupOrder(profile)
  proxyGroupOrderCache = { key, order }
  return order
}

/** 从配置文本解析 [Proxy Group] 出现顺序，对齐 Surge App 列表 */
export function parseProxyGroupOrder(profile: string): string[] {
  const names: string[] = []
  let inGroup = false
  for (const raw of profile.split(/\r?\n/)) {
    const line = raw.trim()
    if (/^\[.+\]$/.test(line)) {
      inGroup = /^\[Proxy Group\]$/i.test(line)
      continue
    }
    if (!inGroup || !line || line.startsWith("#") || line.startsWith(";") || line.startsWith("//")) continue
    const eq = line.indexOf("=")
    if (eq <= 0) continue
    names.push(line.slice(0, eq).trim())
  }
  return names
}

export function orderPolicyGroupNames(names: string[], profileOrder: string[]): string[] {
  if (profileOrder.length === 0) return names
  const have = new Set(names)
  const seen = new Set<string>()
  const ordered: string[] = []
  for (const n of profileOrder) {
    if (have.has(n) && !seen.has(n)) {
      ordered.push(n)
      seen.add(n)
    }
  }
  for (const n of names) {
    if (!seen.has(n)) ordered.push(n)
  }
  return ordered
}

// ---------- 功能开关 / 模块 ----------

export type FeatureKey = "mitm" | "capture" | "rewrite" | "scripting"

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  mitm: "MitM",
  capture: "捕获",
  rewrite: "重写",
  scripting: "脚本",
}

export const getFeature = (c: SurgeConfig, f: FeatureKey, timeoutSec?: number) =>
  get<{ enabled: boolean }>(c, `/v1/features/${f}`, undefined, timeoutSec)

export const setFeature = (c: SurgeConfig, f: FeatureKey, enabled: boolean, timeoutSec?: number) =>
  post<void>(c, `/v1/features/${f}`, { enabled }, timeoutSec)

export type CaptureScope = "in-memory" | "on-disk"
export type CaptureFilterType = "off" | "with-keywords" | "without-keywords" | "pattern"

export type CaptureFilter = {
  httpOnly: boolean
  hideCrashReporterRequests: boolean
  hideAppleRequests: boolean
  hideUDP: boolean
  type: CaptureFilterType
  keywords: string[]
  disabledKeywords: string[]
}

export type CaptureFiltersResponse = {
  active: CaptureScope
  filters: Record<CaptureScope, CaptureFilter>
}

export type CaptureFilterUpdateResponse = {
  scope: CaptureScope
  active: boolean
  filter: CaptureFilter
}

export const getCaptureFilters = (c: SurgeConfig) =>
  get<CaptureFiltersResponse>(c, "/v1/capture/filters")

export const updateCaptureFilter = (c: SurgeConfig, scope: CaptureScope, patch: Partial<CaptureFilter>) =>
  post<CaptureFilterUpdateResponse>(c, "/v1/capture/filters", { scope, ...patch })

export type CaptureSession = {
  name: string
  active: boolean
  createdDate?: number
  requestCount: number
  size?: number
  source?: string
  startDate?: number
  endDate?: number
  endReason?: string
  limits?: { time: number; size: number; requestCount: number }
  filter?: Partial<CaptureFilter>
}

export type CaptureSessionRequest = SurgeRequest & {
  key: string
  requestHeader?: string
  responseHeader?: string
  responseTrailer?: string
}

export type CaptureSessionRequestsResponse = {
  session: string
  active: boolean
  total: number
  matched?: number
  offset: number
  returned: number
  requests: CaptureSessionRequest[]
}

export type CaptureBodyType = "request" | "response"

export type CaptureBodyResponse = {
  session: string
  key: string
  type: CaptureBodyType
  length: number
  offset: number
  truncated: boolean
  data: string
}

export async function getCaptureSessions(c: SurgeConfig, includeSize = false): Promise<CaptureSession[]> {
  const r = await get<{ sessions?: CaptureSession[] }>(
    c,
    `/v1/capture/sessions${includeSize ? "?include_size=true" : ""}`
  )
  return r.sessions ?? []
}

export function getCaptureSessionRequests(
  c: SurgeConfig,
  { name, offset = 0, limit = 100, filter }: { name: string; offset?: number; limit?: number; filter?: string }
): Promise<CaptureSessionRequestsResponse> {
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0
  const safeLimit = Number.isFinite(limit) ? Math.min(500, Math.max(1, Math.floor(limit))) : 100
  const query = [
    `name=${encodeURIComponent(name)}`,
    `offset=${safeOffset}`,
    `limit=${safeLimit}`,
    ...(filter ? [`filter=${encodeURIComponent(filter)}`] : []),
  ].join("&")
  return get<CaptureSessionRequestsResponse>(c, `/v1/capture/sessions/requests?${query}`)
}

export function getCaptureSessionBody(
  c: SurgeConfig,
  { name, key, type, offset, length = 524288 }: {
    name: string
    key: string
    type: CaptureBodyType
    offset: number
    length?: number
  }
): Promise<CaptureBodyResponse> {
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0
  const safeLength = Number.isFinite(length) ? Math.min(1048576, Math.max(1, Math.floor(length))) : 524288
  const query = [
    `name=${encodeURIComponent(name)}`,
    `key=${encodeURIComponent(key)}`,
    `type=${type}`,
    `offset=${safeOffset}`,
    `length=${safeLength}`,
  ].join("&")
  return get<CaptureBodyResponse>(c, `/v1/capture/sessions/data?${query}`)
}

export type SurgeModuleMeta = {
  name: string
  enabled: boolean
  type: "internal" | "local" | "installed" | string
  path?: string
  description?: string | null
  category?: string | null
  header?: Record<string, string> | null
  arguments?: string[] | null
  "updated-at"?: number | null
  sections?: Record<string, number>
  "load-error"?: string
}

export type ModulesResponse = {
  available: string[]
  enabled: string[]
  modules?: SurgeModuleMeta[]
}

export const getModules = (c: SurgeConfig) => get<ModulesResponse>(c, "/v1/modules")

export async function getModuleDetail(c: SurgeConfig, name: string): Promise<SurgeModuleMeta & { text: string }> {
  const r = await get<SurgeModuleMeta & { text?: string | null }>(
    c,
    `/v1/modules/detail?name=${encodeURIComponent(name)}`,
    "模块不存在或已移除"
  )
  return {
    ...r,
    header: r.header && typeof r.header === "object" && !Array.isArray(r.header) ? r.header : {},
    arguments: Array.isArray(r.arguments) ? r.arguments : [],
    text: typeof r.text === "string" ? r.text : "",
  }
}

export const setModule = (c: SurgeConfig, name: string, enabled: boolean) =>
  post<void>(c, "/v1/modules", { [name]: enabled })

// ---------- DNS ----------

export const getDns = (c: SurgeConfig) =>
  get<{ local: DnsEntry[]; dnsCache: DnsEntry[] }>(c, "/v1/dns")

export const flushDns = (c: SurgeConfig, timeoutSec?: number) =>
  post<void>(c, "/v1/dns/flush", undefined, timeoutSec)

export const testDnsDelay = (c: SurgeConfig, domain: string) =>
  post<{ delay: number }>(c, "/v1/test/dns_delay", { domain })

/** 官方文档标注的版本；TestFlight 的 5.102.x 构建即 5.23 RC，面板只看端点是否响应，不比较版本号 */
export const API_523_MIN_VERSION = "Surge iOS 5.23 / Mac 6.10（含 TestFlight 5.102）"

export type EngineInfo = { version?: string; build?: string; system?: string }

/** 正在响应 HTTP API 的 Surge 引擎版本：优先响应头，其次 $environment（需脚本功能开启） */
export async function getEngineInfo(c: SurgeConfig): Promise<EngineInfo> {
  const probe = await probeOutbound(c).catch(() => null)
  if (probe?.version || probe?.build) return { version: probe.version, build: probe.build }
  const raw = await evaluateScript(c, "$done($environment)", "generic", 3).catch(() => null)
  return parseEngineInfo(raw)
}

// ---------- 外部资源 ----------

export type ExternalResourceType = "ruleset" | "domainset" | "script" | "policy-group" | "data"

export type ExternalResource = {
  path: string
  type: ExternalResourceType | string
  key: string
  local: boolean
  ready: boolean
  /** Unix 秒；0 表示从未下载成功；本地资源没有此字段 */
  updatedAt?: number
  updating?: boolean
  fromModule?: string | null
  error?: string
}

export const getExternalResources = (c: SurgeConfig) =>
  get<{ defines?: ExternalResource[] }>(c, "/v1/external_resources")

/** key 为 "all" 时更新全部远程资源；返回 key → "success" 或错误信息。Surge 下载完才响应，全部更新给足时间 */
export const updateExternalResource = (c: SurgeConfig, key: string) =>
  post<Record<string, string> | undefined>(
    c,
    "/v1/external_resources/update",
    { key },
    key === "all" ? 180 : 60
  )

// ---------- GeoIP ----------

export type GeoIpResult = {
  address: string
  country: string | null
  asn: number | null
  organization: string | null
  "geoip-db-date": number | null
  "asn-db-date": number | null
}

export const lookupGeoIp = (c: SurgeConfig, ip: string) =>
  get<GeoIpResult>(c, `/v1/geoip?ip=${encodeURIComponent(ip)}`)

// 连接详情会反复打开同一远端，查询结果按实例缓存；「不支持」只记 1 分钟，重启 / 升级引擎后能自动恢复
const geoIpCache = new Map<string, GeoIpResult>()
const geoIpUnsupportedAt = new Map<string, number>()
const UNSUPPORTED_TTL_MS = 60_000

export function isGeoIpUnsupported(c: SurgeConfig): boolean {
  const at = geoIpUnsupportedAt.get(configCacheKey(c))
  return at !== undefined && Date.now() - at < UNSUPPORTED_TTL_MS
}

export function resetGeoIpSupport(c: SurgeConfig) {
  geoIpUnsupportedAt.delete(configCacheKey(c))
}

export async function lookupGeoIpCached(c: SurgeConfig, ip: string): Promise<GeoIpResult | null> {
  const scope = configCacheKey(c)
  if (isGeoIpUnsupported(c)) return null
  const key = `${scope}|${ip}`
  const hit = geoIpCache.get(key)
  if (hit) return hit
  try {
    const r = await lookupGeoIp(c, ip)
    if (geoIpCache.size >= 500) geoIpCache.clear()
    geoIpCache.set(key, r)
    return r
  } catch (e) {
    if (surgeApiErrorKind(e) === "unsupported") {
      geoIpUnsupportedAt.set(scope, Date.now())
      return null
    }
    throw e
  }
}

/** 商店版没有 /metrics 时，用 traffic / requests / dns 拼出仪表盘可用的 gauge */
async function fallbackOverviewSamples(
  c: SurgeConfig,
  traffic?: TrafficSnapshot | null
): Promise<MetricSample[]> {
  const samples: MetricSample[] = []
  const snap = traffic ?? (await getTraffic(c))
  if (snap) {
    const uptime = uptimeSecondsFromStartTime(snap.startTime)
    if (uptime !== null) {
      samples.push({ name: "surge_uptime_seconds", labels: {}, value: uptime })
    }
  }
  const [active, dns] = await Promise.all([
    getActiveRequests(c)
      .then((r) => r.requests?.length ?? 0)
      .catch((error) => {
        if (surgeApiErrorKind(error) === "auth") throw error
        return null as number | null
      }),
    getDns(c)
      .then((r) => r.dnsCache?.length ?? 0)
      .catch((error) => {
        if (surgeApiErrorKind(error) === "auth") throw error
        return null as number | null
      }),
  ])
  if (active !== null) samples.push({ name: "surge_active_requests", labels: {}, value: active })
  if (dns !== null) samples.push({ name: "surge_dns_cache_entries", labels: {}, value: dns })
  return samples
}

export async function fetchOverviewSamples(
  c: SurgeConfig,
  opts?: { skipMetrics?: boolean; traffic?: TrafficSnapshot | null }
): Promise<{ samples: MetricSample[]; fromMetrics: boolean }> {
  if (!opts?.skipMetrics) {
    const metrics = await fetchMetrics(c)
    if (metrics) return { samples: metrics, fromMetrics: true }
  }
  return { samples: await fallbackOverviewSamples(c, opts?.traffic), fromMetrics: false }
}

// ---------- 配置 / 引擎 ----------

export async function reloadProfile(c: SurgeConfig): Promise<void> {
  await post<void>(c, "/v1/profiles/reload")
  invalidateProfileCache()
}

export const stopEngine = (c: SurgeConfig) => post<void>(c, "/v1/stop")
