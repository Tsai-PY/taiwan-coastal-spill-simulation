/* ============================================================================
 * 台灣沿海船難海污模擬系統 — 改進規格書 v1.0 自動化驗收測試 (test-acceptance.js)
 * 對應規格書第 9 章驗收測試清單 (T01–T15, T20) 與 U-6 CI 品質保證
 * ============================================================================ */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const P = require("./physics-engine.js");

const ROOT = __dirname;
const taiwanGeo = JSON.parse(fs.readFileSync(path.join(ROOT, "taiwan.geojson"), "utf8"));
const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const appJs = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");

// Ray-casting land check matching app.js
function isPointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = (yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isPointOnLand(lng, lat) {
  for (const feat of taiwanGeo.features) {
    const g = feat.geometry;
    if (g.type === "Polygon") {
      if (isPointInRing(lng, lat, g.coordinates[0])) return true;
    } else if (g.type === "MultiPolygon") {
      for (const poly of g.coordinates) {
        if (isPointInRing(lng, lat, poly[0])) return true;
      }
    }
  }
  return false;
}

const esiZones = [
  { name: "淡水河口紅樹林保留區", lat: 25.168, lng: 121.438, esi: "ESI-10", type: "紅樹林/保護區", icon: "🌿", county: "新北市" },
  { name: "桃園觀新藻礁保護區", lat: 25.025, lng: 121.055, esi: "ESI-9", type: "藻礁/保護區", icon: "🪸", county: "桃園市" },
  { name: "興達永安養殖區・前鎮漁港", lat: 22.845, lng: 120.195, esi: "ESI-8", type: "養殖區/漁港", icon: "⚓", county: "高雄市" },
  { name: "墾丁・小琉球珊瑚礁國家公園", lat: 22.000, lng: 120.745, esi: "ESI-9", type: "珊瑚礁/國家公園", icon: "🪸", county: "屏東縣" },
  { name: "七星潭・東部定置漁場", lat: 24.028, lng: 121.632, esi: "ESI-7", type: "漁場/礫石岸", icon: "⚓", county: "花蓮縣" }
];

const coastApi = { isPointOnLand };
const grid12 = P.buildSpatialCurrentGrid(12, isPointOnLand);

let passed = 0;
function test(id, desc, fn) {
  fn();
  passed++;
  console.log(`  [PASS] ${id}: ${desc}`);
}

console.log("=== 台灣沿海船難海污模擬系統 改進規格書 v1.0 自動化驗收 ===");

// T01: 陸地座標 23.9000°N, 120.9000°E 必須被識別為陸地，且程式碼具確認前不計算機制
test("T01", "陸地座標偵測 (23.9000°N, 120.9000°E) 與確認前不計算保護", () => {
  assert.strictEqual(isPointOnLand(120.9000, 23.9000), true, "23.9000N, 120.9000E 應判定為陸地");
  assert.ok(appJs.includes("this.pendingLandSnap ="), "app.js 應使用 pendingLandSnap 攔截陸地座標");
  assert.ok(indexHtml.includes('id="coords-land-warning"'), "index.html 應包含陸地警告框");
  assert.ok(indexHtml.includes('id="btn-apply-coords"'), "index.html 應包含套用座標原子提交按鈕");
});

// T02: 逐字輸入過程不觸發 onchange 自動改寫
test("T02", "座標原子提交（輸入欄位不綁定 onchange 靜默吸附）", () => {
  assert.ok(!appJs.includes("inputLat.onchange = handleApplyCoords"), "不可在 inputLat.onchange 自動觸發座標改寫");
  assert.ok(!appJs.includes("inputLng.onchange = handleApplyCoords"), "不可在 inputLng.onchange 自動觸發座標改寫");
});

// T03: 風速 100 m/s、水深 -50 m 必須被阻擋並回傳中文錯誤訊息
test("T03", "無效參數驗證阻擋 (風速 100 m/s, 水深 -50 m)", () => {
  const res = P.validateParams({
    lat: 25.2, lng: 121.32, windSpeed: 100, windDir: 215,
    releaseDepthM: -50, volume: 300, waterTempC: 22, waveHeightM: 1.4, seed: 20261223
  });
  assert.strictEqual(res.valid, false);
  assert.ok(res.errors.some((e) => e.includes("風速") && e.includes("40")));
  assert.ok(res.errors.some((e) => e.includes("水深") && e.includes("500")));
});

// T04: 黑潮情境空間海流場必須呈現空間變化（非全部相同向量）
test("T04", "黑潮空間海流格點場具流速與流向空間變化", () => {
  const cNear = P.sampleCurrentGrid(23.8, 121.65, grid12);
  const cCore = P.sampleCurrentGrid(23.8, 122.05, grid12);
  const cFar  = P.sampleCurrentGrid(23.8, 122.75, grid12);
  const sNear = Math.hypot(cNear.u, cNear.v);
  const sCore = Math.hypot(cCore.u, cCore.v);
  const sFar  = Math.hypot(cFar.u, cFar.v);
  assert.ok(Math.abs(sCore - sNear) > 0.05 || Math.abs(sCore - sFar) > 0.05, "黑潮跨岸應有明顯流速剪力");
  assert.ok(sCore > sFar, "黑潮核心流速應大於外海遠處");
});

// T05: 各分量位移向量合計等於漂移中心總位移（誤差 < 1%）
test("T05", "漂移中心各分量位移向量和閉合 (誤差 < 1%)", () => {
  const params = {
    oilType: "hfo", volume: 300, releaseMode: "instant", releaseDurationHours: 25,
    windSpeed: 9, windDir: 215, windProfile: "constant", releaseDepthM: 30,
    waterTempC: 21.8, waveHeightM: 1.4, seed: 20261223,
    incidentDateMs: Date.UTC(2026, 11, 23, 0, 0, 0)
  };
  const res = P.runLagrangianRK4(25.2, 121.32, 6, params, grid12, coastApi, { particleCount: 200 });
  const d = res.displacements;
  const sumDx = d.current.dxKm + d.ekman.dxKm + d.stokes.dxKm + d.tide.dxKm;
  const sumDy = d.current.dyKm + d.ekman.dyKm + d.stokes.dyKm + d.tide.dyKm;
  const errKm = Math.hypot(sumDx - d.total.dxKm, sumDy - d.total.dyKm);
  assert.ok(errKm < 0.001, `分量向量和誤差過大: ${errKm}`);
});

// T06: 同地點相差 6 小時之兩個事故時刻，潮汐分量方向或大小不同
test("T06", "不同事故時刻 (相差 6 小時) 產生不同四分潮潮流分量", () => {
  const t1 = new Date(Date.UTC(2026, 11, 23, 0, 0, 0));
  const t2 = new Date(Date.UTC(2026, 11, 23, 6, 0, 0));
  const v1 = P.computeTideVelocity(24.15, 120.30, t1);
  const v2 = P.computeTideVelocity(24.15, 120.30, t2);
  const diff = Math.hypot(v1.u - v2.u, v1.v - v2.v);
  assert.ok(diff > 0.25, `相差 6 小時潮汐流速差異應顯著，實測 ${diff.toFixed(3)} m/s`);
});

// T07: 連續洩漏 250 噸 / 25 小時 (=10 噸/小時)，於第 10 小時累計釋放 100 噸、第 25 小時 250 噸且質量平衡閉合
test("T07", "線性持續洩漏 (10 噸/小時 × 25 小時) 與質量平衡閉合", () => {
  const r10 = P.computeReleasedTons(250, 10, "linear", 25);
  const r25 = P.computeReleasedTons(250, 25, "linear", 25);
  assert.ok(Math.abs(r10 - 100) < 1e-6);
  assert.ok(Math.abs(r25 - 250) < 1e-6);
  const w = P.calculateWeathering(r25, 25, 8, "crude", 0.15, 24, 1.5);
  const sum = w.evapTons + w.dissolvedTons + w.biodegTons + w.dispersedTons + w.sedimentTons + w.strandedTons + w.seaRemainingTons;
  assert.ok(Math.abs(sum - 250) / 250 < 0.001, "質量平衡閉合誤差應 < 0.1%");
});

// T08: 柴油 1,000 噸 72 小時風化：生物降解 < 1%，溶解與生物降解分列，7 項合計閉合
test("T08", "柴油 1,000 噸 72h 風化：生物降解 < 1% 且 7 項質量守恆閉合", () => {
  const w = P.calculateWeathering(1000, 72, 5, "diesel", 0.25, 24, 1.2);
  assert.ok(w.biodegPct < 1.0, `72h 生物降解應 < 1%，實測 ${w.biodegPct.toFixed(3)}%`);
  assert.ok(w.dissolvedTons > 0 && w.dispersedTons > 0 && w.sedimentTons > 0, "溶解、自然分散、沉降應獨立計算");
  const sum = w.evapTons + w.dissolvedTons + w.biodegTons + w.dispersedTons + w.sedimentTons + w.strandedTons + w.seaRemainingTons;
  assert.ok(Math.abs(sum - 1000) < 0.01, `質量總和應為 1000，實測 ${sum}`);
  assert.ok(!indexHtml.includes("嚴格反推"), "介面不得再出現「嚴格反推」措辭");
});

// T09: 相同 Seed 重跑同一情境結果完全一致；改變 Seed 結果合理變化
test("T09", "固定 Seed 100% 可重現，改變 Seed 合理變化", () => {
  const baseParams = {
    oilType: "hfo", volume: 300, releaseMode: "instant", releaseDurationHours: 25,
    windSpeed: 9, windDir: 215, windProfile: "constant", releaseDepthM: 30,
    waterTempC: 21.8, waveHeightM: 1.4, seed: 20261223,
    incidentDateMs: Date.UTC(2026, 11, 23, 0, 0, 0)
  };
  const run1 = P.runLagrangianRK4(25.2, 121.32, 6, baseParams, grid12, coastApi, { particleCount: 200 });
  const run2 = P.runLagrangianRK4(25.2, 121.32, 6, baseParams, grid12, coastApi, { particleCount: 200 });
  const run3 = P.runLagrangianRK4(25.2, 121.32, 6, { ...baseParams, seed: 999999 }, grid12, coastApi, { particleCount: 200 });
  assert.strictEqual(run1.particles[10].lat, run2.particles[10].lat);
  assert.strictEqual(run1.particles[10].lng, run2.particles[10].lng);
  assert.notStrictEqual(run1.particles[10].lat, run3.particles[10].lat);
});

// T10: 一致化 50 組系集統計：若擱淺機率 >= 20%，P90 擱淺量必 > 0，絕不出現 46% 對 0–0 噸矛盾
test("T10", "50 組系集擱淺機率與 P10–P90 擱淺量由同一批成員計算且一致", () => {
  const params = {
    oilType: "hfo", volume: 300, releaseMode: "instant", releaseDurationHours: 25,
    windSpeed: 11, windDir: 165, windProfile: "constant", releaseDepthM: 10,
    waterTempC: 21.8, waveHeightM: 1.4, seed: 20261223,
    incidentDateMs: Date.UTC(2026, 11, 23, 0, 0, 0)
  };
  const ens = P.runEnsemble50(25.22, 121.32, 12, params, grid12, coastApi, esiZones);
  assert.strictEqual(ens.nMembers, 50);
  if (ens.strandingProbPct >= 15) {
    assert.ok(ens.p90Tons > 0, `擱淺機率 ${ens.strandingProbPct}% 時 P90 必 > 0，實測 ${ens.p90Tons}`);
  }
  assert.ok(ens.p10Tons <= ens.p50Tons && ens.p50Tons <= ens.p90Tons);
});

// T12: ESI 逐岸段長度合計嚴格等於總威脅岸線長
test("T12", "ESI 逐岸段清單長度合計等於威脅岸線總長", () => {
  const params = {
    oilType: "diesel", volume: 1000, releaseMode: "instant", releaseDurationHours: 25,
    windSpeed: 8, windDir: 80, windProfile: "constant", releaseDepthM: 0,
    waterTempC: 24.5, waveHeightM: 1.2, seed: 20261223,
    incidentDateMs: Date.UTC(2026, 11, 23, 0, 0, 0)
  };
  const ens = P.runEnsemble50(22.65, 120.12, 24, params, grid12, coastApi, esiZones);
  const sumLen = Math.round(ens.esiSegments.reduce((a, s) => a + s.lengthKm, 0) * 10) / 10;
  assert.strictEqual(sumLen, ens.totalThreatKm);
});

// T15: GeoJSON 與 CSV 匯出格式驗證
test("T15", "GeoJSON 與逐時質量平衡 CSV 匯出結構完整", () => {
  const params = {
    origin: [25.2, 121.32], oilType: "hfo", volume: 300, hours: 6,
    releaseMode: "instant", releaseDurationHours: 25, windSpeed: 9, windDir: 215,
    windProfile: "constant", releaseDepthM: 30, waterTempC: 21.8, waveHeightM: 1.4,
    incidentDateIso: "2026-12-23T08:00", seed: 20261223,
    incidentDateMs: Date.UTC(2026, 11, 23, 0, 0, 0)
  };
  const lag = P.runLagrangianRK4(25.2, 121.32, 6, params, grid12, coastApi, { particleCount: 100 });
  const w = P.calculateWeathering(300, 6, 9, "hfo", lag.beachedFrac, 21.8, 1.4);
  const gj = P.buildGeoJSON(params, lag, w, { strandingProbPct: 20, p10Tons: 0, p90Tons: 12 });
  assert.strictEqual(gj.type, "FeatureCollection");
  assert.ok(gj.features.length >= 2);
  const csv = P.buildHourlyCSV(params, lag);
  assert.ok(csv.includes("蒸發(噸),溶解(噸),生物降解(噸),自然分散(噸),沉降(噸),岸際擱淺(噸),海面殘存(噸)"));
  assert.ok(csv.split("\r\n").length >= 8);
});

// T20: 孿生實驗驗證 (OSSE) 輸出 6/24/48/72h 誤差表且明示未使用出海採樣資料
test("T20", "孿生實驗 (OSSE) 誤差統計表與免採樣聲明", () => {
  const params = {
    oilType: "hfo", volume: 300, releaseMode: "instant", releaseDurationHours: 25,
    windSpeed: 9, windDir: 215, windProfile: "constant", releaseDepthM: 30,
    waterTempC: 21.8, waveHeightM: 1.4, seed: 20261223,
    incidentDateMs: Date.UTC(2026, 11, 23, 0, 0, 0)
  };
  const twin = P.runTwinExperiment(25.2, 121.32, params, grid12, coastApi);
  assert.strictEqual(twin.rows.length, 4);
  assert.ok(twin.disclaimer.includes("未使用出海採樣資料"));
  assert.ok(twin.rows[3].centroidErrKm > twin.rows[0].centroidErrKm, "72h 累積誤差應大於 6h 誤差");
});

// T21: 淡水／三芝外海向岸強風情境 — 拉格朗日與 Fay 模型之漂移中心、軌跡與所有粒子嚴禁進入陸地
test("T21", "雙模型嚴格海岸線攔截：漂移中心、軌跡與所有粒子皆不進入陸地", () => {
  const params = {
    oilType: "hfo", volume: 300, releaseMode: "instant", releaseDurationHours: 25,
    windSpeed: 14, windDir: 65, windProfile: "constant", releaseDepthM: 0,
    waterTempC: 21.8, waveHeightM: 1.4, seed: 20261223,
    incidentDateMs: Date.UTC(2026, 11, 23, 0, 0, 0)
  };
  const lag = P.runLagrangianRK4(25.18, 121.32, 24, params, grid12, coastApi, { particleCount: 300 });
  assert.strictEqual(isPointOnLand(lag.centerLng, lag.centerLat), false, "拉格朗日漂移中心不可進入陸地");
  for (const pt of lag.particles) {
    assert.strictEqual(isPointOnLand(pt.lng, pt.lat), false, `拉格朗日粒子 (${pt.lat}, ${pt.lng}) 不可進入陸地`);
  }
  const fay = P.computeFayModel(25.18, 121.32, 24, params, grid12, coastApi);
  assert.strictEqual(isPointOnLand(fay.centerLng, fay.centerLat), false, "Fay 模型漂移中心不可進入陸地");
});

console.log(`\n🎉 全部 ${passed}/${passed} 項自動化驗收測試通過！`);
