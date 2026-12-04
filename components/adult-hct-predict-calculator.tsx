"use client"

import { useMemo, useState, type ReactNode } from "react"
import { Droplets, HeartPulse, RefreshCcw } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useWorkspaceSync } from "@/components/workspace/workspace-provider"
import {
  predictAdultOnPumpHct,
  predictAdultPreCpbHct,
  estimateAdultBloodVolumeMl,
  ADULT_BLOOD_VOLUME_ML_PER_KG,
  KRC_VOLUME_ML_PER_UNIT,
  KRC_PRODUCT_HCT_PERCENT,
  DEFAULT_KRC_INFUSION_MODE,
  type KrcInfusionMode,
} from "@/lib/adult-hct"
import { circuitVolumeChange, hctToBloodColor, predictReservoirLevel, type ReservoirStatus } from "@/lib/reservoir"
import ReservoirVisual from "@/components/reservoir-visual"

// Visual identity per KRC infusion mode so the toggle, result cards and
// target cards read the same colour/label everywhere.
const KRC_MODE_STYLE: Record<KrcInfusionMode, {
  short: string
  title: string
  detail: string
  active: string
  card: string
  badge: string
}> = {
  "matched-uf": {
    short: "동량 HF/UF",
    title: "KRC + 동량 HF/UF",
    detail: "Volume 유지 · KRC 주입량만큼 HF/UF 제거",
    active: "bg-teal-600 text-white shadow-sm",
    card: "border-teal-300 bg-teal-50",
    badge: "bg-teal-600 text-white",
  },
  "volume-add": {
    short: "HF 없이 추가",
    title: "KRC만 추가 (HF 없음)",
    detail: "Reservoir 낮을 때 · KRC 용량만큼 Volume 증가",
    active: "bg-orange-500 text-white shadow-sm",
    card: "border-orange-300 bg-orange-50",
    badge: "bg-orange-500 text-white",
  },
}

const RESERVOIR_STATUS_TEXT: Record<ReservoirStatus, string | null> = {
  ok: null,
  low: "저수위 구간 (≤200 mL)",
  over: "Reservoir 용량 초과",
  empty: "Reservoir level 부족 · 이 변화량은 불가능",
}

// Reservoir level after a net circuit change, or null when no level was entered.
function reservoirAfter(levelText: string, volumeChangeMl: number) {
  if (levelText.trim() === "") return null
  try {
    return predictReservoirLevel(Number(levelText), volumeChangeMl)
  } catch {
    return null
  }
}

function ReservoirLine({ levelText, volumeChangeMl }: { levelText: string; volumeChangeMl: number }) {
  const r = reservoirAfter(levelText, volumeChangeMl)
  if (!r) return null
  const warn = RESERVOIR_STATUS_TEXT[r.predictedStatus]
  return (
    <p className={"mt-1 text-xs " + (warn ? "font-semibold text-red-700" : "text-slate-600")}>
      Reservoir {format(r.currentLevelMl, 0)} → {format(Math.max(0, r.predictedLevelMl), 0)} mL
      {warn && " · " + warn}
    </p>
  )
}

function isKrcMode(value: string): value is KrcInfusionMode {
  return value === "matched-uf" || value === "volume-add"
}

function ModeBadge({ mode }: { mode: KrcInfusionMode }) {
  return (
    <span className={"inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-bold " + KRC_MODE_STYLE[mode].badge}>
      {KRC_MODE_STYLE[mode].short}
    </span>
  )
}

type NumericFieldProps = {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean
  note?: string
  step?: string
  min?: string
}

function NumericField({
  id,
  label,
  value,
  onChange,
  required = false,
  note,
  step = "any",
  min,
}: NumericFieldProps) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="block min-h-5 text-xs font-semibold text-slate-700">
        {label} {required && <span className="text-red-600" aria-hidden="true">*</span>}
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        step={step}
        min={min}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        aria-required={required}
        className="h-11 text-base"
      />
      {note && <p className="text-xs text-slate-500">{note}</p>}
    </div>
  )
}

function ResultCard({
  label,
  value,
  caption,
  prominent = false,
  toneClassName,
  badge,
}: {
  label: string
  value: string
  caption?: string
  prominent?: boolean
  toneClassName?: string
  badge?: ReactNode
}) {
  const tone = toneClassName ?? (prominent ? "border-teal-200 bg-teal-50" : "border-slate-200 bg-slate-50")
  return (
    <div className={"rounded-xl border p-4 " + tone}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-600">{label}</p>
        {badge}
      </div>
      <p className={"mt-1 font-bold tabular-nums text-slate-900 " + (prominent ? "text-3xl" : "text-2xl")}>{value}</p>
      {caption && <p className="mt-1 text-xs text-slate-500">{caption}</p>}
    </div>
  )
}

