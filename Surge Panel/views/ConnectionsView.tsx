// 活动 → 连接：活动连接 / 最近请求 / 捕获记录共用连接工作台
import {
  Button,
  List,
  NavigationLink,
  Picker,
  Script,
  Section,
  Text,
  useState,
  VStack,
} from "scripting"
import { getActiveRequests, getRecentRequests, type SurgeRequest } from "../lib/surgeApi"
import { isRejectPolicy } from "../lib/metrics"
import { useStoreSelector } from "../lib/store"
import { useTabAutoRefresh } from "../lib/liveCache"
import { connectErrorText } from "../lib/ui"
import { BARE_ROW, EmptyState, LIST_STYLE, SearchField } from "../components/Kit"
import { ActivityChips } from "../components/SegmentChips"
import { ConnectionsModePicker, RequestDetailView, RequestRow } from "../components/RequestRecord"
import { CaptureSessionsView } from "./CaptureSessionsView"

export function listTitle(title: string): string | undefined {
  return Script.env === "home_screen" ? undefined : title
}

export function ConnectionsView() {
  const mode = useStoreSelector((s) => s.connectionsMode)
  if (mode === "capture") return <CaptureSessionsView />
  return mode === "active" ? <RequestListView key="active" active /> : <RequestListView key="recent" active={false} />
}

function filterRequests(list: SurgeRequest[], query: string): SurgeRequest[] {
  const q = query.trim().toLowerCase()
  if (!q) return list
  return list.filter((r) => {
    const hay = `${r.URL} ${r.remoteHost ?? ""} ${r.policyName} ${r.rule ?? ""} ${r.method ?? ""}`.toLowerCase()
    return hay.includes(q)
  })
}

type StatusFilter = "all" | "failed" | "rejected"

function filterByStatus(list: SurgeRequest[], status: StatusFilter): SurgeRequest[] {
  if (status === "failed") return list.filter((r) => r.failed)
  if (status === "rejected") return list.filter((r) => r.rejected || isRejectPolicy(r.policyName))
  return list
}

function sortRequests(list: SurgeRequest[], sort: string, active?: boolean): SurgeRequest[] {
  const out = list.slice()
  if (sort === "url") {
    out.sort((a, b) => (a.remoteHost ?? a.URL).localeCompare(b.remoteHost ?? b.URL))
  } else if (sort === "size") {
    out.sort((a, b) => ((b.inBytes ?? 0) + (b.outBytes ?? 0)) - ((a.inBytes ?? 0) + (a.outBytes ?? 0)))
  } else {
    const t = (r: SurgeRequest) => (active ? r.startDate : (r.completedDate ?? r.startDate)) ?? 0
    out.sort((a, b) => t(b) - t(a))
  }
  return out
}

function RequestListView({ active }: { active: boolean }) {
  const config = useStoreSelector((s) => s.config)
  const [requests, setRequests] = useState<SurgeRequest[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState("time")
  const [status, setStatus] = useState<StatusFilter>("all")

  async function load() {
    try {
      const r = active ? await getActiveRequests(config) : await getRecentRequests(config)
      setRequests(r.requests.slice().reverse())
      setError(null)
    } catch (e) {
      setError(String(e))
    }
  }

  useTabAutoRefresh("activity", load)

  const shown = requests
    ? sortRequests(filterRequests(filterByStatus(requests, active ? "all" : status), query), sort, active)
    : null
  const emptyText = active
    ? query
      ? "无匹配连接"
      : "当前没有活动连接"
    : query || status !== "all"
      ? "无匹配请求"
      : "暂无最近请求"

  return (
    <List
      navigationTitle={listTitle("活动")}
      refreshable={async () => { await load() }}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      {...LIST_STYLE}
    >
      <Section>
        <VStack {...BARE_ROW}>
          <ActivityChips />
        </VStack>
      </Section>
      <Section>
        <ConnectionsModePicker />
        <SearchField value={query} onChanged={setQuery} prompt="URL / 主机 / 策略" />
        <Picker title="排序" value={sort} onChanged={setSort}>
          <Text tag="time">时间</Text>
          <Text tag="url">主机</Text>
          <Text tag="size">流量</Text>
        </Picker>
        {active ? null : (
          <Picker title="筛选" value={status} onChanged={(v: string) => setStatus(v as StatusFilter)}>
            <Text tag="all">全部</Text>
            <Text tag="failed">仅失败</Text>
            <Text tag="rejected">仅拒绝</Text>
          </Picker>
        )}
      </Section>
      {error ? (
        <Section>
          <Text font={14} foregroundStyle="systemRed">{connectErrorText(error, "加载失败")}</Text>
        </Section>
      ) : null}
      {shown === null ? (
        <Section>
          <EmptyState icon="hourglass" title="加载中…" />
        </Section>
      ) : shown.length === 0 ? (
        <Section>
          <EmptyState icon={active ? "link" : "clock.arrow.circlepath"} title={emptyText} />
        </Section>
      ) : (
        <Section
          header={<Text>{`${shown.length} 条${active ? "连接" : "请求"}`}</Text>}
          footer={active ? <Text font={12}>点按查看详情，详情页可终止连接；下拉可刷新</Text> : undefined}
        >
          {shown.map((r) => (
            <NavigationLink key={r.id} destination={<RequestDetailView r={r} active={active} onKilled={load} />}>
              <RequestRow r={r} active={active} />
            </NavigationLink>
          ))}
        </Section>
      )}
    </List>
  )
}
