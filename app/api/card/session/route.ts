import { cookies } from "next/headers"
import { cardPassword, isAuthorized, json } from "@/lib/transport-card-auth"
import { SESSION_COOKIE, SESSION_MAX_AGE_SEC, passwordMatches, sessionToken } from "@/lib/transport-card"

export const dynamic = "force-dynamic"

/** 로그인 상태 확인 */
export async function GET() {
  if (!cardPassword()) return json({ authorized: false, configured: false })
  return json({ authorized: await isAuthorized(), configured: true })
}

/** 비밀번호 입력 */
export async function POST(request: Request) {
  const password = cardPassword()
  if (!password) return json({ error: "관리자가 아직 비밀번호를 설정하지 않았습니다." }, 503)

  let input = ""
  try {
    const body = await request.json()
    input = typeof body?.password === "string" ? body.password.trim() : ""
  } catch {
    input = ""
  }

  if (!(await passwordMatches(input, password))) {
    // 무차별 대입을 느리게
    await new Promise((r) => setTimeout(r, 700))
    return json({ error: "비밀번호가 맞지 않습니다." }, 401)
  }

  const jar = await cookies()
  jar.set(SESSION_COOKIE, await sessionToken(password), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SEC,
  })
  return json({ authorized: true })
}

/** 이 기기에서 잠그기 */
export async function DELETE() {
  const jar = await cookies()
  jar.delete(SESSION_COOKIE)
  return json({ authorized: false })
}