function asNumber(value: string) {
  return value.trim() === "" ? Number.NaN : Number(value)
}

// AHD interventions are optional: keep inputs visually blank while
// preserving a zero change in the clinical calculation when omitted.
function asOptionalAdjustment(value: string) {
  return value.trim() === "" ? 0 : asNumber(value)
}

const format = (value: number, digits = 1) =>
  value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })

// Department-fixed value shown in the same box style as the inputs beside it.
function FixedValue({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="space-y-1.5">
      <p className="block min-h-5 text-xs font-semibold text-slate-700">{label}</p>
      <div className="flex h-11 items-center justify-between rounded-md border border-slate-200 bg-slate-100 px-3 text-base" aria-label={label + " " + value + " " + unit + " 고정값"}>
        <span className="font-bold tabular-nums text-slate-900">
          {value} <span className="text-xs font-semibold text-slate-500">{unit}</span>
        </span>
        <span className="rounded bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 ring-1 ring-slate-200">고정</span>
      </div>
    </div>
  )
}

export default function AdultHctPredictCalculator() {
  const [weight, setWeight] = useState("")
  const [bloodVolumeCoefficient, setBloodVolumeCoefficient] = useState(String(ADULT_BLOOD_VOLUME_ML_PER_KG))
  const [preHct, setPreHct] = useState("")
  const [prime, setPrime] = useState("1200")
  const [desiredPreHct, setDesiredPreHct] = useState("")
  // KRC product Hct is a department-fixed value (66% = 0.66).
  const productHct = String(KRC_PRODUCT_HCT_PERCENT)
  const [currentHct, setCurrentHct] = useState("")
  const [crystalloidAdded, setCrystalloidAdded] = useState("")
  const [fluidRemoved, setFluidRemoved] = useState("")
  const [plannedKrcUnits, setPlannedKrcUnits] = useState("")
  const [desiredOnPumpHct, setDesiredOnPumpHct] = useState("")
  // Stored as string for workspace sync; anything unknown falls back to matched HF/UF.
  const [krcModeRaw, setKrcModeRaw] = useState<string>(DEFAULT_KRC_INFUSION_MODE)
  const krcMode: KrcInfusionMode = isKrcMode(krcModeRaw) ? krcModeRaw : DEFAULT_KRC_INFUSION_MODE
  const krcStyle = KRC_MODE_STYLE[krcMode]
  const [reservoirLevel, setReservoirLevel] = useState("")

  // Patient Workspace only: shared weight/Pre Hct and saved inputs (no effect in quick mode).
  const workspaceSync = useWorkspaceSync("adult-hct", {
    weight: { value: weight, set: setWeight, patient: "weightKg" },
    preHct: { value: preHct, set: setPreHct, patient: "preHct" },
    bloodVolumeCoefficient: { value: bloodVolumeCoefficient, set: setBloodVolumeCoefficient },
    prime: { value: prime, set: setPrime },
    desiredPreHct: { value: desiredPreHct, set: setDesiredPreHct },
    currentHct: { value: currentHct, set: setCurrentHct },
    crystalloidAdded: { value: crystalloidAdded, set: setCrystalloidAdded },
    fluidRemoved: { value: fluidRemoved, set: setFluidRemoved },
    plannedKrcUnits: { value: plannedKrcUnits, set: setPlannedKrcUnits },
    desiredOnPumpHct: { value: desiredOnPumpHct, set: setDesiredOnPumpHct },
    krcMode: { value: krcModeRaw, set: setKrcModeRaw },
    reservoirLevel: { value: reservoirLevel, set: setReservoirLevel },
  })

  const preResult = useMemo(() => {
    try {
      return predictAdultPreCpbHct({
        weightKg: asNumber(weight),
        bloodVolumeCoefficientMlPerKg: asNumber(bloodVolumeCoefficient),
        preCpbHctPercent: asNumber(preHct),
        primeVolumeMl: asNumber(prime),
        productHctPercent: asNumber(productHct),
        desiredHctPercent: desiredPreHct.trim() ? asNumber(desiredPreHct) : undefined,
      })
    } catch {
      return null
    }
  }, [weight, bloodVolumeCoefficient, preHct, prime, productHct, desiredPreHct])

  const currentEstimatedVolume = useMemo(() => {
    try {
      const patientVolume = estimateAdultBloodVolumeMl(asNumber(weight), asNumber(bloodVolumeCoefficient))
      const startingPrime = asNumber(prime)
      const total = patientVolume + startingPrime
      return Number.isFinite(total) && startingPrime >= 0 && total > 0 ? total : null
    } catch {
      return null
    }
  }, [weight, bloodVolumeCoefficient, prime])

  const onPumpResult = useMemo(() => {
    if (currentEstimatedVolume === null) return null
    try {
      return predictAdultOnPumpHct({
        currentTotalVolumeMl: currentEstimatedVolume,
        currentHctPercent: asNumber(currentHct),
        krcUnits: asOptionalAdjustment(plannedKrcUnits),
        crystalloidAddedMl: asOptionalAdjustment(crystalloidAdded),
        fluidRemovedMl: asOptionalAdjustment(fluidRemoved),
        productHctPercent: asNumber(productHct),
        krcMode,
      })
    } catch {
      return null
    }
  }, [currentEstimatedVolume, currentHct, plannedKrcUnits, crystalloidAdded, fluidRemoved, productHct, krcMode])

  // Independent desired-Hct scenarios always start at the *measured* Current Hct
  // and (weight × edited coefficient) + edited priming, not after planned interventions.
  const targetResult = useMemo(() => {
    if (currentEstimatedVolume === null || !desiredOnPumpHct.trim()) return null
    try {
      return predictAdultOnPumpHct({
        currentTotalVolumeMl: currentEstimatedVolume,
        currentHctPercent: asNumber(currentHct),
        krcUnits: 0,
        crystalloidAddedMl: 0,
        fluidRemovedMl: 0,
        productHctPercent: asNumber(productHct),
        desiredHctPercent: asNumber(desiredOnPumpHct),
      })
    } catch {
      return null
    }
  }, [currentEstimatedVolume, currentHct, productHct, desiredOnPumpHct])

  // Net circuit change from the planned interventions shows up as reservoir level change.
  const reservoirNow = useMemo(() => reservoirAfter(reservoirLevel, 0), [reservoirLevel])
  // Reservoir volume arithmetic does not depend on the Hct prediction being feasible,
  // so the level forecast (and its warnings) is shown even when the Hct plan is rejected.
  const circuitChange = useMemo(() => {
    try {
      return circuitVolumeChange({
        crystalloidAddedMl: asOptionalAdjustment(crystalloidAdded),
        fluidRemovedMl: asOptionalAdjustment(fluidRemoved),
        krcUnits: asOptionalAdjustment(plannedKrcUnits),
        krcMode,
        krcVolumeMlPerUnit: KRC_VOLUME_ML_PER_UNIT,
      })
    } catch {
      return null
    }
  }, [crystalloidAdded, fluidRemoved, plannedKrcUnits, krcMode])
  const reservoirForecast = useMemo(
    () => (circuitChange ? reservoirAfter(reservoirLevel, circuitChange.totalChangeMl) : null),
    [circuitChange, reservoirLevel],
  )
  const reservoirLevelInvalid = reservoirLevel.trim() !== "" && reservoirNow === null
  const hasPlannedChange = !!circuitChange?.hasChange
  const currentHctValue = currentHct.trim() === "" ? null : asNumber(currentHct)

  const reset = () => {
    setWeight("")
    setBloodVolumeCoefficient(String(ADULT_BLOOD_VOLUME_ML_PER_KG))
    setPreHct("")
    setPrime("1200")
    setDesiredPreHct("")
    setCurrentHct("")
    setCrystalloidAdded("")
    setFluidRemoved("")
    setPlannedKrcUnits("")
    setDesiredOnPumpHct("")
    setKrcModeRaw(DEFAULT_KRC_INFUSION_MODE)
    setReservoirLevel("")
    workspaceSync.refillPatient()
  }

  return (
    <div className="space-y-5 text-slate-900">
      <Card className="border-slate-200">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2 text-xl">
              <HeartPulse className="size-5 text-teal-600" /> Adult CPB Hct Predict
            </CardTitle>
            <button
              type="button"
              onClick={reset}
              className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md border border-slate-200 px-3 text-sm text-slate-700 hover:bg-slate-50"
            >
              <RefreshCcw className="size-4" /> Reset
            </button>
          </div>
          <p className="text-sm text-slate-600">
            성인 전용 · EBV 계수 기본값 {ADULT_BLOOD_VOLUME_ML_PER_KG} mL/kg (수정 가능) · KRC 250 mL/unit. Priming은 동량 대체, 수술 중 KRC 주입은 기본 동량 HF/UF를 적용하며 HF 없이 추가하는 방식도 선택할 수 있습니다.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <h3 className="border-b pb-2 text-base font-semibold">Shared setup</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <NumericField
              id="ahd-coefficient"
              label="Blood volume coefficient (mL/kg)"
              value={bloodVolumeCoefficient}
              onChange={setBloodVolumeCoefficient}
              min="0.1"
              required
              note={`기본값 ${ADULT_BLOOD_VOLUME_ML_PER_KG} mL/kg · 필요 시 수정 가능 · 모든 성인 Hct 계산에 공통 적용`}
            />
            <NumericField id="ahd-weight" label="Weight (kg)" value={weight} onChange={setWeight} min="0.1" required />
            <NumericField id="ahd-pre-hct" label="Pre-CPB Hct (%)" value={preHct} onChange={setPreHct} min="0.1" required />
            <NumericField
              id="ahd-prime"
              label="Priming volume (mL)"
              value={prime}
              onChange={setPrime}
              min="0"
              required
              note="기본값 1,200 mL · tubing set에 따라 수정 가능"
            />
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="mb-3 text-sm font-semibold">RBC (KRC) 설정</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FixedValue label="RBC (KRC) volume (mL/unit)" value={String(KRC_VOLUME_ML_PER_UNIT)} unit="mL" />
              <FixedValue label="KRC product Hct (%)" value={String(KRC_PRODUCT_HCT_PERCENT)} unit="% (0.66)" />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Droplets className="size-5 text-teal-600" /> Pre-CPB · Prime replacement
          </CardTitle>
          <p className="text-xs text-slate-600">
            RBC를 투입하는 만큼 기존 crystalloid를 제거하므로 최종 priming volume은 변하지 않습니다.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <ResultCard
            label="CPB 시작 후 예상 Hct (%)"
            value={preResult ? format(preResult.predictedNoRbcHctPercent) + "%" : "—"}
            prominent
          />
          <NumericField
            id="ahd-pre-desired"
            label="Desired Hct (%)"
            value={desiredPreHct}
            onChange={setDesiredPreHct}
            min="0.1"
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ResultCard
              label="priming에 필요한 RBC (KRC) 양 (mL)"
              value={preResult && preResult.requiredRbcMl !== null ? format(preResult.requiredRbcMl, 0) + " mL" : "—"}
            />
            <ResultCard
              label="KRC 환산량 (unit)"
              value={preResult && preResult.requiredRbcUnits !== null ? format(preResult.requiredRbcUnits, 2) : "—"}
            />
          </div>
          {preResult && preResult.feasible && preResult.minimumWholeKrcUnits !== null && (
            <div className="rounded-xl border-2 border-teal-300 bg-teal-50 p-4" aria-live="polite">
              <p className="text-xs font-semibold text-teal-800">KRC를 1 unit씩 사용할 경우</p>
              {preResult.wholeKrcProjectedHctPercent !== null ? (
                <p className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums text-slate-900">
                  <span className="text-2xl font-bold">{preResult.minimumWholeKrcUnits} unit</span>
                  <span aria-hidden="true" className="text-xl font-bold text-teal-600">→</span>
                  <span className="text-sm font-semibold text-slate-600">예상 Hct</span>
                  <span className="text-3xl font-extrabold text-teal-700">{format(preResult.wholeKrcProjectedHctPercent)}%</span>
                </p>
              ) : (
                <p className="mt-1 text-sm font-semibold text-amber-800">
                  {preResult.minimumWholeKrcUnits} unit — 완전한 unit 용량이 priming volume을 초과함
                </p>
              )}
            </div>
          )}
          {!preResult && <p className="text-sm text-amber-700" role="status">Shared setup의 유효한 값을 입력해주세요.</p>}
          {preResult && !desiredPreHct.trim() && (
            <p className="text-sm text-slate-500">Desired Hct를 입력하면 필요한 RBC 대체 용량을 계산합니다.</p>
          )}
          {preResult && preResult.feasible === false && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
              목표 Hct에 필요한 RBC가 priming volume을 초과합니다. 고정된 prime 내 RBC 대체만으로는 달성할 수 없습니다.
              가능한 최대 예측 Hct는 {format(preResult.maximumHctWithPrimeReplacementPercent)}%입니다.
            </p>
          )}
          {preResult && (
            <p className="text-xs text-slate-500">
              Estimated blood volume: {format(preResult.patientVolumeMl, 0)} mL ·
              Final volume: {format(preResult.totalVolumeMl, 0)} mL (RBC 대체 전후 동일)
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">수술 중 Hct 계산</CardTitle>
          <p className="text-xs text-slate-600">
            실측 Hct를 기준으로 Crystalloid 추가·제거 및 KRC 주입 후 예상 Hct를 계산합니다. KRC는 1 unit당 250 mL이며, 아래에서 KRC 주입 방식(동량 HF/UF 또는 HF 없이 추가)을 선택합니다.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <p className="mb-2 text-xs font-semibold text-slate-700">KRC 주입 방식</p>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="KRC 주입 방식">
              {(["matched-uf", "volume-add"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={krcMode === mode}
                  onClick={() => setKrcModeRaw(mode)}
                  className={"rounded-lg px-3 py-2 text-left transition-colors " + (krcMode === mode ? KRC_MODE_STYLE[mode].active : "text-slate-600 hover:bg-white/70 hover:text-slate-900")}
                >
                  <span className="block text-sm font-bold">{KRC_MODE_STYLE[mode].title}</span>
                  <span className={"block text-[11px] " + (krcMode === mode ? "text-white/90" : "text-slate-500")}>{KRC_MODE_STYLE[mode].detail}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <NumericField id="ahd-current-hct" label="Current Hct (%)" value={currentHct} onChange={setCurrentHct} min="0.1" required />
            <NumericField id="ahd-krc-units" label="RBC (KRC) 주입 (unit)" value={plannedKrcUnits} onChange={setPlannedKrcUnits} min="0" step="1" note="정수 unit만 허용 · 1 unit = 250 mL" />
            <NumericField id="ahd-crystalloid-added" label="Crystalloid 추가 (mL)" value={crystalloidAdded} onChange={setCrystalloidAdded} min="0" />
            <NumericField id="ahd-fluid-removed" label="UF/HF 제거 (mL)" value={fluidRemoved} onChange={setFluidRemoved} min="0" note={krcMode === "matched-uf" ? "KRC 주입과 동량 HF/UF 외에 추가로 제거한 양" : "HF 없이 추가 모드 · 실제로 제거한 UF/HF 양만 입력"} />
          </div>
          <p className="text-xs text-slate-600">
            Current volume estimate: {currentEstimatedVolume === null ? "—" : format(currentEstimatedVolume, 0) + " mL"}
            {" · "}Weight × 입력한 혈액량 계수 + initial priming (실제 circulating volume과 다를 수 있음)
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-live="polite">
            <ResultCard prominent label="수술 중 예상 Hct (%)"
              toneClassName={krcStyle.card}
              badge={<ModeBadge mode={krcMode} />}
              value={onPumpResult?.plannedFeasible && onPumpResult.predictedHctPercent !== null ? format(onPumpResult.predictedHctPercent) + "%" : "—"}
              caption={onPumpResult?.hctChangePoints !== null && onPumpResult?.hctChangePoints !== undefined
                ? "현재 Hct 대비 " + (onPumpResult.hctChangePoints >= 0 ? "+" : "") + format(onPumpResult.hctChangePoints) + " %p" : undefined} />
            <ResultCard label="예상 최종 Volume (mL)"
              value={onPumpResult?.plannedFeasible ? format(onPumpResult.finalVolumeMl, 0) + " mL" : "—"}
              caption={krcMode === "matched-uf"
                ? "Crystalloid 추가 − 별도 UF/HF 제거 (KRC 주입과 동량 HF/UF는 상쇄)"
                : "Crystalloid 추가 − UF/HF 제거 + KRC 주입량 (HF 없이 Volume 증가)"} />
            {krcMode === "matched-uf" ? (
              <ResultCard label="KRC 주입에 따른 HF/UF (mL)"
                value={onPumpResult?.plannedFeasible ? format(onPumpResult.matchedKrcUfMl, 0) + " mL" : "—"}
                caption="KRC 주입량과 동량" />
            ) : (
              <ResultCard label="KRC 주입에 따른 Volume 증가 (mL)"
                value={onPumpResult?.plannedFeasible ? "+" + format(onPumpResult.krcNetVolumeMl, 0) + " mL" : "—"}
                caption="HF 없음 · reservoir 여유 용량 확인" />
            )}
            <ResultCard label="총 UF/HF 제거 (mL)"
              value={onPumpResult?.plannedFeasible ? format(onPumpResult.totalUfMl, 0) + " mL" : "—"}
              caption={krcMode === "matched-uf" ? "KRC 동량 HF/UF + 별도로 입력한 제거량" : "별도로 입력한 제거량만 (KRC 동량 HF/UF 없음)"} />
          </div>
          <div className="grid grid-cols-1 items-start gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-[230px_1fr]">
            <div className="order-2 flex justify-center sm:order-1">
              <ReservoirVisual
                currentLevelMl={reservoirNow?.currentLevelMl ?? null}
                predictedLevelMl={reservoirForecast?.predictedLevelMl ?? null}
                currentHctPercent={currentHctValue !== null && Number.isFinite(currentHctValue) ? currentHctValue : null}
                predictedHctPercent={onPumpResult?.plannedFeasible ? onPumpResult.predictedHctPercent : null}
                predictedStatus={reservoirForecast?.predictedStatus ?? null}
              />
            </div>
            <div className="order-1 space-y-3 sm:order-2">
              <NumericField id="ahd-reservoir-level" label="Reservoir level (mL)" value={reservoirLevel} onChange={setReservoirLevel} min="0"
                note="선택 입력 · 현재 reservoir 눈금 값" />
              {reservoirLevelInvalid && <p className="text-xs text-amber-800" role="alert">Reservoir level은 0 이상의 숫자로 입력해주세요.</p>}
              {reservoirNow && (
                <dl className="space-y-1.5 text-sm" aria-live="polite">
                  <div className="flex items-center justify-between gap-3">
                    <dt className="whitespace-nowrap text-slate-600">현재 level</dt>
                    <dd className="flex flex-wrap items-center justify-end gap-x-2 font-semibold tabular-nums">
                      {currentHctValue !== null && Number.isFinite(currentHctValue) && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-slate-500">
                          <span className="inline-block size-3 rounded-full ring-1 ring-black/10" style={{ backgroundColor: hctToBloodColor(currentHctValue) }} />
                          Hct {format(currentHctValue)}%
                        </span>
                      )}
                      {format(reservoirNow.currentLevelMl, 0)} mL
                    </dd>
                  </div>
                  {circuitChange && (
                    <>
                      {circuitChange.crystalloidAddedMl > 0 && (
                        <div className="flex justify-between gap-3 text-xs text-slate-500"><span>Crystalloid 추가</span><span className="tabular-nums">+{format(circuitChange.crystalloidAddedMl, 0)} mL</span></div>
                      )}
                      {circuitChange.fluidRemovedMl > 0 && (
                        <div className="flex justify-between gap-3 text-xs text-slate-500"><span>UF/HF 제거</span><span className="tabular-nums">−{format(circuitChange.fluidRemovedMl, 0)} mL</span></div>
                      )}
                      {circuitChange.krcAddedMl > 0 && (
                        <div className="flex justify-between gap-3 text-xs text-slate-500">
                          <span>KRC {circuitChange.krcUnits} unit {krcMode === "matched-uf" ? "(동량 HF/UF로 상쇄)" : "(HF 없음)"}</span>
                          <span className="tabular-nums">{krcMode === "matched-uf" ? "±0" : "+" + format(circuitChange.krcNetVolumeMl, 0)} mL</span>
                        </div>
                      )}
                    </>
                  )}
                  {reservoirForecast && hasPlannedChange && (
                    <div className={"flex items-center justify-between gap-3 border-t pt-1.5 " + (RESERVOIR_STATUS_TEXT[reservoirForecast.predictedStatus] ? "text-red-700" : "")}>
                      <dt className="whitespace-nowrap font-semibold">예상 level</dt>
                      <dd className="flex flex-wrap items-center justify-end gap-x-2 text-lg font-bold tabular-nums">
                        {onPumpResult?.predictedHctPercent != null && (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-slate-500">
                            <span className="inline-block size-3 rounded-full ring-1 ring-black/10" style={{ backgroundColor: hctToBloodColor(onPumpResult.predictedHctPercent) }} />
                            Hct {format(onPumpResult.predictedHctPercent)}%
                          </span>
                        )}
                        {format(Math.max(0, reservoirForecast.predictedLevelMl), 0)} mL
                        <span className="text-xs font-semibold text-slate-500">
                          ({reservoirForecast.volumeChangeMl >= 0 ? "+" : "−"}{format(Math.abs(reservoirForecast.volumeChangeMl), 0)})
                        </span>
                      </dd>
                    </div>
                  )}
                </dl>
              )}
              {reservoirForecast && RESERVOIR_STATUS_TEXT[reservoirForecast.predictedStatus] && (
                <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs font-semibold text-red-800" role="alert">
                  {RESERVOIR_STATUS_TEXT[reservoirForecast.predictedStatus]}
                </p>
              )}
              {reservoirNow && krcMode === "matched-uf" && (circuitChange?.krcAddedMl ?? 0) > 0 && (
                <p className="text-xs text-slate-500">
                  동량 HF/UF 모드: KRC를 먼저 주입하면 HF가 따라잡기 전까지 일시적으로 최대 +{format(circuitChange!.krcAddedMl, 0)} mL 올라갈 수 있습니다.
                </p>
              )}
              <p className="text-xs text-slate-500">
                순수 circuit volume 변화가 모두 reservoir level에 반영된다고 가정한 근사입니다. 환자 쪽 volume shift, suction 회수, drainage 변화는 반영하지 않습니다. 혈액 색은 Hct에 따른 시각적 표현입니다.
              </p>
            </div>
          </div>
          <section aria-labelledby="ahd-target-heading" className="space-y-4 rounded-2xl border-2 border-indigo-200 bg-indigo-50/50 p-4 sm:p-5">
            <div className="border-b border-indigo-200 pb-3">
              <h3 id="ahd-target-heading" className="text-lg font-bold text-indigo-950 sm:text-xl">목표 Hct 맞추기</h3>
              <p className="mt-1 text-xs font-medium text-indigo-700">별도 계산 · 위의 수술 중 변경값과 독립적</p>
            </div>
            <div className="space-y-1.5">
              <NumericField id="ahd-pump-desired" label="Desired Hct (%)" value={desiredOnPumpHct} onChange={setDesiredOnPumpHct} min="0.1" />
              {currentHct.trim() === "" ? (
                <p className="text-xs font-medium text-amber-700" role="note">
                  ※ 위 &lsquo;수술 중 Hct 계산&rsquo;의 Current Hct (%)를 먼저 입력해야 계산됩니다.
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  기준: 위 &lsquo;수술 중 Hct 계산&rsquo;의 Current Hct {currentHct}% 사용
                </p>
              )}
            </div>
            <p className="text-xs text-slate-600">
              목표 계산은 위의 KRC 주입·Crystalloid 변경 시뮬레이션과 별개입니다.
              Current Hct와 기본 순환혈액량 (Weight × 입력한 혈액량 계수 + priming)을 그대로 사용합니다.
            </p>
            {targetResult && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-live="polite">
                <div className={"rounded-xl border-2 p-4 " + KRC_MODE_STYLE["matched-uf"].card}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-700">필요 KRC · 동량 HF/UF (Net volume 0)</p>
                    <ModeBadge mode="matched-uf" />
                  </div>
                  {krcMode === "matched-uf" && <p className="mt-1 text-[11px] font-semibold text-teal-700">● 현재 선택한 주입 방식</p>}
                  {targetResult.rbcOnlyReachable && targetResult.targetFeasible && targetResult.requiredKrcUnits !== null && targetResult.requiredKrcEquivalentUnits !== null && targetResult.requiredKrcExactMl !== null ? (
                    <>
                      <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                        {targetResult.requiredKrcUnits} unit
                        <span className="ml-1 text-sm font-semibold text-slate-600">({format(targetResult.requiredKrcUnits * KRC_VOLUME_ML_PER_UNIT, 0)} mL)</span>
                      </p>
                      <p className="mt-1 text-sm font-semibold text-slate-700">
                        계산값 {format(targetResult.requiredKrcEquivalentUnits, 2)} unit · {format(targetResult.requiredKrcExactMl, 0)} mL
                      </p>
                      <p className="mt-2 text-xs text-slate-600">
                        {targetResult.requiredKrcUnits} unit 주입 시 예상 Hct {format(targetResult.projectedTargetHctPercent ?? 0)}%
                        {" · "}HF/UF {format(targetResult.requiredKrcUnits * KRC_VOLUME_ML_PER_UNIT, 0)} mL 동량 제거
                        {" · "}최종 Volume {format(targetResult.baselineVolumeMl, 0)} mL
                      </p>
                      <ReservoirLine levelText={reservoirLevel} volumeChangeMl={0} />
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-amber-800">
                      {targetResult.rbcOnlyReachable === false
                        ? "현재 Hct보다 낮은 목표는 KRC 주입만으로 달성할 수 없습니다."
                        : "해당 목표는 이 모델의 volume-neutral KRC 주입 조건에서 달성할 수 없습니다."}
                    </p>
                  )}
                </div>
                <div className={"rounded-xl border-2 p-4 " + KRC_MODE_STYLE["volume-add"].card}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-700">필요 KRC · HF 없이 추가 (Volume 증가)</p>
                    <ModeBadge mode="volume-add" />
                  </div>
                  {krcMode === "volume-add" && <p className="mt-1 text-[11px] font-semibold text-orange-700">● 현재 선택한 주입 방식</p>}
                  {targetResult.volumeAddReachable && targetResult.volumeAddUnits !== null && targetResult.volumeAddEquivalentUnits !== null && targetResult.volumeAddExactMl !== null ? (
                    <>
                      <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                        {targetResult.volumeAddUnits} unit
                        <span className="ml-1 text-sm font-semibold text-slate-600">({format(targetResult.volumeAddMl ?? 0, 0)} mL)</span>
                      </p>
                      <p className="mt-1 text-sm font-semibold text-slate-700">
                        계산값 {format(targetResult.volumeAddEquivalentUnits, 2)} unit · {format(targetResult.volumeAddExactMl, 0)} mL
                      </p>
                      <p className="mt-2 text-xs text-slate-600">
                        {targetResult.volumeAddUnits} unit 주입 시 예상 Hct {format(targetResult.volumeAddProjectedHctPercent ?? 0)}%
                        {" · "}Volume +{format(targetResult.volumeAddMl ?? 0, 0)} mL → {format(targetResult.volumeAddFinalVolumeMl ?? 0, 0)} mL
                      </p>
                      <ReservoirLine levelText={reservoirLevel} volumeChangeMl={targetResult.volumeAddMl ?? 0} />
                      <p className="mt-1 text-xs text-orange-800">HF 없이 KRC 용량이 그대로 추가되므로 reservoir 여유 용량을 확인하세요.</p>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-amber-800">
                      {targetResult.rbcOnlyReachable === false
                        ? "현재 Hct보다 낮은 목표는 KRC 주입만으로 달성할 수 없습니다."
                        : `HF 없이 KRC만 추가하면 KRC product Hct(${KRC_PRODUCT_HCT_PERCENT}%) 이상에는 도달할 수 없습니다.`}
                    </p>
                  )}
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:col-span-2">
                  <p className="text-xs font-semibold text-slate-700">Crystalloid 추가 또는 UF/HF 제거만 할 때 (mL)</p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                    {targetResult.fluidOnlyAdjustmentMl === null ? "—"
                      : (targetResult.fluidOnlyAdjustmentMl > 0 ? "+" : "") + format(targetResult.fluidOnlyAdjustmentMl, 0) + " mL"}
                  </p>
                  <p className="mt-2 text-xs text-slate-600">
                    {targetResult.fluidOnlyAdjustmentMl === null ? "—" : targetResult.fluidOnlyAdjustmentMl > 0
                      ? "양수 (+): Crystalloid 추가"
                      : targetResult.fluidOnlyAdjustmentMl < 0
                        ? "음수 (−): UF/HF 제거"
                        : "추가·제거가 필요하지 않습니다."}
                  </p>
                  {targetResult.fluidOnlyAdjustmentMl !== null && (
                    <ReservoirLine levelText={reservoirLevel} volumeChangeMl={targetResult.fluidOnlyAdjustmentMl} />
                  )}
                  <p className="mt-1 text-xs text-slate-500">
                    KRC 없이 적혈구량이 유지된다고 가정하며, 유체 변화량이 임상적으로 시행 가능한지를 의미하지는 않습니다.
                  </p>
                </div>
              </div>
            )}
            {desiredOnPumpHct.trim() && currentHct.trim() !== "" && !targetResult && (
              <p className="text-sm text-amber-700" role="status">Desired Hct, Current Hct, Weight, 혈액량 계수와 prime 입력값을 확인해주세요.</p>
            )}
          </section>
          {plannedKrcUnits.trim() && !Number.isSafeInteger(asNumber(plannedKrcUnits)) && (
            <p className="text-sm text-amber-800" role="alert">KRC는 0, 1, 2, 3 ... 정수 unit로 입력해주세요.</p>
          )}
          {!onPumpResult && <p className="text-sm text-amber-700" role="status">현재 Hct, Crystalloid 추가·제거량, KRC 주입 unit를 확인해주세요.</p>}
          {onPumpResult?.plannedFeasible === false && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="alert">
              UF/HF 제거 후 적혈구량이 전체 volume보다 많아 계산 조건이 성립하지 않습니다.
            </p>
          )}
          {onPumpResult?.targetFeasible === false && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="alert">
              목표 Hct에 필요한 KRC unit가 추정 volume에서 성립하지 않습니다.
            </p>
          )}
        </CardContent>
      </Card>

      <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-5 text-slate-600">
        <strong>Clinical limitations:</strong> 예상 Hct는 균일 혼합과 적혈구량 보존을 전제로 한 추정치입니다.
        EBV, 실제 circuit/reservoir volume, 혈액제제 Hct, 출혈, hemolysis, fluid shift 및 HF 효율에 따라
        실제 결과가 달라집니다. 수혈 결정 및 CPB 산소전달 평가는 실측 Hct/Hb, DO₂, 관류 상태와 임상 상황을 우선하세요.
      </p>
    </div>
  )
}

