import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import {
  ADULT_BLOOD_VOLUME_ML_PER_KG,
  KRC_VOLUME_ML_PER_UNIT,
  estimateAdultBloodVolumeMl,
  predictAdultPreCpbHct,
  predictAdultOnPumpHct,
} from "../lib/adult-hct.ts"

const near = (actual, expected) => assert.ok(
  actual !== null && Math.abs(actual - expected) < 0.00001,
  String(actual) + " != " + expected,
)

test("AHD defaults to 65 mL/kg EBV and fixed 250 mL KRC product units", () => {
  assert.equal(ADULT_BLOOD_VOLUME_ML_PER_KG, 65)
  assert.equal(KRC_VOLUME_ML_PER_UNIT, 250)
  const result = predictAdultPreCpbHct({
    weightKg: 70, preCpbHctPercent: 35, primeVolumeMl: 1200,
    productHctPercent: 66, desiredHctPercent: 30,
  })
  near(result.patientVolumeMl, 4550)
  near(result.totalVolumeMl, 5750)
  near(result.predictedNoRbcHctPercent, 4550 * 0.35 / 5750 * 100)
  near(result.requiredRbcMl, (5750 * 0.30 - 4550 * 0.35) / 0.66)
  near(result.requiredRbcUnits, result.requiredRbcMl / 250)
  assert.equal(result.minimumWholeKrcUnits, 1)
  assert.equal(result.feasible, true)
  near(result.wholeKrcProjectedHctPercent, (4550 * 0.35 + 250 * 0.66) / 5750 * 100)
})

test("edited coefficients propagate through pre-CPB and on-pump mass balance", () => {
  for (const coefficient of [55, 65, 65.5, 70, 80]) {
    const patientVolume = 70 * coefficient
    const baselineVolume = patientVolume + 1200
    const pre = predictAdultPreCpbHct({
      weightKg: 70, bloodVolumeCoefficientMlPerKg: coefficient,
      preCpbHctPercent: 35, primeVolumeMl: 1200, productHctPercent: 66,
      desiredHctPercent: 30,
    })
    near(estimateAdultBloodVolumeMl(70, coefficient), patientVolume)
    near(pre.patientVolumeMl, patientVolume)
    near(pre.totalVolumeMl, baselineVolume)
    near(pre.predictedNoRbcHctPercent, patientVolume * 35 / baselineVolume)
    // Substituting the exact RBC replacement dose must recover the requested Hct.
    near((patientVolume * 0.35 + pre.requiredRbcMl * 0.66) / baselineVolume * 100, 30)
    assert.ok(pre.wholeKrcProjectedHctPercent >= 30)

    const pump = predictAdultOnPumpHct({
      currentTotalVolumeMl: estimateAdultBloodVolumeMl(70, coefficient) + 1200,
      currentHctPercent: 24, krcUnits: 2, productHctPercent: 66,
      crystalloidAddedMl: 300, fluidRemovedMl: 200, desiredHctPercent: 30,
    })
    near(pump.finalVolumeMl, baselineVolume + 100)
    near(pump.predictedHctPercent, (baselineVolume * 0.24 + 500 * 0.66) / (baselineVolume + 100) * 100)
    near(pump.totalUfMl, 700)
    near((baselineVolume * 0.24 + pump.requiredKrcExactMl * 0.66) / baselineVolume * 100, 30)
    near(baselineVolume * 0.24 / (baselineVolume + pump.fluidOnlyAdjustmentMl) * 100, 30)
  }
})

test("coefficient defaults only when omitted; invalid explicit coefficients are rejected", () => {
  near(estimateAdultBloodVolumeMl(70), 4550)
  const base = { weightKg: 70, preCpbHctPercent: 35, primeVolumeMl: 1200, productHctPercent: 66 }
  for (const coefficient of [0, -55, Number.NaN, Infinity, -Infinity]) {
    assert.throws(() => estimateAdultBloodVolumeMl(70, coefficient), RangeError)
    assert.throws(() => predictAdultPreCpbHct({ ...base, bloodVolumeCoefficientMlPerKg: coefficient }), RangeError)
  }
  // Weight and coefficient must each be positive, even if their product is positive.
  assert.throws(() => estimateAdultBloodVolumeMl(-70, -65), RangeError)
  assert.throws(() => estimateAdultBloodVolumeMl(Number.MAX_VALUE, 65), RangeError)
})

