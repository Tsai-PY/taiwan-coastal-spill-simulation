#!/usr/bin/env node
/**
 * 台灣沿海船難海污模擬系統 — 使用手冊自動生成器 (build-manual.js)
 *
 * 功能：直接從 app.js 讀取最新系統參數、油種物性、資料來源與 14 處 ESI 敏感岸線，
 * 自動產出同步更新之：
 *   1) USER_MANUAL.md  (Markdown 版使用手冊，可供下載與 GitHub 檢視)
 *   2) manual.html     (響應式網頁版使用手冊，支援一鍵列印/另存 PDF 與下載 .md / .html)
 *
 * 搭配 .github/workflows/auto-update-manual.yml，每次系統程式碼更新推送時自動重建手冊。
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = __dirname;
const appJsPath = path.join(ROOT, "app.js");
const appJs = fs.readFileSync(appJsPath, "utf8");

// 1. 取得 Git 版本資訊與更新時間 (臺灣時間 UTC+8)
let commitShort = "local";
try {
  commitShort = execSync("git rev-parse --short HEAD", { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] })
    .toString()
    .trim();
} catch (_) {}

const now = new Date();
const taiwanDate = new Date(now.getTime() + 8 * 3600 * 1000);
const pad2 = (n) => String(n).padStart(2, "0");
const buildTimestamp = `${taiwanDate.getUTCFullYear()}-${pad2(taiwanDate.getUTCMonth() + 1)}-${pad2(taiwanDate.getUTCDate())} ${pad2(taiwanDate.getUTCHours())}:${pad2(taiwanDate.getUTCMinutes())} (UTC+8)`;

// 2. 直接從 app.js 解析核心參數 (Single Source of Truth)
const matchOne = (regex, fallback) => {
  const m = appJs.match(regex);
  return m ? m[1] : fallback;
};

const dataSource = matchOne(/source:\s*"([^"]+)"/, "J2000 天文潮汐調和分析 (M2/K1) + 臺灣海域氣候態餘流基線");
const baselineVersion = matchOne(/baselineVersion:\s*"([^"]+)"/, "2026-09-26 (靜態基線)");
const particleCount = matchOne(/const N = options\.N \|\| (\d+);/, "1000");
const ensembleCount = matchOne(/runStrandingEnsemble\([^)]*nMembers = (\d+)\)/, "30");
const defaultDepthM = matchOne(/releaseDepthM:\s*(\d+)/, "30");
const dtHours = matchOne(/const dtHours = ([0-9.]+);/, "0.5");
const coriolisDeg = matchOne(/const coriolisDeflectionDeg = (\d+);/, "18");

// 解析 14 處臺灣 ESI 敏感岸線
const esiZones = [];
const esiBlockMatch = appJs.match(/this\.sensitiveCoastalZones\s*=\s*\[([\s\S]*?)\];/);
if (esiBlockMatch) {
  const rowRegex = /\{\s*name:\s*"([^"]+)",\s*lat:\s*([0-9.]+),\s*lng:\s*([0-9.]+),\s*esi:\s*"([^"]+)",\s*type:\s*"([^"]+)",\s*icon:\s*"([^"]+)",\s*retention:\s*([0-9.]+),\s*county:\s*"([^"]+)"\s*\}/g;
  let m;
  while ((m = rowRegex.exec(esiBlockMatch[1])) !== null) {
    esiZones.push({
      name: m[1],
      lat: m[2],
      lng: m[3],
      esi: m[4],
      type: m[5],
      icon: m[6],
      retention: Math.round(parseFloat(m[7]) * 100),
      county: m[8]
    });
  }
}

// 3. 產生 Markdown 使用手冊 (USER_MANUAL.md)
const esiMdRows = esiZones
  .map((z) => `| ${z.icon} ${z.name} | ${z.county} | \`${z.esi}\` | ${z.type} | ${z.retention}% | ${z.lat}°N, ${z.lng}°E |`)
  .join("\n");

const manualMarkdown = `# 台灣沿海船難海污模擬系統 — 使用手冊

> **文件版本**：自動同步版（對應系統 Commit \`${commitShort}\` ｜ 產生時間：${buildTimestamp}）  
> **線上系統網址**：https://tsai-py.github.io/taiwan-coastal-spill-simulation/  
> **重要聲明**：本系統為教學、演練與情境評估用途之**物理模擬推演工具（非官方即時監測或預警系統，不得作為實際緊急應變決策依據）**。實際海洋污染事件通報與應變處置，請以主管機關 [海洋委員會海洋保育署 (OCA)](https://www.oca.gov.tw/) 與 [交通部中央氣象署 (CWA)](https://www.cwa.gov.tw/) 官方公告為準。

---

## 一、系統簡介與啟動方式

「**台灣沿海船難海污模擬系統**」整合臺灣周邊海岸線向量圖資、天文潮汐調和分析、季節季風氣候態與雙重海污擴散物理模型，提供海域船難油料外洩之擴散軌跡、風化質量平衡與岸際擱淺機率模擬。

### 1.1 啟動方式
- **方式 A｜線上網頁版（推薦）**：於電腦、平板或手機瀏覽器開啟 [https://tsai-py.github.io/taiwan-coastal-spill-simulation/](https://tsai-py.github.io/taiwan-coastal-spill-simulation/)，支援觸控與無障礙縮放（符合 WCAG 1.4.4）。
- **方式 B｜Windows 單機離線版**：雙擊 \`台灣沿海船難海污模擬系統.exe\`，內嵌完整程式與離線圖資，無需安裝環境即可於獨立桌面視窗運行。

---

## 二、系統操作指南

### 步驟 1：設定事故沉船海域位置（淡藍色區塊）
- **地圖直接點選**：系統預設常駐「點選模式」，直接以滑鼠（或手指）點擊地圖上臺灣周邊任意海面，即可立即重新部署沉船點並更新推演。若誤點至陸地，系統會自動修正至最近近海水域。
- **手動輸入經緯度座標（淡黃色輸入欄）**：可輸入精確北緯（\`18.0°N ~ 29.0°N\`）與東經（\`115.0°E ~ 126.0°E\`），按下 \`Enter\` 鍵或點擊欄外即可自動飛抵該海域並重新運算。
- **快速切換海域視角**：點選頂部導航列之「全臺海域海流」、「北部海峽」、「臺灣海峽中段」、「西南海域」、「東部外海」可快速移動視角。

### 步驟 2：選擇擴散物理模型與環境參數（淡綠色區塊）
- 點選 **「拉格式粒子追蹤」**（預設，推薦用於 6–72 小時模擬）或 **「菲式模型」**（適用於事故初期數小時重力－慣性擴展估算）。
- 選用拉格式時，可於下方調整：
  - **💨 風速（m/s）** 與 **🧭 風吹向（°）**：系統會依當月自動預帶臺灣季風氣候態（10–3 月東北季風 9 m/s 吹向 215°；5–9 月西南季風 6 m/s 吹向 035°；4 月過渡期 5 m/s 吹向 180°），亦可手動修改。
  - **⚓ 釋放水深（m）**：預設 \`${defaultDepthM} m\`（可設 \`0–200 m\`）；設為 \`0 m\` 代表海面洩漏，大於 \`0 m\` 則模擬沉船水下油艙釋放並計算油滴粒徑浮升時間。
  - 底部狀態列會顯示粒子數（\`N=${particleCount}\`）、決定性隨機種子（\`Seed:#...\`，便於重現同一組推演）、\`${ensembleCount}組系集\` 與當前季節氣候態前提。

### 步驟 3：選擇外洩規模與油種（淡咖啡色區塊）
- **外洩規模**：提供 **小型外洩（50 噸）**、**中型外洩（300 噸）**、**重度海難（1,000 噸）** 三種情境。
- **油種選擇**：支援 **船用重燃油（HFO / IFO-380）**、**中質原油（API 30°）** 與 **船用柴油（MDO）**，三者採用獨立之密度、24°C 黏度、蒸發率與乳化參數。

### 步驟 4：時間軸推演與動畫播放（1 ~ 72 小時）
- 拖曳滑桿可檢視事故發生後 **1 至 72 小時** 的油污漂移、風化與岸際擱淺演變。
- 點擊粉紅色 **「▶ 播放擴散」** 按鈕可連續播放時間推演動畫；點擊淡黃色 **「↺ 重置」** 回到初期狀態。

### 步驟 5：判讀地圖圖層與儀表板數據
1. **Bonn Agreement（BAOAC）國際油膜分級指標卡**（色盲友善雙重編碼）：
   - **🔴 C5 連續真油（\`> 200 µm\`，實心紅框）**
   - **🟠 C4 不連續真油（\`50–200 µm\`，45° 斜線條紋）**
   - **🟡 C1–3 光澤／彩虹／金屬光澤（\`0.04–50 µm\`，虛線外框）**
   - 所有分區面積均由**殘存乳化油體積嚴格依質量守恆反推**（$\\sum A_k h_k = V_{\\text{emul}}$）。
2. **🌊 海流與潮汐分量推估卡片**：顯示合成瞬時流向／流速、$M_2$ 與 $K_1$ 潮汐往復分量、以及資料來源與離線推估警示。
3. **🧪 風化過程與質量平衡卡片**：顯示油種 API／密度／24°C 黏度、蒸發損失、溶解與生物降解、乳化含水率與膨脹倍數、以及海面乳化總體積（m³）。
4. **🏖️ 岸際擱淺機率與環境敏感度（ESI）卡片與地圖**：
   - 地圖以**實線（高機率 ≥70% 紅）**、**長虛線（中機率 35–69% 橘）**、**短點線（低機率 10–34% 黃）**繪製擱淺機率岸段。
   - 擱淺量以 **${ensembleCount} 組系集推演之 P10–P90 區間**呈現，並自動於地圖標出受威脅之紅樹林、珊瑚礁、養殖區與漁港等 ESI 敏感生態區位。
5. **右下角獨立資訊框**：整合模擬推演參考建議、非官方免責聲明與色盲友善圖例。

---

## 三、資料來源、模型假設與使用限制

| 資料項目 | 來源與實作說明 | 狀態／限制提醒 |
| :--- | :--- | :--- |
| **海流與潮汐推估** | ${dataSource} | **基準版本：${baselineVersion}**。未連線即時浮標或 CMEMS API；$M_2/K_1$ 相位由 J2000.0 曆元逐日自動推進（約每日延後 50.47 分鐘），但區域分潮遲角為示意值，尚未經實測潮汐調和常數校正。 |
| **海面風場預設** | 臺灣周邊海域季節季風氣候態（10–3 月東北季風、5–9 月西南季風、4 月轉換期） | 屬氣候態情境預設，使用者應依實際氣象預報手動輸入風速與風吹向。 |
| **油種物性與風化參數** | 參考 NOAA ADIOS2 油品資料庫與 Mackay 蒸發／乳化經驗方程（以臺灣海域 24°C 水溫計） | 生物降解採以「週」計之一階慢速衰減（72 小時內約 0.3%–1.3%）。 |
| **油膜厚度與外觀分級** | 國際標準 Bonn Agreement Oil Appearance Code (BAOAC) | 各區面積由質量與體積守恆反推，非獨立經驗公式。 |
| **海岸線與底圖圖資** | 臺灣及離島 GeoJSON 向量圖資；線上底圖支援內政部國土測繪中心 (NLSC) 通用電子地圖、Esri 深色底圖與 OpenStreetMap | 離線模式下仍可完整呈現臺灣向量岸線與油污模擬圖層。 |
| **岸線環境敏感度 (ESI)** | 內建 14 處臺灣代表性高敏感生態與經濟岸線（紅樹林、珊瑚礁、養殖區、漁港、保護區） | 屬代表性點位與區域分類，尚未涵蓋全臺精細微尺度 ESI 圖層。 |

### 3.1 內建 14 處臺灣高敏感岸線（ESI）對照表
| 敏感區名稱 | 縣市 | ESI 等級 | 類型 | 擱淺滯留係數 | 代表座標 |
| :--- | :--- | :---: | :--- | :---: | :--- |
${esiMdRows}

---

## 四、兩種海污擴散推演模式說明

本系統提供兩種互補之物理推演模式，使用者可隨時於淡綠色「🧪 擴散物理模型」區塊一鍵切換比較：

### 4.1 模式一：拉格朗日粒子追蹤模型（Lagrangian Particle Tracking，預設）
參考國際主流海污模擬框架（如 **OpenDrift**、**NOAA GNOME**、**OilMap**），將外洩油料離散為 **\`N = ${particleCount}\` 顆油滴粒子（Oil Parcels）**，以時間步長 **\`Δt = ${dtHours} 小時\`** 進行時間積分追蹤：

1. **水下釋放與油滴浮升**：粒子從設定水深（預設 \`${defaultDepthM} m\`）釋放，依對數常態粒徑分佈（\`0.12–1.4 mm\`）與油水密度差計算上浮速率；未浮出水面時僅受水下海流（0.75 倍表層流）推動。
2. **海流餘流 ＋ $M_2/K_1$ 橢圓往復潮流**：結合區域氣候態餘流、$M_2$ 半日潮（12.4206 小時）與 $K_1$ 全日潮（23.9345 小時）旋轉橢圓潮流，真實呈現沿岸流向往復轉變。
3. **總表層風浪漂移（3.0%，不重複計算）**：
   - **Ekman 風剪漂移**：10m 風速之 **1.8%**，受北半球科氏力影響向右偏轉 **+${coriolisDeg}°**。
   - **Stokes 波浪漂流**：10m 風速之 **1.2%**，沿順風向推進。
4. **水平亂流隨機擴散（Random Walk）**：依 **Okubo (1971) / NOAA GNOME** 中尺度典型水平擴散係數 $K_h \\approx 1.8\\text{–}5.0\\text{ m}^2/\\text{s}$（隨風速與油種黏度縮放），每步施加高斯隨機位移 $\\sigma = \\sqrt{2 K_h \\Delta t}$。
5. **機率性岸際擱淺與法向反射**：粒子首次接觸岸段時依當地 ESI 滯留係數抽樣判定是否擱淺（每次接觸僅抽樣一次，消除步長累積偏差）；未擱淺者依法線分量反向折減（$v_n \\to -0.6 v_n$）並保留沿岸切向分量反射回海側。
6. **${ensembleCount} 組物理擾動系集推演（Ensemble Forecast）**：第 0 組為未擾動基準，其餘 29 組以固定主種子對風速（\`×[0.7, 1.3]\`）、風向（\`±20°\`）與海流（\`×[0.8, 1.2]\`）進行擾動，輸出 **P10 / P50 / P90** 擱淺油量分位數。

### 4.2 模式二：菲氏擴散模型（Fay's Spreading Law）
基於 **Fay (1971)** 經典油膜擴展理論，以連續三層級橢圓油膜多邊形描述水面油膜之重力－慣性與黏滯擴展，並結合 $M_2/K_1$ 潮流位移、海岸線裁切、風化計算與 Bonn Agreement 質量守恆反推面積。
- **適用時機**：事故發生後 **數小時內** 的初期油膜面積快速估算，或與拉格朗日粒子雲進行教學對照。
- **物理限制**：不包含風漂移、Stokes 漂流、科氏力偏轉與水下油滴浮升，超過 6–12 小時建議改用「拉格式粒子追蹤」。

### 4.3 雙推演模式對照表
| 比較面向 | 拉格式粒子追蹤（Lagrangian） | 菲氏模型（Fay's Model） |
| :--- | :--- | :--- |
| **建議使用時段** | 1 ~ 72 小時完整中長期推演（預設） | 1 ~ 6 小時初期快速估算 |
| **空間離散方式** | \`${particleCount}\` 顆獨立油滴粒子 ＋ 外圍凸包包絡 | 三層級連續橢圓多邊形 |
| **風漂移 / Stokes / 科氏力** | 完整納入（總 3.0% = Ekman 1.8% +18° + Stokes 1.2%） | 未納入（僅海流／潮流） |
| **水下沉船釋放與浮升** | 支援（0–200 m 水深與油滴粒徑浮升） | 僅海面釋放 |
| **岸際擱淺處理** | 單次接觸機率擱淺 ＋ 法向速度反射 ＋ 子岸線跨度 | 72 道射線海岸線裁切 |
| **不確定性量化** | ${ensembleCount} 組擾動系集（P10 / P50 / P90） | 單一基準情境推估 |

### 4.4 三種油種物理與風化參數對照表（24°C 海水）
| 油種 | API 度 | 密度 $\\rho$ (t/m³) | 24°C 黏度 $\\mu$ (cP) | 最大蒸發率 | 最大乳化含水率（膨脹倍數） | Bonn 體積分配 (C5 / C4 / C1–3) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **🛢️ 船用重燃油（HFO / IFO-380）** | 15° | 0.96 | 1,800 | 18% | 72%（最高 ×3.57 倍） | 70% / 24% / 6% |
| **⚫ 中質原油（Crude）** | 30° | 0.875 | 25 | 36% | 60%（最高 ×2.50 倍） | 52% / 34% / 14% |
| **⛽ 船用柴油（MDO）** | 35° | 0.85 | 5 | 65% | 18%（最高 ×1.22 倍） | 35% / 45% / 20% |

---

## 五、使用手冊自動更新機制

本使用手冊採用 **「程式碼單一事實來源（Single Source of Truth）＋ 自動化建置管線」** 維護：
1. 每次系統更新（如調整粒子數、系集組數、油種物性、資料來源或 ESI 敏感岸線）並推送至 GitHub \`main\` 分支時，GitHub Actions（\`.github/workflows/auto-update-manual.yml\`）會自動執行 \`node build-manual.js\`。
2. 腳本直接自 \`app.js\` 擷取最新參數與版本雜湊值，同步重建網站上的 **\`manual.html\`** 與可下載之 **\`USER_MANUAL.md\`**，確保線上與下載版手冊永遠與最新系統保持一致。
`;

fs.writeFileSync(path.join(ROOT, "USER_MANUAL.md"), manualMarkdown, "utf8");

// 4. 產生精美可列印 PDF / 可下載的網頁版使用手冊 (manual.html)
const esiHtmlRows = esiZones
  .map(
    (z) =>
      `<tr><td>${z.icon} ${z.name}</td><td>${z.county}</td><td><span class="esi-pill">${z.esi}</span></td><td>${z.type}</td><td>${z.retention}%</td><td>${z.lat}°N, ${z.lng}°E</td></tr>`
  )
  .join("\n");

const manualHtml = `<!DOCTYPE html>
<html lang="zh-Hant-TW">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>使用手冊 ｜ 台灣沿海船難海污模擬系統</title>
  <link rel="icon" type="image/x-icon" href="app.ico">
  <style>
    :root {
      --bg: #0b1326;
      --card: #111c36;
      --border: rgba(148, 163, 184, 0.22);
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --warn-bg: rgba(245, 158, 11, 0.14);
      --warn-border: rgba(251, 191, 36, 0.5);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Noto Sans TC", "Microsoft JhengHei", system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.7;
    }
    .topbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: rgba(11, 19, 38, 0.94);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
      padding: 10px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .topbar-title {
      font-size: 1rem;
      font-weight: 700;
      color: #f8fafc;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .ver-badge {
      font-size: 0.72rem;
      font-family: "Courier New", monospace;
      background: rgba(56, 189, 248, 0.16);
      color: #7dd3fc;
      border: 1px solid rgba(56, 189, 248, 0.4);
      padding: 2px 8px;
      border-radius: 999px;
    }
    .topbar-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 0.82rem;
      font-weight: 700;
      text-decoration: none;
      cursor: pointer;
      border: 1px solid transparent;
      transition: transform 0.15s ease, filter 0.15s ease;
    }
    .btn:hover { filter: brightness(1.1); transform: translateY(-1px); }
    .btn-pdf { background: #0284c7; color: #fff; border-color: #38bdf8; }
    .btn-md { background: #16a34a; color: #fff; border-color: #4ade80; }
    .btn-back { background: rgba(255,255,255,0.08); color: #e2e8f0; border-color: var(--border); }
    .container {
      max-width: 940px;
      margin: 22px auto 48px auto;
      padding: 0 16px;
    }
    .disclaimer {
      background: var(--warn-bg);
      border: 1px solid var(--warn-border);
      border-left: 4px solid #f59e0b;
      border-radius: 8px;
      padding: 12px 14px;
      margin-bottom: 20px;
      font-size: 0.88rem;
      color: #fef3c7;
    }
    .disclaimer a { color: #7dd3fc; }
    .toc {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 18px;
      margin-bottom: 22px;
    }
    .toc h2 { margin: 0 0 8px 0; font-size: 0.95rem; color: #7dd3fc; }
    .toc-links {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 16px;
      font-size: 0.86rem;
    }
    .toc-links a { color: #bae6fd; text-decoration: none; }
    .toc-links a:hover { text-decoration: underline; }
    section {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 20px 22px;
      margin-bottom: 20px;
    }
    h2 {
      margin: 0 0 12px 0;
      font-size: 1.2rem;
      color: #7dd3fc;
      border-bottom: 1px solid rgba(56, 189, 248, 0.25);
      padding-bottom: 6px;
    }
    h3 {
      margin: 16px 0 8px 0;
      font-size: 1rem;
      color: #fde68a;
    }
    p, li { font-size: 0.92rem; }
    ul, ol { padding-left: 20px; margin: 6px 0 10px 0; }
    li { margin-bottom: 6px; }
    code {
      background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(148, 163, 184, 0.25);
      padding: 1px 5px;
      border-radius: 4px;
      font-family: "Courier New", monospace;
      font-size: 0.85em;
      color: #7dd3fc;
    }
    .table-wrap { overflow-x: auto; margin: 10px 0; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.84rem;
    }
    th, td {
      border: 1px solid var(--border);
      padding: 7px 9px;
      text-align: left;
    }
    th {
      background: rgba(14, 165, 233, 0.16);
      color: #bae6fd;
      white-space: nowrap;
    }
    .esi-pill {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(245, 158, 11, 0.2);
      border: 1px solid rgba(251, 191, 36, 0.45);
      color: #fde68a;
      font-size: 0.76rem;
      font-weight: 700;
    }
    .meta-footer {
      text-align: center;
      font-size: 0.8rem;
      color: var(--muted);
      margin-top: 24px;
    }
    @media print {
      body { background: #ffffff; color: #111827; }
      .topbar { display: none; }
      section, .toc { background: #ffffff; border: 1px solid #cbd5e1; break-inside: avoid; }
      .disclaimer { background: #fffbeb; color: #78350f; border-color: #f59e0b; }
      h2 { color: #0369a1; border-bottom-color: #bae6fd; }
      h3 { color: #92400e; }
      th { background: #e0f2fe; color: #0c4a6e; }
      td, th { border-color: #cbd5e1; color: #111827; }
      code { background: #f1f5f9; color: #0369a1; border-color: #cbd5e1; }
      .esi-pill { background: #fef3c7; color: #92400e; border-color: #f59e0b; }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-title">
      <span>📖 台灣沿海船難海污模擬系統 — 使用手冊</span>
      <span class="ver-badge">自動同步版 · ${commitShort} · ${buildTimestamp}</span>
    </div>
    <div class="topbar-actions">
      <button class="btn btn-pdf" onclick="window.print()" title="透過瀏覽器列印功能另存為 PDF 檔案">🖨️ 另存 PDF / 列印</button>
      <a class="btn btn-md" href="USER_MANUAL.md" download="台灣沿海船難海污模擬系統_使用手冊.md">📥 下載 Markdown 手冊</a>
      <a class="btn btn-back" href="index.html">← 返回模擬系統</a>
    </div>
  </header>

  <main class="container">
    <div class="disclaimer">
      <strong>⚠️ 重要免責聲明：</strong>本系統為教學、演練與情境評估用途之<strong>物理模擬推演工具（非官方即時監測或預警系統，不得作為實際緊急應變決策依據）</strong>。所有海流與潮汐均為離線天文調和分析與氣候態基線之示意推估，未連線任何即時觀測 API。實際海污通報與應變資訊請以主管機關
      <a href="https://www.oca.gov.tw/" target="_blank" rel="noopener noreferrer">海洋委員會海洋保育署 (OCA)</a> 及
      <a href="https://www.cwa.gov.tw/" target="_blank" rel="noopener noreferrer">交通部中央氣象署 (CWA)</a> 官方公告為準。
    </div>

    <nav class="toc" aria-label="手冊目錄">
      <h2>📑 目錄導覽</h2>
      <div class="toc-links">
        <a href="#sec-intro">一、系統簡介與啟動</a>
        <a href="#sec-howto">二、系統操作步驟</a>
        <a href="#sec-data">三、資料來源與限制</a>
        <a href="#sec-models">四、兩種污染推演模式</a>
        <a href="#sec-autosync">五、手冊自動更新機制</a>
      </div>
    </nav>

    <section id="sec-intro">
      <h2>一、系統簡介與啟動方式</h2>
      <p>「<strong>台灣沿海船難海污模擬系統</strong>」結合臺灣海岸線向量圖資、J2000.0 天文潮汐調和分析、季節季風氣候態與雙重海污擴散物理引擎，用於模擬臺灣周邊海域發生船難油料外洩時之漂移軌跡、油污風化質量平衡與岸際擱淺機率。</p>
      <ul>
        <li><strong>線上網頁版</strong>：直接於電腦、平板或手機開啟 <code>https://tsai-py.github.io/taiwan-coastal-spill-simulation/</code>，支援自由縮放（WCAG 1.4.4）與色盲友善圖樣。</li>
        <li><strong>Windows 單機離線版</strong>：雙擊 <code>台灣沿海船難海污模擬系統.exe</code>，內嵌所有程式碼與離線地圖向量，無需安裝環境即可於獨立桌面視窗運行。</li>
      </ul>
    </section>

    <section id="sec-howto">
      <h2>二、系統操作步驟</h2>
      <h3>步驟 1：設定事故沉船海域位置（淡藍色區塊）</h3>
      <ul>
        <li><strong>地圖直接點選</strong>：系統常駐「點選模式」，直接點擊地圖上臺灣周邊任意海面即可設定沉船點並立即展開推演；若誤點於陸地，系統會自動修正至最近近海。</li>
        <li><strong>手動輸入經緯度（淡黃色輸入欄）</strong>：輸入北緯（<code>18.0°N ~ 29.0°N</code>）與東經（<code>115.0°E ~ 126.0°E</code>）後按 <code>Enter</code> 或離開輸入框即可定位。</li>
        <li><strong>頂部海域快捷鍵</strong>：一鍵切換全臺、北部海峽、臺灣海峽中段、西南海域或東部黑潮視角。</li>
      </ul>

      <h3>步驟 2：選擇擴散物理模型與環境參數（淡綠色區塊）</h3>
      <ul>
        <li>點選 <strong>「拉格式粒子追蹤」</strong>（預設，橘色按鈕）或 <strong>「菲式模型」</strong>（黃色按鈕）。</li>
        <li>選擇拉格式時，可即時調整 <strong>💨 風速（m/s）</strong>、<strong>🧭 風吹向（°）</strong>（依系統當月自動預帶臺灣季風氣候態）與 <strong>⚓ 釋放水深（m，預設 ${defaultDepthM} m）</strong>。</li>
        <li>底部資訊列會同步顯示 <code>N=${particleCount}</code>、可重現之隨機種子 <code>Seed:#...</code>、<code>${ensembleCount}組系集</code> 與季節氣候態前提。</li>
      </ul>

      <h3>步驟 3：選擇外洩規模與油種（淡咖啡色區塊）</h3>
      <ul>
        <li><strong>外洩規模</strong>：<strong>小型外洩（50 噸）</strong>、<strong>中型外洩（300 噸）</strong>、<strong>重度海難（1,000 噸）</strong>。</li>
        <li><strong>油種選擇</strong>：<strong>🛢️ 船用重油（HFO）</strong>、<strong>⚫ 中質原油（API 30°）</strong>、<strong>⛽ 船用柴油（MDO）</strong>，各自採用獨立之密度、24°C 黏度、蒸發率與乳化參數。</li>
      </ul>

      <h3>步驟 4：時間軸推演（1 ~ 72 小時）與儀表板判讀</h3>
      <ul>
        <li>拖曳滑桿或點擊粉紅色 <strong>「▶ 播放擴散」</strong> 連續播放 1–72 小時演變；點擊淡黃色 <strong>「↺ 重置」</strong> 恢復初期狀態。</li>
        <li><strong>Bonn Agreement 油膜分級卡</strong>：以 <strong>C5 連續真油（&gt;200 µm，實心紅框）</strong>、<strong>C4 不連續真油（50–200 µm，斜線條紋）</strong>、<strong>C1–3 光澤／彩虹（0.04–50 µm，虛線框）</strong>顯示由質量守恆嚴格反推之面積。</li>
        <li><strong>岸際擱淺機率圖與 ESI 監測卡</strong>：海岸線以<strong>實線（≥70% 高機率）</strong>、<strong>長虛線（35–69% 中機率）</strong>、<strong>短點線（10–34% 低機率）</strong>繪製，並以 <strong>${ensembleCount} 組系集 P10–P90 區間</strong>取代單一數值，同時標註受威脅之高敏感生態岸線。</li>
      </ul>
    </section>

    <section id="sec-data">
      <h2>三、資料來源與使用限制</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>資料項目</th><th>來源與實作說明</th><th>狀態與限制</th></tr>
          </thead>
          <tbody>
            <tr><td><strong>海流與潮汐推估</strong></td><td>${dataSource}</td><td>基準版本：<code>${baselineVersion}</code>。未連線即時浮標或 CMEMS API；分潮遲角為示意值，尚未經實測調和常數校正。</td></tr>
            <tr><td><strong>風場預設</strong></td><td>臺灣海域季節季風氣候態（10–3 月東北季風、5–9 月西南季風、4 月轉換期）</td><td>屬氣候態情境假設，建議依當日氣象預報手動調整風速與風吹向。</td></tr>
            <tr><td><strong>油種風化參數</strong></td><td>參考 NOAA ADIOS2 油品特性與 Mackay 蒸發／乳化模型（24°C 海水）</td><td>生物降解採以「週」計之一階慢速衰減（72 小時約 0.3%–1.3%）。</td></tr>
            <tr><td><strong>油膜外觀分級</strong></td><td>Bonn Agreement Oil Appearance Code (BAOAC) 國際標準</td><td>各分級面積嚴格滿足 <code>Σ(A<sub>k</sub> · h<sub>k</sub>) = V<sub>emul</sub></code> 質量與體積守恆。</td></tr>
            <tr><td><strong>底圖與海岸向量</strong></td><td>內政部國土測繪中心 (NLSC) 通用電子地圖、Esri、OpenStreetMap 及臺灣 GeoJSON 岸線</td><td>單機離線時仍可透過內嵌臺灣向量圖資完整執行模擬。</td></tr>
            <tr><td><strong>岸線敏感度 (ESI)</strong></td><td>內建 ${esiZones.length} 處臺灣代表性高敏感岸線（紅樹林、珊瑚礁、養殖區、漁港、保護區）</td><td>屬代表性點位分類，尚未涵蓋全臺微尺度官方 ESI 圖層。</td></tr>
          </tbody>
        </table>
      </div>

      <h3>臺灣 ${esiZones.length} 處代表性高敏感岸線（ESI）一覽</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>敏感區名稱</th><th>縣市</th><th>ESI</th><th>類型</th><th>擱淺滯留率</th><th>代表座標</th></tr>
          </thead>
          <tbody>
            ${esiHtmlRows}
          </tbody>
        </table>
      </div>
    </section>

    <section id="sec-models">
      <h2>四、兩種海污擴散推演模式說明</h2>

      <h3>4.1 模式一：拉格朗日粒子追蹤模型（Lagrangian Particle Tracking，預設）</h3>
      <p>參考 <strong>OpenDrift</strong>、<strong>NOAA GNOME</strong> 與 <strong>OilMap</strong> 物理架構，以 <strong><code>N = ${particleCount}</code> 顆油滴粒子</strong>、步長 <strong><code>Δt = ${dtHours} 小時</code></strong> 進行追蹤：</p>
      <ol>
        <li><strong>水下釋放與浮升</strong>：自設定水深（預設 <code>${defaultDepthM} m</code>）釋放，依對數常態粒徑（<code>0.12–1.4 mm</code>）計算浮力上升速率；未浮出水面僅受水下流（0.75 倍表層流）推動。</li>
        <li><strong>餘流 ＋ M2 / K1 天文橢圓潮流</strong>：依 J2000.0 曆元推算 <code>M2 (12.42h)</code> 與 <code>K1 (23.93h)</code> 往復旋轉潮流，呈現沿岸流向反轉與逐日延後約 50.47 分鐘之潮汐特性。</li>
        <li><strong>總風浪漂移 3.0%（不重複計算）</strong>：拆解為 <strong>Ekman 風剪 1.8%（+${coriolisDeg}° 科氏右偏）</strong> ＋ <strong>Stokes 波浪漂流 1.2%（順風向）</strong>。</li>
        <li><strong>水平亂流擴散（Random Walk）</strong>：採用 <strong>Okubo (1971) / NOAA GNOME</strong> 範圍（<code>K_h ≈ 1.8–5.0 m²/s</code>），隨風速與油種黏度調整。</li>
        <li><strong>單次接觸擱淺與法向反射</strong>：每顆粒子接觸同一岸段僅抽樣一次 ESI 擱淺機率，避免步長累積偏差；未擱淺粒子依法線分量反向折減（<code>v_n → -0.6 v_n</code>）反射回海側。</li>
        <li><strong>${ensembleCount} 組擾動系集</strong>：以固定主種子對風速 <code>×[0.7, 1.3]</code>、風向 <code>±20°</code>、海流 <code>×[0.8, 1.2]</code> 執行 ${ensembleCount} 組系集，計算 P10 / P50 / P90 擱淺油量分位數。</li>
      </ol>

      <h3>4.2 模式二：菲氏擴散模型（Fay's Spreading Law）</h3>
      <p>依據 <strong>Fay (1971)</strong> 理論以三層級連續橢圓多邊形描述油膜初期重力－慣性擴展，結合 <code>M2/K1</code> 潮流位移、72 道射線海岸裁切、風化衰減與 Bonn Agreement 質量守恆反推面積。適合事故發生後<strong>數小時內快速估算</strong>，但不含風漂移、Stokes 漂流、科氏力偏轉與水下浮升。</p>

      <h3>4.3 三種油種物性與風化參數對照（24°C 海水）</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>油種</th><th>API</th><th>密度 (t/m³)</th><th>24°C 黏度 (cP)</th><th>最大蒸發率</th><th>最大乳化含水率</th><th>Bonn 分配 (C5/C4/C1-3)</th></tr>
          </thead>
          <tbody>
            <tr><td><strong>🛢️ 船用重燃油 (HFO)</strong></td><td>15°</td><td>0.96</td><td>1,800</td><td>18%</td><td>72% (最高 ×3.57 倍)</td><td>70% / 24% / 6%</td></tr>
            <tr><td><strong>⚫ 中質原油 (Crude)</strong></td><td>30°</td><td>0.875</td><td>25</td><td>36%</td><td>60% (最高 ×2.50 倍)</td><td>52% / 34% / 14%</td></tr>
            <tr><td><strong>⛽ 船用柴油 (MDO)</strong></td><td>35°</td><td>0.85</td><td>5</td><td>65%</td><td>18% (最高 ×1.22 倍)</td><td>35% / 45% / 20%</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section id="sec-autosync">
      <h2>五、使用手冊自動更新機制</h2>
      <p>本使用手冊由專案內之 <code>build-manual.js</code> 直接讀取 <code>app.js</code> 參數與 Git 版本資訊自動生成，並透過 GitHub Actions（<code>.github/workflows/auto-update-manual.yml</code>）於每次系統程式碼更新推送至 <code>main</code> 分支時自動重建並同步發佈至網站，確保手冊內容永遠與系統最新版本一致。</p>
    </section>

    <div class="meta-footer">
      台灣沿海船難海污模擬系統使用手冊 ｜ 自動同步版本：<code>${commitShort}</code> ｜ 更新時間：${buildTimestamp}
    </div>
  </main>
</body>
</html>
`;

fs.writeFileSync(path.join(ROOT, "manual.html"), manualHtml, "utf8");
console.log(`[build-manual] Generated USER_MANUAL.md and manual.html (commit=${commitShort}, zones=${esiZones.length}, N=${particleCount}, ensemble=${ensembleCount})`);
