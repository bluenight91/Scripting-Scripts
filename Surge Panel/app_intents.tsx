// 桌面小组件交互意图：切换出站模式、快捷开关、立即刷新
import { AppIntentManager, AppIntentProtocol } from "scripting"
import { findInstance, instanceIsReady, instanceToConfig, loadInstanceState } from "./lib/instances"
import { flushDns, setFeature, setOutboundMode, type FeatureKey, type OutboundMode } from "./lib/surgeApi"
import { patchWidgetCache, safeReloadWidgets, WIDGET_INTENT_TIMEOUT_SEC } from "./lib/widgetData"

export const SetOutboundModeIntent = AppIntentManager.register<
  { instanceId: string; mode: OutboundMode },
  void
>({
  name: "SurgePanelSetOutboundMode",
  protocol: AppIntentProtocol.AppIntent,
  perform: async ({ instanceId, mode }) => {
    try {
      const { instances } = loadInstanceState()
      const inst = findInstance(instances, instanceId)
      if (!inst || !instanceIsReady(inst)) return
      await setOutboundMode(instanceToConfig(inst), mode, WIDGET_INTENT_TIMEOUT_SEC)
      patchWidgetCache(instanceId, { outboundMode: mode })
    } catch {
      // 写入失败时保留原有缓存，交由后续刷新反映真实状态
    } finally {
      safeReloadWidgets()
    }
  },
})

export const ToggleFeatureIntent = AppIntentManager.register<
  { instanceId: string; feature: FeatureKey; enabled: boolean },
  void
>({
  name: "SurgePanelToggleFeature",
  protocol: AppIntentProtocol.AppIntent,
  perform: async ({ instanceId, feature, enabled }) => {
    try {
      const { instances } = loadInstanceState()
      const inst = findInstance(instances, instanceId)
      if (!inst || !instanceIsReady(inst)) return
      await setFeature(instanceToConfig(inst), feature, enabled, WIDGET_INTENT_TIMEOUT_SEC)
      patchWidgetCache(instanceId, { feature: [feature, enabled] })
    } catch {
      // 写入失败时保留原有缓存
    } finally {
      safeReloadWidgets()
    }
  },
})

export const RefreshWidgetIntent = AppIntentManager.register<{ instanceId?: string }, void>({
  name: "SurgePanelRefreshWidget",
  protocol: AppIntentProtocol.AppIntent,
  perform: async () => {
    safeReloadWidgets()
  },
})

export const FlushDnsIntent = AppIntentManager.register<{ instanceId: string }, void>({
  name: "SurgePanelFlushDns",
  protocol: AppIntentProtocol.AppIntent,
  perform: async ({ instanceId }) => {
    try {
      const { instances } = loadInstanceState()
      const inst = findInstance(instances, instanceId)
      if (!inst || !instanceIsReady(inst)) return
      await flushDns(instanceToConfig(inst), WIDGET_INTENT_TIMEOUT_SEC)
    } catch {
      // 清缓存失败时仍刷新视图以反映最新状态
    } finally {
      safeReloadWidgets()
    }
  },
})