test("KRC prime replacement is limited by fixed prime volume", () => {
  const result = predictAdultPreCpbHct({
    weightKg: 70, preCpbHctPercent: 35, primeVolumeMl: 1200,
    productHctPercent: 66, desiredHctPercent: 50,
  })
  assert.equal(result.feasible, false)
  assert.equal(result.wholeKrcProjectedHctPercent, null)
  assert.ok(result.requiredRbcMl > 1200)
})

test("pre-CPB already above target needs zero KRC", () => {
  const result = predictAdultPreCpbHct({
    weightKg: 70, preCpbHctPercent: 35, primeVolumeMl: 1200,
    productHctPercent: 66, desiredHctPercent: 25,
  })
  near(result.requiredRbcMl, 0)
  assert.equal(result.minimumWholeKrcUnits, 0)
})

test("on-pump 2 KRC units use exactly 500 mL matched HF without changing total volume", () => {
  const result = predictAdultOnPumpHct({
    currentTotalVolumeMl: 5050, currentHctPercent: 24, krcUnits: 2,
    crystalloidAddedMl: 0, fluidRemovedMl: 0, productHctPercent: 66,
  })
  near(result.krcAddedMl, 500)
  near(result.matchedKrcUfMl, 500)
  near(result.totalUfMl, 500)
  near(result.finalVolumeMl, 5050)
  near(result.predictedHctPercent, (5050 * 0.24 + 500 * 0.66) / 5050 * 100)
})

test("independent crystalloid addition/removal changes denominator only, no double-counted UF", () => {
  const result = predictAdultOnPumpHct({
    currentTotalVolumeMl: 5050, currentHctPercent: 24, krcUnits: 2,
    crystalloidAddedMl: 300, fluidRemovedMl: 200, productHctPercent: 66,
  })
  near(result.finalVolumeMl, 5150)
  near(result.matchedKrcUfMl, 500)
  near(result.totalUfMl, 700)
  near(result.predictedHctPercent, (5050 * 0.24 + 500 * 0.66) / 5150 * 100)
})

test("crystalloid alone dilutes Hct; fluid removal alone concentrates it", () => {
  const baseline = {
    currentTotalVolumeMl: 5050, currentHctPercent: 24, krcUnits: 0,
    productHctPercent: 66,
  }
  const added = predictAdultOnPumpHct({ ...baseline, crystalloidAddedMl: 500, fluidRemovedMl: 0 })
  const removed = predictAdultOnPumpHct({ ...baseline, crystalloidAddedMl: 0, fluidRemovedMl: 500 })
  near(added.predictedHctPercent, 5050 * 0.24 / 5550 * 100)
  near(removed.predictedHctPercent, 5050 * 0.24 / 4550 * 100)
  near(added.matchedKrcUfMl, 0)
  near(removed.totalUfMl, 500)
})

test("target helper is based on measured Current Hct and baseline EBV plus prime", () => {
  const result = predictAdultOnPumpHct({
    currentTotalVolumeMl: 5050, currentHctPercent: 24, krcUnits: 0,
    crystalloidAddedMl: 0, fluidRemovedMl: 0,
    productHctPercent: 66, desiredHctPercent: 30,
  })
  assert.equal(result.requiredKrcUnits, 2)
  assert.equal(result.requiredKrcMl, 500)
  near(result.requiredMatchedUfMl, 500)
  near(result.requiredKrcExactMl, (0.30 - 0.24) * 5050 / 0.66)
  near(result.requiredKrcEquivalentUnits, (0.30 - 0.24) * 5050 / 0.66 / 250)
  near(result.fluidOnlyAdjustmentMl, (5050 * 0.24) / 0.30 - 5050)
  assert.equal(result.targetFeasible, true)
  near(result.projectedTargetHctPercent, (5050 * 0.24 + 500 * 0.66) / 5050 * 100)
})

test("KRC only accepts whole units and invalid volume gets rejected", () => {
  const base = {
    currentTotalVolumeMl: 5050, currentHctPercent: 24, krcUnits: 1,
    crystalloidAddedMl: 0, fluidRemovedMl: 0, productHctPercent: 66,
  }
  assert.throws(() => predictAdultOnPumpHct({ ...base, krcUnits: 0.5 }), RangeError)
  assert.throws(() => predictAdultOnPumpHct({ ...base, krcUnits: -1 }), RangeError)
  assert.throws(() => predictAdultOnPumpHct({ ...base, crystalloidAddedMl: -100 }), RangeError)
  assert.throws(() => predictAdultOnPumpHct({ ...base, fluidRemovedMl: 5100 }), RangeError)
  assert.throws(() => predictAdultPreCpbHct({
    weightKg: 0, preCpbHctPercent: 35, primeVolumeMl: 1200, productHctPercent: 66,
  }), RangeError)
})

