#!/usr/bin/env node
/**
 * 台灣沿海船難海污模擬系統 — 使用手冊自動生成器 (build-manual.js)
 *
 * 功能：直接從 app.js 讀取最新系統參數、油種物性、資料來源與 14 處 ESI 敏感岸線，
 * 自動產出同步更新之 PDF 格式使用手冊：
 *   - USER_MANUAL.pdf (A4 排版 PDF，供網站與單機版直接下載)
 *
 * 搭配 .github/workflows/auto-update-manual.yml，每次系統程式碼更新推送時自動重建 PDF 手冊。
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execSync, execFileSync } = require("child_process");
const { pathToFileURL } = require("url");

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

// 3. 組合 A4 PDF 專用 HTML 模板
const esiHtmlRows = esiZones
  .map(
    (z) =>
      `<tr><td>${z.icon} ${z.name}</td><td>${z.county}</td><td class="center"><span class="esi-pill">${z.esi}</span></td><td>${z.type}</td><td class="center">${z.retention}%</td><td class="mono">${z.lat}°N, ${z.lng}°E</td></tr>`
  )
  .join("\n");

const pdfHtml = `<!DOCTYPE html>
<html lang="zh-Hant-TW">
<head>
  <meta charset="UTF-8">
  <title>台灣沿海船難海污模擬系統 — 使用手冊</title>
  <style>
    @page {
      size: A4;
      margin: 14mm 14mm 15mm 14mm;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Noto Sans CJK TC", "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", system-ui, sans-serif;
      background: #ffffff;
      color: #1e293b;
      font-size: 10pt;
      line-height: 1.55;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .doc-header {
      background: linear-gradient(135deg, #0c4a6e 0%, #0369a1 100%);
      color: #ffffff;
      padding: 16px 20px;
      border-radius: 10px;
      margin-bottom: 14px;
    }
    .doc-header h1 {
      margin: 0 0 6px 0;
      font-size: 17pt;
      letter-spacing: 0.5px;
    }
    .doc-meta {
      font-size: 8.5pt;
      color: #e0f2fe;
      display: flex;
      flex-wrap: wrap;
      gap: 6px 16px;
    }
    .doc-meta code {
      background: rgba(255, 255, 255, 0.18);
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.35);
      padding: 1px 6px;
      border-radius: 4px;
      font-family: "Consolas", "Courier New", monospace;
    }
    .disclaimer {
      background: #fffbeb;
      border: 1px solid #f59e0b;
      border-left: 4px solid #d97706;
      border-radius: 6px;
      padding: 9px 12px;
      margin-bottom: 14px;
      font-size: 9pt;
      color: #78350f;
    }
    section {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 12px 15px;
      margin-bottom: 12px;
    }
    h2 {
      margin: 0 0 8px 0;
      font-size: 12.5pt;
      color: #0369a1;
      border-bottom: 1.5px solid #bae6fd;
      padding-bottom: 4px;
      page-break-after: avoid;
      break-after: avoid;
    }
    h3 {
      margin: 10px 0 5px 0;
      font-size: 10.5pt;
      color: #92400e;
      page-break-after: avoid;
      break-after: avoid;
    }
    p { margin: 4px 0 7px 0; }
    ul, ol { padding-left: 18px; margin: 4px 0 8px 0; }
    li { margin-bottom: 4px; }
    code {
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      padding: 0 4px;
      border-radius: 3px;
      font-family: "Consolas", "Courier New", monospace;
      font-size: 8.8pt;
      color: #0369a1;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8.5pt;
      margin: 6px 0 4px 0;
      page-break-inside: auto;
    }
    tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 5px 7px;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #e0f2fe;
      color: #0c4a6e;
      font-weight: 700;
      white-space: nowrap;
    }
    .center { text-align: center; }
    .mono {
      font-family: "Consolas", "Courier New", monospace;
      white-space: nowrap;
      font-size: 8pt;
    }
    .esi-pill {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 999px;
      background: #fef3c7;
      border: 1px solid #f59e0b;
      color: #92400e;
      font-size: 7.8pt;
      font-weight: 700;
    }
    .avoid-break {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .meta-footer {
      text-align: center;
      font-size: 8pt;
      color: #64748b;
      margin-top: 12px;
      padding-top: 8px;
      border-top: 1px solid #e2e8f0;
    }
  </style>
</head>
<body>
  <header class="doc-header">
    <h1>台灣沿海船難海污模擬系統 — 使用手冊</h1>
    <div class="doc-meta">
      <span>自動同步版本：<code>${commitShort}</code></span>
      <span>產生時間：${buildTimestamp}</span>
      <span>線上系統：https://tsai-py.github.io/taiwan-coastal-spill-simulation/</span>
    </div>
  </header>

  <div class="disclaimer">
    <strong>⚠️ 重要免責聲明：</strong>本系統為教學、演練與情境評估用途之<strong>物理模擬推演工具（非官方即時監測或預警系統，不得作為實際緊急應變決策依據）</strong>。所有海流與潮汐均為離線天文調和分析與氣候態基線之示意推估，未連線任何即時觀測 API。實際海污通報與應變資訊請以主管機關「海洋委員會海洋保育署 (OCA)」及「交通部中央氣象署 (CWA)」官方公告為準。
  </div>

  <section class="avoid-break">
    <h2>一、系統簡介與啟動方式</h2>
    <p>「<strong>台灣沿海船難海污模擬系統</strong>」結合臺灣海岸線向量圖資、J2000.0 天文潮汐調和分析、季節季風氣候態與雙重海污擴散物理引擎，用於模擬臺灣周邊海域發生船難油料外洩時之漂移軌跡、油污風化質量平衡與岸際擱淺機率。</p>
    <ul>
      <li><strong>線上網頁版</strong>：直接於電腦、平板或手機瀏覽器開啟 <code>https://tsai-py.github.io/taiwan-coastal-spill-simulation/</code>，支援自由縮放（WCAG 1.4.4）與色盲友善圖樣。</li>
      <li><strong>Windows 單機離線版</strong>：雙擊 <code>台灣沿海船難海污模擬系統.exe</code>，內嵌所有程式碼與離線地圖向量，無需安裝環境即可於獨立桌面視窗運行。</li>
    </ul>
  </section>

  <section>
    <h2>二、系統操作步驟</h2>

    <div class="avoid-break">
      <h3>步驟 1：設定事故沉船海域位置（淡藍色區塊）</h3>
      <ul>
        <li><strong>地圖直接點選</strong>：系統常駐「點選模式」，直接點擊地圖上臺灣周邊任意海面即可設定沉船點並立即展開推演；若誤點於陸地，系統會自動修正至最近近海。</li>
        <li><strong>手動輸入經緯度（淡黃色輸入欄）</strong>：輸入北緯（<code>18.0°N ~ 29.0°N</code>）與東經（<code>115.0°E ~ 126.0°E</code>）後按 <code>Enter</code> 或離開輸入框即可定位。</li>
        <li><strong>頂部海域快捷鍵</strong>：一鍵切換全臺、北部海峽、臺灣海峽中段、西南海域或東部黑潮視角。</li>
      </ul>
    </div>

    <div class="avoid-break">
      <h3>步驟 2：選擇擴散物理模型與環境參數（淡綠色區塊）</h3>
      <ul>
        <li>點選 <strong>「拉格式粒子追蹤」</strong>（預設，橘色按鈕）或 <strong>「菲式模型」</strong>（黃色按鈕）。</li>
        <li>選擇拉格式時，可即時調整 <strong>💨 風速（m/s）</strong>、<strong>🧭 風吹向（°）</strong>（依系統當月自動預帶臺灣季風氣候態：10–3 月東北季風 9 m/s 吹向 215°；5–9 月西南季風 6 m/s 吹向 035°；4 月過渡期 5 m/s 吹向 180°）與 <strong>⚓ 釋放水深（m，預設 ${defaultDepthM} m）</strong>。</li>
        <li>底部資訊列會同步顯示 <code>N=${particleCount}</code>、可重現之隨機種子 <code>Seed:#...</code>、<code>${ensembleCount}組系集</code> 與季節氣候態前提。</li>
      </ul>
    </div>

    <div class="avoid-break">
      <h3>步驟 3：選擇外洩規模與油種（淡咖啡色區塊）</h3>
      <ul>
        <li><strong>外洩規模</strong>：<strong>小型外洩（50 噸）</strong>、<strong>中型外洩（300 噸）</strong>、<strong>重度海難（1,000 噸）</strong>。</li>
        <li><strong>油種選擇</strong>：<strong>🛢️ 船用重油（HFO / IFO-380）</strong>、<strong>⚫ 中質原油（API 30°）</strong>、<strong>⛽ 船用柴油（MDO）</strong>，各自採用獨立之密度、24°C 黏度、蒸發率與乳化參數。</li>
      </ul>
    </div>

    <div class="avoid-break">
      <h3>步驟 4：時間軸推演（1 ~ 72 小時）與儀表板判讀</h3>
      <ul>
        <li>拖曳滑桿或點擊粉紅色 <strong>「▶ 播放擴散」</strong> 連續播放 1–72 小時演變；點擊淡黃色 <strong>「↺ 重置」</strong> 恢復初期狀態。</li>
        <li><strong>Bonn Agreement 油膜分級卡</strong>：以 <strong>C5 連續真油（&gt;200 µm，實心紅框）</strong>、<strong>C4 不連續真油（50–200 µm，45° 斜線條紋）</strong>、<strong>C1–3 光澤／彩虹（0.04–50 µm，虛線框）</strong>顯示由質量守恆嚴格反推之面積。</li>
        <li><strong>海流與潮汐分量卡片</strong>：顯示合成瞬時流向／流速、M2 與 K1 潮汐往復分量與離線推估警示。</li>
        <li><strong>風化過程與質量平衡卡片</strong>：顯示 API／密度／24°C 黏度、蒸發損失、溶解與生物降解、乳化含水率與膨脹倍數，以及海面乳化總體積（m³）。</li>
        <li><strong>岸際擱淺機率圖與 ESI 監測卡</strong>：海岸線以<strong>實線（≥70% 高機率）</strong>、<strong>長虛線（35–69% 中機率）</strong>、<strong>短點線（10–34% 低機率）</strong>繪製，並以 <strong>${ensembleCount} 組系集 P10–P90 區間</strong>取代單一數值，同時標註受威脅之高敏感生態岸線。</li>
      </ul>
    </div>
  </section>

  <section>
    <h2>三、資料來源與使用限制</h2>
    <table>
      <thead>
        <tr><th>資料項目</th><th>來源與實作說明</th><th>狀態與限制</th></tr>
      </thead>
      <tbody>
        <tr><td><strong>海流與潮汐推估</strong></td><td>${dataSource}</td><td>基準版本：<code>${baselineVersion}</code>。未連線即時浮標或 CMEMS API；M2/K1 相位依 J2000.0 曆元逐日推進（每日延後約 50.47 分鐘），區域分潮遲角為示意值，尚未經實測調和常數校正。</td></tr>
        <tr><td><strong>風場預設</strong></td><td>臺灣海域季節季風氣候態（10–3 月東北季風、5–9 月西南季風、4 月轉換期）</td><td>屬氣候態情境假設，建議依當日氣象預報手動調整風速與風吹向。</td></tr>
        <tr><td><strong>油種風化參數</strong></td><td>參考 NOAA ADIOS2 油品特性與 Mackay 蒸發／乳化模型（24°C 海水）</td><td>生物降解採以「週」計之一階慢速衰減（72 小時約 0.3%–1.3%）。</td></tr>
        <tr><td><strong>油膜外觀分級</strong></td><td>Bonn Agreement Oil Appearance Code (BAOAC) 國際標準</td><td>各分級面積嚴格滿足 <code>Σ(A<sub>k</sub> · h<sub>k</sub>) = V<sub>emul</sub></code> 質量與體積守恆。</td></tr>
        <tr><td><strong>底圖與海岸向量</strong></td><td>內政部國土測繪中心 (NLSC) 通用電子地圖、Esri、OpenStreetMap 及臺灣 GeoJSON 岸線</td><td>單機離線時仍可透過內嵌臺灣向量圖資完整執行模擬。</td></tr>
        <tr><td><strong>岸線敏感度 (ESI)</strong></td><td>內建 ${esiZones.length} 處臺灣代表性高敏感岸線（紅樹林、珊瑚礁、養殖區、漁港、保護區）</td><td>屬代表性點位分類，尚未涵蓋全臺微尺度官方 ESI 圖層。</td></tr>
      </tbody>
    </table>

    <h3>3.1 臺灣 ${esiZones.length} 處代表性高敏感岸線（ESI）一覽</h3>
    <table>
      <thead>
        <tr><th>敏感區名稱</th><th>縣市</th><th class="center">ESI</th><th>類型</th><th class="center">擱淺滯留率</th><th>代表座標</th></tr>
      </thead>
      <tbody>
        ${esiHtmlRows}
      </tbody>
    </table>
  </section>

  <section>
    <h2>四、兩種海污擴散推演模式說明</h2>

    <div class="avoid-break">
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
    </div>

    <div class="avoid-break">
      <h3>4.2 模式二：菲氏擴散模型（Fay's Spreading Law）</h3>
      <p>依據 <strong>Fay (1971)</strong> 理論以三層級連續橢圓多邊形描述油膜初期重力－慣性擴展，結合 <code>M2/K1</code> 潮流位移、72 道射線海岸裁切、風化衰減與 Bonn Agreement 質量守恆反推面積。適合事故發生後<strong>數小時內快速估算</strong>，但不含風漂移、Stokes 漂流、科氏力偏轉與水下浮升。</p>
    </div>

    <div class="avoid-break">
      <h3>4.3 雙推演模式對照表</h3>
      <table>
        <thead>
          <tr><th>比較面向</th><th>拉格式粒子追蹤（Lagrangian）</th><th>菲氏模型（Fay's Model）</th></tr>
        </thead>
        <tbody>
          <tr><td><strong>建議使用時段</strong></td><td>1 ~ 72 小時完整中長期推演（預設）</td><td>1 ~ 6 小時初期快速估算</td></tr>
          <tr><td><strong>空間離散方式</strong></td><td><code>${particleCount}</code> 顆獨立油滴粒子 ＋ 外圍凸包包絡</td><td>三層級連續橢圓多邊形</td></tr>
          <tr><td><strong>風漂移 / Stokes / 科氏力</strong></td><td>完整納入（總 3.0% = Ekman 1.8% +${coriolisDeg}° + Stokes 1.2%）</td><td>未納入（僅海流／潮流）</td></tr>
          <tr><td><strong>水下沉船釋放與浮升</strong></td><td>支援（0–200 m 水深與油滴粒徑浮升）</td><td>僅海面釋放</td></tr>
          <tr><td><strong>岸際擱淺處理</strong></td><td>單次接觸機率擱淺 ＋ 法向速度反射 ＋ 子岸線跨度</td><td>72 道射線海岸線裁切</td></tr>
          <tr><td><strong>不確定性量化</strong></td><td>${ensembleCount} 組擾動系集（P10 / P50 / P90）</td><td>單一基準情境推估</td></tr>
        </tbody>
      </table>
    </div>

    <div class="avoid-break">
      <h3>4.4 三種油種物性與風化參數對照（24°C 海水）</h3>
      <table>
        <thead>
          <tr><th>油種</th><th class="center">API</th><th class="center">密度 (t/m³)</th><th class="center">24°C 黏度 (cP)</th><th class="center">最大蒸發率</th><th class="center">最大乳化含水率</th><th class="center">Bonn 分配 (C5/C4/C1-3)</th></tr>
        </thead>
        <tbody>
          <tr><td><strong>🛢️ 船用重燃油 (HFO)</strong></td><td class="center">15°</td><td class="center">0.96</td><td class="center">1,800</td><td class="center">18%</td><td class="center">72% (最高 ×3.57 倍)</td><td class="center">70% / 24% / 6%</td></tr>
          <tr><td><strong>⚫ 中質原油 (Crude)</strong></td><td class="center">30°</td><td class="center">0.875</td><td class="center">25</td><td class="center">36%</td><td class="center">60% (最高 ×2.50 倍)</td><td class="center">52% / 34% / 14%</td></tr>
          <tr><td><strong>⛽ 船用柴油 (MDO)</strong></td><td class="center">35°</td><td class="center">0.85</td><td class="center">5</td><td class="center">65%</td><td class="center">18% (最高 ×1.22 倍)</td><td class="center">35% / 45% / 20%</td></tr>
        </tbody>
      </table>
    </div>
  </section>

  <section class="avoid-break">
    <h2>五、使用手冊自動更新機制</h2>
    <p>本 PDF 使用手冊由專案內之 <code>build-manual.js</code> 直接讀取 <code>app.js</code> 參數與 Git 版本資訊自動渲染產生，並透過 GitHub Actions（<code>.github/workflows/auto-update-manual.yml</code>）於每次系統程式碼更新推送至 <code>main</code> 分支時自動重建並同步發佈最新 <code>USER_MANUAL.pdf</code>，確保下載版手冊永遠與系統最新版本一致。</p>
  </section>

  <div class="meta-footer">
    台灣沿海船難海污模擬系統使用手冊（PDF） ｜ 自動同步版本：<code>${commitShort}</code> ｜ 更新時間：${buildTimestamp}
  </div>
</body>
</html>
`;

// 4. 尋找本機或 CI 環境之 Chromium / Edge 瀏覽器並渲染為 USER_MANUAL.pdf
function findChromiumExecutable() {
  const envPath = process.env.CHROME_PATH || process.env.EDGE_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const candidates =
    process.platform === "win32"
      ? [
          path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Microsoft\\Edge\\Application\\msedge.exe"),
          path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Microsoft\\Edge\\Application\\msedge.exe"),
          path.join(process.env.LOCALAPPDATA || "", "Microsoft\\Edge\\Application\\msedge.exe"),
          path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Google\\Chrome\\Application\\chrome.exe"),
          path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google\\Chrome\\Application\\chrome.exe"),
          path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe")
        ]
      : [
          "/usr/bin/google-chrome",
          "/usr/bin/google-chrome-stable",
          "/usr/bin/chromium",
          "/usr/bin/chromium-browser",
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
        ];

  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }

  // Fallback to PATH lookup on Unix
  if (process.platform !== "win32") {
    for (const cmd of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
      try {
        const resolved = execSync(`which ${cmd}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
        if (resolved) return resolved;
      } catch (_) {}
    }
  }

  throw new Error("找不到可用的 Chromium / Chrome / Edge 瀏覽器，無法產出 USER_MANUAL.pdf。請設定 CHROME_PATH 環境變數。");
}

const browserExe = findChromiumExecutable();
const tmpHtmlPath = path.join(os.tmpdir(), `taiwan-spill-manual-${Date.now()}.html`);
const outputPdfPath = path.join(ROOT, "USER_MANUAL.pdf");

fs.writeFileSync(tmpHtmlPath, pdfHtml, "utf8");

try {
  const fileUrl = pathToFileURL(tmpHtmlPath).href;
  execFileSync(
    browserExe,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--no-pdf-header-footer",
      `--print-to-pdf=${outputPdfPath}`,
      fileUrl
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
} finally {
  try {
    fs.unlinkSync(tmpHtmlPath);
  } catch (_) {}
}

if (!fs.existsSync(outputPdfPath) || fs.statSync(outputPdfPath).size < 1024) {
  throw new Error("USER_MANUAL.pdf 產出失敗或檔案異常過小。");
}

const sizeKb = (fs.statSync(outputPdfPath).size / 1024).toFixed(1);
console.log(`[build-manual] Generated USER_MANUAL.pdf (${sizeKb} KB, commit=${commitShort}, zones=${esiZones.length}, N=${particleCount}, ensemble=${ensembleCount})`);
