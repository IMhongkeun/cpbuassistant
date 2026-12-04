"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, CreditCard, Lock, RefreshCw, Trash2 } from "lucide-react"
import { toast } from "sonner"
import {
  type CardKind,
  type CardReservation,
  NAME_MAX,
  NOTE_MAX,
  buildMonthGrid,
  dayDiff,
  formatDateLabel,
  groupByDate,
  isValidDateKey,
  seoulDateKey,
} from "@/lib/transport-card"
import { hasHolidayData, holidayOf } from "@/lib/korean-holidays"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

type AuthState = "checking" | "locked" | "unconfigured" | "open"

const NAME_STORAGE_KEY = "cpbu-card-name"
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"]
const REFRESH_MS = 60_000

async function api<T>(url: string, init?: RequestInit): Promise<{ status: number; data: T & { error?: string } }> {
  const res = await fetch(url, { cache: "no-store", ...init })
  let data = {} as T & { error?: string }
  try {
    data = await res.json()
  } catch {
    /* 빈 응답 */
  }
  return { status: res.status, data }
}

export default function TransportCardApp() {
  const [auth, setAuth] = useState<AuthState>("checking")

  useEffect(() => {
    api<{ authorized: boolean; configured: boolean }>("/api/card/session").then(({ data }) => {
      if (data.configured === false) setAuth("unconfigured")
      else setAuth(data.authorized ? "open" : "locked")
    }, () => setAuth("locked"))
  }, [])

  const lock = async () => {
    await api("/api/card/session", { method: "DELETE" })
    setAuth("locked")
  }

  return (
    <div className="cpbu-shell min-h-screen">
      <header className="cpbu-header">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <a href="/" className="cpbu-home-link flex min-w-0 items-center gap-2.5" aria-label="CPBU assistant 홈으로">
            <img src="/asan-foundation-mark.svg" alt="" width={36} height={36} className="h-9 w-9 shrink-0 object-contain" />
            <span className="truncate text-lg font-bold tracking-tight text-[#173940]">CPBU assistant</span>
          </a>
          {auth === "open" && (
            <button
              type="button"
              onClick={lock}
              className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#DFE9E7] px-3 text-xs font-medium text-[#536a70] hover:bg-[#F4FAF9]"
            >
              <Lock className="h-3.5 w-3.5" /> 잠그기
            </button>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-3 py-5 sm:px-6">
        <div className="flex items-center gap-2 px-1">
          <CreditCard className="h-5 w-5 text-[#006B6E]" />
          <h1 className="text-lg font-semibold text-[#18323B]">교통비카드 사용 예약</h1>
        </div>
        {auth === "checking" && <p className="px-1 text-sm text-[#657a7e]">불러오는 중…</p>}
        {auth === "unconfigured" && (
          <div className="cpbu-panel text-sm text-[#536a70]">
            아직 비밀번호가 설정되지 않았습니다. 관리자에게 문의해 주세요.
          </div>
        )}
        {auth === "locked" && <PasswordGate onUnlock={() => setAuth("open")} />}
        {auth === "open" && <CardCalendar onUnauthorized={() => setAuth("locked")} />}
      </main>
    </div>
  )
}

function PasswordGate({ onUnlock }: { onUnlock: () => void }) {
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!password || busy) return
    setBusy(true)
    setError("")
    const { status, data } = await api<{ authorized: boolean }>("/api/card/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }).catch(() => ({ status: 0, data: { authorized: false, error: "네트워크 오류입니다." } }))
    setBusy(false)
    if (status === 200 && data.authorized) {
      onUnlock()
    } else {
      setError(data.error ?? "비밀번호가 맞지 않습니다.")
      setPassword("")
    }
  }

  return (
    <form onSubmit={submit} className="cpbu-panel mx-auto max-w-sm space-y-3">
      <div className="flex items-center gap-2 text-[#18323B]">
        <Lock className="h-4 w-4 text-[#006B6E]" />
        <p className="text-sm font-semibold">부서 비밀번호를 입력해 주세요</p>
      </div>
      <p className="text-xs leading-5 text-[#657a7e]">한 번 입력하면 이 기기에서는 30일 동안 다시 묻지 않습니다.</p>
      <input
        type="password"
        inputMode="text"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className="h-11 w-full rounded-lg border border-[#CFDCDA] px-3 text-base outline-none focus:border-[#006B6E] focus:ring-2 focus:ring-[#006B6E]/15"
        placeholder="비밀번호"
        aria-label="비밀번호"
        autoFocus
      />
      {error && <p className="text-sm text-[#B42318]">{error}</p>}
      <button
        type="submit"
        disabled={busy || !password}
        className="h-11 w-full rounded-lg bg-[#006B6E] text-sm font-semibold text-white transition-colors hover:bg-[#005559] disabled:opacity-50"
      >
        {busy ? "확인 중…" : "들어가기"}
      </button>
    </form>
  )
}

function CardCalendar({ onUnauthorized }: { onUnauthorized: () => void }) {
  // 예약 날짜는 서버와 같은 서울 기준으로 맞춘다 (기기 시간대와 무관).
  const [today, setToday] = useState(() => seoulDateKey())
  const [view, setView] = useState(() => monthOf(seoulDateKey()))
  const [selected, setSelected] = useState(today)
  const [reservations, setReservations] = useState<CardReservation[]>([])
  const [members, setMembers] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const detailRef = useRef<HTMLDivElement>(null)
  // 목록을 바꾸는 일(조회 시작·예약·취소)마다 1씩 증가.
  // 조회 응답이 도착했을 때 값이 바뀌어 있으면 더 새로운 목록이 이미 반영된 것이므로 버린다.
  const epoch = useRef(0)

  // 예약·취소는 이 화면 전체에서 한 번에 하나만 (날짜를 바꿔도 유지).
  // 시작 시점에 epoch를 올려, 그 전에 출발한 조회 응답이 결과를 덮어쓰지 못하게 한다.
  const mutatingRef = useRef(false)
  const [mutating, setMutating] = useState(false)
  const runMutation = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    if (mutatingRef.current) return null
    mutatingRef.current = true
    setMutating(true)
    epoch.current++
    try {
      return await fn()
    } finally {
      mutatingRef.current = false
      setMutating(false)
    }
  }, [])
  const applyMutation = useCallback((list: CardReservation[]) => {
    epoch.current++
    setReservations(list)
  }, [])

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true)
      const started = ++epoch.current
      try {
        const { status, data } = await api<{ reservations: CardReservation[]; today?: string; members?: string[] }>(
          "/api/card/reservations",
        )
        if (status === 401) return onUnauthorized()
        if (status !== 200) throw new Error(data.error ?? "불러오지 못했습니다.")
        setToday(isValidDateKey(data.today) ? data.today : seoulDateKey())
        if (Array.isArray(data.members)) setMembers(data.members.filter((m) => typeof m === "string"))
        if (started !== epoch.current) return
        setReservations(data.reservations ?? [])
        setLoadError("")
      } catch (error) {
        if (started === epoch.current) {
          setLoadError(error instanceof Error ? error.message : "불러오지 못했습니다.")
        }
      } finally {
        setLoading(false)
      }
    },
    [onUnauthorized],
  )

  // 처음 열 때, 다른 앱에 갔다 돌아올 때, 1분마다 새로 고침 → 다른 사람이 넣은 예약도 반영
  useEffect(() => {
    load()
    const onVisible = () => document.visibilityState === "visible" && load(true)
    document.addEventListener("visibilitychange", onVisible)
    const timer = window.setInterval(() => document.visibilityState === "visible" && load(true), REFRESH_MS)
    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      window.clearInterval(timer)
    }
  }, [load])

  const byDate = useMemo(() => groupByDate(reservations), [reservations])
  const cells = useMemo(() => buildMonthGrid(view.year, view.month), [view])
  const upcoming = useMemo(
    () => reservations.filter((r) => dayDiff(today, r.date) >= 0).slice(0, 8),
    [reservations, today],
  )

  const moveMonth = (delta: number) =>
    setView((v) => {
      const d = new Date(v.year, v.month + delta, 1)
      return { year: d.getFullYear(), month: d.getMonth() }
    })

  const goToday = () => {
    const key = seoulDateKey()
    setToday(key)
    setView(monthOf(key))
    setSelected(key)
  }

  const pick = (key: string, inMonth: boolean) => {
    setSelected(key)
    if (!inMonth) {
      const [y, m] = key.split("-").map(Number)
      setView({ year: y, month: m - 1 })
    }
    // 모바일에서는 달력 아래 상세 영역으로 이동
    if (window.matchMedia("(max-width: 639px)").matches) {
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }))
    }
  }

  const jumpTo = (key: string) => {
    const [y, m] = key.split("-").map(Number)
    setView({ year: y, month: m - 1 })
    setSelected(key)
    requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }))
  }

  return (
    <>
      <section className="cpbu-panel !p-3 sm:!p-4" aria-label="예약 달력">
        <div className="mb-3 flex items-center gap-1">
          <button type="button" onClick={() => moveMonth(-1)} className="tc-icon-btn" aria-label="이전 달">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <h2 className="min-w-[8.5rem] text-center text-base font-semibold text-[#18323B]" aria-live="polite">
            {view.year}년 {view.month + 1}월
          </h2>
          <button type="button" onClick={() => moveMonth(1)} className="tc-icon-btn" aria-label="다음 달">
            <ChevronRight className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="ml-1 h-9 shrink-0 whitespace-nowrap rounded-lg border border-[#DFE9E7] px-3 text-xs font-medium text-[#536a70] hover:bg-[#F4FAF9]"
          >
            오늘
          </button>
          <button
            type="button"
            onClick={() => load()}
            className="tc-icon-btn ml-auto"
            aria-label="새로 고침"
            title="새로 고침"
          >
            <RefreshCw className={"h-4 w-4 " + (loading ? "animate-spin" : "")} />
          </button>
        </div>
        {loadError && <p className="mb-2 rounded-lg bg-[#FEF3F2] px-3 py-2 text-sm text-[#B42318]">{loadError}</p>}
        <div className="grid grid-cols-7 text-center text-xs font-medium" role="row">
          {WEEKDAYS.map((w, i) => (
            <div
              key={w}
              className={"pb-1.5 " + (i === 0 ? "text-[#C0392B]" : i === 6 ? "text-[#2563A8]" : "text-[#657a7e]")}
            >
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-[#E3ECEA] bg-[#E3ECEA]">
          {cells.map((cell) => {
            const items = byDate.get(cell.key) ?? []
            const isToday = cell.key === today
            const isSelected = cell.key === selected
            const holiday = holidayOf(cell.key)
            const red = cell.weekday === 0 || holiday !== null
            return (
              <button
                key={cell.key}
                type="button"
                onClick={() => pick(cell.key, cell.inMonth)}
                aria-pressed={isSelected}
                aria-label={`${formatDateLabel(cell.key)}${holiday ? ` ${holiday.name}` : ""}${items.length ? `, 예약 ${items.map((r) => `${r.card === "dept" ? "부서카드 " : ""}${r.name}${r.note ? `(${r.note})` : ""}`).join(", ")}` : ""}`}
                className={
                  "flex min-h-[4.25rem] flex-col items-stretch gap-0.5 px-0.5 py-1 text-left align-top transition-colors sm:min-h-[5.5rem] sm:p-1.5 " +
                  (cell.inMonth ? "bg-white " : "bg-[#F7FAF9] ") +
                  (isSelected ? "outline outline-2 -outline-offset-2 outline-[#006B6E] " : "hover:bg-[#F4FAF9] ")
                }
              >
                <span
                  className={
                    "inline-flex h-6 w-6 items-center justify-center self-start rounded-full text-xs font-semibold " +
                    (isToday
                      ? "bg-[#006B6E] text-white"
                      : !cell.inMonth
                        ? "text-[#AAB8BA]"
                        : red
                          ? "text-[#C0392B]"
                          : cell.weekday === 6
                            ? "text-[#2563A8]"
                            : "text-[#18323B]")
                  }
                >
                  {cell.day}
                </span>
                {holiday && (
                  <span
                    className={
                      "overflow-hidden whitespace-nowrap text-[0.625rem] font-medium leading-3 tracking-[-0.06em] sm:px-0.5 sm:text-[0.6875rem] sm:tracking-normal " +
                      (cell.inMonth ? "text-[#C0392B]" : "text-[#D9A39C]")
                    }
                  >
                    {holiday.short}
                  </span>
                )}
                {items.slice(0, 2).map((r) => (
                  <span
                    key={r.id}
                    className={
                      "flex min-w-0 flex-col rounded px-0.5 py-px sm:px-1 " +
                      (!cell.inMonth
                        ? "bg-[#EEF2F2] text-[#8A9A9C]"
                        : r.card === "dept"
                          ? "bg-[#FFEDD5] text-[#9A3412]"
                          : "bg-[#E3F2F0] text-[#005559]")
                    }
                  >
                    <span className="truncate text-[0.6875rem] font-medium leading-4 tracking-[-0.04em] sm:text-xs sm:tracking-normal">
                      {r.card === "dept" && <span className="mr-0.5 text-[0.5625rem] font-semibold sm:text-[0.625rem]">부서</span>}
                      {r.name}
                    </span>
                    {r.note && (
                      // 메모는 달력에서도 바로 보이게 (좁은 칸에서는 두 줄까지, 전체는 날짜를 누르면 보임)
                      <span
                        className={
                          "line-clamp-2 break-keep text-[0.5625rem] [overflow-wrap:anywhere] leading-[0.75rem] sm:text-[0.625rem] " +
                          (!cell.inMonth ? "text-[#9AA8AA]" : r.card === "dept" ? "text-[#B4541B]" : "text-[#3F6F70]")
                        }
                      >
                        {r.note}
                      </span>
                    )}
                  </span>
                ))}
                {items.length > 2 && (
                  <span className="px-1 text-[0.6875rem] font-medium leading-4 text-[#536a70]">+{items.length - 2}</span>
                )}
              </button>
            )
          })}
        </div>
        {!hasHolidayData(view.year) && (
          <p className="mt-2 text-xs text-[#8A9A9C]">{view.year}년 공휴일 정보는 아직 반영되지 않았습니다.</p>
        )}
      </section>

      <div ref={detailRef} className="scroll-mt-3">
        <DayDetail
          key={selected}
          date={selected}
          today={today}
          items={byDate.get(selected) ?? []}
          members={members}
          onChanged={applyMutation}
          busy={mutating}
          runMutation={runMutation}
          onUnauthorized={onUnauthorized}
        />
      </div>

      <section className="cpbu-panel" aria-labelledby="tc-upcoming">
        <h3 id="tc-upcoming" className="mb-2 text-sm font-semibold text-[#18323B]">
          다가오는 예약
        </h3>
        {upcoming.length === 0 ? (
          <p className="text-sm text-[#657a7e]">{loading ? "불러오는 중…" : "예정된 예약이 없습니다."}</p>
        ) : (
          <ul className="divide-y divide-[#EEF3F2]">
            {upcoming.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => jumpTo(r.date)}
                  className="flex w-full items-baseline gap-3 py-2 text-left text-sm hover:bg-[#F7FAF9]"
                >
                  <span className="w-[6.5rem] shrink-0 text-[#536a70]">
                    {formatDateLabel(r.date)}
                  </span>
                  <span className="shrink-0 font-semibold text-[#18323B]">
                    {r.name}
                    {r.card === "dept" && <DeptBadge className="ml-1" />}
                  </span>
                  {r.note && <span className="min-w-0 truncate text-xs text-[#657a7e]">{r.note}</span>}
                  {r.date === today && (
                    <span className="ml-auto shrink-0 rounded bg-[#006B6E] px-1.5 py-px text-[0.6875rem] font-semibold text-white">
                      오늘
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

/** "혜란" → "혜란 님", "조무원님"처럼 이미 '님'이 붙어 있으면 그대로 */
function honorific(name: string) {
  return name.endsWith("님") ? name : `${name} 님`
}

function DeptBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={
        "inline-flex items-center rounded bg-[#FFEDD5] px-1.5 py-px align-middle text-[0.6875rem] font-semibold text-[#9A3412] " +
        className
      }
    >
      부서카드
    </span>
  )
}

function monthOf(key: string) {
  const [y, m] = key.split("-").map(Number)
  return { year: y, month: m - 1 }
}

function DayDetail({
  date,
  today,
  items,
  onChanged,
  onUnauthorized,
  busy,
  runMutation,
  members,
}: {
  date: string
  today: string
  items: CardReservation[]
  members: string[]
  onChanged: (list: CardReservation[]) => void
  onUnauthorized: () => void
  busy: boolean
  runMutation: <T>(fn: () => Promise<T>) => Promise<T | null>
}) {
  const [name, setName] = useState("")
  const [note, setNote] = useState("")
  // 취소는 누구나 할 수 있으므로, 예약한 본인이 맞는지 확인 창을 한 번 더 띄운다.
  const [pendingCancel, setPendingCancel] = useState<CardReservation | null>(null)
  // 교통비카드가 이미 예약된 날: 부서카드로 쓸지, 다른 시간에 잠깐 교통비카드를 쓸지 먼저 묻는다.
  // 카드 종류: 기본 교통비카드, 부서카드를 먼저 쓰려는 사람은 직접 선택.
  const [card, setCard] = useState<CardKind>("transport")
  // 교통비카드를 골랐는데 그날 이미 교통비카드 예약이 있으면 "다른 시간에 잠깐" 쓰는지 확인.
  const [later, setLater] = useState(false)
  const transportTaken = items.filter((r) => r.card !== "dept")
  const deptTaken = items.filter((r) => r.card === "dept")
  const needsChoice = card === "transport" && transportTaken.length > 0
  const noteRequired = needsChoice && later
  const canSubmit = !!name.trim() && (!needsChoice || later) && (!noteRequired || !!note.trim())
  const chooseCard = (next: CardKind) => {
    setCard(next)
    setLater(false)
  }

  useEffect(() => {
    try {
      setName(localStorage.getItem(NAME_STORAGE_KEY) ?? "")
    } catch {
      /* 저장소 사용 불가 */
    }
  }, [])

  const isPast = dayDiff(today, date) < 0

  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || busy || !canSubmit) return
    const result = await runMutation(() =>
      api<{ reservations: CardReservation[] }>("/api/card/reservations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, name: trimmed, note, card }),
      }).catch(() => ({ status: 0, data: { reservations: [] as CardReservation[], error: "네트워크 오류입니다." } })),
    )
    if (!result) return
    const { status, data } = result
    if (status === 401) return onUnauthorized()
    if (status !== 201) {
      toast.error(data.error ?? "예약하지 못했습니다.")
      return
    }
    try {
      localStorage.setItem(NAME_STORAGE_KEY, trimmed)
    } catch {
      /* 무시 */
    }
    onChanged(data.reservations)
    setNote("")
    setCard("transport")
    setLater(false)
    toast.success(`${formatDateLabel(date)} ${trimmed} ${card === "dept" ? "부서카드 " : ""}예약 완료`)
  }

  const remove = async (r: CardReservation) => {
    setPendingCancel(null)
    const result = await runMutation(() =>
      api<{ reservations: CardReservation[] }>(`/api/card/reservations?id=${encodeURIComponent(r.id)}`, {
        method: "DELETE",
      }).catch(() => ({ status: 0, data: { reservations: [] as CardReservation[], error: "네트워크 오류입니다." } })),
    )
    if (!result) return
    const { status, data } = result
    if (status === 401) return onUnauthorized()
    if (status === 200 || status === 404) {
      onChanged(data.reservations)
      if (status === 200) toast.success(`${r.name} 예약을 취소했습니다.`)
      return
    }
    toast.error(data.error ?? "취소하지 못했습니다.")
  }

  return (
    <section className="cpbu-panel space-y-3" aria-labelledby="tc-day-title">
      <div className="flex items-baseline gap-2">
        <h3 id="tc-day-title" className="text-base font-semibold text-[#18323B]">
          {formatDateLabel(date)}
        </h3>
        {holidayOf(date) && (
          <span className="text-xs font-medium text-[#C0392B]">{holidayOf(date)!.name}</span>
        )}
        {date === today && <span className="text-xs font-medium text-[#006B6E]">오늘</span>}
        {isPast && <span className="text-xs text-[#8A9A9C]">지난 날짜</span>}
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-[#657a7e]">이 날은 예약이 없습니다.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((r) => (
            <li key={r.id} className="flex items-center gap-2 rounded-lg border border-[#E3ECEA] bg-[#F7FAF9] px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#18323B]">
                  {r.name}
                  {r.card === "dept" && <DeptBadge className="ml-1.5" />}
                </p>
                {r.note && <p className="break-words text-xs text-[#536a70]">{r.note}</p>}
              </div>
              <button
                type="button"
                onClick={() => setPendingCancel(r)}
                disabled={busy}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-[#E3ECEA] bg-white px-2.5 text-xs font-medium text-[#8A4B45] transition-colors hover:bg-[#FEF3F2] disabled:opacity-50"
                aria-label={`${r.name} 예약 취소`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                취소
              </button>
            </li>
          ))}
        </ul>
      )}

      <AlertDialog open={pendingCancel !== null} onOpenChange={(open) => !open && setPendingCancel(null)}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] rounded-2xl p-5 sm:max-w-sm">
          {pendingCancel && (
            <>
              <AlertDialogHeader className="text-left">
                <AlertDialogTitle className="text-base text-[#18323B]">
                  {honorific(pendingCancel.name)} 예약을 취소할까요?
                </AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-2 text-sm text-[#536a70]">
                    <div className="rounded-lg border border-[#E3ECEA] bg-[#F7FAF9] px-3 py-2">
                      <p className="font-medium text-[#18323B]">
                        {formatDateLabel(pendingCancel.date)} · {pendingCancel.name}
                        {pendingCancel.card === "dept" && <DeptBadge className="ml-1.5" />}
                      </p>
                      {pendingCancel.note && <p className="mt-0.5 break-words text-xs">{pendingCancel.note}</p>}
                    </div>
                    <p className="leading-6">
                      <strong className="text-[#B42318]">{honorific(pendingCancel.name)} 본인</strong>이 맞나요? 다른
                      분의 예약이라면 먼저 그분께 확인해 주세요.
                    </p>
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="gap-2">
                <AlertDialogCancel className="h-11">아니요</AlertDialogCancel>
                <AlertDialogAction
                  className="h-11 bg-[#B42318] text-white hover:bg-[#912018]"
                  onClick={() => remove(pendingCancel)}
                >
                  네, {pendingCancel.name} 본인이에요 · 취소
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>

      <form onSubmit={add} className="space-y-2 border-t border-[#EEF3F2] pt-3">
        {members.length > 0 && (
          <div role="group" aria-label="이름 선택" className="flex flex-wrap gap-1.5">
            {members.map((m) => {
              const active = name.trim() === m
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setName(m)}
                  className={
                    "min-h-9 rounded-full border px-3 text-sm font-medium transition-colors " +
                    (active
                      ? "border-[#006B6E] bg-[#006B6E] text-white"
                      : "border-[#CFDCDA] bg-white text-[#18323B] hover:border-[#006B6E] hover:bg-[#F4FAF9]")
                  }
                >
                  {m}
                </button>
              )
            })}
          </div>
        )}
        <div role="radiogroup" aria-label="카드 종류" className="grid grid-cols-2 gap-1.5">
          {(
            [
              { kind: "transport", label: "교통비카드" },
              { kind: "dept", label: "부서카드" },
            ] as const
          ).map(({ kind, label }) => {
            const active = card === kind
            return (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => chooseCard(kind)}
                className={
                  "min-h-10 rounded-lg border text-sm font-semibold transition-colors " +
                  (active
                    ? kind === "dept"
                      ? "border-[#C2620A] bg-[#C2620A] text-white"
                      : "border-[#006B6E] bg-[#006B6E] text-white"
                    : kind === "dept"
                      ? "border-[#F2C79B] bg-white text-[#9A3412] hover:bg-[#FFF3E6]"
                      : "border-[#CFDCDA] bg-white text-[#18323B] hover:bg-[#F4FAF9]")
                }
              >
                {label}
              </button>
            )
          })}
        </div>
        {card === "dept" && deptTaken.length > 0 && (
          <p className="rounded-lg bg-[#FFF3E6] px-3 py-2 text-xs leading-5 text-[#9A3412]">
            이 날은 이미 {deptTaken.map((r) => r.name).join(", ")} 님이 부서카드를 예약했습니다. 같은 날 쓰려면 미리 서로
            확인해 주세요.
          </p>
        )}
        {needsChoice && (
          <div className="space-y-2 rounded-lg bg-[#FFF8E6] px-3 py-2.5">
            <p className="text-xs leading-5 text-[#8A5A00]">
              이 날은 이미 {transportTaken.map((r) => r.name).join(", ")} 님이 교통비카드를 예약했습니다. 어떻게 쓰실
              예정인가요?
            </p>
            <div role="radiogroup" aria-label="사용 방법" className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <button
                type="button"
                role="radio"
                aria-checked={false}
                onClick={() => chooseCard("dept")}
                className={
                  "min-h-10 rounded-lg border px-3 text-sm font-medium transition-colors " +
                  "border-[#F2C79B] bg-white text-[#9A3412] hover:bg-[#FFF3E6]"
                }
              >
                부서카드로 쓸게요
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={later}
                onClick={() => setLater(true)}
                className={
                  "min-h-10 rounded-lg border px-3 text-sm font-medium transition-colors " +
                  (later
                    ? "border-[#006B6E] bg-[#006B6E] text-white"
                    : "border-[#CFDCDA] bg-white text-[#18323B] hover:bg-[#F4FAF9]")
                }
              >
                다른 시간에 잠깐 교통비카드 쓸게요
              </button>
            </div>
            {later && (
              <p className="text-xs leading-5 text-[#8A5A00]">언제 쓰실지 메모에 적어 주세요. 달력에 같이 표시됩니다.</p>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[9rem_1fr_auto]">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={NAME_MAX}
            placeholder={members.length > 0 ? "이름 (목록에 없으면 직접 입력)" : "이름"}
            aria-label="이름"
            autoComplete="name"
            className="h-11 rounded-lg border border-[#CFDCDA] px-3 text-base outline-none focus:border-[#006B6E] focus:ring-2 focus:ring-[#006B6E]/15 sm:text-sm"
          />
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={NOTE_MAX}
            placeholder={noteRequired ? "사용 시간 (필수) 예: 점심 12시" : "메모(선택)"}
            aria-label="메모"
            aria-required={noteRequired}
            className="h-11 rounded-lg border border-[#CFDCDA] px-3 text-base outline-none focus:border-[#006B6E] focus:ring-2 focus:ring-[#006B6E]/15 sm:text-sm"
          />
          <button
            type="submit"
            disabled={busy || !canSubmit}
            className={
              "h-11 whitespace-nowrap rounded-lg px-5 text-sm font-semibold text-white transition-colors disabled:opacity-50 " +
              (card === "dept" ? "bg-[#C2620A] hover:bg-[#A85408]" : "bg-[#006B6E] hover:bg-[#005559]")
            }
          >
            {busy ? "저장 중…" : card === "dept" ? "부서카드로 예약" : "예약하기"}
          </button>
        </div>
      </form>
    </section>
  )
}
