import assert from "node:assert/strict"
import test from "node:test"
import {
  addReservation,
  buildMonthGrid,
  cleanText,
  dayDiff,
  emptyStore,
  formatDateLabel,
  groupByDate,
  isValidDateKey,
  parseStore,
  passwordMatches,
  pruneOld,
  removeReservation,
  seoulDateKey,
  sessionToken,
  sessionValid,
  validateReservationInput,
} from "../lib/transport-card.ts"

const r = (id, date, name, createdAt = "2026-12-01T00:00:00Z") => ({ id, date, name, note: "", createdAt })

test("date keys are validated strictly", () => {
  assert.equal(isValidDateKey("2026-12-04"), true)
  assert.equal(isValidDateKey("2028-02-29"), true)
  assert.equal(isValidDateKey("2026-02-29"), false)
  assert.equal(isValidDateKey("2026-13-01"), false)
  assert.equal(isValidDateKey("2026-1-01"), false)
  assert.equal(isValidDateKey(20261204), false)
})

test("Seoul date key does not depend on server timezone", () => {
  // 2026-12-03 15:30 UTC = 2026-12-04 00:30 KST
  assert.equal(seoulDateKey(new Date(Date.UTC(2026, 11, 3, 15, 30))), "2026-12-04")
  assert.equal(seoulDateKey(new Date(Date.UTC(2026, 11, 3, 14, 59))), "2026-12-03")
})

test("dayDiff counts calendar days", () => {
  assert.equal(dayDiff("2026-12-31", "2027-01-01"), 1)
  assert.equal(dayDiff("2026-12-04", "2026-12-01"), -3)
})

test("reservation input validation and cleanup", () => {
  const today = "2026-12-04"
  const ok = validateReservationInput({ date: "2026-12-10", name: "  홍길동\n ", note: " 야간  CABG " }, today)
  assert.deepEqual(ok, { ok: true, value: { date: "2026-12-10", name: "홍길동", note: "야간 CABG", card: "transport" } })
  assert.equal(validateReservationInput({ date: "2026-12-10", name: "   " }, today).ok, false)
  assert.equal(validateReservationInput({ date: "2026-02-30", name: "a" }, today).ok, false)
  assert.equal(validateReservationInput({ date: "2029-12-10", name: "a" }, today).ok, false)
  assert.equal(cleanText("x".repeat(50), 20).length, 20)
})

test("store parsing drops malformed entries and sorts", () => {
  const store = parseStore({
    reservations: [
      r("b", "2026-12-10", "B"),
      { id: "", date: "2026-12-01", name: "no id" },
      { id: "c", date: "bad", name: "C" },
      r("a", "2026-12-05", "A"),
      "junk",
    ],
  })
  assert.deepEqual(store.reservations.map((x) => x.id), ["a", "b"])
  assert.deepEqual(parseStore(null), emptyStore())
  assert.deepEqual(parseStore({ reservations: "x" }), emptyStore())
})

test("add / remove / prune", () => {
  const today = "2026-12-04"
  let store = { version: 1, reservations: [r("old", "2025-01-01", "Old"), r("x", "2026-12-05", "X")] }
  store = addReservation(store, r("y", "2026-12-05", "Y", "2026-12-02T00:00:00Z"), today)
  assert.deepEqual(store.reservations.map((x) => x.id), ["x", "y"], "old entry pruned, same-day sorted by createdAt")
  const out = removeReservation(store, "x")
  assert.equal(out.removed, true)
  assert.deepEqual(out.store.reservations.map((x) => x.id), ["y"])
  assert.equal(removeReservation(out.store, "missing").removed, false)
  assert.equal(pruneOld({ version: 1, reservations: [r("p", "2026-01-01", "P")] }, today).reservations.length, 1)
})

test("groupByDate", () => {
  const map = groupByDate([r("1", "2026-12-05", "A"), r("2", "2026-12-06", "B"), r("3", "2026-12-05", "C")])
  assert.deepEqual(map.get("2026-12-05").map((x) => x.name), ["A", "C"])
  assert.equal(map.get("2026-12-07"), undefined)
})

test("month grid starts on Sunday and fills whole weeks", () => {
  const grid = buildMonthGrid(2026, 11) // December 2026, 1st is Tuesday
  assert.equal(grid.length % 7, 0)
  assert.equal(grid[0].key, "2026-11-29")
  assert.equal(grid[0].inMonth, false)
  assert.equal(grid[2].key, "2026-12-01")
  assert.equal(grid[2].weekday, 2)
  assert.equal(grid.filter((c) => c.inMonth).length, 31)
  assert.equal(grid.at(-1).key, "2027-01-02")
})

