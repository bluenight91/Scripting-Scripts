import { Button, List, Section, Text, TextField, useEffect, useState } from "scripting"
import {
  getProfileSection,
  invalidateProfileCache,
  isUnsupportedApiError,
  replaceProfileSection,
  SurgeApiError,
  surgeApiErrorMessage,
  type ProfileSectionContent,
} from "../lib/surgeApi"
import { useStoreSelector } from "../lib/store"
import { UnsupportedApiNotice } from "../components/ApiUnsupported"
import { EmptyState, InfoRow, LIST_STYLE } from "../components/Kit"

export function ProfileSectionEditor({
  name,
  reason,
  onSaved,
  onCancel,
}: {
  name: string
  reason?: string
  onSaved: () => void
  onCancel: () => void
}) {
  const config = useStoreSelector((s) => s.config)
  const [data, setData] = useState<ProfileSectionContent | null>(null)
  const [content, setContent] = useState("")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unsupported, setUnsupported] = useState<unknown>(null)

  async function load() {
    setLoading(true)
    setError(null)
    setUnsupported(null)
    try {
      const result = await getProfileSection(config, name)
      setData(result)
      setContent(result.content)
    } catch (e) {
      if (isUnsupportedApiError(e)) setUnsupported(e)
      else setError(String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [config, name])

  async function save() {
    if (!data || !data.editable || !data.exists || saving) return
    if (!data.revision) {
      setError("Surge 未返回 revision，已阻止可能覆盖并发修改的保存")
      return
    }
    setSaving(true)
    setError(null)
    try {
      const result = await replaceProfileSection(config, { name, content, revision: data.revision })
      setData({ ...data, revision: result.revision, file: result.file ?? data.file })
      invalidateProfileCache()
      onSaved()
    } catch (e) {
      const detail = surgeApiErrorMessage(e)
      if (e instanceof SurgeApiError && e.status === 400) {
        setError(`${detail}。如为 revision 冲突，请重新读取；面板不会强制覆盖。`)
      } else {
        setError(detail)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <List {...LIST_STYLE} navigationTitle={`编辑 ${name}`} navigationBarTitleDisplayMode="inline">
      {unsupported ? (
        <Section>
          <UnsupportedApiNotice
            feature="配置分段编辑"
            endpoint={`GET /v1/profiles/section?name=${encodeURIComponent(name)}`}
            error={unsupported}
            minVersion="Surge iOS 6.1 / Mac 6.11"
            onRetry={() => { void load() }}
          />
        </Section>
      ) : loading ? (
        <Section>
          <EmptyState icon="hourglass" title="正在读取原始分段…" />
        </Section>
      ) : data === null ? (
        <Section>
          <EmptyState icon="exclamationmark.triangle" title="无法读取分段" />
        </Section>
      ) : (
        <>
          <Section footer={<Text font={12}>原始内容可能包含密码和令牌。保存会替换整个分段，并始终携带本次读取的 revision；其他分段和文件保持不变。</Text>}>
            <InfoRow label="文件" value={data.file} mono />
            <InfoRow label="revision" value={data.revision} mono />
            <InfoRow label="可编辑" value={data.editable && data.exists ? "是" : "否"} />
            {reason ? <InfoRow label="只读原因" value={reason} /> : null}
          </Section>
          <Section>
            <TextField
              title="原始分段内容"
              value={content}
              onChanged={setContent}
              prompt="不包含分段标题"
              axis="vertical"
            />
          </Section>
          <Section>
            <Button
              title={saving ? "保存中…" : "验证并保存整个分段"}
              disabled={saving || !data.editable || !data.exists}
              action={() => { void save() }}
            />
            <Button title="放弃修改并重新读取" disabled={saving} action={() => { void load() }} />
            <Button title="返回脱敏浏览" disabled={saving} action={onCancel} />
          </Section>
        </>
      )}
      {error ? (
        <Section>
          <Text font={13} foregroundStyle="systemRed">{error}</Text>
        </Section>
      ) : null}
    </List>
  )
}
