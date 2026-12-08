// 设置 Tab：实例卡片、引擎、功能、面板、关于、维护
import {
  Button,
  HStack,
  List,
  Menu,
  Navigation,
  NavigationLink,
  Picker,
  Script,
  Section,
  Spacer,
  Text,
  Toggle,
  useEffect,
  useState,
  VStack,
  Widget,
} from "scripting"
import {
  evaluateScript,
  formatProfileValue,
  getCurrentProfile,
  getDiagnosticSettings,
  getFeature,
  getModules,
  getOutboundGlobal,
  getOutboundMode,
  getProfileSections,
  getRules,
  isUnsupportedApiError,
  parseProfileSections,
  reloadProfile,
  setFeature,
  setLogLevel as setSurgeLogLevel,
  setModule,
  setOutboundGlobal,
  setOutboundMode,
  stopEngine,
  updateDiagnosticSettings,
  FEATURE_LABELS,
  type DiagnosticSettings,
  type FeatureKey,
  type ModulesResponse,
  type ProfileLine,
  type ProfileSection,
  type ProfileSectionDescriptor,
} from "../lib/surgeApi"
import { displayHostPort, displayPrimaryAddrs, parsePrimaryAddresses } from "../lib/metrics"
import { ChangelogView } from "../components/ReleaseNotesSheet"
import { clearHistory, needsSetup, savePrefs, useStoreSelector } from "../lib/store"
import { loadWidgetPrefs, safeReloadWidgets, saveWidgetPrefs } from "../lib/widgetData"
import { ScriptsView } from "./ScriptsView"
import { InstancesView } from "./InstancesView"
import { ExternalResourcesView } from "./ExternalResourcesView"
import { DiagnosticSettingsView } from "./DiagnosticSettingsView"
import { ModuleDetailView } from "./ModuleDetailView"
import { CaptureFiltersView } from "./CaptureFiltersView"
import { ProfileSectionEditor } from "./ProfileSectionEditor"
import { ConnectionPill } from "../components/ConnectionStatus"
import { IconBadge, InfoRow, LIST_STYLE, ListRow, Tag } from "../components/Kit"
import type { Tone } from "../lib/ui"

const ENGINE_FEATURE_LABELS: Record<FeatureKey, string> = {
  mitm: "MitM",
  capture: "捕获 HTTP 请求",
  rewrite: "重写",
  scripting: "脚本",
}

const FEATURE_ICONS: Record<FeatureKey, { icon: string; tone: Tone }> = {
  mitm: { icon: "lock.shield.fill", tone: "accent" },
  capture: { icon: "record.circle", tone: "red" },
  rewrite: { icon: "arrow.2.squarepath", tone: "orange" },
  scripting: { icon: "curlybraces", tone: "purple" },
}

/** 「历史长度」的时长说明按当前刷新间隔换算 */
function historyLenLabel(points: number, intervalSec: number): string {
  const min = Math.round((points * intervalSec) / 60)
  if (min >= 60) {
    const h = min / 60
    return Number.isInteger(h) ? `约 ${h} 小时` : `约 ${h.toFixed(1)} 小时`
  }
  return `约 ${min} 分钟`
}

