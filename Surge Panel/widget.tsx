// 桌面 / 锁屏小组件：克制单主色 Apple Bento 卡片体系
// Small 纯信息展示；Medium / Large / ExtraLarge 聚焦高频出站模式切换、清 DNS、流量与策略组分布
import {
  AccessoryWidgetBackground,
  Button,
  HStack,
  Image,
  Link,
  RoundedRectangle,
  Script,
  Spacer,
  Text,
  VStack,
  Widget,
  ZStack,
  type Color,
  type DynamicShapeStyle,
} from "scripting"
import { FlushDnsIntent, RefreshWidgetIntent, SetOutboundModeIntent } from "./app_intents"
import { surgeApiErrorMessage, type OutboundMode } from "./lib/surgeApi"
import { DOWN_TONE, roundedShape, TONES, UP_TONE } from "./lib/ui"
import {
  extraLargePortraitBudget,
  formatCompactBytes,
  formatCompactCount,
  formatCompactUptime,
  formatShortClock,
  outboundModeFullLabel,
  outboundModeIcon,
  outboundModeLabel,
  type WidgetConnectorTraffic,
  type WidgetGroupSelection,
  type WidgetSnapshot,
} from "./lib/widgetCore"
import { fetchWidgetSnapshot, loadWidgetCache, resolveWidgetTarget } from "./lib/widgetData"

const REFRESH_MS = 15 * 60_000
const WIDGET_BG: DynamicShapeStyle = { light: "#F2F3F7", dark: "#161618" }
const CARD_OPAQUE: DynamicShapeStyle = { light: "#FFFFFF", dark: "#242426" }
const CARD_GLASS: Color = "rgba(142,142,147,0.16)"
const TRACK_SURFACE: DynamicShapeStyle = {
  light: "rgba(118,118,128,0.11)",
  dark: "rgba(118,118,128,0.22)",
}
const TRACK_BAR: Color = "rgba(142,142,147,0.20)"
const ACCENT = TONES.blue

const MODES: OutboundMode[] = ["rule", "proxy", "direct"]

type WidgetModel = {
  instanceId: string
  instanceName: string
  configured: boolean
  notFoundQuery: string | null
  snap: WidgetSnapshot | null
  error: string | null
}

function isTranslucent(): boolean {
  return Widget.isTransparentMode || Widget.isBlurMode
}

function widgetBgProp(): DynamicShapeStyle | undefined {
  return isTranslucent() ? undefined : WIDGET_BG
}

function cardSurface(): DynamicShapeStyle | Color {
  return isTranslucent() ? CARD_GLASS : CARD_OPAQUE
}

function panelUrl(params?: Record<string, string>): string {
  const clean: Record<string, string> = {}
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v) clean[k] = v
    }
  }
  return Script.createRunSingleURLScheme(
    "Surge Panel",
    Object.keys(clean).length > 0 ? clean : undefined
  )
}

function displayWidth(): number {
  const w = Widget.displaySize?.width
  if (typeof w === "number" && w > 0) return w
  const f = Widget.family as string
  if (f === "systemSmall") return 155
  if (f === "systemExtraLarge") return 680
  return 329
}

function tinyBytes(bytes: number | undefined | null): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—"
  return formatCompactBytes(bytes).replace(" ", "").replace(/([KMGT])B$/, "$1")
}

function SplitTrafficBar({
  inBytes,
  outBytes,
  width,
  height = 5,
}: {
  inBytes: number
  outBytes: number
  width: number
  height?: number
}) {
  const total = inBytes + outBytes
  const safeWidth = Math.max(40, width)
  const downWidth = total > 0 ? Math.max(height, safeWidth * (inBytes / total)) : 0
  return (
    <ZStack alignment="leading" frame={{ width: safeWidth, height }}>
      <RoundedRectangle
        cornerRadius={height / 2}
        style="continuous"
        fill={total > 0 ? TONES[UP_TONE].fg : TRACK_BAR}
      />
      {downWidth > 0 ? (
        <RoundedRectangle
          cornerRadius={height / 2}
          style="continuous"
          fill={TONES[DOWN_TONE].fg}
          frame={{ width: Math.min(safeWidth, downWidth), height }}
          widgetAccentable
        />
      ) : null}
    </ZStack>
  )
}

function ClockTag({ snap, stale }: { snap: WidgetSnapshot; stale: boolean }) {
  const clock = formatShortClock(snap.fetchedAt)
  return (
    <Text
      font={10}
      fontWeight={stale ? "semibold" : "regular"}
      fontDesign="rounded"
      monospacedDigit
      foregroundStyle={stale ? TONES.orange.fg : "tertiaryLabel"}
      lineLimit={1}
      minScaleFactor={0.75}
    >
      {stale ? `缓存 ${clock}` : clock}
    </Text>
  )
}

