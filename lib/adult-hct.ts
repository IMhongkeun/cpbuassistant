"use strict"

// AHD adult CPB defaults: editable EBV coefficient 65 mL/kg; KRC 250 mL per unit.
// Pre-CPB: KRC replaces crystalloid within a fixed priming volume.
// On-pump: KRC addition is matched 1:1 by RBC-free HF/UF volume by default
// ("matched-uf"). With a low reservoir level the KRC can instead be given
// without HF ("volume-add"), so the KRC volume is added to the circuit.
// Separately entered crystalloid and fluid removal change total volume.
// Simplified red-cell mass balance; verify against actual measured Hct and volumes.
export const ADULT_BLOOD_VOLUME_ML_PER_KG = 65
export const KRC_VOLUME_ML_PER_UNIT = 250
// Department standard: KRC product Hct 66% (0.66), fixed like the 250 mL unit volume.
export const KRC_PRODUCT_HCT_PERCENT = 66

export type AdultPreCpbInputs = {
  weightKg: number
  bloodVolumeCoefficientMlPerKg?: number
  preCpbHctPercent: number
  primeVolumeMl: number
  productHctPercent: number
  desiredHctPercent?: number
}

// "matched-uf": KRC volume removed again by equal HF/UF (net volume 0).
// "volume-add": KRC given without HF, circulating volume rises by the KRC volume.
export type KrcInfusionMode = "matched-uf" | "volume-add"
export const DEFAULT_KRC_INFUSION_MODE: KrcInfusionMode = "matched-uf"

export type AdultOnPumpInputs = {
  currentTotalVolumeMl: number
  currentHctPercent: number
  krcUnits: number
  crystalloidAddedMl: number
  fluidRemovedMl: number
  productHctPercent: number
  desiredHctPercent?: number
  krcMode?: KrcInfusionMode
}

function positive(value: number, field: string) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(field + " must be greater than zero.")
  return value
}
function nonnegative(value: number, field: string) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(field + " must be zero or greater.")
  return value
}
function percent(value: number, field: string) {
  if (!Number.isFinite(value) || value <= 0 || value > 100) {
    throw new RangeError(field + " must be greater than zero and no more than 100%.")
  }
  return value / 100
}

export function estimateAdultBloodVolumeMl(
  weightKg: number,
  bloodVolumeCoefficientMlPerKg = ADULT_BLOOD_VOLUME_ML_PER_KG,
) {
  return positive(
    positive(weightKg, "Weight") * positive(bloodVolumeCoefficientMlPerKg, "Blood volume coefficient"),
    "Estimated blood volume",
  )
}

export function predictAdultPreCpbHct(input: AdultPreCpbInputs) {
  const patientVolumeMl = estimateAdultBloodVolumeMl(input.weightKg, input.bloodVolumeCoefficientMlPerKg)
  const preFraction = percent(input.preCpbHctPercent, "Pre-CPB Hct")
  const primeVolumeMl = nonnegative(input.primeVolumeMl, "Priming volume")
  const productFraction = percent(input.productHctPercent, "KRC product Hct")
  const totalVolumeMl = patientVolumeMl + primeVolumeMl
  const redCellMl = patientVolumeMl * preFraction
  const predictedNoRbcHctPercent = redCellMl / totalVolumeMl * 100
  const maximumHctWithPrimeReplacementPercent =
    (redCellMl + primeVolumeMl * productFraction) / totalVolumeMl * 100

  if (input.desiredHctPercent === undefined) return {
    patientVolumeMl, totalVolumeMl, predictedNoRbcHctPercent,
    maximumHctWithPrimeReplacementPercent,
    requiredRbcMl: null, requiredRbcUnits: null, minimumWholeKrcUnits: null,
    wholeKrcProjectedHctPercent: null, feasible: null
  }

  const target = percent(input.desiredHctPercent, "Desired Hct")
  // Fixed prime denominator: KRC volume replaces the same crystalloid volume.
  const requiredRbcMl = Math.max(0, (target * totalVolumeMl - redCellMl) / productFraction)
  const requiredRbcUnits = requiredRbcMl / KRC_VOLUME_ML_PER_UNIT
  const minimumWholeKrcUnits = Math.ceil(Math.max(0, requiredRbcUnits - 1e-10))
  const feasible = requiredRbcMl <= primeVolumeMl + 1e-8
  const wholeKrcFitsPrime = minimumWholeKrcUnits * KRC_VOLUME_ML_PER_UNIT <= primeVolumeMl + 1e-8
  return {
    patientVolumeMl, totalVolumeMl, predictedNoRbcHctPercent,
    maximumHctWithPrimeReplacementPercent, requiredRbcMl, requiredRbcUnits,
    minimumWholeKrcUnits, feasible,
    wholeKrcProjectedHctPercent: feasible && wholeKrcFitsPrime
      ? (redCellMl + minimumWholeKrcUnits * KRC_VOLUME_ML_PER_UNIT * productFraction) / totalVolumeMl * 100
      : null
  }
}