export function SettingsView() {
  // 只订阅需要的切片：speedHistory 每秒变化，不该带着整个设置页重渲染
  const { config, prefs, instances, activeId } = useStoreSelector((s) => ({
    config: s.config,
    prefs: s.prefs,
    instances: s.instances,
    activeId: s.activeId,
  }))
  const dismiss = Navigation.useDismiss()

  // 引擎状态
  const [outbound, setOutbound] = useState<string | null>(null)
  const [globalPolicy, setGlobalPolicy] = useState<string | null>(null)
  const [policyChoices, setPolicyChoices] = useState<string[]>([])
  const [features, setFeatures] = useState<Record<FeatureKey, boolean> | null>(null)
  const [engineError, setEngineError] = useState<string | null>(null)

  // 确认弹窗
  const [confirm, setConfirm] = useState<null | "reload" | "stop" | "clearHistory" | "capture">(null)
  const [capturePending, setCapturePending] = useState<boolean | null>(null)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [logLevel, setLogLevel] = useState("notify")
  const [diagnostics, setDiagnostics] = useState<DiagnosticSettings | null>(null)
  const [diagnosticsUnsupported, setDiagnosticsUnsupported] = useState(false)
  const [localAddrs, setLocalAddrs] = useState<{ ipv4?: string; ipv6?: string }>({})
  const [widgetPrefs, setWidgetPrefs] = useState(() => loadWidgetPrefs())
  const [widgetMsg, setWidgetMsg] = useState<string | null>(null)

  function applyDiagnostics(next: DiagnosticSettings) {
    setDiagnostics(next)
    setLogLevel(next["log-level"])
  }

  async function loadDiagnostics() {
    if (needsSetup()) {
      setDiagnostics(null)
      setDiagnosticsUnsupported(false)
      return
    }
    try {
      applyDiagnostics(await getDiagnosticSettings(config))
      setDiagnosticsUnsupported(false)
    } catch (e) {
      setDiagnostics(null)
      if (isUnsupportedApiError(e)) setDiagnosticsUnsupported(true)
      else setEngineError(String(e))
    }
  }

  async function loadEngineState() {
    if (needsSetup()) {
      setOutbound(null)
      setGlobalPolicy(null)
      setPolicyChoices([])
      setFeatures(null)
      setEngineError(null)
      setDiagnostics(null)
      setDiagnosticsUnsupported(false)
      setLocalAddrs({})
      return
    }
    void loadDiagnostics()
    evaluateScript(config, "$done($network)", "generic", 3)
      .then((raw) => {
        setLocalAddrs(parsePrimaryAddresses(raw))
      })
      .catch(() => {
        setLocalAddrs({})
      })
    try {
      const [ob, f] = await Promise.all([
        getOutboundMode(config),
        Promise.all(
          (Object.keys(FEATURE_LABELS) as FeatureKey[]).map(async (k) => {
            const r = await getFeature(config, k)
            return [k, r.enabled] as const
          })
        ),
      ])
      setOutbound(ob.mode)
      setFeatures(Object.fromEntries(f) as Record<FeatureKey, boolean>)
      setEngineError(null)
      // 全局模式下的默认策略与可选策略列表
      if (ob.mode === "proxy") {
        getOutboundGlobal(config)
          .then((r) => setGlobalPolicy(r.policy))
          .catch(() => {})
        getRules(config)
          .then((r) => setPolicyChoices(r["available-policies"] ?? []))
          .catch(() => {})
      }
    } catch (e) {
      setEngineError(String(e))
    }
  }

  useEffect(() => {
    loadEngineState()
  }, [config])

  async function changeOutbound(mode: string) {
    setOutbound(mode)
    try {
      await setOutboundMode(config, mode)
      safeReloadWidgets()
      if (mode === "proxy") {
        getOutboundGlobal(config).then((r) => setGlobalPolicy(r.policy)).catch(() => {})
        getRules(config).then((r) => setPolicyChoices(r["available-policies"] ?? [])).catch(() => {})
      }
    } catch (e) {
      setEngineError(String(e))
    }
  }

  async function changeGlobalPolicy(policy: string) {
    setGlobalPolicy(policy)
    try {
      await setOutboundGlobal(config, policy)
    } catch (e) {
      setEngineError(String(e))
    }
  }

  async function changeLogLevel(level: string) {
    const previous = logLevel
    setLogLevel(level)
    try {
      if (diagnostics) {
        applyDiagnostics(await updateDiagnosticSettings(config, { "log-level": level }))
        setEngineError(null)
        setActionMsg(`日志级别已切换为 ${level}（设备级设置，重启保留）`)
      } else {
        await setSurgeLogLevel(config, level)
        setEngineError(null)
        setActionMsg(`日志级别已切换为 ${level}（兼容模式，立即生效）`)
      }
    } catch (e) {
      setLogLevel(previous)
      setEngineError(String(e))
      if (diagnostics) void loadDiagnostics()
    }
  }

  async function toggleFeature(k: FeatureKey, v: boolean) {
    if (k === "capture") {
      setCapturePending(v)
      setConfirm("capture")
      return
    }
    setFeatures((f) => (f ? { ...f, [k]: v } : f))
    try {
      await setFeature(config, k, v)
      safeReloadWidgets()
    } catch (e) {
      setEngineError(String(e))
      loadEngineState()
    }
  }

  async function runConfirmed() {
    const what = confirm
    setConfirm(null)
    try {
      if (what === "reload") {
        await reloadProfile(config)
        setActionMsg("配置已重新加载")
      } else if (what === "stop") {
        await stopEngine(config)
        setActionMsg("引擎已停止，请在 Surge 中重新启动")
      } else if (what === "clearHistory") {
        clearHistory()
        setActionMsg("采样历史已清空")
      } else if (what === "capture" && capturePending !== null) {
        const enabled = capturePending
        await setFeature(config, "capture", enabled)
        safeReloadWidgets()
        setFeatures((f) => (f ? { ...f, capture: enabled } : f))
        setActionMsg(enabled ? "HTTP 捕获已开启" : "HTTP 捕获已关闭")
      }
    } catch (e) {
      setActionMsg(`操作失败：${e}`)
    } finally {
      setCapturePending(null)
    }
  }

  const instanceAddrNote = displayPrimaryAddrs(localAddrs, prefs.hideAddresses)
  const setup = needsSetup()
  const activeName = instances.find((i) => i.id === activeId)?.name
  const defaultWidgetId = instances.some((i) => i.id === widgetPrefs.defaultInstanceId)
    ? widgetPrefs.defaultInstanceId
    : ""

  function changeWidgetDefaultInstance(id: string) {
    const next = { ...widgetPrefs, defaultInstanceId: id }
    setWidgetPrefs(next)
    saveWidgetPrefs(next)
    safeReloadWidgets()
  }

  return (
    <List
      {...LIST_STYLE}
      navigationTitle={Script.env === "home_screen" ? undefined : "设置"}
      confirmationDialog={{
        isPresented: confirm !== null,
        onChanged: (v: boolean) => {
          if (!v) {
            setConfirm(null)
            setCapturePending(null)
          }
        },
        title:
          confirm === "reload"
            ? "重新加载配置？"
            : confirm === "stop"
              ? "停止 Surge 引擎？"
              : confirm === "capture"
                ? capturePending ? "开启 HTTP 捕获？" : "关闭 HTTP 捕获？"
                : "清空采样历史？",
        message:
          confirm === "capture" ? (
            <Text>开启或关闭都会断开现有连接。捕获会拖慢请求；HTTPS 正文依赖 CA 与解密，证书固定的 App 可能无法联网。</Text>
          ) : confirm === "stop" ? (
            <Text>停止后需在 Surge 应用中手动重新启动引擎</Text>
          ) : undefined,
        actions: (
          <Button
            title={confirm === "capture" ? capturePending ? "开启捕获" : "关闭捕获" : confirm === "stop" ? "停止引擎" : "确认"}
            role="destructive"
            action={runConfirmed}
          />
        ),
      }}
    >
      <Section>
        <NavigationLink destination={<InstancesView />}>
          <HStack spacing={14} padding={{ vertical: 6 }}>
            <IconBadge icon="server.rack" tone="accent" size={48} filled />
            <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Text font={19} fontWeight="bold" fontDesign="rounded" lineLimit={1}>
                {setup ? "添加 Surge 实例" : activeName ?? "未命名实例"}
              </Text>
              <Text font={12} foregroundStyle="secondaryLabel" lineLimit={2}>
                {setup
                  ? "填写本机或网关的 HTTP API 地址与 Key"
                  : `${displayHostPort(config.host, config.port, prefs.hideAddresses)}${instanceAddrNote ? ` · ${instanceAddrNote}` : ""}`}
              </Text>
              <HStack spacing={6}>
                <ConnectionPill compact />
                {instances.length > 1 ? <Tag text={`${instances.length} 个实例`} tone="accent" /> : null}
              </HStack>
            </VStack>
          </HStack>
        </NavigationLink>
      </Section>

      <Section
        header={<Text>引擎</Text>}
        footer={engineError ? <Text font={13} foregroundStyle="systemRed">{engineError}</Text> : undefined}
      >
        {outbound === null ? (
          <ListRow
            icon="arrow.triangle.swap"
            tone="blue"
            title="出站模式"
            subtitle={setup ? "连接实例后可用" : engineError ? "出站模式不可用" : "加载中…"}
          />
        ) : (
          <VStack alignment="leading" spacing={10} padding={{ vertical: 4 }}>
            <ListRow icon="arrow.triangle.swap" tone="blue" title="出站模式" />
            <Picker title="出站模式" pickerStyle="segmented" value={outbound} onChanged={changeOutbound}>
              <Text tag="rule">规则</Text>
              <Text tag="proxy">全局代理</Text>
              <Text tag="direct">直连</Text>
            </Picker>
          </VStack>
        )}
        {outbound === "proxy" && globalPolicy !== null ? (
          <Picker title="全局策略" value={globalPolicy} onChanged={changeGlobalPolicy}>
            {policyChoices.map((p) => (
              <Text key={p} tag={p}>{p}</Text>
            ))}
          </Picker>
        ) : null}
        <Picker title="日志级别" value={logLevel} onChanged={changeLogLevel}>
          <Text tag="verbose">verbose（最详细）</Text>
          <Text tag="info">info</Text>
          <Text tag="notify">notify</Text>
          <Text tag="warning">warning</Text>
          <Text tag="error">error（最少）</Text>
        </Picker>
        {setup ? null : (
          <NavigationLink destination={<DiagnosticSettingsView initial={diagnostics} onChanged={applyDiagnostics} />}>
            <ListRow
              icon="stethoscope"
              tone="purple"
              title="诊断设置"
              subtitle={diagnosticsUnsupported ? "当前实例不支持，日志级别使用兼容模式" : diagnostics ? "设备级设置 · 重启保留" : "加载中…"}
            />
          </NavigationLink>
        )}
      </Section>

      <Section header={<Text>功能</Text>} footer={<Text font={13}>开关立即写入当前实例；捕获会先确认。模块、外部资源与新端点按实际响应启用，旧版保留回退。</Text>}>
        {features === null ? (
          <Text font={14} foregroundStyle="secondaryLabel">
            {setup ? "连接实例后可切换功能" : engineError ? "功能开关不可用" : "加载功能开关…"}
          </Text>
        ) : (
          (Object.keys(ENGINE_FEATURE_LABELS) as FeatureKey[]).map((k) => (
            <Toggle key={k} value={features[k]} onChanged={(v: boolean) => toggleFeature(k, v)}>
              <ListRow icon={FEATURE_ICONS[k].icon} tone={FEATURE_ICONS[k].tone} title={ENGINE_FEATURE_LABELS[k]} />
            </Toggle>
          ))
        )}
        {setup ? null : (
          <NavigationLink destination={<CaptureFiltersView />}>
            <ListRow icon="line.3.horizontal.decrease.circle" tone="red" title="捕获筛选" subtitle="内存请求与磁盘捕获会话" />
          </NavigationLink>
        )}
        {setup ? null : (
          <NavigationLink destination={<ModulesView />}>
            <ListRow icon="puzzlepiece.extension.fill" tone="teal" title="模块" />
          </NavigationLink>
        )}
        {setup ? null : (
          <NavigationLink destination={<ExternalResourcesView />}>
            <ListRow icon="arrow.down.doc.fill" tone="blue" title="外部资源" subtitle="规则集 / 脚本 / 策略组列表的下载状态与更新" />
          </NavigationLink>
        )}
        <NavigationLink destination={<ScriptsView />}>
          <ListRow icon="scroll.fill" tone="pink" title="脚本" subtitle="定时 / 通用脚本手动执行" />
        </NavigationLink>
        <NavigationLink destination={<ProfileView />}>
          <ListRow icon="doc.text.fill" tone="gray" title="当前配置" subtitle="按分段浏览，可搜索" />
        </NavigationLink>
      </Section>

      <Section
        header={<Text>面板</Text>}
        footer={<Text font={13}>1 秒为实时档，Surge 速率接口本身为 1 Hz，不提供无意义的亚秒重复请求。间隔同时用于内存趋势、引擎指标和当前可见列表；新版 Surge 直接提供近 60 秒速率历史，旧版由面板每秒采样。仪表盘点按地址也可隐藏本机 IP。</Text>}
      >
        <Toggle value={prefs.autoRefresh} onChanged={(v: boolean) => savePrefs({ ...prefs, autoRefresh: v })}>
          <ListRow icon="arrow.clockwise" tone="green" title="自动刷新" />
        </Toggle>
        <Picker
          title="刷新间隔"
          value={String(prefs.intervalSec)}
          onChanged={(v: string) => savePrefs({ ...prefs, intervalSec: Number(v) as 1 | 2 | 3 | 5 | 10 })}
        >
          <Text tag="1">1 秒（实时）</Text>
          <Text tag="2">2 秒</Text>
          <Text tag="3">3 秒</Text>
          <Text tag="5">5 秒</Text>
          <Text tag="10">10 秒</Text>
        </Picker>
        <Picker
          title="历史长度"
          value={String(prefs.maxPoints)}
          onChanged={(v: string) => savePrefs({ ...prefs, maxPoints: Number(v) as 180 | 360 | 720 })}
        >
          <Text tag="180">{`180 点（${historyLenLabel(180, prefs.intervalSec)}）`}</Text>
          <Text tag="360">{`360 点（${historyLenLabel(360, prefs.intervalSec)}）`}</Text>
          <Text tag="720">{`720 点（${historyLenLabel(720, prefs.intervalSec)}）`}</Text>
        </Picker>
        <Toggle value={prefs.hideAddresses} onChanged={(v: boolean) => savePrefs({ ...prefs, hideAddresses: v })}>
          <ListRow icon="eye.slash.fill" tone="gray" title="隐藏地址" />
        </Toggle>
      </Section>

      <Section
        header={<Text>小组件</Text>}
        footer={
          <Text font={13}>
            添加桌面或锁屏小组件时，长按编辑 Parameter 可填入实例名（或「实例名|策略组1,策略组2」）单独覆盖默认实例与中/大号组件展示的策略组。
          </Text>
        }
      >
        <Picker title="默认实例" value={defaultWidgetId} onChanged={changeWidgetDefaultInstance}>
          <Text tag="">跟随当前实例</Text>
          {instances.map((i) => (
            <Text key={i.id} tag={i.id}>{i.name}</Text>
          ))}
        </Picker>
        <Menu
          label={
            <ListRow
              icon="rectangle.3.group.fill"
              tone="blue"
              title="预览小组件"
              subtitle="小号 / 中号 / 大号 / 超大号"
            />
          }
        >
          <Button
            title="小号（2×2）"
            systemImage="square"
            action={() => { void Widget.preview({ family: "systemSmall" }) }}
          />
          <Button
            title="中号（4×2）"
            systemImage="rectangle"
            action={() => { void Widget.preview({ family: "systemMedium" }) }}
          />
          <Button
            title="大号（4×4）"
            systemImage="square.grid.2x2"
            action={() => { void Widget.preview({ family: "systemLarge" }) }}
          />
          <Button
            title="超大号（竖屏）"
            systemImage="rectangle.portrait"
            action={() => { void Widget.preview({ family: "systemExtraLargePortrait" }) }}
          />
        </Menu>
        <Button
          action={() => {
            safeReloadWidgets()
            setWidgetMsg("已请求系统刷新小组件")
          }}
        >
          <ListRow
            icon="arrow.clockwise"
            tone="green"
            title="立即刷新小组件"
            subtitle={widgetMsg ?? undefined}
            titleColor="label"
          />
        </Button>
      </Section>

      <Section header={<Text>关于</Text>}>
        <NavigationLink destination={<ChangelogView />}>
          <ListRow icon="sparkles" tone="yellow" title="更新说明" />
        </NavigationLink>
      </Section>

      <Section header={<Text>维护</Text>} footer={actionMsg ? <Text font={13}>{actionMsg}</Text> : undefined}>
        {setup ? null : (
          <Button action={() => setConfirm("reload")}>
            <ListRow icon="arrow.triangle.2.circlepath" tone="blue" title="重新加载配置" titleColor="label" />
          </Button>
        )}
        <Button action={() => setConfirm("clearHistory")}>
          <ListRow icon="trash.fill" tone="orange" title="清空采样历史" titleColor="label" />
        </Button>
        {setup ? null : (
          <Button action={() => setConfirm("stop")}>
            <ListRow icon="stop.fill" tone="red" title="停止引擎" titleColor="systemRed" />
          </Button>
        )}
      </Section>

      {Script.env === "home_screen" ? null : (
        <Section>
          <Button action={() => dismiss()}>
            <ListRow icon="xmark" tone="gray" title="退出脚本" titleColor="label" />
          </Button>
        </Section>
      )}
    </List>
  )
}