function WidgetHeader({
  m,
  stale,
  detail,
  clockSnap,
  showFlushDns,
  showRefresh = true,
}: {
  m: WidgetModel
  stale: boolean
  detail?: string | null
  clockSnap?: WidgetSnapshot
  showFlushDns?: boolean
  showRefresh?: boolean
}) {
  const statusColor = stale ? TONES.orange.fg : TONES.green.fg
  return (
    <HStack spacing={6}>
      <Image
        systemName="circle.fill"
        font={7}
        foregroundStyle={statusColor}
        widgetAccentable
      />
      <Text
        font={13}
        fontWeight="bold"
        foregroundStyle="label"
        lineLimit={1}
        minScaleFactor={0.7}
      >
        {m.instanceName}
      </Text>
      {detail ? (
        <Text
          font={10}
          fontDesign="rounded"
          monospacedDigit
          foregroundStyle="secondaryLabel"
          lineLimit={1}
          minScaleFactor={0.7}
        >
          {detail}
        </Text>
      ) : null}
      <Spacer />
      {showFlushDns ? (
        <Button intent={FlushDnsIntent({ instanceId: m.instanceId })} buttonStyle="plain">
          <HStack
            spacing={3}
            padding={{ horizontal: 7, vertical: 3 }}
            background={{ style: TRACK_SURFACE, shape: "capsule" }}
            contentShape="capsule"
          >
            <Image systemName="wind" font={9} foregroundStyle="secondaryLabel" />
            <Text font={10} fontWeight="medium" foregroundStyle="secondaryLabel" lineLimit={1}>
              清 DNS
            </Text>
          </HStack>
        </Button>
      ) : null}
      {clockSnap ? <ClockTag snap={clockSnap} stale={stale} /> : null}
      {showRefresh ? (
        <Button intent={RefreshWidgetIntent({ instanceId: m.instanceId })} buttonStyle="plain">
          <Image
            systemName="arrow.clockwise"
            font={12}
            foregroundStyle="secondaryLabel"
            frame={{ width: 22, height: 22 }}
            contentShape="rect"
          />
        </Button>
      ) : null}
    </HStack>
  )
}

function ModeSegmentedControl({
  instanceId,
  current,
  fullLabel = true,
}: {
  instanceId: string
  current: OutboundMode | null
  fullLabel?: boolean
}) {
  return (
    <HStack
      spacing={3}
      padding={3}
      background={{ style: TRACK_SURFACE, shape: roundedShape(11) }}
    >
      {MODES.map((mode) => {
        const active = current === mode
        return (
          <Button
            key={mode}
            intent={SetOutboundModeIntent({ instanceId, mode })}
            buttonStyle="plain"
          >
            <HStack
              spacing={4}
              padding={{ vertical: 6, horizontal: 4 }}
              frame={{ maxWidth: "infinity" }}
              background={active ? { style: ACCENT.fg, shape: roundedShape(8) } : undefined}
              contentShape={roundedShape(8)}
              widgetAccentable={active}
            >
              <Image
                systemName={outboundModeIcon(mode)}
                font={10}
                foregroundStyle={active ? "white" : "secondaryLabel"}
              />
              <Text
                font={fullLabel ? 12 : 11}
                fontWeight={active ? "bold" : "medium"}
                foregroundStyle={active ? "white" : "label"}
                lineLimit={1}
                minScaleFactor={0.75}
              >
                {fullLabel ? outboundModeFullLabel(mode) : outboundModeLabel(mode)}
              </Text>
            </HStack>
          </Button>
        )
      })}
    </HStack>
  )
}

function PolicyGroupsCard({
  instanceId,
  groups,
  maxItems,
  expand,
  compact,
}: {
  instanceId: string
  groups: WidgetGroupSelection[]
  maxItems: number
  expand?: boolean
  compact?: boolean
}) {
  const list = groups.slice(0, maxItems)
  return (
    <Link url={panelUrl({ instanceId, tab: "routing", segment: "groups" })}>
      <VStack
        alignment="leading"
        spacing={compact ? 5 : 7}
        padding={compact ? 10 : 11}
        frame={{
          maxWidth: "infinity",
          ...(expand ? { maxHeight: "infinity" as const } : {}),
          alignment: "topLeading",
        }}
        background={{ style: cardSurface(), shape: roundedShape(14) }}
      >
        <HStack spacing={6}>
          <Text font={11} fontWeight="semibold" foregroundStyle="secondaryLabel">
            常用策略组
          </Text>
          {list.length > 0 ? (
            <Text
              font={10}
              fontWeight="semibold"
              fontDesign="rounded"
              monospacedDigit
              foregroundStyle="tertiaryLabel"
            >
              {String(list.length)}
            </Text>
          ) : null}
          <Spacer />
          <Image systemName="chevron.right" font={9} foregroundStyle="tertiaryLabel" />
        </HStack>
        {list.length > 0 ? (
          <VStack alignment="leading" spacing={compact ? 5 : expand ? 8 : 6}>
            {list.map((item) => (
              <HStack key={item.group} spacing={8}>
                <Text
                  font={12}
                  fontWeight="medium"
                  foregroundStyle="label"
                  lineLimit={1}
                  minScaleFactor={0.75}
                >
                  {item.group}
                </Text>
                <Spacer />
                <Text
                  font={11}
                  fontWeight="semibold"
                  foregroundStyle={ACCENT.fg}
                  padding={{ horizontal: 8, vertical: 2 }}
                  background={{ style: ACCENT.soft, shape: "capsule" }}
                  lineLimit={1}
                  minScaleFactor={0.7}
                  widgetAccentable
                >
                  {item.selected}
                </Text>
              </HStack>
            ))}
          </VStack>
        ) : (
          <Text font={11} foregroundStyle="tertiaryLabel" lineLimit={1}>
            点按查看全部策略组与节点延迟
          </Text>
        )}
        {expand ? <Spacer /> : null}
      </VStack>
    </Link>
  )
}

