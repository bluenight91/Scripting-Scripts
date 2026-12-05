import { Button, HStack, Section, Text, useEffect, useState } from "scripting"
import {
  getCaptureSessionBody,
  type CaptureBodyResponse,
  type CaptureBodyType,
} from "../lib/surgeApi"
import { contentEncodingFromHeaders } from "../lib/apiModel"
import { useStoreSelector } from "../lib/store"
import { InfoRow, Tag } from "./Kit"

const PAGE_BYTES = 524288

type Preview = {
  kind: "text" | "hex"
  content: string
  encoding: string
  receivedBytes: number
}

export function CaptureBodyView({
  sessionName,
  requestKey,
  requestHeader,
  responseHeader,
}: {
  sessionName: string
  requestKey: string
  requestHeader?: string
  responseHeader?: string
}) {
  const config = useStoreSelector((s) => s.config)
  const [generation] = useState({ current: 0 })
  const [type, setType] = useState<CaptureBodyType>("response")
  const [page, setPage] = useState<CaptureBodyResponse | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function load(kind: CaptureBodyType, offset: number) {
    const id = ++generation.current
    setLoading(true)
    setError(null)
    setPage(null)
    setPreview(null)
    try {
      const response = await getCaptureSessionBody(config, {
        name: sessionName,
        key: requestKey,
        type: kind,
        offset,
        length: PAGE_BYTES,
      })
      const decoded = Data.fromBase64String(response.data)
      if (!decoded) throw new Error("正文 Base64 解码失败")
      const encoding = contentEncodingFromHeaders(kind === "request" ? requestHeader : responseHeader)
      const receivedBytes = decoded.size
      let nextPreview: Preview
      if (encoding === "identity") {
        const text = decoded.toRawString("utf-8")
        if (text !== null) {
          nextPreview = {
            kind: "text",
            content: text,
            encoding,
            receivedBytes,
          }
        } else {
          nextPreview = {
            kind: "hex",
            content: decoded.toHexString(),
            encoding,
            receivedBytes,
          }
        }
      } else {
        nextPreview = {
          kind: "hex",
          content: decoded.slice(0, HEX_PREVIEW_BYTES).toHexString(),
          encoding,
          receivedBytes,
          renderTruncated: receivedBytes > HEX_PREVIEW_BYTES,
        }
      }
      if (id !== generation.current) return
      setPage(response)
      setPreview(nextPreview)
    } catch (e) {
      if (id === generation.current) setError(String(e))
    } finally {
      if (id === generation.current) setLoading(false)
    }
  }

  useEffect(() => {
    setType("response")
    void load("response", 0)
    return () => { generation.current++ }
  }, [config, sessionName, requestKey])

  const offset = page?.offset ?? 0
  const receivedBytes = preview?.receivedBytes ?? 0

  return (
    <>
      <Section header={<Text>捕获正文</Text>} footer={<Text font={12}>每页最多 512 KB，完整显示当前页；超大正文通过 Surge 分页读取。正文不会写入面板存储。</Text>}>
        <HStack spacing={8}>
          <Button
            title="响应"
            buttonStyle={type === "response" ? "borderedProminent" : "bordered"}
            disabled={loading}
            action={() => {
              setType("response")
              void load("response", 0)
            }}
          />
          <Button
            title="请求"
            buttonStyle={type === "request" ? "borderedProminent" : "bordered"}
            disabled={loading}
            action={() => {
              setType("request")
              void load("request", 0)
            }}
          />
          {loading ? <Tag text="读取中…" tone="gray" /> : null}
        </HStack>
        {page && preview ? (
          <>
            <InfoRow label="方向" value={type === "response" ? "响应正文" : "请求正文"} />
            <InfoRow label="Content-Encoding" value={preview.encoding} />
            <InfoRow label="完整大小" value={`${page.length} 字节`} />
            <InfoRow label="本页" value={`${offset}–${offset + receivedBytes} 字节${page.truncated ? "（仍有后续）" : ""}`} />
          </>
        ) : null}
      </Section>

      {error ? (
        <Section footer={<Text font={12}>没有保存正文、HTTPS 未解密或读取失败时，Surge 会返回错误。</Text>}>
          <Text font={13} foregroundStyle="systemRed">{error}</Text>
        </Section>
      ) : null}

      {page && preview ? (
        <Section header={<Text>{preview.kind === "text" ? "文本预览" : `十六进制预览${preview.encoding !== "identity" ? "（压缩/未知编码）" : "（二进制）"}`}</Text>}>
          <Text font={12} fontDesign="monospaced" multilineTextAlignment="leading">{preview.content}</Text>
          <HStack spacing={10}>
            <Button title="上一页" disabled={loading || offset === 0} action={() => { void load(type, Math.max(0, offset - PAGE_BYTES)) }} />
            <Button
              title="下一页"
              disabled={loading || !page.truncated || receivedBytes === 0}
              action={() => { void load(type, offset + receivedBytes) }}
            />
          </HStack>
        </Section>
      ) : null}
    </>
  )
}