// ---------- 模块（子页，避免把设置引擎区拉得很长） ----------

function ModulesView() {
  const config = useStoreSelector((s) => s.config)
  const [modules, setModules] = useState<ModulesResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState("")

  async function load() {
    if (needsSetup()) {
      setModules(null)
      setError(null)
      return
    }
    try {
      setModules(await getModules(config))
      setError(null)
    } catch (e) {
      setError(String(e))
    }
  }

  useEffect(() => {
    void load()
  }, [config])

  async function toggleModule(name: string, v: boolean) {
    setModules((m) =>
      m
        ? {
            available: m.available,
            enabled: v ? [...m.enabled, name] : m.enabled.filter((x) => x !== name),
            modules: m.modules,
          }
        : m
    )
    try {
      await setModule(config, name, v)
    } catch (e) {
      setError(String(e))
      void load()
    }
  }

  const q = query.trim().toLowerCase()
  const available = modules?.available ?? []
  const enabled = modules?.enabled ?? []
  const metaFor = (name: string) => modules?.modules?.find((item) => item.name === name)
  const shown = q
    ? available.filter((name) => `${name} ${metaFor(name)?.description ?? ""}`.toLowerCase().includes(q))
    : available

  return (
    <List
      {...LIST_STYLE}
      navigationTitle="模块"
      refreshable={async () => { await load() }}
      searchable={{
        value: query,
        onChanged: setQuery,
        prompt: "模块名",
        placement: "navigationBarDrawer",
      }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle="systemRed">{error}</Text>
        </Section>
      ) : null}
      <Section
        header={<Text>{modules ? `已启用 ${enabled.length} / ${available.length}` : "模块"}</Text>}
        footer={<Text font={13}>下拉可刷新。开关立即写入当前 Surge 实例。</Text>}
      >
        {modules === null && !error ? (
          <Text foregroundStyle="secondaryLabel">加载中…</Text>
        ) : shown.length === 0 ? (
          <Text foregroundStyle="secondaryLabel">{q ? "无匹配模块" : "无可用模块"}</Text>
        ) : (
          shown.map((name) => {
            const meta = metaFor(name)
            const subtitle = [
              meta?.type ?? null,
              meta?.header?.version ? `v${meta.header.version}` : null,
              meta?.description ?? null,
              meta?.["load-error"] ? `加载错误：${meta["load-error"]}` : null,
            ].filter(Boolean).join(" · ")
            return (
              <VStack key={name} alignment="leading" spacing={4}>
                <Toggle value={enabled.includes(name)} onChanged={(v: boolean) => toggleModule(name, v)}>
                  <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
                    <VStack alignment="leading" spacing={2}>
                      <Text font={16} lineLimit={2}>{name}</Text>
                    </VStack>
                    <Spacer />
                    {meta ? <NavigationLink title="" accessibilityLabel="查看模块详情" destination={<ModuleDetailView name={name} />} /> : null}
                  </HStack>
                </Toggle>
                {subtitle ? <Text font={12} foregroundStyle="secondaryLabel" lineLimit={2}>{subtitle}</Text> : null}
              </VStack>
            )
          })
        )}
      </Section>
    </List>
  )
}