test("overconcentration is flagged instead of returning a Hct above 100%", () => {
  const result = predictAdultOnPumpHct({
    currentTotalVolumeMl: 5050, currentHctPercent: 90, krcUnits: 2,
    crystalloidAddedMl: 0, fluidRemovedMl: 400, productHctPercent: 66,
  })
  assert.equal(result.plannedFeasible, false)
  assert.equal(result.predictedHctPercent, null)
})

test("Desired Hct helper ignores planned KRC and crystalloid changes", () => {
  const base = {
    currentTotalVolumeMl: 3950, currentHctPercent: 23, productHctPercent: 66,
    desiredHctPercent: 30,
  }
  const unchanged = predictAdultOnPumpHct({
    ...base, krcUnits: 0, crystalloidAddedMl: 0, fluidRemovedMl: 0,
  })
  const planned = predictAdultOnPumpHct({
    ...base, krcUnits: 3, crystalloidAddedMl: 600, fluidRemovedMl: 100,
  })
  // Target result must derive from initial measured Hct and 3950 mL baseline.
  const requiredMl = (0.30 - 0.23) * 3950 / 0.66
  const fluidDelta = (3950 * 0.23) / 0.30 - 3950
  near(planned.requiredKrcExactMl, requiredMl)
  near(planned.requiredKrcEquivalentUnits, requiredMl / 250)
  near(planned.fluidOnlyAdjustmentMl, fluidDelta)
  near(planned.requiredKrcExactMl, unchanged.requiredKrcExactMl)
  near(planned.fluidOnlyAdjustmentMl, unchanged.fluidOnlyAdjustmentMl)
  assert.equal(planned.requiredKrcUnits, 2)
  near(planned.projectedTargetHctPercent, (3950 * 0.23 + 500 * 0.66) / 3950 * 100)
  near(planned.finalVolumeMl, 4450)
})

test("fluid-only adjustment returns signed positive mL for dilution and negative for concentration", () => {
  const base = {
    currentTotalVolumeMl: 3950, currentHctPercent: 23, productHctPercent: 66,
    krcUnits: 0, crystalloidAddedMl: 0, fluidRemovedMl: 0,
  }
  const higher = predictAdultOnPumpHct({ ...base, desiredHctPercent: 30 })
  const lower = predictAdultOnPumpHct({ ...base, desiredHctPercent: 20 })
  const same = predictAdultOnPumpHct({ ...base, desiredHctPercent: 23 })
  near(higher.fluidOnlyAdjustmentMl, 3950 * 0.23 / 0.30 - 3950)
  assert.ok(higher.fluidOnlyAdjustmentMl < 0)
  near(lower.fluidOnlyAdjustmentMl, 3950 * 0.23 / 0.20 - 3950)
  assert.ok(lower.fluidOnlyAdjustmentMl > 0)
  near(same.fluidOnlyAdjustmentMl, 0)
  near(same.requiredKrcExactMl, 0)
  assert.equal(same.requiredKrcUnits, 0)
  assert.equal(lower.rbcOnlyReachable, false)
  assert.equal(lower.requiredKrcExactMl, null)
})

test("invalid desired Hct is rejected", () => {
  const params = {
    currentTotalVolumeMl: 3950, currentHctPercent: 23, productHctPercent: 66,
    krcUnits: 0, crystalloidAddedMl: 0, fluidRemovedMl: 0,
  }
  assert.throws(() => predictAdultOnPumpHct({ ...params, desiredHctPercent: 0 }), RangeError)
  assert.throws(() => predictAdultOnPumpHct({ ...params, desiredHctPercent: 105 }), RangeError)
})

