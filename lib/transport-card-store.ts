// 서버 전용: 교통비카드 예약을 Vercel Blob(private)에 JSON 한 개로 저장한다.
// 동시에 두 사람이 저장해도 덮어쓰지 않도록 ETag(ifMatch) 조건부 쓰기 후 재시도한다.
import { BlobPreconditionFailedError, get, put } from "@vercel/blob"
import { type CardStore, emptyStore, normalizeEtag, parseStore } from "./transport-card"

const PATHNAME = "transport-card/reservations.json"
const MAX_ATTEMPTS = 5

export class StoreNotConfiguredError extends Error {}

function ensureConfigured() {
  if (!process.env.BLOB_READ_WRITE_TOKEN && !(process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN)) {
    throw new StoreNotConfiguredError("Blob store is not connected")
  }
}

export async function readStore(): Promise<{ store: CardStore; etag: string | null }> {
  ensureConfigured()
  // 압축 응답을 피해 강한 ETag를 받고(identity), 혹시 약한 ETag가 와도 normalizeEtag로 정리한다.
  const result = await get(PATHNAME, { access: "private", useCache: false, headers: { "accept-encoding": "identity" } })
  if (!result || result.statusCode !== 200) return { store: emptyStore(), etag: null }
  const text = await new Response(result.stream).text()
  let raw: unknown = null
  try {
    raw = JSON.parse(text)
  } catch {
    raw = null
  }
  return { store: parseStore(raw), etag: result.blob.etag ? normalizeEtag(result.blob.etag) : null }
}

/**
 * 읽기 → 변경 → 조건부 쓰기. 그 사이 누가 먼저 저장했으면 다시 읽고 재시도한다.
 * mutate가 throw하면 저장하지 않고 그대로 전달한다.
 */
export async function updateStore<T>(mutate: (store: CardStore) => { store: CardStore; result: T }): Promise<T> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { store, etag } = await readStore()
    const { store: next, result } = mutate(store)
    try {
      await put(PATHNAME, JSON.stringify(next), {
        access: "private",
        contentType: "application/json",
        addRandomSuffix: false,
        cacheControlMaxAge: 60,
        ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
      })
      return result
    } catch (error) {
      const conflict =
        error instanceof BlobPreconditionFailedError ||
        // 첫 저장이 동시에 일어나면 "이미 존재" 오류가 난다 → 다시 읽어서 재시도
        (!etag && error instanceof Error && /already exists/i.test(error.message))
      if (!conflict || attempt === MAX_ATTEMPTS - 1) throw error
      await new Promise((r) => setTimeout(r, 150 * 2 ** attempt + Math.random() * 150))
    }
  }
  throw new Error("unreachable")
}
