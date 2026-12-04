// 서버 전용: 교통비카드 비밀번호 세션 확인
import { cookies } from "next/headers"
import { SESSION_COOKIE, parseMembers, sessionValid } from "./transport-card"

export function cardPassword(): string {
  return process.env.CARD_PASSWORD?.trim() ?? ""
}

/** 이름 버튼 목록 (공개 저장소에 이름을 두지 않으려고 환경변수로 관리) */
export function cardMembers(): string[] {
  return parseMembers(process.env.CARD_MEMBERS)
}

export async function isAuthorized(): Promise<boolean> {
  const password = cardPassword()
  if (!password) return false
  const jar = await cookies()
  return sessionValid(jar.get(SESSION_COOKIE)?.value, password)
}

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } })
}
