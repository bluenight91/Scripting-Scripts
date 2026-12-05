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
  getCaptureFilters,
  isUnsupportedApiError,
  updateCaptureFilter,
  type CaptureFilter,
  type CaptureFilterType,
  type CaptureScope,
} from "../lib/surgeApi"
import { captureKeywordError, keywordsToLines, linesToKeywords } from "../lib/apiModel"
import { needsSetup, useStoreSelector } from "../lib/store"
import { UnsupportedApiNotice } from "../components/ApiUnsupported"
import { EmptyState, LIST_STYLE, ListRow } from "../components/Kit"

const SCOPES: CaptureScope[] = ["in-memory", "on-disk"]

export function CaptureFiltersView() {
  const config = useStoreSelector((s) => s.config)
  const [scope, setScope] = useState<CaptureScope>("in-memory")
  const [active, setActive] = useState<CaptureScope | null>(null)
  const [drafts, setDrafts] = useState<Record<CaptureScope, CaptureFilter> | null>(null)
  const [keywordText, setKeywordText] = useState<Record<CaptureScope, string>>({ "in-memory": "", "on-disk": "" })
  const [disabledText, setDisabledText] = useState<Record<CaptureScope, string>>({ "in-memory": "", "on-disk": "" })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unsupported, setUnsupported] = useState<unknown>(null)
  const [message, setMessage] = useState<string | null>(null)

  function applyFilter(scope: CaptureScope, filter: CaptureFilter) {
    setDrafts((current) => current ? { ...current, [scope]: filter } : current)
    setKeywordText((current) => ({ ...current, [scope]: keywordsToLines(filter.keywords) }))
    setDisabledText((current) => ({ ...current, [scope]: keywordsToLines(filter.disabledKeywords) }))
  }

  async function load() {
    if (needsSetup()) {
      setDrafts(null)
      return
    }
    setError(null)
    setUnsupported(null)
    setMessage(null)
    try {
      const response = await getCaptureFilters(config)
      setActive(response.active)
      setDrafts({ ...response.filters })
      for (const item of SCOPES) {
        setKeywordText((current) => ({ ...current, [item]: keywordsToLines(response.filters[item].keywords) }))
        setDisabledText((current) => ({ ...current, [item]: keywordsToLines(response.filters[item].disabledKeywords) }))
      }
    } catch (e) {
      if (isUnsupportedApiError(e)) setUnsupported(e)
      else setError(String(e))
    }
  }

  useEffect(() => {
    void load()
  }, [config])

  function patchDraft(patch: Partial<CaptureFilter>) {
    setDrafts((current) => current ? { ...current, [scope]: { ...current[scope], ...patch } } : current)
    setMessage(null)
  }

  async function save() {
    const filter = drafts?.[scope]
    if (!filter || saving) return
    const keywords = linesToKeywords(keywordText[scope])
    const disabledKeywords = linesToKeywords(disabledText[scope])
    const keywordError = captureKeywordError(keywords, disabledKeywords)
    if (keywordError) {
      setError(keywordError)
      return
    }
    setSaving(true)
    setError(null)
    setMessage(null)
    try {
      const response = await updateCaptureFilter(config, scope, {
        httpOnly: filter.httpOnly,
        hideCrashReporterRequests: filter.hideCrashReporterRequests,
        hideAppleRequests: filter.hideAppleRequests,
        hideUDP: filter.hideUDP,
        type: filter.type,
        keywords,
        disabledKeywords,
      })
      applyFilter(scope, response.filter)
      if (response.active) setActive(scope)
      setMessage("捕获筛选已保存")
    } catch (e) {
      setError(String(e))
    } finally {
      setSaving(false)
    }
  }

  const filter = drafts?.[scope]

  return (
    <List {...LIST_STYLE} navigationTitle="捕获筛选" refreshable={async () => { await load() }}>
      <Section footer={<Text font={13}>in-memory 控制最近请求；on-disk 控制已保存捕获会话。每行一个匹配项，条目本身可包含逗号。</Text>}>
        <Picker title="筛选范围" pickerStyle="segmented" value={scope} onChanged={(value: string) => setScope(value as CaptureScope)}>
          <Text tag="in-memory">内存</Text>
          <Text tag="on-disk">磁盘</Text>
        </Picker>
        <Text font={12} foregroundStyle="secondaryLabel">当前生效：{active === null ? "未知" : active === "on-disk" ? "磁盘捕获" : "内存请求"}</Text>
      </Section>

      {unsupported ? (
        <Section>
          <UnsupportedApiNotice
            feature="捕获筛选"
            endpoint="GET /v1/capture/filters"
            error={unsupported}
            minVersion="Surge iOS 6.0 / Mac 6.11"
            onRetry={() => { void load() }}
          />
        </Section>
      ) : !filter ? (
        <Section>
          <EmptyState icon="hourglass" title={needsSetup() ? "连接实例后可用" : error ? "捕获筛选不可用" : "加载中…"} />
        </Section>
      ) : (
        <>
          <Section header={<Text>请求类型</Text>}>
            <Toggle value={filter.httpOnly} onChanged={(value: boolean) => patchDraft({ httpOnly: value })}>
              <ListRow icon="network" tone="blue" title="仅 HTTP / HTTPS" />
            </Toggle>
            <Toggle value={filter.hideCrashReporterRequests} onChanged={(value: boolean) => patchDraft({ hideCrashReporterRequests: value })}>
              <ListRow icon="exclamationmark.bubble" tone="red" title="隐藏崩溃报告与分析" />
            </Toggle>
            <Toggle value={filter.hideAppleRequests} onChanged={(value: boolean) => patchDraft({ hideAppleRequests: value })}>
              <ListRow icon="apple.logo" tone="gray" title="隐藏 Apple 与 iCloud" />
            </Toggle>
            <Toggle value={filter.hideUDP} onChanged={(value: boolean) => patchDraft({ hideUDP: value })}>
              <ListRow icon="dot.square" tone="orange" title="隐藏 UDP 会话" />
            </Toggle>
          </Section>

          <Section header={<Text>匹配方式</Text>}>
            <Picker title="类型" value={filter.type} onChanged={(value: string) => patchDraft({ type: value as CaptureFilterType })}>
              <Text tag="off">关闭筛选</Text>
              <Text tag="with-keywords">仅包含任一匹配项</Text>
              <Text tag="without-keywords">排除所有匹配项</Text>
              <Text tag="pattern">通配模式</Text>
            </Picker>
            <TextField
              title="匹配项"
              value={keywordText[scope]}
              onChanged={(value: string) => setKeywordText((current) => ({ ...current, [scope]: value }))}
              prompt="每行一个；通配模式支持 *、? 和前缀 -"
              axis="vertical"
            />
            <TextField
              title="停用项"
              value={disabledText[scope]}
              onChanged={(value: string) => setDisabledText((current) => ({ ...current, [scope]: value }))}
              prompt="必须是匹配项的子集"
              axis="vertical"
            />
            <Button title={saving ? "保存中…" : "保存当前范围"} disabled={saving} action={() => { void save() }} />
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
