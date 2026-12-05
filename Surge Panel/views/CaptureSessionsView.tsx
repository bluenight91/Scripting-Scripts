import {
  Button,
  HStack,
  List,
  NavigationLink,
  Script,
  Section,
  Text,
  useEffect,
  useState,
  VStack,
} from "scripting"
import {
  getCaptureSessionRequests,
  getCaptureSessions,
  isUnsupportedApiError,
  type CaptureSession,
  type CaptureSessionRequestsResponse,
} from "../lib/surgeApi"
import { formatBytes, formatRequestDateTime } from "../lib/metrics"
import { nextCaptureOffset } from "../lib/apiModel"
import { useStoreSelector } from "../lib/store"
import { useTabAutoRefresh } from "../lib/liveCache"
import { connectErrorText } from "../lib/ui"
import { UnsupportedApiNotice } from "../components/ApiUnsupported"
import { ConnectionsModePicker, RequestDetailView, RequestRow } from "../components/RequestRecord"
import { ActivityChips } from "../components/SegmentChips"
import { BARE_ROW, EmptyState, InfoRow, LIST_STYLE, SearchField, Tag } from "../components/Kit"

export function CaptureSessionsView() {
  const config = useStoreSelector((s) => s.config)
  const [generation] = useState({ current: 0 })
  const [sessions, setSessions] = useState<CaptureSession[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [unsupported, setUnsupported] = useState<unknown>(null)
  const [sizing, setSizing] = useState(false)

  async function load(includeSize = false) {
    const id = ++generation.current
    if (includeSize) setSizing(true)
    setError(null)
    try {
      const result = await getCaptureSessions(config, includeSize)
      if (id !== generation.current) return
      setSessions((current) => result.map((next) => {
        const previousSize = current?.find((item) => item.name === next.name)?.size
        return next.size === undefined && previousSize !== undefined ? { ...next, size: previousSize } : next
      }))
      setUnsupported(null)
    } catch (e) {
      if (id !== generation.current) return
      if (isUnsupportedApiError(e)) setUnsupported(e)
      else setError(String(e))
    } finally {
      if (id === generation.current && includeSize) setSizing(false)
    }
  }

  useTabAutoRefresh("activity", () => load())

  useEffect(() => {
    setSessions(null)
    setUnsupported(null)
    return () => { generation.current++ }
  }, [config])

  return (
    <List
      navigationTitle={Script.env === "home_screen" ? undefined : "捕获记录"}
      refreshable={async () => { await load() }}
      {...LIST_STYLE}
    >
      <Section>
        <VStack {...BARE_ROW}>
          <ActivityChips />
        </VStack>
      </Section>
      <Section footer={<Text font={12}>已保存会话包含请求与正文。磁盘大小只在主动读取时统计；捕获限额请在 Surge App 或 CLI 中设置。</Text>}>
        <ConnectionsModePicker />
        {sessions && sessions.some((session) => session.size === undefined) ? (
          <Button title={sizing ? "正在统计磁盘大小…" : "读取磁盘大小"} disabled={sizing} action={() => { void load(true) }} />
        ) : null}
      </Section>
      {unsupported ? (
        <Section>
          <UnsupportedApiNotice
            feature="已保存捕获会话"
            endpoint="GET /v1/capture/sessions"
            error={unsupported}
            minVersion="Surge iOS 6.0 / Mac 6.11"
            onRetry={() => { void load() }}
          />
        </Section>
      ) : error ? (
        <Section>
          <Text font={14} foregroundStyle="systemRed">{connectErrorText(error, "加载失败")}</Text>
          <Button title="重试" action={() => { void load() }} />
        </Section>
      ) : sessions === null ? (
        <Section>
          <EmptyState icon="hourglass" title="加载中…" />
        </Section>
      ) : sessions.length === 0 ? (
        <Section>
          <EmptyState icon="doc.on.doc" title="暂无已保存捕获会话" />
        </Section>
      ) : (
        <Section header={<Text>{sessions.length} 个会话</Text>}>
          {sessions.map((session) => (
            <NavigationLink key={session.name} destination={<CaptureSessionRequestsView session={session} />}>
              <VStack alignment="leading" spacing={5}>
                <HStack spacing={6}>
                  <Text font={15} fontWeight="semibold" lineLimit={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>{session.name}</Text>
                  {session.active ? <Tag text="捕获中" tone="red" /> : null}
                </HStack>
                <Text font={12} foregroundStyle="secondaryLabel">
                  {`${session.requestCount} 条请求${session.size !== undefined ? ` · ${formatBytes(session.size)}` : ""}${session.startDate ? ` · ${formatRequestDateTime(session.startDate)}` : ""}`}
                </Text>
              </VStack>
            </NavigationLink>
          ))}
        </Section>
      )}
    </List>
  )
}

function CaptureSessionRequestsView({ session }: { session: CaptureSession }) {
  const config = useStoreSelector((s) => s.config)
  const [generation] = useState({ current: 0 })
  const [page, setPage] = useState<CaptureSessionRequestsResponse | null>(null)
  const [filterInput, setFilterInput] = useState("")
  const [appliedFilter, setAppliedFilter] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unsupported, setUnsupported] = useState<unknown>(null)

  async function load(offset: number, filter: string) {
    const id = ++generation.current
    setLoading(true)
    setError(null)
    try {
      const result = await getCaptureSessionRequests(config, {
        name: session.name,
        offset,
        limit: 100,
        filter: filter || undefined,
      })
      if (id !== generation.current) return
      setPage(result)
      setUnsupported(null)
    } catch (e) {
      if (id !== generation.current) return
      if (isUnsupportedApiError(e)) setUnsupported(e)
      else setError(String(e))
    } finally {
      if (id === generation.current) setLoading(false)
    }
  }

  useEffect(() => {
    setPage(null)
    setFilterInput("")
    setAppliedFilter("")
    void load(0, "")
    return () => { generation.current++ }
  }, [config, session.name])

  function applyFilter() {
    const next = filterInput.trim()
    setAppliedFilter(next)
    void load(0, next)
  }

  const count = page?.matched ?? page?.total ?? 0
  const nextOffset = page ? nextCaptureOffset(page) : null
  const previousOffset = page ? Math.max(0, page.offset - 100) : 0

  return (
    <List
      navigationTitle={session.name}
      navigationBarTitleDisplayMode="inline"
      refreshable={async () => { await load(page?.offset ?? 0, appliedFilter) }}
      {...LIST_STYLE}
    >
      <Section header={<Text>会话信息</Text>} footer={<Text font={12}>请求按保存顺序读取；筛选和分页由 Surge 执行，记录通过 key 而非 id 定位。</Text>}>
        <InfoRow label="请求数" value={String(session.requestCount)} />
        <InfoRow label="来源" value={session.source} />
        <InfoRow label="开始时间" value={session.startDate ? formatRequestDateTime(session.startDate) : undefined} />
        <InfoRow label="结束时间" value={session.endDate ? formatRequestDateTime(session.endDate) : undefined} />
        <InfoRow label="结束原因" value={session.endReason} />
        {session.size !== undefined ? <InfoRow label="磁盘大小" value={formatBytes(session.size)} /> : null}
        {session.limits ? (
          <InfoRow
            label="限额"
            value={`${session.limits.time || "不限"} 秒 / ${session.limits.requestCount || "不限"} 请求 / ${session.limits.size ? formatBytes(session.limits.size) : "不限"}`}
          />
        ) : null}
        {session.filter ? <InfoRow label="捕获筛选" value={`${session.filter.type}${session.filter.keywords.length ? `：${session.filter.keywords.join(", ")}` : ""}`} /> : null}
      </Section>

      <Section>
        <SearchField value={filterInput} onChanged={setFilterInput} prompt="URL / 主机 / 策略 / 方法 / 状态" />
        <HStack spacing={10}>
          <Button title={loading ? "读取中…" : "应用筛选"} disabled={loading} action={applyFilter} />
          {appliedFilter ? (
            <Button title="清除筛选" disabled={loading} action={() => {
              setFilterInput("")
              setAppliedFilter("")
              void load(0, "")
            }} />
          ) : null}
        </HStack>
      </Section>

      {unsupported ? (
        <Section>
          <UnsupportedApiNotice
            feature="捕获会话请求"
            endpoint={`GET /v1/capture/sessions/requests?name=${encodeURIComponent(session.name)}`}
            error={unsupported}
            minVersion="Surge iOS 6.0 / Mac 6.11"
            onRetry={() => { void load(0, appliedFilter) }}
          />
        </Section>
      ) : error ? (
        <Section>
          <Text font={14} foregroundStyle="systemRed">{error}</Text>
          <Button title="重试" action={() => { void load(page?.offset ?? 0, appliedFilter) }} />
        </Section>
      ) : page === null ? (
        <Section>
          <EmptyState icon="hourglass" title="加载中…" />
        </Section>
      ) : page.requests.length === 0 ? (
        <Section>
          <EmptyState icon="doc.text.magnifyingglass" title={appliedFilter ? "无匹配请求" : "会话中没有请求"} />
        </Section>
      ) : (
        <Section header={<Text>{`${page.offset + 1}–${page.offset + page.returned} / ${count} 条请求`}</Text>}>
          {page.requests.map((request) => (
            <NavigationLink
              key={request.key}
              destination={
                <RequestDetailView
                  r={request}
                  capture={{
                    sessionName: session.name,
                    key: request.key,
                    requestHeader: request.requestHeader,
                    responseHeader: request.responseHeader,
                  }}
                />
              }
            >
              <RequestRow r={request} />
            </NavigationLink>
          ))}
          <HStack spacing={10}>
            <Button title="上一页" disabled={loading || page.offset === 0} action={() => { void load(previousOffset, appliedFilter) }} />
            <Button title="下一页" disabled={loading || nextOffset === null} action={() => { if (nextOffset !== null) void load(nextOffset, appliedFilter) }} />
          </HStack>
        </Section>
      )}
    </List>
  )
}
