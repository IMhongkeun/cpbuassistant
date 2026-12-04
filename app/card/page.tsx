import type { Metadata } from "next"
import TransportCardApp from "@/components/transport-card/transport-card-app"

export const metadata: Metadata = {
  title: "교통비카드 예약 · CPBU assistant",
  robots: { index: false, follow: false },
}

export default function TransportCardPage() {
  return <TransportCardApp />
}
