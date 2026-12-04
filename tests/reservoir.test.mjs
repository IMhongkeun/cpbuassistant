import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { predictAdultOnPumpHct } from "../lib/adult-hct.ts"
import {
  circuitVolumeChange,
  RESERVOIR_CAPACITY_ML,
  RESERVOIR_LOW_LEVEL_ML,
  RESERVOIR_SCALE,
  hctToBloodColor,
  predictReservoirLevel,
  reservoirHeightFraction,
  reservoirStatus,
} from "../lib/reservoir.ts"

test("reservoir scale is monotonic and spans 0 to capacity", () => {
  assert.equal(RESERVOIR_SCALE[0][0], 0)
  assert.equal(RESERVOIR_SCALE.at(-1)[0], RESERVOIR_CAPACITY_ML)
  for (let i = 1; i < RESERVOIR_SCALE.length; i++) {
    assert.ok(RESERVOIR_SCALE[i][0] > RESERVOIR_SCALE[i - 1][0])
    assert.ok(RESERVOIR_SCALE[i][1] > RESERVOIR_SCALE[i - 1][1])
  }
})

test("height fraction interpolates printed marks and clamps", () => {
  assert.equal(reservoirHeightFraction(0), 0)
  assert.equal(reservoirHeightFraction(-50), 0)
  assert.equal(reservoirHeightFraction(1000), 0.33)
  assert.ok(Math.abs(reservoirHeightFraction(750) - (0.21 + 0.12 * 0.5)) < 1e-9)
  assert.equal(reservoirHeightFraction(4500), 1)
  assert.equal(reservoirHeightFraction(6000), 1)
})

test("predicted level adds the net circuit change and flags low / over / empty", () => {
  const r = predictReservoirLevel(1200, 500)
  assert.equal(r.predictedLevelMl, 1700)
  assert.equal(r.predictedStatus, "ok")
  assert.equal(predictReservoirLevel(400, -250).predictedStatus, "low")
  assert.equal(predictReservoirLevel(4300, 500).predictedStatus, "over")
  assert.equal(predictReservoirLevel(300, -616).predictedStatus, "empty")
  assert.equal(reservoirStatus(RESERVOIR_LOW_LEVEL_ML), "low")
  assert.equal(reservoirStatus(RESERVOIR_LOW_LEVEL_ML + 1), "ok")
  assert.throws(() => predictReservoirLevel(-1, 0), RangeError)
  assert.throws(() => predictReservoirLevel(Number.NaN, 0), RangeError)
})

test("blood colour darkens as Hct rises and clamps outside the range", () => {
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16)
    return ((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255)
  }
  assert.match(hctToBloodColor(25), /^#[0-9a-f]{6}$/)
  assert.ok(lum(hctToBloodColor(20)) > lum(hctToBloodColor(28)))
  assert.ok(lum(hctToBloodColor(28)) > lum(hctToBloodColor(40)))
  assert.equal(hctToBloodColor(5), hctToBloodColor(15))
  assert.equal(hctToBloodColor(60), hctToBloodColor(45))
})

test("circuit volume change follows the KRC mode and validates inputs", () => {
  const base = { crystalloidAddedMl: 300, fluidRemovedMl: 200, krcUnits: 2, krcVolumeMlPerUnit: 250 }
  const matched = circuitVolumeChange({ ...base, krcMode: "matched-uf" })
  assert.equal(matched.krcAddedMl, 500)
  assert.equal(matched.krcNetVolumeMl, 0)
  assert.equal(matched.totalChangeMl, 100)
  const added = circuitVolumeChange({ ...base, krcMode: "volume-add" })
  assert.equal(added.krcNetVolumeMl, 500)
  assert.equal(added.totalChangeMl, 600)
  assert.equal(circuitVolumeChange({ ...base, crystalloidAddedMl: 0, fluidRemovedMl: 0, krcUnits: 0, krcMode: "matched-uf" }).hasChange, false)
  assert.throws(() => circuitVolumeChange({ ...base, krcUnits: 1.5, krcMode: "matched-uf" }), RangeError)
  assert.throws(() => circuitVolumeChange({ ...base, fluidRemovedMl: -1, krcMode: "matched-uf" }), RangeError)
})

test("reservoir deficit is still flagged when the Hct plan is infeasible", () => {
  // Codex review case: 5,750 mL, Hct 25%, reservoir 1,000 mL, UF/HF 4,500 mL.
  const hct = predictAdultOnPumpHct({
    currentTotalVolumeMl: 5750, currentHctPercent: 25, krcUnits: 0,
    crystalloidAddedMl: 0, fluidRemovedMl: 4500, productHctPercent: 66,
  })
  assert.equal(hct.plannedFeasible, false)
  const change = circuitVolumeChange({
    crystalloidAddedMl: 0, fluidRemovedMl: 4500, krcUnits: 0, krcMode: "matched-uf", krcVolumeMlPerUnit: 250,
  })
  const level = predictReservoirLevel(1000, change.totalChangeMl)
  assert.equal(level.predictedLevelMl, -3500)
  assert.equal(level.predictedStatus, "empty")
  const adult = readFileSync(new URL("../components/adult-hct-predict-calculator.tsx", import.meta.url), "utf8")
  assert.doesNotMatch(adult, /if \(!onPumpResult\?\.plannedFeasible\) return null/)
  assert.match(adult, /reservoirAfter\(reservoirLevel, circuitChange\.totalChangeMl\)/)
})
