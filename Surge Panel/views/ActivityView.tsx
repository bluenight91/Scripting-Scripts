// 活动 Tab：流量 / 连接 / DNS / 事件
import { useStoreSelector } from "../lib/store"
import { ActivityChips, SegmentedTabShell } from "../components/SegmentChips"
import { TrafficView } from "./TrafficView"
import { ConnectionsView } from "./ConnectionsView"
import { DnsView } from "./DnsView"
import { EventsView } from "./EventsView"

export function ActivityView() {
  const segment = useStoreSelector((s) => s.activitySegment)
  const content =
    segment === "connections" ? <ConnectionsView />
    : segment === "dns" ? <DnsView />
    : segment === "events" ? <EventsView />
    : <TrafficView />
  return (
    <SegmentedTabShell title="活动" chips={<ActivityChips />}>
      {content}
    </SegmentedTabShell>
  )
}
