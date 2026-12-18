import { cardMembers, isAuthorized, json } from "@/lib/transport-card-auth"
import { StoreNotConfiguredError, readStore, updateStore } from "@/lib/transport-card-store"
import {
  type CardReservation,
  addReservation,
  removeReservation,
  seoulDateKey,
  validateReservationInput,
} from "@/lib/transport-card"

export const dynamic = "force-dynamic"

function failure(error: unknown) {
  if (error instanceof StoreNotConfiguredError) {
    return json({ error: "예약 저장소가 아직 연결되지 않았습니다. 관리자에게 알려주세요." }, 503)
  }
  console.error("[transport-card]", error)
  return json({ error: "저장소 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요." }, 500)
}

const unauthorized = () => json({ error: "비밀번호를 다시 입력해 주세요." }, 401)

export async function GET() {
  if (!(await isAuthorized())) return unauthorized()
  try {
    const { store } = await readStore()
    return json({ reservations: store.reservations, today: seoulDateKey(), members: cardMembers() })
  } catch (error) {
    return failure(error)
  }
}

export async function POST(request: Request) {
  if (!(await isAuthorized())) return unauthorized()
  let body: Record<string, unknown> = {}
  try {
    body = await request.json()
  } catch {
    body = {}
  }
  const today = seoulDateKey()
  const checked = validateReservationInput({ date: body.date, name: body.name, note: body.note }, today) // 새 예약은 항상 교통비카드
  if (!checked.ok) return json({ error: checked.error }, 400)

  const reservation: CardReservation = {
    id: crypto.randomUUID(),
    ...checked.value,
    createdAt: new Date().toISOString(),
  }
  try {
    const reservations = await updateStore((store) => {
      const next = addReservation(store, reservation, today)
      return { store: next, result: next.reservations }
    })
    return json({ reservation, reservations, today }, 201)
  } catch (error) {
    return failure(error)
  }
}

export async function DELETE(request: Request) {
  if (!(await isAuthorized())) return unauthorized()
  const id = new URL(request.url).searchParams.get("id") ?? ""
  if (!id) return json({ error: "삭제할 예약이 지정되지 않았습니다." }, 400)
  try {
    const { removed, reservations } = await updateStore((store) => {
      const out = removeReservation(store, id)
      return { store: out.store, result: { removed: out.removed, reservations: out.store.reservations } }
    })
    return json({ removed, reservations, today: seoulDateKey() }, removed ? 200 : 404)
  } catch (error) {
    return failure(error)
  }
}