test("date label in Korean", () => {
  assert.equal(formatDateLabel("2026-12-04"), "12월 4일 (금)")
})

test("password session token", async () => {
  assert.equal(await passwordMatches("test-pass.", "test-pass."), true)
  assert.equal(await passwordMatches("test-pass", "test-pass."), false)
  assert.equal(await passwordMatches("", ""), false)
  const token = await sessionToken("pw-1")
  assert.match(token, /^[0-9a-f]{64}$/)
  assert.equal(await sessionValid(token, "pw-1"), true)
  assert.equal(await sessionValid(token, "pw-2"), false, "changing the password invalidates sessions")
  assert.equal(await sessionValid(undefined, "pw-1"), false)
})

test("Korean public holidays (월력요항 2026·2027)", async () => {
  const { KOREAN_HOLIDAYS, HOLIDAY_YEARS, holidayOf, hasHolidayData } = await import("../lib/korean-holidays.ts")
  const keys = Object.keys(KOREAN_HOLIDAYS)
  for (const k of keys) assert.equal(isValidDateKey(k), true, k)
  const weekday = (k) => new Date(k + "T00:00:00Z").getUTCDay()
  // 대체공휴일은 모두 평일
  for (const k of keys) {
    if (KOREAN_HOLIDAYS[k].name.startsWith("대체공휴일")) assert.ok(weekday(k) >= 1 && weekday(k) <= 5, k)
  }
  const count = (y) => keys.filter((k) => k.startsWith(`${y}-`)).length
  assert.equal(count(2026), 22) // 월력요항 + 노동절·제헌절(2026.4 지정) + 지방선거(6/3)
  assert.equal(count(2027), 24) // 우주항공청: 일요일 52일 + 24일 = 76일
  assert.equal(holidayOf("2026-05-01").name, "노동절")
  assert.equal(holidayOf("2026-06-03").short, "지방선거")
  assert.equal(holidayOf("2026-09-25").name, "추석")
  assert.equal(holidayOf("2027-02-09").name, "대체공휴일(설날)")
  assert.equal(holidayOf("2027-12-27").name, "대체공휴일(기독탄신일)")
  assert.equal(holidayOf("2026-12-03"), null) // 국민주권의 날: 기념일, 공휴일 아님
  assert.equal(holidayOf("2026-05-04"), null)
  assert.deepEqual([...HOLIDAY_YEARS], [2026, 2027])
  assert.equal(hasHolidayData(2028), false)
})

test("member list parsing keeps order, trims and dedupes", async () => {
  const { parseMembers } = await import("../lib/transport-card.ts")
  assert.deepEqual(parseMembers(" 가, 나 ,,다\n가 , 라 "), ["가", "나", "다", "라"])
  assert.deepEqual(parseMembers(undefined), [])
  assert.deepEqual(parseMembers(""), [])
  assert.equal(parseMembers(Array.from({ length: 80 }, (_, i) => `n${i}`).join(",")).length, 60)
})

test("card kind: 교통비카드 기본, 부서카드 저장", async () => {
  const { toCardKind } = await import("../lib/transport-card.ts")
  assert.equal(toCardKind("dept"), "dept")
  assert.equal(toCardKind(undefined), "transport")
  assert.equal(toCardKind("anything"), "transport")
  const today = "2026-12-04"
  const v1 = validateReservationInput({ date: "2026-12-10", name: "다정", card: "dept" }, today)
  assert.equal(v1.ok && v1.value.card, "dept")
  const v2 = validateReservationInput({ date: "2026-12-10", name: "다정" }, today)
  assert.equal(v2.ok && v2.value.card, "transport")
  // 예전 저장분(카드 필드 없음)은 교통비카드로 읽힌다
  const store = parseStore({ reservations: [r("a", "2026-12-10", "혜란"), { ...r("b", "2026-12-10", "다정"), card: "dept" }] })
  assert.deepEqual(store.reservations.map((x) => x.card), ["transport", "dept"])
})

test("weak ETag from compressed reads is normalized for ifMatch", async () => {
  const { normalizeEtag } = await import("../lib/transport-card.ts")
  assert.equal(normalizeEtag('W/"e28185affcc0a954fb9cefe8c869e14c"'), '"e28185affcc0a954fb9cefe8c869e14c"')
  assert.equal(normalizeEtag('"abc"'), '"abc"')
  assert.equal(normalizeEtag(' w/"abc" '), '"abc"')
})
