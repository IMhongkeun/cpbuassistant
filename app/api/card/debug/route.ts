// 임시 진단용 (이 브랜치에서만, main에 머지하지 않음)
import { get, head, put } from "@vercel/blob"
export const dynamic = "force-dynamic"
const P = "transport-card/debug-etag.json"
export async function GET() {
  const out: Record<string, unknown> = {}
  const step = async (k: string, fn: () => Promise<unknown>) => {
    const t = Date.now()
    try { out[k] = { ok: true, ms: Date.now() - t, v: await fn() } } catch (e) { out[k] = { ok: false, ms: Date.now() - t, err: String(e) } }
  }
  const g = async (useCache: boolean) => {
    const r = await get(P, { access: "private", useCache })
    if (!r || r.statusCode !== 200) return null
    return { etag: r.blob.etag, body: await new Response(r.stream).text(), hdrEtag: r.headers.get("etag"), age: r.headers.get("age"), xcache: r.headers.get("x-vercel-cache") }
  }
  await step("put1", async () => (await put(P, JSON.stringify({ v: 1, t: Date.now() }), { access: "private", allowOverwrite: true, addRandomSuffix: false, cacheControlMaxAge: 60, contentType: "application/json" })).etag)
  await step("get1_nocache", () => g(false))
  await step("head1", async () => (await head(P)).etag)
  const e1 = (out.get1_nocache as any)?.v?.etag
  await step("put2_ifMatch_getEtag", async () => (await put(P, JSON.stringify({ v: 2, t: Date.now() }), { access: "private", ifMatch: e1, addRandomSuffix: false, cacheControlMaxAge: 60, contentType: "application/json" })).etag)
  await step("get2_nocache", () => g(false))
  await step("get2_cache", () => g(true))
  await step("head2", async () => (await head(P)).etag)
  const e2 = (out.get2_nocache as any)?.v?.etag
  await step("put3_ifMatch_getEtag", async () => (await put(P, JSON.stringify({ v: 3, t: Date.now() }), { access: "private", ifMatch: e2, addRandomSuffix: false, cacheControlMaxAge: 60, contentType: "application/json" })).etag)
  const h = (out.head2 as any)?.v
  await step("put4_ifMatch_headEtag_after3", async () => (await put(P, JSON.stringify({ v: 4 }), { access: "private", ifMatch: h, addRandomSuffix: false, cacheControlMaxAge: 60, contentType: "application/json" })).etag)
  await step("get3_nocache", () => g(false))
  await step("head3", async () => (await head(P)).etag)
  // 실제 예약 파일은 읽기만
  await step("real_get_nocache", async () => { const r = await get("transport-card/reservations.json", { access: "private", useCache: false }); return r && r.statusCode === 200 ? { etag: r.blob.etag, size: (await new Response(r.stream).text()).length } : null })
  await step("real_head", async () => { const m = await head("transport-card/reservations.json"); return { etag: m.etag, size: m.size, uploadedAt: m.uploadedAt } })
  return Response.json(out, { headers: { "Cache-Control": "no-store" } })
}