function TopConnectorsCard({
  instanceId,
  connectors,
  barWidth,
  maxItems = 4,
  compact,
  expand,
}: {
  instanceId: string
  connectors: WidgetConnectorTraffic[]
  barWidth: number
  maxItems?: number
  compact?: boolean
  expand?: boolean
}) {
  const list = connectors.slice(0, maxItems)
  const maxBytes = list.length > 0 ? list[0].bytes : 0
  const safeBarWidth = Math.max(80, barWidth)

  return (
    <Link url={panelUrl({ instanceId, tab: "activity", segment: "traffic" })}>
      <VStack
        alignment="leading"
        spacing={compact ? 5 : 7}
        padding={compact ? 10 : 11}
        frame={{
          maxWidth: "infinity",
          ...(expand ? { maxHeight: "infinity" as const } : {}),
          alignment: "topLeading",
        }}
        background={{ style: cardSurface(), shape: roundedShape(14) }}
      >
        <HStack spacing={6}>
          <Text font={11} fontWeight="semibold" foregroundStyle="secondaryLabel">
            流量排行 · 节点 / 出口
          </Text>
          <Spacer />
          <Image systemName="chevron.right" font={9} foregroundStyle="tertiaryLabel" />
        </HStack>
        {list.length > 0 ? (
          <VStack alignment="leading" spacing={compact ? 5 : 6}>
            {list.map((item, idx) => {
              const ratio = maxBytes > 0 ? Math.max(0.04, item.bytes / maxBytes) : 0
              const fillColor = idx === 0 ? ACCENT.fg : TONES[UP_TONE].fg
              return (
                <VStack key={item.name} alignment="leading" spacing={3}>
                  <HStack spacing={6}>
                    <Text
                      font={11}
                      fontWeight="medium"
                      foregroundStyle="label"
                      lineLimit={1}
                      minScaleFactor={0.7}
                    >
                      {item.name}
                    </Text>
                    <Spacer />
                    <Text
                      font={11}
                      fontWeight="semibold"
                      fontDesign="rounded"
                      monospacedDigit
                      foregroundStyle="secondaryLabel"
                      lineLimit={1}
                    >
                      {formatCompactBytes(item.bytes)}
                    </Text>
                  </HStack>
                  <ZStack alignment="leading" frame={{ width: safeBarWidth, height: 4 }}>
                    <RoundedRectangle cornerRadius={2} style="continuous" fill={TRACK_BAR} />
                    <RoundedRectangle
                      cornerRadius={2}
                      style="continuous"
                      fill={fillColor}
                      frame={{ width: Math.max(4, safeBarWidth * ratio), height: 4 }}
                      widgetAccentable={idx === 0}
                    />
                  </ZStack>
                </VStack>
              )
            })}
          </VStack>
        ) : (
          <Text font={11} foregroundStyle="tertiaryLabel" lineLimit={1}>
            暂无节点流量排行
          </Text>
        )}
        {expand ? <Spacer /> : null}
      </VStack>
    </Link>
  )
}