// ---------- 查看当前配置：分段索引 + 子页，避免一次渲染整份配置 ----------

function isCommentLine(text: string): boolean {
  return text.startsWith("#") || text.startsWith(";") || text.startsWith("//")
}

function profileLineMatches(line: ProfileLine, q: string): boolean {
  if (!q) return true
  if (line.kind === "kv") {
    return line.key.toLowerCase().includes(q) || line.value.toLowerCase().includes(q)
  }
  return line.text.toLowerCase().includes(q)
}

function profileSectionMatches(sec: ProfileSection, q: string): boolean {
  if (!q) return true
  if (sec.name.toLowerCase().includes(q)) return true
  return sec.lines.some((line) => profileLineMatches(line, q))
}

function ProfileLineRow({ line }: { line: ProfileLine }) {
  if (line.kind === "kv") {
    return (
      <VStack alignment="leading" spacing={4} padding={{ vertical: 4 }}>
        <Text font={13} fontWeight="medium" foregroundStyle="secondaryLabel">
          {line.key}
        </Text>
        <Text
          font={15}
          multilineTextAlignment="leading"
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          {formatProfileValue(line.value)}
        </Text>
      </VStack>
    )
  }
  return (
    <Text
      font={14}
      foregroundStyle={isCommentLine(line.text) ? "secondaryLabel" : "label"}
      multilineTextAlignment="leading"
      frame={{ maxWidth: "infinity", alignment: "leading" }}
    >
      {line.text}
    </Text>
  )
}

