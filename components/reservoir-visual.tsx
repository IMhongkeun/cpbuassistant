"use client"

import {
  RESERVOIR_CAPACITY_ML,
  RESERVOIR_LOW_LEVEL_ML,
  hctToBloodColor,
  reservoirHeightFraction,
  type ReservoirStatus,
} from "@/lib/reservoir"

// Geometry (SVG user units). Body runs from BODY_BOTTOM (0 mL) to BODY_TOP (capacity mark).
const VIEW_W = 250
const VIEW_H = 330
const CX = 145
const BODY_TOP = 46
const BODY_BOTTOM = 312
const BODY_H = BODY_BOTTOM - BODY_TOP
// [relative height, half width]: narrow cone at the bottom, wide top like a hard-shell reservoir.
const PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0, 12], [0.147, 38], [0.21, 50], [0.33, 60], [1, 82],
]
const TICKS = [200, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500]

const yFor = (volumeMl: number) => BODY_BOTTOM - reservoirHeightFraction(volumeMl) * BODY_H
const halfWidthAt = (h: number) => {
  for (let i = 1; i < PROFILE.length; i++) {
    const [h1, w1] = PROFILE[i]
    if (h <= h1) {
      const [h0, w0] = PROFILE[i - 1]
      return w0 + (w1 - w0) * (h - h0) / (h1 - h0)
    }
  }
  return PROFILE[PROFILE.length - 1][1]
}

const BODY_PATH = (() => {
  const left = PROFILE.map(([h, w]) => `${CX - w} ${BODY_BOTTOM - h * BODY_H}`)
  const right = [...PROFILE].reverse().map(([h, w]) => `${CX + w} ${BODY_BOTTOM - h * BODY_H}`)
  return `M ${left.join(" L ")} L ${right.join(" L ")} Q ${CX} ${BODY_BOTTOM + 10} ${CX - PROFILE[0][1]} ${BODY_BOTTOM} Z`
})()

// Two wave periods wider than the body so the horizontal drift never shows an edge.
const WAVE_PATH = (() => {
  let d = "M -220 0"
  for (let x = -220; x < VIEW_W + 220; x += 55) d += ` q 13.75 -4 27.5 0 t 27.5 0`
  return d + ` L ${VIEW_W + 220} ${VIEW_H} L -220 ${VIEW_H} Z`
})()

const fmt = (v: number) => Math.round(v).toLocaleString("en-US")

export type ReservoirVisualProps = {
  currentLevelMl: number | null
  predictedLevelMl: number | null
  currentHctPercent: number | null
  predictedHctPercent: number | null
  predictedStatus: ReservoirStatus | null
}