function TelemetrySummaryCard({
  instanceId,
  snap,
  barWidth,
  compact,
}: {
  instanceId: string
  snap: WidgetSnapshot
  barWidth: number
  compact?: boolean
}) {
  const thirdTitle = snap.memoryBytes !== null ? "内存" : "运行时长"
  const thirdValue =
    snap.memoryBytes !== null ? formatCompactBytes(snap.memoryBytes) : formatCompactUptime(snap.uptimeSec)

  return (
    <Link url={panelUrl({ instanceId, tab: "activity", segment: "traffic" })}>
      <VStack
        alignment="leading"
        spacing={compact ? 6 : 8}
        padding={compact ? 10 : 12}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        background={{ style: cardSurface(), shape: roundedShape(14) }}
      >
        <HStack alignment="firstTextBaseline" spacing={10}>
          <HStack spacing={4} alignment="firstTextBaseline">
            <Text font={10} foregroundStyle="secondaryLabel">下载 ↓</Text>
            <Text
              font={compact ? 16 : 17}
              fontWeight="bold"
              fontDesign="rounded"
              monospacedDigit
              foregroundStyle={TONES[DOWN_TONE].fg}
              lineLimit={1}
              minScaleFactor={0.7}
            >
              {formatCompactBytes(snap.traffic?.inBytes ?? null)}
            </Text>
          </HStack>
          <HStack spacing={4} alignment="firstTextBaseline">
            <Text font={10} foregroundStyle="secondaryLabel">上传 ↑</Text>
            <Text
              font={compact ? 16 : 17}
              fontWeight="bold"
              fontDesign="rounded"
              monospacedDigit
              foregroundStyle={TONES[UP_TONE].fg}
              lineLimit={1}
              minScaleFactor={0.7}
            >
              {formatCompactBytes(snap.traffic?.outBytes ?? null)}
            </Text>
          </HStack>
          <Spacer />
          <Text
            font={10}
            fontWeight="medium"
            fontDesign="rounded"
            monospacedDigit
            foregroundStyle="secondaryLabel"
            lineLimit={1}
          >
            {`总计 ${formatCompactBytes(snap.traffic?.totalBytes ?? null)}`}
          </Text>
        </HStack>

        <SplitTrafficBar
          inBytes={snap.traffic?.inBytes ?? 0}
          outBytes={snap.traffic?.outBytes ?? 0}
          width={barWidth}
          height={5}
        />

        <HStack spacing={10}>
          <HStack spacing={4}>
            <Image systemName="memorychip" font={9} foregroundStyle="secondaryLabel" />
            <Text font={10} foregroundStyle="secondaryLabel">{thirdTitle}</Text>
            <Text font={10} fontWeight="semibold" fontDesign="rounded" monospacedDigit foregroundStyle="label">
              {thirdValue}
            </Text>
          </HStack>
          <Spacer />
          <HStack spacing={4}>
            <Image systemName="link" font={9} foregroundStyle="secondaryLabel" />
            <Text font={10} foregroundStyle="secondaryLabel">连接</Text>
            <Text font={10} fontWeight="semibold" fontDesign="rounded" monospacedDigit foregroundStyle="label">
              {formatCompactCount(snap.activeRequests)}
            </Text>
          </HStack>
          <Spacer />
          <HStack spacing={4}>
            <Image systemName="server.rack" font={9} foregroundStyle="secondaryLabel" />
            <Text font={10} foregroundStyle="secondaryLabel">DNS</Text>
            <Text font={10} fontWeight="semibold" fontDesign="rounded" monospacedDigit foregroundStyle="label">
              {formatCompactCount(snap.dnsCacheEntries)}
            </Text>
          </HStack>
        </HStack>
      </VStack>
    </Link>
  )
}

function MessageView({
  icon,
  title,
  detail,
  instanceId,
  showRefresh,
}: {
  icon: string
  title: string
  detail?: string | null
  instanceId?: string
  showRefresh?: boolean
}) {
  return (
    <VStack
      spacing={6}
      padding={14}
      widgetBackground={widgetBgProp()}
      widgetURL={panelUrl(instanceId ? { instanceId } : undefined)}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
    >
      <Image systemName={icon} font={22} foregroundStyle={ACCENT.fg} widgetAccentable />
      <Text font={13} fontWeight="semibold" foregroundStyle="label" multilineTextAlignment="center" lineLimit={2}>
        {title}
      </Text>
      {detail ? (
        <Text font={10} foregroundStyle="secondaryLabel" multilineTextAlignment="center" lineLimit={3}>
          {detail}
        </Text>
      ) : null}
      {showRefresh && instanceId ? (
        <Button intent={RefreshWidgetIntent({ instanceId })} buttonStyle="plain">
          <HStack
            spacing={4}
            padding={{ horizontal: 10, vertical: 4 }}
            background={{ style: ACCENT.soft, shape: "capsule" }}
          >
            <Image systemName="arrow.clockwise" font={10} foregroundStyle={ACCENT.fg} />
            <Text font={11} fontWeight="semibold" foregroundStyle={ACCENT.fg}>重试</Text>
          </HStack>
        </Button>
      ) : null}
    </VStack>
  )
}