export function predictAdultOnPumpHct(input: AdultOnPumpInputs) {
  const baselineVolumeMl = positive(input.currentTotalVolumeMl, "Estimated current CPB volume")
  const currentFraction = percent(input.currentHctPercent, "Current Hct")
  const productFraction = percent(input.productHctPercent, "KRC product Hct")
  const krcUnits = nonnegative(input.krcUnits, "KRC units")
  if (!Number.isSafeInteger(krcUnits)) throw new RangeError("KRC units must be whole numbers.")
  const crystalloidAddedMl = nonnegative(input.crystalloidAddedMl, "Crystalloid addition")
  const fluidRemovedMl = nonnegative(input.fluidRemovedMl, "Fluid removal")
  const krcMode: KrcInfusionMode = input.krcMode ?? DEFAULT_KRC_INFUSION_MODE
  if (krcMode !== "matched-uf" && krcMode !== "volume-add") throw new RangeError("Unknown KRC infusion mode.")
  const krcAddedMl = krcUnits * KRC_VOLUME_ML_PER_UNIT
  const matchedKrcUfMl = krcMode === "matched-uf" ? krcAddedMl : 0
  // Volume the KRC itself leaves in the circuit (0 when matched HF/UF removes it).
  const krcNetVolumeMl = krcAddedMl - matchedKrcUfMl
  const totalUfMl = matchedKrcUfMl + fluidRemovedMl
  const netCrystalloidChangeMl = crystalloidAddedMl - fluidRemovedMl

  // Matched mode: KRC volume and matched UF cancel. Volume-add mode: KRC volume stays.
  const finalVolumeMl = baselineVolumeMl + netCrystalloidChangeMl + krcNetVolumeMl
  if (finalVolumeMl <= 0) throw new RangeError("Final circulating volume must be positive.")
  const baselineRedCellMl = baselineVolumeMl * currentFraction
  const finalRedCellMl = baselineRedCellMl + krcAddedMl * productFraction
  const plannedFeasible = finalRedCellMl <= finalVolumeMl + 1e-8
  const predictedHctPercent = plannedFeasible ? finalRedCellMl / finalVolumeMl * 100 : null

  // Target helper: two *independent* scenarios from the measured Current Hct,
  // using EBV + priming as the baseline. Planned KRC/crystalloid changes above
  // must not be included in either target recommendation.
  let requiredKrcUnits: number | null = null
  let requiredKrcMl: number | null = null
  let requiredKrcExactMl: number | null = null
  let requiredKrcEquivalentUnits: number | null = null
  let projectedTargetHctPercent: number | null = null
  let targetFeasible: boolean | null = null
  let rbcOnlyReachable: boolean | null = null
  let fluidOnlyAdjustmentMl: number | null = null
  let fluidOnlyFinalVolumeMl: number | null = null
  let volumeAddReachable: boolean | null = null
  let volumeAddExactMl: number | null = null
  let volumeAddEquivalentUnits: number | null = null
  let volumeAddUnits: number | null = null
  let volumeAddMl: number | null = null
  let volumeAddFinalVolumeMl: number | null = null
  let volumeAddProjectedHctPercent: number | null = null
  if (input.desiredHctPercent !== undefined) {
    const target = percent(input.desiredHctPercent, "Desired Hct")

    // KRC-only target: each transfused product volume is offset by equal UF,
    // so the denominator remains the INITIAL estimated CPB volume.
    rbcOnlyReachable = target >= currentFraction - 1e-10
    if (rbcOnlyReachable) {
      requiredKrcExactMl = Math.max(0, (target * baselineVolumeMl - baselineRedCellMl) / productFraction)
      requiredKrcEquivalentUnits = requiredKrcExactMl / KRC_VOLUME_ML_PER_UNIT
      // Whole units are a separate practical estimate, not the exact target dose.
      requiredKrcUnits = Math.ceil(Math.max(0, requiredKrcEquivalentUnits - 1e-10))
      requiredKrcMl = requiredKrcUnits * KRC_VOLUME_ML_PER_UNIT
      const targetRedCellMl = baselineRedCellMl + requiredKrcMl * productFraction
      targetFeasible = targetRedCellMl <= baselineVolumeMl + 1e-8
      projectedTargetHctPercent = targetFeasible ? targetRedCellMl / baselineVolumeMl * 100 : null
    } else {
      targetFeasible = false
    }

    // KRC-only target WITHOUT HF (low reservoir): KRC volume is added, so
    // T = (Hc·V + p·x) / (V + x)  →  x = V·(T − Hc) / (p − T). Needs T < p.
    if (target < currentFraction - 1e-10) {
      volumeAddReachable = false
    } else if (target >= productFraction - 1e-10) {
      volumeAddReachable = false
    } else {
      volumeAddReachable = true
      volumeAddExactMl = Math.max(0, baselineVolumeMl * (target - currentFraction) / (productFraction - target))
      volumeAddEquivalentUnits = volumeAddExactMl / KRC_VOLUME_ML_PER_UNIT
      volumeAddUnits = Math.ceil(Math.max(0, volumeAddEquivalentUnits - 1e-10))
      volumeAddMl = volumeAddUnits * KRC_VOLUME_ML_PER_UNIT
      volumeAddFinalVolumeMl = baselineVolumeMl + volumeAddMl
      volumeAddProjectedHctPercent =
        (baselineRedCellMl + volumeAddMl * productFraction) / volumeAddFinalVolumeMl * 100
    }

    // Crystalloid-only target: preserve the measured baseline red-cell mass.
    // Signed delta > 0 means add crystalloid; delta < 0 means remove water.
    fluidOnlyFinalVolumeMl = baselineRedCellMl / target
    fluidOnlyAdjustmentMl = fluidOnlyFinalVolumeMl - baselineVolumeMl
    if (Math.abs(fluidOnlyAdjustmentMl) < 1e-8) fluidOnlyAdjustmentMl = 0
  }
  return {
    krcMode, baselineVolumeMl, finalVolumeMl, krcUnits, krcAddedMl,
    matchedKrcUfMl, krcNetVolumeMl, crystalloidAddedMl, fluidRemovedMl, totalUfMl, netCrystalloidChangeMl,
    predictedHctPercent,
    hctChangePoints: predictedHctPercent === null ? null : predictedHctPercent - input.currentHctPercent,
    plannedFeasible, requiredKrcUnits, requiredKrcMl,
    requiredKrcExactMl, requiredKrcEquivalentUnits, rbcOnlyReachable,
    requiredMatchedUfMl: requiredKrcMl, projectedTargetHctPercent, targetFeasible,
    fluidOnlyAdjustmentMl, fluidOnlyFinalVolumeMl,
    volumeAddReachable, volumeAddExactMl, volumeAddEquivalentUnits, volumeAddUnits,
    volumeAddMl, volumeAddFinalVolumeMl, volumeAddProjectedHctPercent
  }
}

