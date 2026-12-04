// 임시 진단용 (이 브랜치에서만, main에 머지하지 않음) — 1KB 넘는 파일에서 W/ 제거 후 ifMatch 확인
import { get, put } from "@vercel/blob"
export const dynamic = "force-dynamic"
const P = "transport-card/debug-etag-big.json"
const norm = (e: string) => e.replace(/^W\//, "")
export async function GET() {
  const out: Record<string, unknown> = {}
  const big = (v: number) => JSON.stringify({ v, pad: "가나다라마바사".repeat(200) })
  const step = async (k: string, fn: () => Promise<unknown>) => {
    try { out[k] = { ok: true, v: await fn() } } catch (e) { out[k] = { ok: false, err: String(e) } }
  }
  const g = async (headers?: Record<string, string>) => {
    const r = await get(P, { access: "private", useCache: false, headers })
    if (!r || r.statusCode !== 200) return null
    const body = await new Response(r.stream).text()
    return { etag: r.blob.etag, v: JSON.parse(body).v }
  }
  await step("put1", async () => (await put(P, big(1), { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json" })).etag)
  await step("get_default", () => g())
  await step("get_identity", () => g({ "accept-encoding": "identity" }))
  const raw = (out.get_default as any)?.v?.etag as string
  await step("put_raw_etag", async () => (await put(P, big(2), { access: "private", ifMatch: raw, addRandomSuffix: false, contentType: "application/json" })).etag)
  await step("put_normalized_etag", async () => (await put(P, big(3), { access: "private", ifMatch: norm(raw), addRandomSuffix: false, contentType: "application/json" })).etag)
  await step("get_after", () => g())
  const raw2 = (out.get_after as any)?.v?.etag as string
  await step("put_normalized_again", async () => (await put(P, big(4), { access: "private", ifMatch: norm(raw2), addRandomSuffix: false, contentType: "application/json" })).etag)
  await step("get_final", () => g())
  return Response.json(out, { headers: { "Cache-Control": "no-store" } })
}