function ProfileSectionView({
  section,
  initialQuery = "",
  descriptor,
  onChanged,
}: {
  section: ProfileSection
  initialQuery?: string
  descriptor?: ProfileSectionDescriptor
  onChanged: () => void
}) {
  const [query, setQuery] = useState(initialQuery)
  const [confirmEdit, setConfirmEdit] = useState(false)
  const [authorized, setAuthorized] = useState(false)
  const q = query.trim().toLowerCase()
  const shown = q ? section.lines.filter((line) => profileLineMatches(line, q)) : section.lines
  const title = section.name || "未命名"

  if (authorized && descriptor) {
    return (
      <ProfileSectionEditor
        name={descriptor.name}
        reason={descriptor.reason}
        onSaved={() => {
          setAuthorized(false)
          onChanged()
        }}
        onCancel={() => setAuthorized(false)}
      />
    )
  }

  return (
    <List
      {...LIST_STYLE}
      navigationTitle={title}
      searchable={{
        value: query,
        onChanged: setQuery,
        prompt: "键 / 值",
        placement: "navigationBarDrawer",
      }}
      confirmationDialog={{
        isPresented: confirmEdit,
        onChanged: setConfirmEdit,
        title: "读取并编辑原始分段？",
        message: <Text>原始内容可能包含密码和令牌。保存会替换整个分段，并使用 revision 防止覆盖其他修改。</Text>,
        actions: <Button title="继续" action={() => {
          setConfirmEdit(false)
          setAuthorized(true)
        }} />,
      }}
    >
      {descriptor ? (
        <Section header={<Text>来源</Text>}>
          <InfoRow label="文件" value={descriptor.file} mono />
          <InfoRow label="可编辑" value={descriptor.editable ? "是" : "否"} />
          <InfoRow label="revision" value={descriptor.revision} mono />
          {descriptor.reason ? <InfoRow label="只读原因" value={descriptor.reason} /> : null}
        </Section>
      ) : null}
      {descriptor?.editable ? (
        <Section footer={<Text font={12}>只有继续后才会读取原始分段；当前页面仍保持脱敏浏览。</Text>}>
          <Button title="编辑原始分段" systemImage="square.and.pencil" action={() => setConfirmEdit(true)} />
        </Section>
      ) : null}
      <Section header={<Text>{q ? `${shown.length} / ${section.lines.length} 行` : `${section.lines.length} 行`}</Text>}>
        {shown.length === 0 ? (
          <Text foregroundStyle="secondaryLabel">无匹配行</Text>
        ) : (
          shown.map((line, li) => <ProfileLineRow key={li} line={line} />)
        )}
      </Section>
    </List>
  )
}

