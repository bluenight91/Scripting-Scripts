import {
  Button,
  HStack,
  Image,
  List,
  Picker,
  Section,
  Spacer,
  Text,
  useEffect,
  useState,
  VStack,
} from "scripting"
import { getActiveRequests, killRequest, type SurgeRequest } from "../lib/surgeApi"
import {
  extractIpAddress,
  formatBytes,
  formatGeoSummary,
  formatRequestClock,
  formatRequestDateTime,
  formatSpeed,
  isRejectPolicy,
} from "../lib/metrics"
import { setConnectionsMode, useStoreSelector, type ConnectionsMode } from "../lib/store"
import { DOWN_TONE, TONES, UP_TONE } from "../lib/ui"
import { InfoRow, LIST_STYLE, Tag } from "./Kit"
import { useGeoIp } from "./GeoIp"
import { CaptureBodyView } from "./CaptureBodyView"

export function ConnectionsModePicker() {
  const mode = useStoreSelector((s) => s.connectionsMode)
  return (
    <Picker
      label={<Text>连接类型</Text>}
      pickerStyle="segmented"
      value={mode}
      onChanged={(value: string) => setConnectionsMode(value as ConnectionsMode)}
    >
      <Text tag="active">活动连接</Text>
      <Text tag="recent">最近请求</Text>
      <Text tag="capture">捕获记录</Text>
    </Picker>
  )
}

