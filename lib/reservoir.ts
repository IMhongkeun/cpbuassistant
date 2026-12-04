"use strict"

// Venous reservoir helpers for the adult on-pump Hct calculator.
// Simplified: every net circuit volume change (crystalloid, UF/HF, KRC without HF)
// is assumed to appear as a reservoir level change. Patient-side volume shifts,
// suction return and drainage changes are not modelled.

// Scale of the department hard-shell reservoir, approximated from its printed
// graduation marks (yellow low-level marks up to 200 mL, top mark 4,500 mL).
export const RESERVOIR_CAPACITY_ML = 4500
export const RESERVOIR_LOW_LEVEL_ML = 200

// Printed graduation (mL) → relative height on the reservoir body (0 = bottom, 1 = top mark).
// The cone at the bottom makes the low-volume marks spread out; reference only.
export const RESERVOIR_SCALE: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [25, 0.014],
  [50, 0.056],
  [75, 0.08],
  [100, 0.11],
  [200, 0.147],
  [500, 0.21],
  [1000, 0.33],
  [1500, 0.44],
  [2000, 0.54],
  [2500, 0.63],
  [3000, 0.73],
  [3500, 0.83],
  [4000, 0.92],
  [4500, 1],
]

// Type-only import: erased at runtime, so this module stays dependency-free.
import type { KrcInfusionMode } from "./adult-hct"

export type ReservoirStatus = "empty" | "low" | "ok" | "over"

/** Relative fill height (0–1) for a reservoir volume, clamped to the printed scale. */
export function reservoirHeightFraction(volumeMl: number) {
  if (!Number.isFinite(volumeMl) || volumeMl <= 0) return 0
  if (volumeMl >= RESERVOIR_CAPACITY_ML) return 1
  for (let i = 1; i < RESERVOIR_SCALE.length; i++) {
    const [v1, h1] = RESERVOIR_SCALE[i]
    if (volumeMl <= v1) {
      const [v0, h0] = RESERVOIR_SCALE[i - 1]
      return h0 + (h1 - h0) * (volumeMl - v0) / (v1 - v0)
    }
  }
  return 1
}

export function reservoirStatus(levelMl: number): ReservoirStatus {
  if (levelMl < 0) return "empty"
  if (levelMl <= RESERVOIR_LOW_LEVEL_ML) return "low"
  if (levelMl > RESERVOIR_CAPACITY_ML) return "over"
  return "ok"
}

/** Predicted level after a net circuit volume change (mL; + adds, − removes). */
export function predictReservoirLevel(currentLevelMl: number, volumeChangeMl: number) {
  if (!Number.isFinite(currentLevelMl) || currentLevelMl < 0) {
    throw new RangeError("Reservoir level must be zero or greater.")
  }
  if (!Number.isFinite(volumeChangeMl)) throw new RangeError("Volume change must be a number.")
  const predictedLevelMl = currentLevelMl + volumeChangeMl
  return {
    currentLevelMl,
    volumeChangeMl,
    predictedLevelMl,
    currentStatus: reservoirStatus(currentLevelMl),
    predictedStatus: reservoirStatus(predictedLevelMl),
  }
}

/**
 * Net circuit volume change from the planned interventions. Pure volume arithmetic,
 * independent of whether the Hct prediction is physically feasible, so reservoir
 * warnings still appear when the Hct model rejects the plan.
 */
export function circuitVolumeChange(input: {
  crystalloidAddedMl: number
  fluidRemovedMl: number
  krcUnits: number
  krcMode: KrcInfusionMode
  krcVolumeMlPerUnit: number
}) {
  const { crystalloidAddedMl, fluidRemovedMl, krcUnits, krcMode, krcVolumeMlPerUnit } = input
  if (!Number.isFinite(crystalloidAddedMl) || crystalloidAddedMl < 0) throw new RangeError("Crystalloid addition must be zero or greater.")
  if (!Number.isFinite(fluidRemovedMl) || fluidRemovedMl < 0) throw new RangeError("Fluid removal must be zero or greater.")
  if (!Number.isSafeInteger(krcUnits) || krcUnits < 0) throw new RangeError("KRC units must be whole numbers.")
  const krcAddedMl = krcUnits * krcVolumeMlPerUnit
  const krcNetVolumeMl = krcMode === "volume-add" ? krcAddedMl : 0
  return {
    crystalloidAddedMl,
    fluidRemovedMl,
    krcUnits,
    krcAddedMl,
    krcNetVolumeMl,
    totalChangeMl: crystalloidAddedMl - fluidRemovedMl + krcNetVolumeMl,
    hasChange: crystalloidAddedMl > 0 || fluidRemovedMl > 0 || krcAddedMl > 0,
  }
}

// Blood colour by Hct: diluted blood is a brighter red, concentrated blood darker.
// Visual cue only — not a colorimetric measurement.
const LIGHT_BLOOD = [214, 64, 64] as const // ~Hct 15%
const DARK_BLOOD = [96, 10, 22] as const // ~Hct 45%
export const BLOOD_COLOR_HCT_RANGE = [15, 45] as const

export function hctToBloodColor(hctPercent: number) {
  const [lo, hi] = BLOOD_COLOR_HCT_RANGE
  const t = Number.isFinite(hctPercent) ? Math.min(1, Math.max(0, (hctPercent - lo) / (hi - lo))) : 0
  const channel = (i: number) => Math.round(LIGHT_BLOOD[i] + (DARK_BLOOD[i] - LIGHT_BLOOD[i]) * t)
  return "#" + [0, 1, 2].map((i) => channel(i).toString(16).padStart(2, "0")).join("")
}
