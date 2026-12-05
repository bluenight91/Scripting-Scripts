import {
  Button,
  List,
  Picker,
  Section,
  Text,
  TextField,
  Toggle,
  useEffect,
  useState,
} from "scripting"
import {
  getDiagnosticSettings,
  isUnsupportedApiError,
  updateDiagnosticSettings,
  type DiagnosticSettings,
} from "../lib/surgeApi"
import { parseLogFileSizeLimit } from "../lib/apiModel"
import { needsSetup, useStoreSelector } from "../lib/store"
import { UnsupportedApiNotice } from "../components/ApiUnsupported"
import { EmptyState, LIST_STYLE, ListRow } from "../components/Kit"

export function DiagnosticSettingsView({
  initial,
  onChanged,
}: {
  initial: DiagnosticSettings | null
  onChanged: (settings: DiagnosticSettings) => void
}) {
  const config = useStoreSelector((s) => s.config)
  const [generation] = useState({ current: 0 })
  const [settings, setSettings] = useState<DiagnosticSettings | null>(initial)
  const [sizeText, setSizeText] = useState(initial ? String(initial["log-file-size-limit"]) : "0")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unsupported, setUnsupported] = useState<unknown>(null)
  const [message, setMessage] = useState<string | null>(null)

  function apply(next: DiagnosticSettings) {
    setSettings(next)
    setSizeText(String(next["log-file-size-limit"]))
    onChanged(next)
  }

  async function load(preserveError = false) {
    const id = ++generation.current
    if (needsSetup()) {
      setSettings(null)
      setError(null)
      setUnsupported(null)
      setMessage(null)
      return
    }
    if (!preserveError) {
      setError(null)
      setUnsupported(null)
      setMessage(null)
    }
    try {
      const next = await getDiagnosticSettings(config)
      if (id !== generation.current) return
      apply(next)
    } catch (e) {
      if (id !== generation.current) return
      if (isUnsupportedApiError(e)) setUnsupported(e)
      else if (!preserveError) setError(String(e))
    }
  }

  useEffect(() => {
    setSettings(initial)
    if (initial) setSizeText(String(initial["log-file-size-limit"]))
  }, [config, initial])

  useEffect(() => {
    void load()
    return () => { generation.current++ }
  }, [config])

  async function applyPatch(patch: Partial<DiagnosticSettings>, success: string) {
    if (saving) return
    const id = ++generation.current
    setSaving(true)
    setError(null)
    setMessage(null)
    try {
      const next = await updateDiagnosticSettings(config, patch)
      if (id !== generation.current) return
      apply(next)
      setMessage(success)
    } catch (e) {
      if (id !== generation.current) return
      setError(String(e))
      await load(true)
    } finally {
      if (id === generation.current) setSaving(false)
    }
  }

  async function saveSizeLimit() {
    const limit = parseLogFileSizeLimit(sizeText)
    if (limit === null) {
      setMessage(null)
      setError("日志文件大小上限必须是非负整数 MB，0 表示使用默认值")
      return
    }
    await applyPatch({ "log-file-size-limit": limit }, "日志文件大小上限已保存")
  }

  return (
    <List
      {...LIST_STYLE}
      navigationTitle="诊断设置"
      refreshable={async () => { await load() }}
    >
      {unsupported ? (
        <Section>
          <UnsupportedApiNotice
            feature="诊断设置"
            endpoint="GET /v1/diagnostic-settings"
            error={unsupported}
            minVersion="Surge iOS 6.1 / Mac 6.13"
            onRetry={() => { void load() }}
          />
        </Section>
      ) : settings === null ? (
        <Section>
          <EmptyState icon="hourglass" title={needsSetup() ? "连接实例后可用" : error ? "诊断设置不可用" : "加载中…"} />
        </Section>
      ) : (
        <>
          <Section footer={<Text font={13}>设置保存在设备上，重启后保留，不写入配置档。verbose 仅用于排查，完成后请恢复 notify。</Text>}>
            <Picker
              title="日志级别"
              value={settings["log-level"]}
              onChanged={(level: string) => { void applyPatch({ "log-level": level }, `日志级别已切换为 ${level}`) }}
            >
              <Text tag="verbose">verbose（最详细）</Text>
              <Text tag="info">info</Text>
              <Text tag="notify">notify</Text>
              <Text tag="warning">warning</Text>
              <Text tag="error">error（最少）</Text>
            </Picker>
          </Section>

          <Section header={<Text>日志文件</Text>} footer={<Text font={13}>单位 MB，0 表示 Surge 默认大小。仅非负整数会提交。</Text>}>
            <TextField title="大小上限（MB）" value={sizeText} onChanged={setSizeText} prompt="0" />
            <Button title={saving ? "保存中…" : "保存大小上限"} disabled={saving} action={() => { void saveSizeLimit() }} />
          </Section>

          <Section header={<Text>调试</Text>}>
            <Toggle
              value={settings["debug-cpu-usage"]}
              onChanged={(enabled: boolean) => { void applyPatch({ "debug-cpu-usage": enabled }, "CPU 调试设置已保存") }}
            >
              <ListRow icon="cpu" tone="orange" title="CPU 高占用诊断" />
            </Toggle>
            <Toggle
              value={settings["ponte-debug-notification"]}
              onChanged={(enabled: boolean) => { void applyPatch({ "ponte-debug-notification": enabled }, "Ponte 调试通知已保存") }}
            >
              <ListRow icon="bell.badge" tone="purple" title="Ponte 调试通知" />
            </Toggle>
          </Section>
        </>
      )}
      {error ? (
        <Section>
          <Text font={13} foregroundStyle="systemRed">{error}</Text>
        </Section>
      ) : null}
      {message ? (
        <Section>
          <Text font={13} foregroundStyle="systemGreen">{message}</Text>
        </Section>
      ) : null}
    </List>
  )
}