export function RequestRow({ r, active }: { r: SurgeRequest; active?: boolean }) {
  const clock = formatRequestClock(active ? r.startDate : (r.completedDate ?? r.startDate))
  const rejected = r.rejected || isRejectPolicy(r.policyName)
  return (
    <VStack alignment="leading" spacing={5}>
      <HStack spacing={6}>
        {r.failed ? (
          <Tag text="失败" tone="red" />
        ) : rejected ? (
          <Tag text="拒绝" tone="orange" />
        ) : r.method ? (
          <Tag text={r.method} tone="accent" mono />
        ) : null}
        <Text font={15} fontWeight="semibold" lineLimit={1} minScaleFactor={0.6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {r.remoteHost ?? r.URL}
        </Text>
        {clock ? (
          <Text font={11} fontDesign="rounded" monospacedDigit foregroundStyle="tertiaryLabel">{clock}</Text>
        ) : null}
      </HStack>
      <HStack spacing={8}>
        <Image systemName="arrow.triangle.branch" font={10} foregroundStyle="tertiaryLabel" />
        <Text font={12} foregroundStyle="secondaryLabel" lineLimit={1}>{r.policyName}</Text>
        <Spacer />
        {active ? (
          <HStack spacing={8}>
            <Text font={12} fontDesign="rounded" monospacedDigit foregroundStyle={TONES[DOWN_TONE].fg}>{`↓ ${formatSpeed(r.inCurrentSpeed ?? 0)}`}</Text>
            <Text font={12} fontDesign="rounded" monospacedDigit foregroundStyle={TONES[UP_TONE].fg}>{`↑ ${formatSpeed(r.outCurrentSpeed ?? 0)}`}</Text>
          </HStack>
        ) : (
          <Text font={12} fontDesign="rounded" monospacedDigit foregroundStyle="secondaryLabel">
            {formatBytes((r.inBytes ?? 0) + (r.outBytes ?? 0))}
          </Text>
        )}
      </HStack>
      {r.rule ? (
        <Text font={11} fontDesign="monospaced" foregroundStyle="tertiaryLabel" lineLimit={1}>{r.rule}</Text>
      ) : null}
    </VStack>
  )
}

const DETAIL_REFRESH_MS = 2000

export function RequestDetailView({
  r,
  active,
  onKilled,
  capture,
}: {
  r: SurgeRequest
  active?: boolean
  onKilled?: () => void
  capture?: {
    sessionName: string
    key: string
    requestHeader?: string
    responseHeader?: string
  }
}) {
  const config = useStoreSelector((s) => s.config)
  const [showKill, setShowKill] = useState(false)
  const [killMsg, setKillMsg] = useState<string | null>(null)
  const [live, setLive] = useState<SurgeRequest>(r)
  const [ended, setEnded] = useState(false)

  useEffect(() => {
    if (!active) return
    const id = setInterval(() => {
      getActiveRequests(config)
        .then((res) => {
          const found = res.requests.find((x) => x.id === r.id)
          if (found) {
            setLive(found)
          } else {
            setEnded(true)
            clearInterval(id)
          }
        })
        .catch(() => {})
    }, DETAIL_REFRESH_MS)
    return () => clearInterval(id)
  }, [config, r.id, active])

  const cur = active ? live : r
  const ongoing = Boolean(active) && !cur.completed && !ended
  const remoteIp = extractIpAddress(cur.remoteAddress) ?? extractIpAddress(cur.remoteHost)
  const geo = formatGeoSummary(useGeoIp(remoteIp).result)

  async function doKill() {
    try {
      await killRequest(config, r.id)
      setKillMsg("已终止该连接")
      onKilled?.()
    } catch (e) {
      setKillMsg(`终止失败：${String(e)}`)
    }
  }

  const statusText = cur.status ?? (cur.completed ? "已完成" : ended ? "已结束" : active ? "进行中" : undefined)

  return (
    <List
      navigationTitle="请求详情"
      navigationBarTitleDisplayMode="inline"
      {...LIST_STYLE}
      confirmationDialog={{
        isPresented: showKill,
        onChanged: setShowKill,
        title: "确认终止该连接？",
        actions: <Button title="终止" role="destructive" action={doKill} />,
      }}
    >
      <Section>
        <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
          <HStack spacing={6}>
            {cur.method ? <Tag text={cur.method} tone="accent" mono /> : null}
            {statusText ? <Tag text={statusText} tone={ongoing ? "green" : cur.failed ? "red" : "gray"} /> : null}
            <Spacer />
            <Text font={12} foregroundStyle="secondaryLabel" lineLimit={1}>{cur.policyName}</Text>
          </HStack>
          <Text font={17} fontWeight="semibold" lineLimit={2} minScaleFactor={0.7}>{cur.remoteHost ?? cur.URL}</Text>
          <Text font={12} fontDesign="monospaced" foregroundStyle="secondaryLabel">{cur.URL}</Text>
        </VStack>
      </Section>

      <Section header={<Text>概览</Text>}>
        <InfoRow label="策略" value={cur.policyName} />
        <InfoRow label="原始策略" value={cur.originalPolicyName !== cur.policyName ? cur.originalPolicyName : undefined} />
        <InfoRow label="匹配规则" value={cur.rule} mono />
        <InfoRow label="设备" value={cur.deviceName} />
        <InfoRow label="来源" value={cur.source} />
        <InfoRow label="远端" value={cur.remoteAddress ? `${cur.remoteAddress}${cur.remoteHost && cur.remoteHost !== cur.remoteAddress ? `（${cur.remoteHost}）` : ""}` : cur.remoteHost} />
        <InfoRow label="远端归属" value={geo} />
        <InfoRow label="本机" value={cur.localAddress} mono />
        <InfoRow label="接口" value={cur.interface} />
        <InfoRow label="开始时间" value={formatRequestDateTime(cur.startDate)} />
        {cur.completedDate ? <InfoRow label="完成时间" value={formatRequestDateTime(cur.completedDate)} /> : null}
      </Section>

      <Section header={<Text>流量</Text>}>
        <InfoRow label="下载总量" value={formatBytes(cur.inBytes ?? 0)} />
        <InfoRow label="上传总量" value={formatBytes(cur.outBytes ?? 0)} />
        {ongoing ? (
          <>
            <InfoRow label="实时下载" value={formatSpeed(cur.inCurrentSpeed ?? 0)} />
            <InfoRow label="实时上传" value={formatSpeed(cur.outCurrentSpeed ?? 0)} />
          </>
        ) : null}
        {cur.inMaxSpeed ? <InfoRow label="峰值下载" value={formatSpeed(cur.inMaxSpeed)} /> : null}
        {cur.outMaxSpeed ? <InfoRow label="峰值上传" value={formatSpeed(cur.outMaxSpeed)} /> : null}
      </Section>

      {cur.notes && cur.notes.length > 0 ? (
        <Section header={<Text>决策过程</Text>}>
          {cur.notes.map((n, i) => (
            <Text key={i} font={12} fontDesign="monospaced" lineLimit={3}>{n}</Text>
          ))}
        </Section>
      ) : null}

      {cur.timingRecords && cur.timingRecords.length > 0 ? (
        <Section header={<Text>耗时分解</Text>}>
          {cur.timingRecords.map((t, i) => (
            <HStack key={i}>
              <Text font={14}>{t.name}</Text>
              <Spacer />
              <Text font={14} fontDesign="rounded" monospacedDigit foregroundStyle="secondaryLabel">
                {t.durationInMillisecond < 1 ? "<1 ms" : `${Math.round(t.durationInMillisecond)} ms`}
              </Text>
            </HStack>
          ))}
        </Section>
      ) : null}

      {capture ? (
        <CaptureBodyView
          sessionName={capture.sessionName}
          requestKey={capture.key}
          requestHeader={capture.requestHeader}
          responseHeader={capture.responseHeader}
        />
      ) : null}

      {ongoing ? (
        <Section footer={killMsg ? <Text font={12}>{killMsg}</Text> : undefined}>
          <Button title="终止连接" role="destructive" systemImage="xmark.circle" action={() => setShowKill(true)} />
        </Section>
      ) : null}
    </List>
  )
}