/** 小号（2×2）：纯粹信息展示，零开关/按钮，强调大数字与呼吸感 */
function SmallView({ m, snap }: { m: WidgetModel; snap: WidgetSnapshot }) {
  const stale = m.error !== null
  const barWidth = Math.max(96, displayWidth() - 26 - 20)
  const useMemory = snap.memoryBytes !== null
  const leftLabel = useMemory
    ? `内存 ${formatCompactBytes(snap.memoryBytes)}`
    : `运行 ${formatCompactUptime(snap.uptimeSec)}`
  const rightLabel =
    snap.activeRequests != null
      ? `连接 ${formatCompactCount(snap.activeRequests)}`
      : snap.version
        ? `v${snap.version}`
        : formatCompactUptime(snap.uptimeSec)

  return (
    <VStack
      alignment="leading"
      spacing={8}
      padding={13}
      widgetBackground={widgetBgProp()}
      widgetURL={panelUrl({ instanceId: m.instanceId })}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
    >
      <HStack spacing={5}>
        <Image
          systemName="circle.fill"
          font={6}
          foregroundStyle={stale ? TONES.orange.fg : TONES.green.fg}
          widgetAccentable
        />
        <Text font={12} fontWeight="bold" foregroundStyle="label" lineLimit={1} minScaleFactor={0.7}>
          {m.instanceName}
        </Text>
        <Spacer />
        <HStack
          spacing={3}
          padding={{ horizontal: 6, vertical: 2 }}
          background={{ style: ACCENT.soft, shape: "capsule" }}
          widgetAccentable
        >
          <Image systemName={outboundModeIcon(snap.outboundMode)} font={9} foregroundStyle={ACCENT.fg} />
          <Text font={10} fontWeight="semibold" foregroundStyle={ACCENT.fg} lineLimit={1}>
            {outboundModeLabel(snap.outboundMode)}
          </Text>
        </HStack>
      </HStack>

      <VStack
        alignment="leading"
        spacing={4}
        padding={10}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
        background={{ style: cardSurface(), shape: roundedShape(13) }}
      >
        <HStack spacing={4}>
          <Text font={10} fontWeight="medium" foregroundStyle="secondaryLabel" lineLimit={1}>
            会话流量
          </Text>
          <Spacer />
          <Text
            font={9}
            fontWeight={stale ? "semibold" : "regular"}
            fontDesign="rounded"
            monospacedDigit
            foregroundStyle={stale ? TONES.orange.fg : "tertiaryLabel"}
            lineLimit={1}
          >
            {stale ? "缓存" : formatShortClock(snap.fetchedAt)}
          </Text>
        </HStack>

        <Text
          font={22}
          fontWeight="bold"
          fontDesign="rounded"
          monospacedDigit
          foregroundStyle="label"
          lineLimit={1}
          minScaleFactor={0.65}
        >
          {formatCompactBytes(snap.traffic?.totalBytes ?? null)}
        </Text>

        <Spacer />

        <SplitTrafficBar
          inBytes={snap.traffic?.inBytes ?? 0}
          outBytes={snap.traffic?.outBytes ?? 0}
          width={barWidth}
          height={5}
        />

        <HStack spacing={4}>
          <Text
            font={10}
            fontWeight="semibold"
            fontDesign="rounded"
            monospacedDigit
            foregroundStyle={TONES[DOWN_TONE].fg}
            lineLimit={1}
            minScaleFactor={0.7}
          >
            {`↓${tinyBytes(snap.traffic?.inBytes)}`}
          </Text>
          <Spacer />
          <Text
            font={10}
            fontWeight="semibold"
            fontDesign="rounded"
            monospacedDigit
            foregroundStyle={TONES[UP_TONE].fg}
            lineLimit={1}
            minScaleFactor={0.7}
          >
            {`↑${tinyBytes(snap.traffic?.outBytes)}`}
          </Text>
        </HStack>
      </VStack>

      <HStack spacing={6}>
        <Text font={10} fontDesign="rounded" monospacedDigit foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.7}>
          {leftLabel}
        </Text>
        <Spacer />
        <Text font={10} fontDesign="rounded" monospacedDigit foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.7}>
          {rightLabel}
        </Text>
      </HStack>
    </VStack>
  )
}

