// 교통비카드(부서 공용 법인카드) 사용 예약 — 순수 로직.
// 서버(API route)와 클라이언트(달력 UI), 테스트에서 함께 사용한다.

/** transport = 교통비카드(기본), dept = 부서카드(교통비카드가 이미 예약된 날 급할 때) */
export type CardKind = "transport" | "dept"

export function toCardKind(value: unknown): CardKind {
  return value === "dept" ? "dept" : "transport"
}

export type CardReservation = {
  id: string
  /** 예전 저장분에는 없을 수 있음 → 교통비카드로 취급 */
  card?: CardKind
  /** 사용 예정일, 로컬(서울) 기준 YYYY-MM-DD */
  date: string
  name: string
  note: string
  createdAt: string
}

export type CardStore = {
  version: 1
  reservations: CardReservation[]
}

export const NAME_MAX = 20
export const NOTE_MAX = 60
/** 이보다 오래된 지난 예약은 저장 시 정리한다 (저장 파일이 무한히 커지지 않도록). */
export const KEEP_PAST_DAYS = 400
/** 너무 먼 미래 날짜 입력 실수 방지 */
export const MAX_FUTURE_DAYS = 400
export const MAX_RESERVATIONS = 3000

export const SESSION_COOKIE = "cpbu_card_session"
export const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Blob을 읽을 때 응답이 압축되면(파일이 약 1KB를 넘으면) ETag가 약한 형태 W/"..."로 온다.
 * 조건부 쓰기(ifMatch)는 강한 형태 "..."만 받으므로 W/ 접두어를 떼어 낸다.
 */
export function normalizeEtag(etag: string): string {
  return etag.trim().replace(/^W\//i, "")
}

export function emptyStore(): CardStore {
  return { version: 1, reservations: [] }
}

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== "string") return false
  const m = DATE_RE.exec(value)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1) return false
  return d <= daysInMonth(y, mo - 1)
}

export function daysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
}

export function toDateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

/** Date 객체를 그 기기의 로컬 날짜 키로 */
export function localDateKey(date: Date): string {
  return toDateKey(date.getFullYear(), date.getMonth(), date.getDate())
}

/** 서울 기준 오늘 날짜 키 (서버에서 사용, 서버 시간대와 무관) */
export function seoulDateKey(now: Date = new Date()): string {
  const seoul = new Date(now.getTime() + 9 * 60 * 60 * 1000)
  return toDateKey(seoul.getUTCFullYear(), seoul.getUTCMonth(), seoul.getUTCDate())
}

/** 두 날짜 키 사이의 일수 (b - a) */
export function dayDiff(a: string, b: string): number {
  const pa = DATE_RE.exec(a)
  const pb = DATE_RE.exec(b)
  if (!pa || !pb) return NaN
  const ta = Date.UTC(Number(pa[1]), Number(pa[2]) - 1, Number(pa[3]))
  const tb = Date.UTC(Number(pb[1]), Number(pb[2]) - 1, Number(pb[3]))
  return Math.round((tb - ta) / 86400000)
}

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return ""
  // 제어문자 제거, 공백 정리
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
}

export const MAX_MEMBERS = 60

/** 부서원 이름 버튼 목록: 쉼표·줄바꿈 구분 문자열 → 정리·중복 제거, 입력 순서 유지 */
export function parseMembers(raw: string | undefined | null): string[] {
  if (!raw) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of raw.split(/[,\n]/)) {
    const name = cleanText(part, NAME_MAX)
    if (!name || seen.has(name)) continue
    seen.add(name)
    out.push(name)
    if (out.length >= MAX_MEMBERS) break
  }
  return out
}

export type ReservationInput = { date: unknown; name: unknown; note?: unknown; card?: unknown }

export type ValidationResult =
  | { ok: true; value: { date: string; name: string; note: string; card: CardKind } }
  | { ok: false; error: string }

export function validateReservationInput(input: ReservationInput, today: string): ValidationResult {
  if (!isValidDateKey(input.date)) return { ok: false, error: "날짜가 올바르지 않습니다." }
  const name = cleanText(input.name, NAME_MAX)
  if (!name) return { ok: false, error: "이름을 입력해 주세요." }
  const note = cleanText(input.note, NOTE_MAX)
  const diff = dayDiff(today, input.date)
  if (diff < -KEEP_PAST_DAYS) return { ok: false, error: "너무 오래된 날짜입니다." }
  if (diff > MAX_FUTURE_DAYS) return { ok: false, error: "너무 먼 미래 날짜입니다." }
  return { ok: true, value: { date: input.date, name, note, card: toCardKind(input.card) } }
}

