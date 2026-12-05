// 分流 / 活动 Tab 顶部分段芯片，与下方列表 / 滚动容器共用同一外层壳，切换分段时不跳动
import { Script, VStack } from "scripting"
import {
  setActivitySegment,
  setRoutingSegment,
  useStoreSelector,
  type ActivitySegment,
  type RoutingSegment,
} from "../lib/store"
import { UI } from "../lib/ui"
import { ChipBar, PAGE_BG, type ChipItem } from "./Kit"

export const SEGMENT_LIST_STYLE = {
  listStyle: "insetGroup" as const,
  scrollContentBackground: "hidden" as const,
}

export function SegmentedTabShell({
  title,
  chips,
  children,
}: {
  title: string
  chips: any
  children: any
}) {
  return (
    <VStack
      spacing={0}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      background={PAGE_BG}
      navigationTitle={Script.env === "home_screen" ? undefined : title}
    >
      <VStack
        alignment="leading"
        padding={{ horizontal: UI.pagePadding, top: 8, bottom: 6 }}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        fixedSize={{ horizontal: false, vertical: true }}
      >
        {chips}
      </VStack>
      {children}
    </VStack>
  )
}

const ROUTING_ITEMS: ChipItem<RoutingSegment>[] = [
  { id: "groups", title: "策略组", icon: "square.stack.3d.up" },
  { id: "rules", title: "规则", icon: "list.bullet.indent" },
]

const ACTIVITY_ITEMS: ChipItem<ActivitySegment>[] = [
  { id: "traffic", title: "流量", icon: "chart.bar.xaxis" },
  { id: "connections", title: "连接", icon: "link" },
  { id: "dns", title: "DNS", icon: "server.rack" },
  { id: "events", title: "事件", icon: "bell" },
]

export function RoutingChips() {
  const segment = useStoreSelector((s) => s.routingSegment)
  return <ChipBar items={ROUTING_ITEMS} value={segment} onChange={setRoutingSegment} />
}

export function ActivityChips() {
  const segment = useStoreSelector((s) => s.activitySegment)
  return <ChipBar items={ACTIVITY_ITEMS} value={segment} onChange={setActivitySegment} />
}