/** 中号（4×2）：高频出站模式切换 + 流量卡与当前分流节点双栏 Bento */
function MediumView({ m, snap }: { m: WidgetModel; snap: WidgetSnapshot }) {
  const barWidth = Math.max(96, (displayWidth() - 24 - 8) / 2 - 20)
  const headerInfo = [
    snap.memoryBytes !== null ? formatCompactBytes(snap.memoryBytes) : null,
    snap.uptimeSec !== null ? formatCompactUptime(snap.uptimeSec) : null,
  ].filter(Boolean).join(" · ")
  const groups = snap.groups.slice(0, 2)

  return (
    <VStack
      alignment="leading"
      spacing={8}
      padding={12}
      widgetBackground={widgetBgProp()}
      widgetURL={panelUrl({ instanceId: m.instanceId })}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
    >
      <WidgetHeader m={m} stale={m.error !== null} detail={headerInfo || null} clockSnap={snap} />

      <ModeSegmentedControl instanceId={m.instanceId} current={snap.outboundMode} fullLabel />

      <HStack alignment="top" spacing={8} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <VStack
          alignment="leading"
          spacing={3}
          padding={10}
          frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
          background={{ style: cardSurface(), shape: roundedShape(12) }}
        >
          <HStack spacing={4}>
            <Text font={10} fontWeight="medium" foregroundStyle="secondaryLabel" lineLimit={1}>
              累计流量
            </Text>
            <Spacer />
            {snap.activeRequests != null ? (
              <Text
                font={9}
                fontWeight="semibold"
                fontDesign="rounded"
                monospacedDigit
                foregroundStyle="secondaryLabel"
                padding={{ horizontal: 6, vertical: 2 }}
                background={{ style: TRACK_SURFACE, shape: "capsule" }}
                lineLimit={1}
              >
                {`连接 ${formatCompactCount(snap.activeRequests)}`}
              </Text>
            ) : null}
          </HStack>

          <Text
            font={17}
            fontWeight="bold"
            fontDesign="rounded"
            monospacedDigit
            foregroundStyle="label"
            lineLimit={1}
            minScaleFactor={0.65}
          >
            {formatCompactBytes(snap.traffic?.totalBytes ?? null)}
          </Text>

          <Spacer />

          <HStack spacing={4}>
            <Text font={10} fontWeight="semibold" fontDesign="rounded" monospacedDigit foregroundStyle={TONES[DOWN_TONE].fg} lineLimit={1} minScaleFactor={0.7}>
              {`↓${tinyBytes(snap.traffic?.inBytes)}`}
            </Text>
            <Spacer />
            <Text font={10} fontWeight="semibold" fontDesign="rounded" monospacedDigit foregroundStyle={TONES[UP_TONE].fg} lineLimit={1} minScaleFactor={0.7}>
              {`↑${tinyBytes(snap.traffic?.outBytes)}`}
            </Text>
          </HStack>
          <SplitTrafficBar
            inBytes={snap.traffic?.inBytes ?? 0}
            outBytes={snap.traffic?.outBytes ?? 0}
            width={barWidth}
            height={5}
          />
        </VStack>

        <Link url={panelUrl({ instanceId: m.instanceId, tab: "routing", segment: "groups" })}>
          <VStack
            alignment="leading"
            spacing={5}
            padding={10}
            frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
            background={{ style: cardSurface(), shape: roundedShape(12) }}
          >
            <HStack spacing={4}>
              <Text font={10} fontWeight="medium" foregroundStyle="secondaryLabel" lineLimit={1}>
                当前分流
              </Text>
              <Spacer />
              <Image systemName="chevron.right" font={8} foregroundStyle="tertiaryLabel" />
            </HStack>

            {groups.length > 0 ? (
              <VStack alignment="leading" spacing={5}>
                {groups.map((item) => (
                  <VStack key={item.group} alignment="leading" spacing={1}>
                    <Text font={9} foregroundStyle="tertiaryLabel" lineLimit={1}>
                      {item.group}
                    </Text>
                    <Text
                      font={12}
                      fontWeight="semibold"
                      foregroundStyle={ACCENT.fg}
                      lineLimit={1}
                      minScaleFactor={0.7}
                      widgetAccentable
                    >
                      {item.selected}
                    </Text>
                  </VStack>
                ))}
              </VStack>
            ) : (
              <VStack alignment="leading" spacing={5}>
                <VStack alignment="leading" spacing={1}>
                  <Text font={9} foregroundStyle="tertiaryLabel" lineLimit={1}>DNS 缓存</Text>
                  <Text font={13} fontWeight="semibold" fontDesign="rounded" monospacedDigit foregroundStyle="label" lineLimit={1}>
                    {formatCompactCount(snap.dnsCacheEntries)}
                  </Text>
                </VStack>
                <VStack alignment="leading" spacing={1}>
                  <Text font={9} foregroundStyle="tertiaryLabel" lineLimit={1}>运行时长</Text>
                  <Text font={13} fontWeight="semibold" fontDesign="rounded" monospacedDigit foregroundStyle="label" lineLimit={1}>
                    {formatCompactUptime(snap.uptimeSec)}
                  </Text>
                </VStack>
              </VStack>
            )}
            <Spacer />
          </VStack>
        </Link>
      </HStack>
    </VStack>
  )
}

