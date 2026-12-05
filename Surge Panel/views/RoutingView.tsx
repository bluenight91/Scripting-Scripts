// 分流 Tab：策略组 / 规则
import { useStoreSelector } from "../lib/store"
import { RoutingChips, SegmentedTabShell } from "../components/SegmentChips"
import { PoliciesView } from "./PoliciesView"
import { RulesView } from "./RulesView"

export function RoutingView() {
  const segment = useStoreSelector((s) => s.routingSegment)
  return (
    <SegmentedTabShell title="分流" chips={<RoutingChips />}>
      {segment === "rules" ? <RulesView /> : <PoliciesView />}
    </SegmentedTabShell>
  )
}