function ProfileView() {
  const config = useStoreSelector((s) => s.config)
  const [profile, setProfile] = useState<string | null>(null)
  const [descriptors, setDescriptors] = useState<ProfileSectionDescriptor[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sensitive, setSensitive] = useState(false)
  const [query, setQuery] = useState("")

  async function loadProfile() {
    try {
      const r = await getCurrentProfile(config, sensitive)
      setProfile(typeof r === "string" ? r : r.profile ?? "")
      setError(null)
    } catch (e) {
      setError(String(e))
    }
  }

  async function loadDescriptors() {
    try {
      setDescriptors(await getProfileSections(config))
    } catch (e) {
      if (isUnsupportedApiError(e)) setDescriptors([])
      else setError(String(e))
    }
  }

  function reload() {
    void loadProfile()
    void loadDescriptors()
  }

  useEffect(() => {
    setProfile(null)
    setDescriptors(null)
    reload()
  }, [config, sensitive])

  const sections = profile ? parseProfileSections(profile) : []
  const q = query.trim().toLowerCase()
  const shown = q ? sections.filter((sec) => profileSectionMatches(sec, q)) : sections
  const descriptorFor = (section: ProfileSection) => descriptors?.find((item) => item.name === section.name)

  return (
    <List
      {...LIST_STYLE}
      navigationTitle="当前配置"
      tabBarVisibility="visible"
      searchable={{
        value: query,
        onChanged: setQuery,
        prompt: "分段 / 键 / 值",
        placement: "navigationBarDrawer",
      }}
    >
      <Section footer={<Text font={13}>显示敏感字段会再次向 Surge 拉取配置（含密码）。原始分段编辑需在详情中再次确认，保存使用 revision 防止并发覆盖。</Text>}>
        <Toggle title="显示敏感字段" value={sensitive} onChanged={setSensitive} />
      </Section>
      {error ? (
        <Section>
          <Text foregroundStyle="systemRed">{error}</Text>
        </Section>
      ) : profile === null ? (
        <Section>
          <Text foregroundStyle="secondaryLabel">加载中…</Text>
        </Section>
      ) : sections.length === 0 ? (
        <Section>
          <Text foregroundStyle="secondaryLabel">配置为空</Text>
        </Section>
      ) : (
        <Section header={<Text>{q ? `${shown.length} / ${sections.length} 个分段` : `${sections.length} 个分段`}</Text>}>
          {shown.length === 0 ? (
            <Text foregroundStyle="secondaryLabel">无匹配分段</Text>
          ) : (
            shown.map((sec, si) => {
              const descriptor = descriptorFor(sec)
              return (
                <NavigationLink
                  key={`${sec.name}-${si}`}
                  destination={<ProfileSectionView section={sec} initialQuery={q} descriptor={descriptor} onChanged={reload} />}
                >
                  <HStack>
                    <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      <Text>{sec.name || "未命名"}</Text>
                      {descriptor?.file ? <Text font={11} foregroundStyle="tertiaryLabel" lineLimit={1}>{descriptor.file}</Text> : null}
                    </VStack>
                    <Spacer />
                    {descriptor && !descriptor.editable ? <Tag text="只读" tone="gray" /> : null}
                    <Text font={13} foregroundStyle="secondaryLabel">{`${descriptor?.lineCount ?? sec.lines.length} 行`}</Text>
                  </HStack>
                </NavigationLink>
              )
            })
          )}
        </Section>
      )}
    </List>
  )
}