test("optional AHD changes start and reset blank but use zero for omitted calculations", () => {
  const component = readFileSync(
    new URL("../components/adult-hct-predict-calculator.tsx", import.meta.url), "utf8",
  )
  for (const [field, setter] of [
    ["crystalloidAdded", "setCrystalloidAdded"],
    ["fluidRemoved", "setFluidRemoved"],
    ["plannedKrcUnits", "setPlannedKrcUnits"],
  ]) {
    assert.ok(component.includes(`const [${field}, ${setter}] = useState("")`), field + " initial")
    assert.ok(component.includes(`${setter}("")`), field + " reset")
    assert.ok(component.includes(`asOptionalAdjustment(${field})`), field + " parse")
  }
  assert.ok(component.includes('value.trim() === "" ? 0 : asNumber(value)'))
  // The model already supports explicit zero; the optional blank maps to that baseline.
  const baseline = predictAdultOnPumpHct({
    currentTotalVolumeMl: 5000, currentHctPercent: 25,
    productHctPercent: 66, krcUnits: 0,
    crystalloidAddedMl: 0, fluidRemovedMl: 0,
  })
  near(baseline.predictedHctPercent, 25)
  near(baseline.finalVolumeMl, 5000)
})


test("AHD KRC settings are department-fixed: 250 mL/unit and product Hct 66% (0.66), shown in matching boxes", async () => {
  const { KRC_PRODUCT_HCT_PERCENT } = await import("../lib/adult-hct.ts")
  assert.equal(KRC_PRODUCT_HCT_PERCENT, 66)
  const adult = readFileSync(new URL("../components/adult-hct-predict-calculator.tsx", import.meta.url), "utf8")
  assert.match(adult, /const productHct = String\(KRC_PRODUCT_HCT_PERCENT\)/)
  assert.doesNotMatch(adult, /id="ahd-product-hct"/)
  assert.equal((adult.match(/<FixedValue label=/g) || []).length, 2)
  assert.match(adult, /label="Crystalloid 제거 \(mL\)"/)
  assert.doesNotMatch(adult, /수분/)
})

test("volume-add mode: KRC without HF increases volume and dilutes the KRC effect", () => {
  const base = {
    currentTotalVolumeMl: 5750, currentHctPercent: 25, krcUnits: 1,
    crystalloidAddedMl: 0, fluidRemovedMl: 0, productHctPercent: 66,
  }
  const matched = predictAdultOnPumpHct(base)
  const added = predictAdultOnPumpHct({ ...base, krcMode: "volume-add" })
  assert.equal(matched.krcMode, "matched-uf")
  near(matched.krcAddedMl, 250)
  near(matched.totalUfMl, 250)
  near(matched.krcNetVolumeMl, 0)
  near(matched.predictedHctPercent, (5750 * 0.25 + 250 * 0.66) / 5750 * 100)
  near(matched.finalVolumeMl, 5750)
  assert.equal(added.krcMode, "volume-add")
  near(added.matchedKrcUfMl, 0)
  near(added.krcNetVolumeMl, 250)
  near(added.totalUfMl, 0)
  near(added.finalVolumeMl, 6000)
  near(added.predictedHctPercent, (5750 * 0.25 + 250 * 0.66) / 6000 * 100)
  assert.ok(added.predictedHctPercent < matched.predictedHctPercent)

  const mixed = predictAdultOnPumpHct({
    ...base, krcUnits: 2, crystalloidAddedMl: 300, fluidRemovedMl: 200, krcMode: "volume-add",
  })
  near(mixed.finalVolumeMl, 5750 + 100 + 500)
  near(mixed.totalUfMl, 200)
  near(mixed.predictedHctPercent, (5750 * 0.25 + 500 * 0.66) / 6350 * 100)
  assert.throws(() => predictAdultOnPumpHct({ ...base, krcMode: "other" }), RangeError)
})

test("target helper also returns KRC units needed without HF (volume-add)", () => {
  const result = predictAdultOnPumpHct({
    currentTotalVolumeMl: 5750, currentHctPercent: 25, krcUnits: 0,
    crystalloidAddedMl: 0, fluidRemovedMl: 0, productHctPercent: 66, desiredHctPercent: 28,
  })
  const exact = 5750 * (0.28 - 0.25) / (0.66 - 0.28)
  near(result.volumeAddExactMl, exact)
  near(result.volumeAddEquivalentUnits, exact / 250)
  assert.equal(result.volumeAddReachable, true)
  assert.equal(result.volumeAddUnits, 2)
  near(result.volumeAddMl, 500)
  near(result.volumeAddFinalVolumeMl, 6250)
  near(result.volumeAddProjectedHctPercent, (5750 * 0.25 + 500 * 0.66) / 6250 * 100)
  // Substituting the exact dose recovers the target Hct.
  near((5750 * 0.25 + exact * 0.66) / (5750 + exact) * 100, 28)
  // HF-free dose is always at least the matched-HF dose for the same target.
  assert.ok(result.volumeAddExactMl >= result.requiredKrcExactMl)
  assert.equal(result.requiredKrcUnits, 2)
})