/** 大号（4×4）：出站模式 + 清 DNS + 流量遥测卡 + 最多 6 组常用策略组 */
function LargeView({ m, snap }: { m: WidgetModel; snap: WidgetSnapshot }) {
  const barWidth = Math.max(200, displayWidth() - 28 - 24)
  const headerInfo = [
    snap.version ? `v${snap.version}` : null,
    snap.uptimeSec !== null ? formatCompactUptime(snap.uptimeSec) : null,
  ].filter(Boolean).join(" · ")

  return (
    <VStack
      alignment="leading"
      spacing={9}
      padding={14}
      widgetBackground={widgetBgProp()}
      widgetURL={panelUrl({ instanceId: m.instanceId })}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
    >
      <WidgetHeader m={m} stale={m.error !== null} detail={headerInfo || null} clockSnap={snap} showFlushDns />

      <ModeSegmentedControl instanceId={m.instanceId} current={snap.outboundMode} fullLabel />

      <TelemetrySummaryCard instanceId={m.instanceId} snap={snap} barWidth={barWidth} />

      <PolicyGroupsCard instanceId={m.instanceId} groups={snap.groups} maxItems={6} expand />
    </VStack>
  )
}

/** 超大号竖屏（systemExtraLargePortrait）：动态高度预算，彻底告别裁剪 */
function ExtraLargePortraitView({ m, snap }: { m: WidgetModel; snap: WidgetSnapshot }) {
  const budget = extraLargePortraitBudget(Widget.displaySize?.height)
  const fullBarWidth = Math.max(180, displayWidth() - 24 - 20)
  const headerInfo = [
    snap.version ? `Surge v${snap.version}` : null,
    snap.uptimeSec !== null ? formatCompactUptime(snap.uptimeSec) : null,
  ].filter(Boolean).join(" · ")

  return (
    <VStack
      alignment="leading"
      spacing={8}
      padding={12}
      widgetBackground={widgetBgProp()}
      widgetURL={panelUrl({ instanceId: m.instanceId })}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
    >
      <WidgetHeader m={m} stale={m.error !== null} detail={headerInfo || null} clockSnap={snap} showFlushDns />

      <ModeSegmentedControl instanceId={m.instanceId} current={snap.outboundMode} fullLabel />

      <TelemetrySummaryCard instanceId={m.instanceId} snap={snap} barWidth={fullBarWidth} compact />

      <PolicyGroupsCard instanceId={m.instanceId} groups={snap.groups} maxItems={budget.groups} compact />

      <TopConnectorsCard
        instanceId={m.instanceId}
        connectors={snap.topConnectors ?? []}
        barWidth={fullBarWidth}
        maxItems={budget.connectors}
        compact
        expand
      />
    </VStack>
  )
}

/** iPad 超大号横屏（systemExtraLarge） */
function ExtraLargeLandscapeView({ m, snap }: { m: WidgetModel; snap: WidgetSnapshot }) {
  const colBarWidth = Math.max(180, (displayWidth() - 28 - 10) / 2 - 22)
  const headerInfo = [
    snap.version ? `Surge v${snap.version}` : null,
    snap.uptimeSec !== null ? formatCompactUptime(snap.uptimeSec) : null,
  ].filter(Boolean).join(" · ")

  return (
    <VStack
      alignment="leading"
      spacing={9}
      padding={14}
      widgetBackground={widgetBgProp()}
      widgetURL={panelUrl({ instanceId: m.instanceId })}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
    >
      <WidgetHeader m={m} stale={m.error !== null} detail={headerInfo || null} clockSnap={snap} showFlushDns />

      <HStack alignment="top" spacing={10} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <VStack spacing={8} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          <ModeSegmentedControl instanceId={m.instanceId} current={snap.outboundMode} fullLabel />
          <TelemetrySummaryCard instanceId={m.instanceId} snap={snap} barWidth={colBarWidth} compact />
          <TopConnectorsCard
            instanceId={m.instanceId}
            connectors={snap.topConnectors ?? []}
            barWidth={colBarWidth}
            maxItems={4}
            compact
            expand
          />
        </VStack>

        <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          <PolicyGroupsCard instanceId={m.instanceId} groups={snap.groups} maxItems={8} expand />
        </VStack>
      </HStack>
    </VStack>
  )
}

function CircularView({ m, snap }: { m: WidgetModel; snap: WidgetSnapshot }) {
  return (
    <ZStack widgetURL={panelUrl({ instanceId: m.instanceId })}>
      <AccessoryWidgetBackground />
      <VStack spacing={1}>
        <Image systemName={outboundModeIcon(snap.outboundMode)} font={14} widgetAccentable />
        <Text font={11} fontWeight="bold" fontDesign="rounded" lineLimit={1} minScaleFactor={0.7}>
          {outboundModeLabel(snap.outboundMode)}
        </Text>
      </VStack>
    </ZStack>
  )
}