export default function ReservoirVisual({
  currentLevelMl,
  predictedLevelMl,
  currentHctPercent,
  predictedHctPercent,
  predictedStatus,
}: ReservoirVisualProps) {
  const shownLevel = predictedLevelMl ?? currentLevelMl
  const fillHct = predictedHctPercent ?? currentHctPercent
  const fillColor = fillHct === null ? "#b4545a" : hctToBloodColor(fillHct)
  const levelY = shownLevel === null ? BODY_BOTTOM + 12 : yFor(Math.max(0, shownLevel))
  const currentY = currentLevelMl === null ? null : yFor(currentLevelMl)
  const outline = predictedStatus === "empty" || predictedStatus === "over" ? "#dc2626" : "#94a3b8"
  const changed = currentLevelMl !== null && predictedLevelMl !== null && Math.abs(predictedLevelMl - currentLevelMl) >= 1

  const label = shownLevel === null
    ? "Reservoir level 미입력"
    : `Reservoir 예상 level ${fmt(Math.max(0, shownLevel))} mL`

  return (
    <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="h-auto w-full max-w-[220px] sm:max-w-[250px]" role="img" aria-label={label}>
      <style>{`
        .rv-wave { animation: rv-drift 3.2s linear infinite; }
        @keyframes rv-drift { from { transform: translateX(0); } to { transform: translateX(55px); } }
        @media (prefers-reduced-motion: reduce) {
          .rv-wave { animation: none; }
          .rv-level { transition: none !important; }
        }
      `}</style>
      <defs>
        <clipPath id="rv-body-clip">
          <path d={BODY_PATH} />
        </clipPath>
        <linearGradient id="rv-glass" x1="0" x2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="0.25" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="0.85" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0.35" />
        </linearGradient>
      </defs>

      {/* Lid */}
      <rect x={CX - 92} y={BODY_TOP - 16} width={184} height={14} rx={7} fill="#e2e8f0" stroke="#94a3b8" />
      <rect x={CX - 20} y={BODY_TOP - 30} width={40} height={14} rx={4} fill="#f1f5f9" stroke="#94a3b8" />

      {/* Glass + blood */}
      <path d={BODY_PATH} fill="#f8fafc" />
      <g clipPath="url(#rv-body-clip)">
        {/* Low-level zone (behind the blood) like the yellow marks on the scale */}
        <rect x={0} y={yFor(RESERVOIR_LOW_LEVEL_ML)} width={VIEW_W} height={BODY_BOTTOM - yFor(RESERVOIR_LOW_LEVEL_ML) + 12}
          fill="#facc15" opacity={0.3} />
        <g className="rv-level" style={{ transform: `translateY(${levelY}px)`, transition: "transform 700ms ease" }}>
          <g className="rv-wave">
            <path d={WAVE_PATH} style={{ fill: fillColor, transition: "fill 700ms ease" }} />
          </g>
        </g>
        <rect x={0} y={0} width={VIEW_W} height={VIEW_H} fill="url(#rv-glass)" />
      </g>
      <path d={BODY_PATH} fill="none" stroke={outline} strokeWidth={2} />

      {/* Scale ticks on the left edge */}
      {TICKS.map((v) => {
        const y = yFor(v)
        const xEdge = CX - halfWidthAt(reservoirHeightFraction(v))
        const low = v <= RESERVOIR_LOW_LEVEL_ML
        return (
          <g key={v}>
            <line x1={xEdge} x2={xEdge + 10} y1={y} y2={y} stroke="#64748b" strokeWidth={1} />
            <text x={xEdge - 4} y={y + 3.5} textAnchor="end" fontSize={10}
              fill={low ? "#a16207" : "#64748b"} fontWeight={low ? 700 : 500}>
              {v.toLocaleString("en-US")}
            </text>
          </g>
        )
      })}

      {/* Current level marker (dashed) when a change is predicted */}
      {currentY !== null && changed && (
        <g>
          <line x1={CX - 84} x2={CX + 84} y1={currentY} y2={currentY}
            stroke="#0f172a" strokeWidth={1.5} strokeDasharray="5 4" />
          <text x={CX + 80} y={currentY - 4} textAnchor="end" fontSize={10} fontWeight={700} fill="#0f172a"
            stroke="#ffffff" strokeWidth={3} paintOrder="stroke">
            현재 {fmt(currentLevelMl!)}
          </text>
        </g>
      )}

      {/* Predicted (or current) level tag */}
      {shownLevel !== null && (
        <text x={CX} y={Math.min(BODY_BOTTOM - 4, Math.max(BODY_TOP + 14, levelY + 16))} textAnchor="middle"
          fontSize={13} fontWeight={800} fill="#ffffff" stroke="rgba(15,23,42,0.55)" strokeWidth={3} paintOrder="stroke">
          {predictedStatus === "over" ? `${fmt(shownLevel)} · 용량 초과`
            : predictedStatus === "empty" ? "Level 부족"
              : `${fmt(shownLevel)} mL`}
        </text>
      )}

      {shownLevel === null && (
        <text x={CX} y={BODY_BOTTOM - 70} textAnchor="middle" fontSize={11} fill="#64748b">Level 입력 시 표시</text>
      )}
      <text x={CX} y={VIEW_H - 2} textAnchor="middle" fontSize={9} fill="#94a3b8">
        눈금 근사 · 최대 {RESERVOIR_CAPACITY_ML.toLocaleString("en-US")} mL
      </text>
    </svg>
  )
}