test("volume-add target: same Hct needs zero, below current or >= product Hct unreachable", () => {
  const base = {
    currentTotalVolumeMl: 5750, currentHctPercent: 25, krcUnits: 0,
    crystalloidAddedMl: 0, fluidRemovedMl: 0, productHctPercent: 66,
  }
  const same = predictAdultOnPumpHct({ ...base, desiredHctPercent: 25 })
  assert.equal(same.volumeAddUnits, 0)
  near(same.volumeAddExactMl, 0)
  const lower = predictAdultOnPumpHct({ ...base, desiredHctPercent: 20 })
  assert.equal(lower.volumeAddReachable, false)
  assert.equal(lower.volumeAddUnits, null)
  for (const desired of [66, 70]) {
    const high = predictAdultOnPumpHct({ ...base, desiredHctPercent: desired })
    assert.equal(high.volumeAddReachable, false)
    assert.equal(high.volumeAddExactMl, null)
  }
})

test("AHD UI exposes KRC infusion mode toggle and Current Hct hint for the target section", () => {
  const adult = readFileSync(new URL("../components/adult-hct-predict-calculator.tsx", import.meta.url), "utf8")
  assert.match(adult, /aria-label="KRC 주입 방식"/)
  assert.match(adult, /krcMode: \{ value: krcModeRaw, set: setKrcModeRaw \}/)
  assert.match(adult, /setKrcModeRaw\(DEFAULT_KRC_INFUSION_MODE\)/)
  assert.match(adult, /필요 KRC · HF X \(Volume 증가\)/)
  assert.match(adult, /필요 KRC · HF O \(Volume 유지\)/)
  assert.match(adult, /수술 중 Current Hct 값이 입력되어 있어야 합니다/)
  assert.doesNotMatch(adult, /현재 선택한 주입 방식/)
  assert.match(adult, /HF: hemofiltration/)
  assert.match(adult, /KRC 주입에 따른 Volume 증가 \(HF 적용 전, mL\)/)
  assert.match(adult, /KRC 주입에 따른 Volume 증가 \(mL\)/)
  assert.match(adult, /format\(onPumpResult\.krcAddedMl, 0\)/)
  assert.ok(adult.indexOf("계산상 필요 KRC") < adult.indexOf("정수 unit로 올림하면"))
})

test("AHD reservoir panel: optional level input, synced, reset, and SVG visual", () => {
  const adult = readFileSync(new URL("../components/adult-hct-predict-calculator.tsx", import.meta.url), "utf8")
  assert.match(adult, /const \[reservoirLevel, setReservoirLevel\] = useState\(""\)/)
  assert.match(adult, /reservoirLevel: \{ value: reservoirLevel, set: setReservoirLevel \}/)
  assert.match(adult, /setReservoirLevel\(""\)/)
  assert.match(adult, /id="ahd-reservoir-level"/)
  assert.match(adult, /<ReservoirVisual/)
  assert.match(adult, /circuitVolumeChange\(\{/)
  // Target cards show the reservoir change for HF-free KRC and fluid-only paths.
  assert.match(adult, /volumeChangeMl=\{targetResult\.volumeAddMl \?\? 0\}/)
  assert.match(adult, /volumeChangeMl=\{targetResult\.fluidOnlyAdjustmentMl\}/)
  const reservoirIdx = adult.indexOf('id="ahd-reservoir-level"')
  assert.ok(reservoirIdx > adult.indexOf('label="수술 중 예상 Hct (%)"'))
  assert.ok(reservoirIdx < adult.indexOf('id="ahd-pump-desired"'))
})

test("pre-CPB whole-unit KRC result is emphasized as a changing value", () => {
  const adult = readFileSync(new URL("../components/adult-hct-predict-calculator.tsx", import.meta.url), "utf8")
  assert.match(adult, /KRC를 1 unit씩 사용할 경우/)
  assert.match(adult, /text-3xl font-extrabold text-teal-700">\{format\(preResult\.wholeKrcProjectedHctPercent\)\}%/)
  assert.match(adult, /aria-live="polite"/)
})