/** 저장 파일을 읽을 때 형식이 어긋난 항목은 버린다. */
export function parseStore(raw: unknown): CardStore {
  if (!raw || typeof raw !== "object") return emptyStore()
  const list = (raw as { reservations?: unknown }).reservations
  if (!Array.isArray(list)) return emptyStore()
  const reservations: CardReservation[] = []
  for (const item of list) {
    if (!item || typeof item !== "object") continue
    const r = item as Record<string, unknown>
    if (typeof r.id !== "string" || !r.id) continue
    if (!isValidDateKey(r.date)) continue
    const name = cleanText(r.name, NAME_MAX)
    if (!name) continue
    reservations.push({
      id: r.id,
      date: r.date,
      name,
      note: cleanText(r.note, NOTE_MAX),
      card: toCardKind(r.card),
      createdAt: typeof r.createdAt === "string" ? r.createdAt : "",
    })
  }
  return { version: 1, reservations: sortReservations(reservations) }
}

export function sortReservations(list: CardReservation[]): CardReservation[] {
  return [...list].sort((a, b) =>
    a.date === b.date ? a.createdAt.localeCompare(b.createdAt) : a.date.localeCompare(b.date),
  )
}

export function pruneOld(store: CardStore, today: string): CardStore {
  return {
    version: 1,
    reservations: store.reservations.filter((r) => dayDiff(r.date, today) <= KEEP_PAST_DAYS),
  }
}

export function addReservation(store: CardStore, reservation: CardReservation, today: string): CardStore {
  const pruned = pruneOld(store, today)
  if (pruned.reservations.length >= MAX_RESERVATIONS) {
    throw new Error("저장 가능한 예약 수를 초과했습니다.")
  }
  return { version: 1, reservations: sortReservations([...pruned.reservations, reservation]) }
}

export function removeReservation(store: CardStore, id: string): { store: CardStore; removed: boolean } {
  const reservations = store.reservations.filter((r) => r.id !== id)
  return { store: { version: 1, reservations }, removed: reservations.length !== store.reservations.length }
}

export function groupByDate(list: CardReservation[]): Map<string, CardReservation[]> {
  const map = new Map<string, CardReservation[]>()
  for (const r of sortReservations(list)) {
    const arr = map.get(r.date)
    if (arr) arr.push(r)
    else map.set(r.date, [r])
  }
  return map
}

export type CalendarCell = { key: string; day: number; inMonth: boolean; weekday: number }

/** 일요일 시작 달력. 앞뒤 달 날짜로 채워 항상 7의 배수 칸을 만든다. */
export function buildMonthGrid(year: number, monthIndex: number): CalendarCell[] {
  const first = new Date(Date.UTC(year, monthIndex, 1))
  const lead = first.getUTCDay()
  const total = daysInMonth(year, monthIndex)
  const cells: CalendarCell[] = []
  const rows = Math.ceil((lead + total) / 7)
  for (let i = 0; i < rows * 7; i++) {
    const d = new Date(Date.UTC(year, monthIndex, 1 - lead + i))
    cells.push({
      key: toDateKey(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
      day: d.getUTCDate(),
      inMonth: d.getUTCMonth() === monthIndex,
      weekday: d.getUTCDay(),
    })
  }
  return cells
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"]

export function formatDateLabel(key: string): string {
  const m = DATE_RE.exec(key)
  if (!m) return key
  const wd = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()
  return `${Number(m[2])}월 ${Number(m[3])}일 (${WEEKDAYS[wd]})`
}

// ── 비밀번호 세션 ──────────────────────────────────────────────
// 쿠키에는 비밀번호 자체가 아니라 HMAC(비밀번호, 고정 문자열)을 저장한다.
// 비밀번호를 바꾸면 기존 쿠키는 모두 무효가 된다.

const SESSION_MESSAGE = "cpbu-transport-card:v1"

async function hmacHex(key: string, message: string): Promise<string> {
  const enc = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ])
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(message))
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("")
}

export function sessionToken(password: string): Promise<string> {
  return hmacHex(password, SESSION_MESSAGE)
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** 입력 비밀번호가 맞는지 (길이 노출을 피하려고 양쪽 HMAC을 비교) */
export async function passwordMatches(input: string, actual: string): Promise<boolean> {
  if (!actual) return false
  const [a, b] = await Promise.all([hmacHex("cmp", input), hmacHex("cmp", actual)])
  return constantTimeEqual(a, b)
}

export async function sessionValid(cookieValue: string | undefined, password: string): Promise<boolean> {
  if (!cookieValue || !password) return false
  return constantTimeEqual(cookieValue, await sessionToken(password))
}