function RectangularView({ m, snap }: { m: WidgetModel; snap: WidgetSnapshot }) {
  const secondLine = [
    snap.traffic ? `↓${tinyBytes(snap.traffic.inBytes)}` : null,
    snap.memoryBytes !== null ? formatCompactBytes(snap.memoryBytes) : formatCompactUptime(snap.uptimeSec),
  ].filter(Boolean).join(" · ")

  const thirdParts: string[] = []
  if (snap.activeRequests != null) thirdParts.push(`连接 ${formatCompactCount(snap.activeRequests)}`)
  if (snap.dnsCacheEntries != null) thirdParts.push(`DNS ${formatCompactCount(snap.dnsCacheEntries)}`)

  return (
    <VStack alignment="leading" spacing={2} widgetURL={panelUrl({ instanceId: m.instanceId })}>
      <HStack spacing={4}>
        <Image systemName={outboundModeIcon(snap.outboundMode)} font={11} widgetAccentable />
        <Text font={12} fontWeight="semibold" lineLimit={1} minScaleFactor={0.7}>
          {`${m.instanceName} · ${outboundModeLabel(snap.outboundMode)}`}
        </Text>
      </HStack>
      <Text font={12} fontDesign="rounded" monospacedDigit lineLimit={1} minScaleFactor={0.7}>
        {secondLine || "Surge 运行中"}
      </Text>
      <Text font={10} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.7}>
        {thirdParts.length > 0 ? thirdParts.join(" · ") : (snap.uptimeSec !== null ? `已运行 ${formatCompactUptime(snap.uptimeSec)}` : "Surge")}
      </Text>
    </VStack>
  )
}

function InlineView({ m, snap }: { m: WidgetModel; snap: WidgetSnapshot }) {
  const metricText =
    snap.memoryBytes !== null
      ? formatCompactBytes(snap.memoryBytes)
      : formatCompactBytes(snap.traffic?.totalBytes ?? null)
  return (
    <Text widgetURL={panelUrl({ instanceId: m.instanceId })}>
      {`Surge ${outboundModeLabel(snap.outboundMode)} · ${metricText}`}
    </Text>
  )
}

function WidgetView({ m }: { m: WidgetModel }) {
  const family = Widget.family as string
  const accessory =
    family === "accessoryCircular" ||
    family === "accessoryRectangular" ||
    family === "accessoryInline"

  if (m.notFoundQuery) {
    return accessory ? (
      <Text font={12}>找不到实例</Text>
    ) : (
      <MessageView
        icon="magnifyingglass.circle.fill"
        title={`找不到实例「${m.notFoundQuery}」`}
        detail="请长按小组件编辑 Parameter，核对实例名称"
      />
    )
  }

  if (!m.configured) {
    return accessory ? (
      <Text font={12}>Surge 未配置</Text>
    ) : (
      <MessageView
        icon="key.fill"
        title="未配置 Surge 实例"
        detail="打开 Surge 面板脚本，在「设置 → 实例」添加地址与 API Key"
      />
    )
  }

  if (!m.snap) {
    return accessory ? (
      <Text font={12}>连接失败</Text>
    ) : (
      <MessageView
        icon="wifi.exclamationmark"
        title={`${m.instanceName} 连接失败`}
        detail={m.error}
        instanceId={m.instanceId}
        showRefresh
      />
    )
  }

  if (family === "accessoryCircular") return <CircularView m={m} snap={m.snap} />
  if (family === "accessoryRectangular") return <RectangularView m={m} snap={m.snap} />
  if (family === "accessoryInline") return <InlineView m={m} snap={m.snap} />
  if (family === "systemMedium") return <MediumView m={m} snap={m.snap} />
  if (family === "systemExtraLargePortrait") return <ExtraLargePortraitView m={m} snap={m.snap} />
  if (family === "systemExtraLarge") return <ExtraLargeLandscapeView m={m} snap={m.snap} />
  if (family === "systemLarge") return <LargeView m={m} snap={m.snap} />
  return <SmallView m={m} snap={m.snap} />
}

async function run() {
  const target = resolveWidgetTarget(Widget.parameter)
  const family = Widget.family as string
  const maxGroups =
    family === "systemExtraLarge"
      ? 8
      : family === "systemExtraLargePortrait"
        ? extraLargePortraitBudget(Widget.displaySize?.height).groups
        : family === "systemLarge"
          ? 6
          : family === "systemMedium"
            ? 2
            : 0

  const model: WidgetModel = {
    instanceId: target.instance?.id ?? "",
    instanceName: target.instance?.name ?? "Surge",
    configured: target.configured,
    notFoundQuery: target.notFoundQuery,
    snap: null,
    error: null,
  }

  if (target.configured && target.instance && target.config && !target.notFoundQuery) {
    try {
      model.snap = await fetchWidgetSnapshot(target.instance, target.config, {
        includeGroups: maxGroups > 0,
        pinnedGroups: target.pinnedGroups,
        maxGroups,
      })
    } catch (e) {
      model.error = surgeApiErrorMessage(e)
      model.snap = loadWidgetCache(target.instance.id)
    }
  }

  Widget.present(<WidgetView m={model} />, {
    policy: "after",
    date: new Date(Date.now() + REFRESH_MS),
  })
}

run()
