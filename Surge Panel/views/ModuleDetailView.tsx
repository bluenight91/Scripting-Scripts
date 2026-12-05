import { List, Section, Text, useEffect, useState } from "scripting"
import { getModuleDetail, isUnsupportedApiError, type SurgeModuleMeta } from "../lib/surgeApi"
import { formatRequestDateTime } from "../lib/metrics"
import { useStoreSelector } from "../lib/store"
import { UnsupportedApiNotice } from "../components/ApiUnsupported"
import { EmptyState, InfoRow, LIST_STYLE } from "../components/Kit"

export function ModuleDetailView({ name }: { name: string }) {
  const config = useStoreSelector((s) => s.config)
  const [detail, setDetail] = useState<(SurgeModuleMeta & { text: string }) | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [unsupported, setUnsupported] = useState<unknown>(null)

  async function load() {
    setError(null)
    setUnsupported(null)
    try {
      setDetail(await getModuleDetail(config, name))
    } catch (e) {
      if (isUnsupportedApiError(e)) setUnsupported(e)
      else setError(String(e))
    }
  }

  useEffect(() => {
    setDetail(null)
    void load()
  }, [config, name])

  const headerEntries = detail?.header ? Object.entries(detail.header) : []
  const moduleArguments = Array.isArray(detail?.arguments) ? detail.arguments : []

  return (
    <List {...LIST_STYLE} navigationTitle={name} navigationBarTitleDisplayMode="inline" refreshable={async () => { await load() }}>
      {unsupported ? (
        <Section>
          <UnsupportedApiNotice
            feature="模块详情"
            endpoint={`GET /v1/modules/detail?name=${encodeURIComponent(name)}`}
            error={unsupported}
            minVersion="Surge iOS 6.0 / Mac 6.11"
            onRetry={() => { void load() }}
          />
        </Section>
      ) : detail === null ? (
        <Section>
          <EmptyState icon="hourglass" title={error ? "模块详情不可用" : "加载中…"} />
        </Section>
      ) : (
        <>
          <Section>
            <InfoRow label="类型" value={detail.type} />
            <InfoRow label="状态" value={detail.enabled ? "已启用" : "未启用"} />
            <InfoRow label="描述" value={detail.description} />
            <InfoRow label="分类" value={detail.category} />
            <InfoRow label="路径" value={detail.path} mono />
            {detail["updated-at"] != null ? <InfoRow label="修改时间" value={formatRequestDateTime(detail["updated-at"])} /> : null}
          </Section>

          <Section header={<Text>模块头</Text>}>
            {headerEntries.length === 0 ? (
              <Text foregroundStyle="secondaryLabel">无模块头</Text>
            ) : (
              headerEntries.map(([key, value]) => <InfoRow key={key} label={key} value={value} />)
            )}
          </Section>

          <Section header={<Text>声明参数</Text>} footer={<Text font={12}>Surge 只返回参数名，不返回参数值。</Text>}>
            {moduleArguments.length === 0 ? (
              <Text foregroundStyle="secondaryLabel">无声明参数</Text>
            ) : (
              moduleArguments.map((argument) => <Text key={argument} fontDesign="monospaced">{argument}</Text>)
            )}
          </Section>

          {detail["load-error"] ? (
            <Section header={<Text>加载错误</Text>}>
              <Text foregroundStyle="systemRed">{detail["load-error"]}</Text>
            </Section>
          ) : null}

          <Section header={<Text>分段</Text>}>
            {!detail.sections || Object.keys(detail.sections).length === 0 ? (
              <Text foregroundStyle="secondaryLabel">无分段统计</Text>
            ) : (
              Object.entries(detail.sections).map(([section, count]) => <InfoRow key={section} label={section} value={`${count} 行`} />)
            )}
          </Section>

          <Section header={<Text>原始文本</Text>}>
            {detail.text ? (
              <Text font={12} fontDesign="monospaced" multilineTextAlignment="leading">{detail.text}</Text>
            ) : (
              <Text foregroundStyle="secondaryLabel">无原始文本</Text>
            )}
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
