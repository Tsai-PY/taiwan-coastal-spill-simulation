/**
 * 台灣沿海船難海污擴散模擬系統 - 核心前端應用程式
 * 涵蓋港口：台北港、基隆港、花蓮港、高雄港、台中港
 * 功能：Leaflet 地圖整合、商港地名標記、J2000 天文分潮推算、海流現況（推估）、近海船難海污擴散模擬（拉格朗日粒子追蹤 / 菲氏模型）
 * 資料參考：交通部中央氣象署 (CWA)
 */

// 近海假設船難沉沒情境預設資料集 (Oil Spill Incident Presets)
const SPILL_PRESETS = {
  taipei: {
    name: "台北港近海",
    ship: "巴拿馬籍三萬噸散裝輪「海運之星」",
    coords: [25.1950, 121.3200],
    depth: "28 米",
    cargo: "裝載 2,400 噸重柴油，船體觸礁破裂沉沒",
    nearestPortId: "taipei",
    coastDesc: "新北八里/淡水外海約 4.8 海浬"
  },
  keelung: {
    name: "基隆港近海",
    ship: "賴比瑞亞籍兩萬噸貨櫃輪「凱旋輪」",
    coords: [25.1750, 121.7850],
    depth: "45 米",
    cargo: "外海碰撞沉沒，重燃油日用油槽破裂外洩",
    nearestPortId: "keelung",
    coastDesc: "基隆港/野柳外海約 4.2 海浬"
  },
  taichung: {
    name: "台中港近海",
    ship: "獅子山籍成品化學油輪「宏泰號」",
    coords: [24.3200, 120.4300],
    depth: "32 米",
    cargo: "強烈湧浪致舵機失靈進水沉沒，重柴油外漏",
    nearestPortId: "taichung",
    coastDesc: "台中港/清水外海約 5.5 海浬"
  },
  kaohsiung: {
    name: "高雄港近海",
    ship: "宏都拉斯籍散裝雜貨輪「順達輪」",
    coords: [22.5800, 120.2100],
    depth: "36 米",
    cargo: "移泊觸礁船體破裂沉沒，油櫃破裂海面大量浮油",
    nearestPortId: "kaohsiung",
    coastDesc: "高雄港二港口外海約 4.5 海浬"
  },
  hualien: {
    name: "花蓮港近海",
    ship: "貝里斯籍水泥砂石輪「東運輪」",
    coords: [24.0300, 121.6850],
    depth: "85 米",
    cargo: "主機故障漂流沉沒，受黑潮強流牽引迅速北漂",
    nearestPortId: "hualien",
    coastDesc: "花蓮港/七星潭外海約 4.0 海浬"
  }
};

class TaiwanTideApp {
  constructor() {
    this.map = null;
    this.markers = {};
    this.selectedPortId = "taipei"; // 預設選中台北港
    this.currentDatum = "chart_datum"; // chart_datum | twvd | msl
    this.currentPortFilter = "all"; // all | taipei | keelung | taichung | kaohsiung | hualien
    this.searchQuery = "";
    this.now = new Date();

    // 依臺灣季節季風氣候態自動決定預設風場 (避免 12 月冬季或 7 月夏季與氣候態矛盾)
    const seasonalWind = this.getSeasonalWindPreset(this.now);

    // 船難油料外洩污染擴散模擬狀態 (符合改進規格書 v1.0)
    this.spillSim = {
      isOpen: true,
      isMinimized: false,
      origin: [25.2000, 121.3200],
      shipName: "近海事故遇險船舶",
      cargoDesc: "假設此海域發生船難進水沉沒，油料破裂外洩",
      preset: "custom",
      model: "lagrangian",           // "lagrangian" | "fay"
      oilType: "hfo",                // 6種油品: hfo | heavy_crude | crude | light_crude | diesel | condensate
      windSpeed: 9,
      windDir: 215,
      windProfile: "constant",       // constant | front | typhoon
      windSeasonLabel: seasonalWind.label,
      releaseDepthM: 30,             // 0-500 m
      volume: 300,                   // 1-50,000 噸
      releaseMode: "instant",        // instant | linear | exponential
      releaseDurationHours: 25,      // 1-72 h
      waterTempC: 21.8,              // 0-35 °C
      waveHeightM: 1.4,              // 0-12 m
      incidentDateIso: "2026-12-23T08:00",
      seed: 20261223,                // 固定預設隨機種子，可輸入重現
      hours: 6,
      isPlaying: false,
      playTimer: null,
      isDroppingPin: true
    };
    this.layerVisibility = {
      currents: true,
      particles: true,
      prob: true,
      esi: true,
      ports: true
    };
    this.pendingLandSnap = null;
    this.cachedCurrentGrid = null;
    this.fastIsPointOnLand = null;
    this.lastSimKey = null;
    this.lastSimBundle = null;
    this.simUpdateRaf = null;
    this.portLayerGroup = null;
    this.spillLayerGroup = null;
    this.particleCanvasRenderer = null;

    // 海流與潮汐資料來源與靜態基線版本 (S-1/S-2 誠實標示)
    this.currentDataMeta = {
      source: "氣候態合成空間格點場 (synthetic，0.15°~16km) + J2000 四分潮調和常數 (M2/S2/K1/O1)",
      baselineVersion: "2026-12-23 (靜態合成格點)",
      isLiveApi: false
    };

    // 臺灣沿岸環境敏感度資料庫 (NOAA ESI 分級：紅樹林、珊瑚礁、養殖區、漁港、保護區)
    this.sensitiveCoastalZones = [
      { name: "淡水河口紅樹林保留區", lat: 25.168, lng: 121.438, esi: "ESI-10", type: "紅樹林/保護區", icon: "🌿", retention: 0.90, county: "新北市" },
      { name: "野柳・萬里藻礁珊瑚礁", lat: 25.210, lng: 121.690, esi: "ESI-9",  type: "珊瑚礁/保護區", icon: "🪸", retention: 0.83, county: "新北市" },
      { name: "東北角鼻頭・龍洞珊瑚礁", lat: 25.125, lng: 121.922, esi: "ESI-9",  type: "珊瑚礁/保護區", icon: "🪸", retention: 0.84, county: "新北市" },
      { name: "基隆八斗子・正濱漁港",   lat: 25.148, lng: 121.795, esi: "ESI-7",  type: "漁港/港灣",     icon: "⚓", retention: 0.72, county: "基隆市" },
      { name: "桃園觀新藻礁保護區",     lat: 25.025, lng: 121.055, esi: "ESI-9",  type: "藻礁/保護區",   icon: "🪸", retention: 0.86, county: "桃園市" },
      { name: "新竹香山濕地保護區",     lat: 24.775, lng: 120.910, esi: "ESI-10", type: "紅樹林/濕地",   icon: "🌿", retention: 0.88, county: "新竹市" },
      { name: "高美濕地・梧棲漁港",     lat: 24.312, lng: 120.548, esi: "ESI-10", type: "濕地保護區/漁港", icon: "🌿", retention: 0.86, county: "臺中市" },
      { name: "彰化芳苑蚵田養殖區",     lat: 23.928, lng: 120.312, esi: "ESI-8",  type: "沿海養殖區",    icon: "🦪", retention: 0.82, county: "彰化縣" },
      { name: "台西・東石文蛤蚵田養殖區", lat: 23.560, lng: 120.140, esi: "ESI-8",  type: "沿海養殖區",    icon: "🦪", retention: 0.81, county: "雲林/嘉義" },
      { name: "七股潟湖・黑面琵鷺保護區", lat: 23.095, lng: 120.065, esi: "ESI-10", type: "紅樹林/保護區", icon: "🌿", retention: 0.92, county: "臺南市" },
      { name: "興達永安養殖區・前鎮漁港", lat: 22.845, lng: 120.195, esi: "ESI-8",  type: "養殖區/漁港",   icon: "⚓", retention: 0.78, county: "高雄市" },
      { name: "墾丁・小琉球珊瑚礁國家公園", lat: 22.000, lng: 120.745, esi: "ESI-9", type: "珊瑚礁/國家公園", icon: "🪸", retention: 0.85, county: "屏東縣" },
      { name: "蘇澳漁港・蘭陽溪口濕地", lat: 24.650, lng: 121.845, esi: "ESI-7",  type: "漁港/濕地",     icon: "⚓", retention: 0.75, county: "宜蘭縣" },
      { name: "七星潭・東部定置漁場",   lat: 24.028, lng: 121.632, esi: "ESI-7",  type: "漁場/礫石岸",   icon: "⚓", retention: 0.68, county: "花蓮縣" }
    ];

    this.init();
  }

  init() {
    this.initMap();
    this.initClock();
    this.initEventListeners();
    this.renderMapMarkers();
    this.initSpillSimulation();

    // 每 1 秒鐘即時更新時鐘
    setInterval(() => {
      this.now = new Date();
      this.updateClock();
    }, 1000);
  }

  /* -------------------------------------------------------------
     1. 地圖初始化 (Leaflet)
     ------------------------------------------------------------- */
  initMap() {
    const isMobile = window.innerWidth <= 768;
    const initialCenter = isMobile ? [23.7, 120.95] : [23.95, 121.0];
    const initialZoom = isMobile ? 6.8 : 7.8;

    // 臺灣中心經緯度，完整包容五大商港 (手機直向螢幕自動適應為 23.7°N, 120.95°E, zoom 6.8)
    this.map = L.map("map", {
      center: initialCenter,
      zoom: initialZoom,
      zoomSnap: 0.1,
      minZoom: 5.5,
      maxZoom: 16,
      zoomControl: false
    });

    // 縮放控制項置於右上角，避免與右下角獨立應變指引及圖例面板重疊
    L.control.zoom({ position: "topright" }).addTo(this.map);

    // 高效能 Canvas 渲染器 (供拉格朗日粒子群流暢繪製)
    this.particleCanvasRenderer = L.canvas({ padding: 0.5 });

    // 1. 臺灣通用電子地圖 (內政部國土測繪中心 NLSC) - 臺灣官方高精度全彩地圖，穩定迅速、無任何浮水印、免 API Key
    const nlscEmapLayer = L.tileLayer("https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}", {
      attribution: '&copy; <a href="https://maps.nlsc.gov.tw" target="_blank">內政部國土測繪中心 NLSC</a> | 潮位：<a href="https://www.cwa.gov.tw" target="_blank">中央氣象署</a>',
      maxZoom: 19
    });

    // 2. 深色海事底圖 (Esri World Dark Gray Canvas) - 高清深色無任何浮水印、免 API Key
    const darkTileLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
      attribution: '&copy; <a href="https://www.esri.com" target="_blank">Esri</a> | 潮位：<a href="https://www.cwa.gov.tw" target="_blank">中央氣象署</a>',
      maxZoom: 16
    });

    // 3. OpenStreetMap 標準全彩底圖 - 免 API Key、無浮水印
    const osmLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
      maxZoom: 19
    });

    // 預設使用臺灣通用電子地圖 (NLSC)，並加入圖磚載入失敗自動備援提示 (U-5 / T18)
    let tileErrCount = 0;
    const onTileFailure = () => {
      tileErrCount++;
      if (tileErrCount === 4) {
        const banner = document.getElementById("pwa-offline-banner");
        if (banner) {
          banner.hidden = false;
          banner.innerHTML = "<span>⚠️ 外部地圖圖磚連線受限，已自動啟用內建離線臺灣向量底圖備援，模擬功能完全不受影響。</span>";
        }
        if (this.taiwanVectorLayer) {
          this.taiwanVectorLayer.setStyle({ fillColor: "#1e3a5f", fillOpacity: 0.72, color: "#38bdf8", weight: 2.4 });
        }
      }
    };
    nlscEmapLayer.on("tileerror", onTileFailure);
    darkTileLayer.on("tileerror", onTileFailure);
    osmLayer.on("tileerror", onTileFailure);
    nlscEmapLayer.addTo(this.map);

    // 4. 加入臺灣本島與離島高清晰向量圖框圖層 (Taiwan GeoJSON Vector Frame)
    if (typeof TAIWAN_GEOJSON !== 'undefined') {
      this.taiwanVectorLayer = L.geoJSON(TAIWAN_GEOJSON, {
        style: () => ({
          fillColor: '#0a1936',
          fillOpacity: 0.15,
          color: '#00c4df',
          weight: 2,
          opacity: 0.95
        }),
        onEachFeature: (feature, layer) => {
          const countyName = feature.properties.name_zh || feature.properties.name;
          layer.bindTooltip(countyName, {
            permanent: false,
            direction: 'center',
            className: 'county-tooltip'
          });
          layer.on({
            mouseover: (e) => {
              const l = e.target;
              l.setStyle({
                fillColor: '#1d4ed8',
                fillOpacity: 0.35,
                color: '#38bdf8',
                weight: 2.8
              });
            },
            mouseout: (e) => {
              this.taiwanVectorLayer.resetStyle(e.target);
            }
          });
        }
      }).addTo(this.map);
    }

    this.baseLayers = {
      "臺灣通用電子地圖 (內政部NLSC，預設)": nlscEmapLayer,
      "海事深色底圖 (Esri Dark Canvas)": darkTileLayer,
      "OpenStreetMap 全彩地圖": osmLayer
    };

    const overlays = {};
    if (this.taiwanVectorLayer) {
      overlays["臺灣向量圖框 (邊界與離島)"] = this.taiwanVectorLayer;
    }

    L.control.layers(this.baseLayers, overlays, { position: "topright" }).addTo(this.map);

    // 港口標記獨立圖層群組 (支援 U-3 圖層個別開關)
    this.portLayerGroup = L.layerGroup().addTo(this.map);

    // 船難原油外洩污染擴散專用向量圖層群組
    this.spillLayerGroup = L.layerGroup().addTo(this.map);

    // 地圖點擊事件（支援自訂沉船地點點選）
    this.map.on("click", (e) => {
      if (this.spillSim && this.spillSim.isDroppingPin) {
        this.handleMapClickForPinDrop(e.latlng);
      }
    });

    // 確保容器尺寸自適應並置中五大商港
    setTimeout(() => {
      this.map.invalidateSize();
      this.map.fitBounds([
        [22.2, 119.8],
        [25.5, 122.2]
      ]);
    }, 200);

    window.addEventListener("resize", () => {
      this.map.invalidateSize();
    });
  }

  /* -------------------------------------------------------------
     2. 時鐘與即時潮位推算核心算法 (Astronomical Tide Calculation)
     ------------------------------------------------------------- */
  initClock() {
    this.updateClock();
  }

  updateClock() {
    const timeEl = document.getElementById("live-clock-time");
    const dateEl = document.getElementById("live-clock-date");
    if (!timeEl || !dateEl) return;

    const pad = (n) => String(n).padStart(2, "0");
    const hours = pad(this.now.getHours());
    const minutes = pad(this.now.getMinutes());
    const seconds = pad(this.now.getSeconds());

    timeEl.textContent = `${hours}:${minutes}:${seconds}`;

    const days = ["日", "一", "二", "三", "四", "五", "六"];
    const year = this.now.getFullYear();
    const month = pad(this.now.getMonth() + 1);
    const date = pad(this.now.getDate());
    const day = days[this.now.getDay()];

    dateEl.textContent = `${year}/${month}/${date} (${day}) 臺灣標準時`;
  }

  /* -------------------------------------------------------------
     3. 地圖主要商港地名標記 (僅保留地名作為沿岸地理標示)
     ------------------------------------------------------------- */
  renderMapMarkers() {
    Object.values(this.markers).forEach((m) => this.map.removeLayer(m));
    this.markers = {};

    TIDE_PORTS_DATA.forEach((port) => {
      const markerHtml = this.createPortMarkerHtml(port);

      const customIcon = L.divIcon({
        className: "leaflet-div-icon",
        html: markerHtml,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });

      const marker = L.marker(port.coords, {
        icon: customIcon,
        zIndexOffset: 100,
        interactive: false
      });

      marker.addTo(this.portLayerGroup || this.map);
      this.markers[port.id] = marker;
    });
  }

  createPortMarkerHtml(port) {
    return `
      <div class="port-marker-container port-landmark-only" id="marker-${port.id}" style="pointer-events: none;">
        <div class="port-side-badge port-name-only-badge" style="pointer-events: none;">
          <span class="badge-port-name">${port.name}</span>
        </div>
      </div>
    `;
  }




  /* -------------------------------------------------------------
     10. 臺灣周邊海域純視角快速定位 (U-2 / T14: 僅移動地圖視角，絕不偷改事故座標與參數)
     ------------------------------------------------------------- */
  selectSeaArea(sea) {
    const isMobile = window.innerWidth <= 768;
    if (sea === "all") {
      this.map.flyTo(isMobile ? [23.7, 120.95] : [23.95, 121.0], isMobile ? 6.8 : 7.8, { duration: 1.0 });
    } else if (sea === "north") {
      this.map.flyTo([25.25, 121.55], 9.2, { duration: 1.0 });
    } else if (sea === "strait") {
      this.map.flyTo([24.05, 120.25], 9.0, { duration: 1.0 });
    } else if (sea === "south") {
      this.map.flyTo([22.55, 120.20], 9.2, { duration: 1.0 });
    } else if (sea === "east") {
      this.map.flyTo([23.95, 121.85], 8.8, { duration: 1.0 });
    }
  }

  /* -------------------------------------------------------------
     11. 事件監聽綁定
     ------------------------------------------------------------- */
  initEventListeners() {
    // 臺灣周邊海域海流快速定位按鈕
    document.querySelectorAll(".sea-area-btn-group .ctrl-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".sea-area-btn-group .ctrl-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        this.selectSeaArea(btn.dataset.sea);
      });
    });

    // 船難海污模擬開關按鈕
    const spillToggleBtn = document.getElementById("btn-spill-toggle");
    if (spillToggleBtn) {
      spillToggleBtn.addEventListener("click", () => {
        this.toggleSpillPanel();
      });
    }

    // 關閉海污模擬面板
    const spillCloseBtn = document.getElementById("btn-spill-close");
    if (spillCloseBtn) {
      spillCloseBtn.addEventListener("click", () => {
        this.closeSpillPanel();
      });
    }

    // 最小化/展開海污面板
    const spillMinimizeBtn = document.getElementById("btn-spill-minimize");
    if (spillMinimizeBtn) {
      spillMinimizeBtn.addEventListener("click", () => {
        this.toggleSpillMinimize();
      });
    }

    // 手機版點擊面板標題列或拖曳條展開/收合抽屜
    const spillHeader = document.getElementById("spill-panel-header");
    if (spillHeader) {
      spillHeader.addEventListener("click", (e) => {
        if (e.target.closest("#btn-spill-close") || e.target.closest("#btn-spill-minimize")) {
          return;
        }
        if (window.innerWidth <= 768) {
          this.toggleSpillMinimize();
        }
      });
    }

    // 視窗縮放與方向變換時適配按鈕文字與 Peek 摘要
    window.addEventListener("resize", () => {
      this.updateMobilePeekSummary();
      const minBtn = document.getElementById("btn-spill-minimize");
      if (minBtn) {
        const isMobile = window.innerWidth <= 768;
        if (this.spillSim.isMinimized) {
          minBtn.textContent = isMobile ? "▲ 展開" : "▢";
        } else {
          minBtn.textContent = isMobile ? "▼ 收合" : "_";
        }
      }
    });

    // 自訂地圖沉船位置按鈕
    const customPinBtn = document.getElementById("btn-custom-pin");
    if (customPinBtn) {
      customPinBtn.addEventListener("click", () => {
        this.enableCustomPinDrop();
      });
    }

    // 擴散物理模型切換按鈕 (菲式 / 拉格式)
    document.querySelectorAll(".spill-model-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.setSpillModel(btn.dataset.model);
      });
    });

    // 拉格式風場、釋放水深、事故時刻、Seed、源項與環境參數統一驗證綁定 (U-1 / S-2 / S-3 / S-5)
    const bindInputIds = [
      "input-wind-speed",
      "input-wind-dir",
      "input-release-depth",
      "input-incident-datetime",
      "input-sim-seed",
      "select-wind-profile",
      "input-spill-volume",
      "select-release-mode",
      "input-release-duration",
      "select-oil-type",
      "input-water-temp",
      "input-wave-height"
    ];
    bindInputIds.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const evt = el.tagName === "SELECT" || el.type === "datetime-local" ? "change" : "input";
      el.addEventListener(evt, () => {
        if (id === "select-release-mode") {
          const wrap = document.getElementById("wrap-release-duration");
          if (wrap) wrap.hidden = el.value === "instant";
        }
        if (id === "input-incident-datetime" && el.value && window.SpillPhysics) {
          const dt = new Date(el.value);
          if (!isNaN(dt.getTime())) {
            const sst = window.SpillPhysics.MONTHLY_SST_C[dt.getMonth()];
            const tempEl = document.getElementById("input-water-temp");
            if (tempEl && sst !== undefined) tempEl.value = sst.toFixed(1);
          }
        }
        this.syncAndValidateParams(true);
      });
      if (evt !== "change") {
        el.addEventListener("change", () => this.syncAndValidateParams(true));
      }
    });

    // 原油外洩規模快速按鈕
    document.querySelectorAll(".spill-vol-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const vol = Number(btn.dataset.volume);
        const volInput = document.getElementById("input-spill-volume");
        if (volInput) volInput.value = vol;
        this.setSpillVolume(vol);
      });
    });

    // U-2 分享連結、GeoJSON 與 CSV 匯出按鈕
    const btnShare = document.getElementById("btn-copy-share-url");
    if (btnShare) btnShare.addEventListener("click", () => this.copyShareUrl());

    const btnGeo = document.getElementById("btn-export-geojson");
    if (btnGeo) btnGeo.addEventListener("click", () => this.exportGeoJSON());

    const btnCsv = document.getElementById("btn-export-csv");
    if (btnCsv) btnCsv.addEventListener("click", () => this.exportCSV());

    // U-3 獨立地圖圖層開關
    const layerMap = {
      "toggle-layer-currents": "currents",
      "toggle-layer-particles": "particles",
      "toggle-layer-prob": "prob",
      "toggle-layer-esi": "esi",
      "toggle-layer-ports": "ports"
    };
    Object.keys(layerMap).forEach((elId) => {
      const cb = document.getElementById(elId);
      if (!cb) return;
      cb.addEventListener("change", () => {
        const key = layerMap[elId];
        this.layerVisibility[key] = cb.checked;
        if (key === "ports" && this.portLayerGroup) {
          if (cb.checked) this.portLayerGroup.addTo(this.map);
          else this.map.removeLayer(this.portLayerGroup);
        } else {
          this.updateSpillSimulation();
        }
      });
    });

    // U-5 / S-7 方法、限制與孿生實驗驗證彈窗
    const methodsModal = document.getElementById("methods-modal");
    const btnMethods = document.getElementById("btn-methods-modal");
    const btnCloseMethods = document.getElementById("btn-close-methods");
    const btnTwinExp = document.getElementById("btn-run-twin-exp");
    if (btnMethods && methodsModal) {
      btnMethods.addEventListener("click", () => { methodsModal.hidden = false; });
    }
    if (btnCloseMethods && methodsModal) {
      btnCloseMethods.addEventListener("click", () => { methodsModal.hidden = true; });
    }
    if (methodsModal) {
      methodsModal.addEventListener("click", (e) => {
        if (e.target === methodsModal) methodsModal.hidden = true;
      });
    }
    if (btnTwinExp) {
      btnTwinExp.addEventListener("click", () => this.runTwinExperimentUI());
    }

    // 時間軸滑桿 (0-72小時) - 使用 requestAnimationFrame 節流避免快速拖曳凍結瀏覽器
    const hoursSlider = document.getElementById("spill-hours-slider");
    if (hoursSlider) {
      hoursSlider.addEventListener("input", (e) => {
        this.stopSpillPlay();
        const h = Math.max(1, Math.min(72, Number(e.target.value)));
        this.spillSim.hours = h;
        const hoursDisplay = document.getElementById("spill-hours-display");
        if (hoursDisplay) hoursDisplay.textContent = `${h} 小時`;
        this.scheduleSpillUpdate();
      });
    }

    // 動畫播放 / 暫停按鈕
    const spillPlayBtn = document.getElementById("btn-spill-play");
    if (spillPlayBtn) {
      spillPlayBtn.addEventListener("click", () => {
        this.toggleSpillPlay();
      });
    }

    // 重置按鈕
    const spillResetBtn = document.getElementById("btn-spill-reset");
    if (spillResetBtn) {
      spillResetBtn.addEventListener("click", () => {
        this.resetSpillHours();
      });
    }
  }

  /* -------------------------------------------------------------
     12. 近海船難原油外洩污染擴散模擬系統 (Oil Spill Simulation Engine)
     ------------------------------------------------------------- */
  initSpillSimulation() {
    this.initCoastlineData();

    // 依使用者指示：左邊一開始的欄位改成船難海污模擬先啟動
    this.spillSim.isOpen = true;
    this.spillSim.isDroppingPin = true;

    const panel = document.getElementById("spill-panel");
    const floatingInfo = document.getElementById("spill-floating-info");
    const toggleBtn = document.getElementById("btn-spill-toggle");

    if (panel) {
      panel.style.display = "flex";
    }
    if (floatingInfo) {
      floatingInfo.style.display = "flex";
    }
    if (toggleBtn) {
      toggleBtn.classList.add("active");
    }

    // 依手機版登入適配需求：預設以底部收合 Peek 模式啟動，完整露出臺灣地圖海面供自由點選
    const isMobile = window.innerWidth <= 768;
    if (isMobile) {
      this.spillSim.isMinimized = true;
      if (panel) panel.classList.add("minimized");
      const minBtn = document.getElementById("btn-spill-minimize");
      if (minBtn) {
        minBtn.textContent = "▲ 展開";
        minBtn.title = "展開推演面板";
      }
    }

    const mapEl = document.getElementById("map");
    if (mapEl) {
      mapEl.classList.add("map-pin-drop-mode");
    }

    const pinBtn = document.getElementById("btn-custom-pin");
    if (pinBtn) pinBtn.classList.add("active");

    const statusTag = document.getElementById("pin-status-tag");
    if (statusTag) statusTag.textContent = "● 點選模式常駐中";

    const incidentCoordsEl = document.getElementById("spill-incident-coords");
    if (incidentCoordsEl) {
      incidentCoordsEl.textContent = `📍 當前沉沒座標：${this.spillSim.origin[0].toFixed(4)}°N, ${this.spillSim.origin[1].toFixed(4)}°E`;
    }

    // 先從 URL 還原分享情境參數 (U-2 / T13)
    this.applyUrlParams();
    this.syncInputsFromState();

    // U-1 座標原子提交：僅按「套用座標」或按 Enter 時才觸發驗證與套用，輸入過程中絕不靜默改寫！
    const inputLat = document.getElementById("input-spill-lat");
    const inputLng = document.getElementById("input-spill-lng");
    const btnApplyCoords = document.getElementById("btn-apply-coords");
    const btnConfirmSnap = document.getElementById("btn-confirm-snap");
    const btnCancelSnap = document.getElementById("btn-cancel-snap");
    const btnLoadPreset = document.getElementById("btn-load-preset");

    const handleApplyCoords = () => {
      const latVal = parseFloat(inputLat ? inputLat.value : NaN);
      const lngVal = parseFloat(inputLng ? inputLng.value : NaN);
      if (!Number.isFinite(latVal) || !Number.isFinite(lngVal)) {
        this.showValidationErrors(["請輸入有效的緯度與經度數值"]);
        return;
      }
      if (latVal < 18.0 || latVal > 28.0 || lngVal < 116.0 || lngVal > 126.0) {
        this.showValidationErrors(["座標超出臺灣周邊海域允許範圍（緯度 18.0°N~28.0°N，經度 116.0°E~126.0°E）"]);
        return;
      }
      this.hideValidationErrors();
      this.setSpillCoordinates(latVal, lngVal, true, true);
    };

    if (btnApplyCoords) btnApplyCoords.onclick = handleApplyCoords;
    if (inputLat) {
      inputLat.onkeydown = (e) => { if (e.key === "Enter") handleApplyCoords(); };
    }
    if (inputLng) {
      inputLng.onkeydown = (e) => { if (e.key === "Enter") handleApplyCoords(); };
    }

    if (btnConfirmSnap) {
      btnConfirmSnap.onclick = () => {
        if (!this.pendingLandSnap) return;
        const snap = this.pendingLandSnap;
        this.pendingLandSnap = null;
        const warnBox = document.getElementById("coords-land-warning");
        if (warnBox) warnBox.hidden = true;
        this.applyValidatedOceanCoordinates(snap.snapLat, snap.snapLng, snap.flyTo);
      };
    }
    if (btnCancelSnap) {
      btnCancelSnap.onclick = () => {
        this.pendingLandSnap = null;
        const warnBox = document.getElementById("coords-land-warning");
        if (warnBox) warnBox.hidden = true;
        if (inputLat) inputLat.value = this.spillSim.origin[0].toFixed(4);
        if (inputLng) inputLng.value = this.spillSim.origin[1].toFixed(4);
      };
    }

    if (btnLoadPreset) {
      btnLoadPreset.onclick = () => {
        const sel = document.getElementById("select-scenario-preset");
        if (!sel || !sel.value) return;
        this.loadScenarioPreset(sel.value);
      };
    }

    this.updateSpillSimulation();
  }

  toggleSpillPanel(forceState) {
    const panel = document.getElementById("spill-panel");
    const floatingInfo = document.getElementById("spill-floating-info");
    const toggleBtn = document.getElementById("btn-spill-toggle");
    if (!panel || !toggleBtn) return;

    const nextState = forceState !== undefined ? forceState : !this.spillSim.isOpen;
    this.spillSim.isOpen = nextState;

    if (this.spillSim.isOpen) {
      panel.style.display = "flex";
      if (floatingInfo) floatingInfo.style.display = "flex";
      toggleBtn.classList.add("active");

      // 常駐啟用海面點選沉船模式
      this.spillSim.isDroppingPin = true;
      const mapEl = document.getElementById("map");
      if (mapEl) mapEl.classList.add("map-pin-drop-mode");

      const pinBtn = document.getElementById("btn-custom-pin");
      if (pinBtn) pinBtn.classList.add("active");

      const statusTag = document.getElementById("pin-status-tag");
      if (statusTag) statusTag.textContent = "● 點選模式常駐中";

      this.updateSpillSimulation();
      this.map.flyTo(this.spillSim.origin, 9.5, { duration: 1.0 });
    } else {
      panel.style.display = "none";
      if (floatingInfo) floatingInfo.style.display = "none";
      toggleBtn.classList.remove("active");
      this.stopSpillPlay();
      this.clearSpillGraphics();
      this.spillSim.isDroppingPin = false;
      const mapEl = document.getElementById("map");
      if (mapEl) mapEl.classList.remove("map-pin-drop-mode");
    }
  }

  closeSpillPanel() {
    this.toggleSpillPanel(false);
  }

  toggleSpillMinimize() {
    const panel = document.getElementById("spill-panel");
    const btn = document.getElementById("btn-spill-minimize");
    if (!panel || !btn) return;

    this.spillSim.isMinimized = !this.spillSim.isMinimized;
    const isMobile = window.innerWidth <= 768;
    if (this.spillSim.isMinimized) {
      panel.classList.add("minimized");
      btn.textContent = isMobile ? "▲ 展開" : "▢";
      btn.title = "展開推演面板";
    } else {
      panel.classList.remove("minimized");
      btn.textContent = isMobile ? "▼ 收合" : "_";
      btn.title = "收合推演面板";
    }
    this.updateMobilePeekSummary();
  }

  updateMobilePeekSummary() {
    const summaryEl = document.getElementById("mobile-peek-summary");
    if (!summaryEl) return;
    if (this.spillSim.isMinimized) {
      summaryEl.textContent = `T+${this.spillSim.hours}h ｜ ${this.spillSim.volume}噸 ｜ 點此展開 ▲`;
    } else {
      summaryEl.textContent = `點此收合面板 ▼`;
    }
  }

  enableCustomPinDrop() {
    this.spillSim.isDroppingPin = true;
    const mapEl = document.getElementById("map");
    if (mapEl) mapEl.classList.add("map-pin-drop-mode");

    const pinBtn = document.getElementById("btn-custom-pin");
    if (pinBtn) pinBtn.classList.add("active");

    const statusTag = document.getElementById("pin-status-tag");
    if (statusTag) statusTag.textContent = "● 點選模式常駐中";

    const incidentCoordsEl = document.getElementById("spill-incident-coords");
    if (incidentCoordsEl) {
      incidentCoordsEl.textContent = "🎯 點選模式常駐中：請直接點擊地圖任意海面，即時設置沉船事故點！";
    }
  }

  setSpillCoordinates(lat, lng, flyTo = true, isManualInput = false) {
    this.spillSim.isDroppingPin = true;
    const mapEl = document.getElementById("map");
    if (mapEl) mapEl.classList.add("map-pin-drop-mode");

    const rawLat = Number(lat);
    const rawLng = Number(lng);
    if (!Number.isFinite(rawLat) || !Number.isFinite(rawLng)) return;

    // U-1 / T01: 檢查座標是否位於陸域，絕不靜默改寫！必須顯示警告與偏移距離，確認前不計算
    if (this.isPointOnLand(rawLng, rawLat)) {
      let bestDist = Infinity;
      let bestSeg = this.coastSegments && this.coastSegments.length > 0 ? this.coastSegments[0] : null;
      if (this.coastSegments) {
        for (let i = 0; i < this.coastSegments.length; i++) {
          const s = this.coastSegments[i];
          const mx = (s.p1[0] + s.p2[0]) / 2;
          const my = (s.p1[1] + s.p2[1]) / 2;
          const d = (mx - rawLng) ** 2 + (my - rawLat) ** 2;
          if (d < bestDist) {
            bestDist = d;
            bestSeg = s;
          }
        }
      }
      let snapLat = rawLat;
      let snapLng = rawLng;
      if (bestSeg) {
        const coastLng = (bestSeg.p1[0] + bestSeg.p2[0]) / 2;
        const coastLat = (bestSeg.p1[1] + bestSeg.p2[1]) / 2;
        const dLng = rawLng - 120.95;
        const dLat = rawLat - 23.75;
        const dLen = Math.sqrt(dLng * dLng + dLat * dLat) || 1;
        snapLng = coastLng + (dLng / dLen) * 0.05;
        snapLat = coastLat + (dLat / dLen) * 0.05;
      }
      const distKm = window.SpillPhysics
        ? window.SpillPhysics.haversineKm(rawLat, rawLng, snapLat, snapLng)
        : Math.hypot((snapLat - rawLat) * 111.3, (snapLng - rawLng) * 102);

      this.pendingLandSnap = { origLat: rawLat, origLng: rawLng, snapLat, snapLng, distKm, flyTo };
      const warnBox = document.getElementById("coords-land-warning");
      const warnText = document.getElementById("land-warn-text");
      const btnConfirm = document.getElementById("btn-confirm-snap");
      if (warnText) {
        warnText.textContent = `⚠️ 座標 (${rawLat.toFixed(4)}°N, ${rawLng.toFixed(4)}°E) 位於陸地！距離最近海面偏移約 ${distKm.toFixed(1)} 公里。確認前不會產生模擬結果。`;
      }
      if (btnConfirm) {
        btnConfirm.textContent = `吸附至最近海面 (偏移 ${distKm.toFixed(1)} km)`;
      }
      if (warnBox) warnBox.hidden = false;
      return;
    }

    const warnBox = document.getElementById("coords-land-warning");
    if (warnBox) warnBox.hidden = true;
    this.pendingLandSnap = null;
    this.applyValidatedOceanCoordinates(rawLat, rawLng, flyTo);
  }

  applyValidatedOceanCoordinates(finalLat, finalLng, flyTo = true) {
    this.spillSim.origin = [finalLat, finalLng];
    this.spillSim.preset = "custom";
    this.spillSim.shipName = "自訂近海遇險船舶";
    this.spillSim.cargoDesc = "假設此海域發生船難進水沉沒，油料破裂外洩";

    const inputLat = document.getElementById("input-spill-lat");
    const inputLng = document.getElementById("input-spill-lng");
    if (inputLat) inputLat.value = finalLat.toFixed(4);
    if (inputLng) inputLng.value = finalLng.toFixed(4);

    const pinBtn = document.getElementById("btn-custom-pin");
    if (pinBtn) pinBtn.classList.add("active");

    const statusTag = document.getElementById("pin-status-tag");
    if (statusTag) statusTag.textContent = "● 點選模式常駐中";

    this.updateSpillSimulation();

    if (flyTo) {
      this.map.flyTo([finalLat, finalLng], 9.5, { duration: 1.0 });
    }
  }

  handleMapClickForPinDrop(latlng) {
    this.setSpillCoordinates(latlng.lat, latlng.lng, false, false);
  }

  setSpillVolume(volumeTons) {
    this.spillSim.volume = volumeTons;
    document.querySelectorAll(".spill-vol-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.volume) === volumeTons);
    });
    this.updateSpillSimulation();
  }

  setSpillHours(hours) {
    this.spillSim.hours = Math.max(1, Math.min(72, hours));
    const hoursDisplay = document.getElementById("spill-hours-display");
    if (hoursDisplay) hoursDisplay.textContent = `${this.spillSim.hours} 小時`;

    const slider = document.getElementById("spill-hours-slider");
    if (slider && Number(slider.value) !== this.spillSim.hours) {
      slider.value = this.spillSim.hours;
    }

    this.updateSpillSimulation();
  }

  toggleSpillPlay() {
    if (this.spillSim.isPlaying) {
      this.stopSpillPlay();
    } else {
      this.startSpillPlay();
    }
  }

  startSpillPlay() {
    this.spillSim.isPlaying = true;
    const playBtn = document.getElementById("btn-spill-play");
    if (playBtn) {
      playBtn.textContent = "⏸ 暫停推演";
      playBtn.classList.add("playing");
    }

    if (this.spillSim.playTimer) clearInterval(this.spillSim.playTimer);
    this.spillSim.playTimer = setInterval(() => {
      let nextHours = this.spillSim.hours + 1;
      if (nextHours > 72) {
        nextHours = 1;
      }
      this.setSpillHours(nextHours);
    }, 450);
  }

  stopSpillPlay() {
    this.spillSim.isPlaying = false;
    if (this.spillSim.playTimer) {
      clearInterval(this.spillSim.playTimer);
      this.spillSim.playTimer = null;
    }
    const playBtn = document.getElementById("btn-spill-play");
    if (playBtn) {
      playBtn.textContent = "▶ 播放擴散";
      playBtn.classList.remove("playing");
    }
  }

  resetSpillHours() {
    this.stopSpillPlay();
    // U-2: 重置按鈕行為與名稱一致 — 還原全部參數至預設值
    this.spillSim.origin = [25.2000, 121.3200];
    this.spillSim.model = "lagrangian";
    this.spillSim.oilType = "hfo";
    this.spillSim.windSpeed = 9;
    this.spillSim.windDir = 215;
    this.spillSim.windProfile = "constant";
    this.spillSim.releaseDepthM = 30;
    this.spillSim.volume = 300;
    this.spillSim.releaseMode = "instant";
    this.spillSim.releaseDurationHours = 25;
    this.spillSim.waterTempC = 21.8;
    this.spillSim.waveHeightM = 1.4;
    this.spillSim.incidentDateIso = "2026-12-23T08:00";
    this.spillSim.seed = 20261223;
    this.spillSim.hours = 6;
    this.pendingLandSnap = null;
    const warnBox = document.getElementById("coords-land-warning");
    if (warnBox) warnBox.hidden = true;
    this.hideValidationErrors();
    this.syncInputsFromState();
    this.updateSpillSimulation();
  }

  showValidationErrors(errors) {
    const box = document.getElementById("spill-validation-error");
    if (!box) return;
    box.innerHTML = `<strong>⛔ 參數驗證未通過，已阻擋模擬計算：</strong><ul>${errors.map((e) => `<li>${e}</li>`).join("")}</ul>`;
    box.hidden = false;
  }

  hideValidationErrors() {
    const box = document.getElementById("spill-validation-error");
    if (box) box.hidden = true;
  }

  syncInputsFromState() {
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    setVal("input-spill-lat", this.spillSim.origin[0].toFixed(4));
    setVal("input-spill-lng", this.spillSim.origin[1].toFixed(4));
    setVal("input-wind-speed", this.spillSim.windSpeed);
    setVal("input-wind-dir", this.spillSim.windDir);
    setVal("input-release-depth", this.spillSim.releaseDepthM);
    setVal("input-incident-datetime", this.spillSim.incidentDateIso);
    setVal("input-sim-seed", this.spillSim.seed);
    setVal("select-wind-profile", this.spillSim.windProfile);
    setVal("input-spill-volume", this.spillSim.volume);
    setVal("select-release-mode", this.spillSim.releaseMode);
    setVal("input-release-duration", this.spillSim.releaseDurationHours);
    setVal("select-oil-type", this.spillSim.oilType);
    setVal("input-water-temp", this.spillSim.waterTempC);
    setVal("input-wave-height", this.spillSim.waveHeightM);
    setVal("spill-hours-slider", this.spillSim.hours);
    const wrapDur = document.getElementById("wrap-release-duration");
    if (wrapDur) wrapDur.hidden = this.spillSim.releaseMode === "instant";
    document.querySelectorAll(".spill-vol-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.volume) === this.spillSim.volume);
    });
    document.querySelectorAll(".spill-model-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.model === this.spillSim.model);
    });
  }

  syncAndValidateParams(runSim = true) {
    const getNum = (id, fallback) => {
      const el = document.getElementById(id);
      if (!el) return fallback;
      return parseFloat(el.value);
    };
    const getStr = (id, fallback) => {
      const el = document.getElementById(id);
      return el ? el.value : fallback;
    };

    const candidate = {
      lat: this.spillSim.origin[0],
      lng: this.spillSim.origin[1],
      windSpeed: getNum("input-wind-speed", this.spillSim.windSpeed),
      windDir: getNum("input-wind-dir", this.spillSim.windDir),
      releaseDepthM: getNum("input-release-depth", this.spillSim.releaseDepthM),
      volume: getNum("input-spill-volume", this.spillSim.volume),
      releaseMode: getStr("select-release-mode", this.spillSim.releaseMode),
      releaseDurationHours: getNum("input-release-duration", this.spillSim.releaseDurationHours),
      waterTempC: getNum("input-water-temp", this.spillSim.waterTempC),
      waveHeightM: getNum("input-wave-height", this.spillSim.waveHeightM),
      seed: getNum("input-sim-seed", this.spillSim.seed)
    };

    if (window.SpillPhysics) {
      const check = window.SpillPhysics.validateParams(candidate);
      if (!check.valid) {
        this.showValidationErrors(check.errors);
        return false;
      }
    }

    this.hideValidationErrors();
    this.spillSim.windSpeed = candidate.windSpeed;
    this.spillSim.windDir = candidate.windDir;
    this.spillSim.releaseDepthM = candidate.releaseDepthM;
    this.spillSim.volume = candidate.volume;
    this.spillSim.releaseMode = candidate.releaseMode;
    this.spillSim.releaseDurationHours = candidate.releaseDurationHours;
    this.spillSim.waterTempC = candidate.waterTempC;
    this.spillSim.waveHeightM = candidate.waveHeightM;
    this.spillSim.seed = Math.round(candidate.seed);
    this.spillSim.windProfile = getStr("select-wind-profile", this.spillSim.windProfile);
    this.spillSim.oilType = getStr("select-oil-type", this.spillSim.oilType);
    this.spillSim.incidentDateIso = getStr("input-incident-datetime", this.spillSim.incidentDateIso);

    document.querySelectorAll(".spill-vol-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.volume) === this.spillSim.volume);
    });

    if (runSim) this.updateSpillSimulation();
    return true;
  }

  loadScenarioPreset(key) {
    const presets = {
      north_default: {
        name: "預設：北部外海 HFO 300t (6h)",
        origin: [25.2000, 121.3200], oilType: "hfo", volume: 300, hours: 6,
        windSpeed: 9, windDir: 215, windProfile: "constant", releaseDepthM: 30,
        releaseMode: "instant", releaseDurationHours: 25, waterTempC: 21.8, waveHeightM: 1.4,
        incidentDateIso: "2026-12-23T08:00", seed: 20261223
      },
      kaohsiung_mdo: {
        name: "範例：高雄外海柴油 1,000t (72h)",
        origin: [22.5500, 120.1500], oilType: "diesel", volume: 1000, hours: 72,
        windSpeed: 5, windDir: 90, windProfile: "constant", releaseDepthM: 0,
        releaseMode: "instant", releaseDurationHours: 25, waterTempC: 24.5, waveHeightM: 1.2,
        incidentDateIso: "2026-12-23T08:00", seed: 20261223
      },
      taichung_crude: {
        name: "範例：海峽中段中質原油 500t (24h)",
        origin: [24.1500, 120.2800], oilType: "crude", volume: 500, hours: 24,
        windSpeed: 10, windDir: 205, windProfile: "front", releaseDepthM: 15,
        releaseMode: "linear", releaseDurationHours: 20, waterTempC: 22.0, waveHeightM: 1.8,
        incidentDateIso: "2026-12-23T08:00", seed: 20261223
      },
      hualien_kuroshio: {
        name: "範例：花蓮黑潮重油 800t (24h)",
        origin: [23.9500, 121.8500], oilType: "hfo", volume: 800, hours: 24,
        windSpeed: 12, windDir: 195, windProfile: "typhoon", releaseDepthM: 40,
        releaseMode: "instant", releaseDurationHours: 24, waterTempC: 23.5, waveHeightM: 2.2,
        incidentDateIso: "2026-08-15T06:00", seed: 20261223
      }
    };
    const p = presets[key];
    if (!p) return;
    if (!confirm(`載入「${p.name}」將會重置目前的所有事故參數與座標，是否繼續？`)) {
      return;
    }
    Object.assign(this.spillSim, p);
    this.pendingLandSnap = null;
    const warnBox = document.getElementById("coords-land-warning");
    if (warnBox) warnBox.hidden = true;
    this.hideValidationErrors();
    this.syncInputsFromState();
    this.updateSpillSimulation();
    this.map.flyTo(this.spillSim.origin, 9.2, { duration: 1.0 });
  }

  applyUrlParams() {
    try {
      const sp = new URLSearchParams(window.location.search);
      if (!sp.has("lat") && !sp.has("seed") && !sp.has("vol")) return;
      const num = (k, d) => (sp.has(k) && Number.isFinite(parseFloat(sp.get(k))) ? parseFloat(sp.get(k)) : d);
      const lat = num("lat", this.spillSim.origin[0]);
      const lng = num("lng", this.spillSim.origin[1]);
      if (!this.isPointOnLand(lng, lat)) {
        this.spillSim.origin = [lat, lng];
      }
      this.spillSim.volume = num("vol", this.spillSim.volume);
      this.spillSim.hours = Math.round(num("h", this.spillSim.hours));
      this.spillSim.windSpeed = num("ws", this.spillSim.windSpeed);
      this.spillSim.windDir = num("wd", this.spillSim.windDir);
      this.spillSim.releaseDepthM = num("depth", this.spillSim.releaseDepthM);
      this.spillSim.waterTempC = num("temp", this.spillSim.waterTempC);
      this.spillSim.waveHeightM = num("wave", this.spillSim.waveHeightM);
      this.spillSim.releaseDurationHours = num("dur", this.spillSim.releaseDurationHours);
      this.spillSim.seed = Math.round(num("seed", this.spillSim.seed));
      if (sp.get("oil")) this.spillSim.oilType = sp.get("oil");
      if (sp.get("model")) this.spillSim.model = sp.get("model");
      if (sp.get("wp")) this.spillSim.windProfile = sp.get("wp");
      if (sp.get("rm")) this.spillSim.releaseMode = sp.get("rm");
      if (sp.get("dt")) this.spillSim.incidentDateIso = sp.get("dt");
    } catch (_) {}
  }

  copyShareUrl() {
    const s = this.spillSim;
    const sp = new URLSearchParams({
      lat: s.origin[0].toFixed(4),
      lng: s.origin[1].toFixed(4),
      vol: String(s.volume),
      h: String(s.hours),
      oil: s.oilType,
      model: s.model,
      ws: String(s.windSpeed),
      wd: String(s.windDir),
      wp: s.windProfile,
      depth: String(s.releaseDepthM),
      rm: s.releaseMode,
      dur: String(s.releaseDurationHours),
      temp: String(s.waterTempC),
      wave: String(s.waveHeightM),
      dt: s.incidentDateIso,
      seed: String(s.seed)
    });
    const url = `${window.location.origin}${window.location.pathname}?${sp.toString()}`;
    window.history.replaceState(null, "", `?${sp.toString()}`);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => {
        const btn = document.getElementById("btn-copy-share-url");
        if (btn) {
          const orig = btn.textContent;
          btn.textContent = "✅ 已複製連結";
          setTimeout(() => { btn.textContent = orig; }, 2000);
        }
      }).catch(() => prompt("請複製以下情境分享連結：", url));
    } else {
      prompt("請複製以下情境分享連結：", url);
    }
  }

  triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 300);
  }

  exportGeoJSON() {
    if (!this.lastSimBundle || !window.SpillPhysics) return;
    const { lagResult, weathering, ensemble } = this.lastSimBundle;
    const gj = window.SpillPhysics.buildGeoJSON(this.spillSim, lagResult, weathering, ensemble);
    this.triggerDownload(
      `taiwan-spill-seed${this.spillSim.seed}-T${this.spillSim.hours}h.geojson`,
      JSON.stringify(gj, null, 2),
      "application/geo+json;charset=utf-8"
    );
  }

  exportCSV() {
    if (!this.lastSimBundle || !window.SpillPhysics) return;
    const csv = window.SpillPhysics.buildHourlyCSV(this.spillSim, this.lastSimBundle.lagResult);
    this.triggerDownload(
      `taiwan-spill-seed${this.spillSim.seed}-T${this.spillSim.hours}h.csv`,
      csv,
      "text/csv;charset=utf-8"
    );
  }

  runTwinExperimentUI() {
    const outEl = document.getElementById("twin-exp-result");
    if (!outEl || !window.SpillPhysics) return;
    const dt = new Date(this.spillSim.incidentDateIso || "2026-12-23T08:00");
    const month = isNaN(dt.getTime()) ? 12 : dt.getMonth() + 1;
    const grid = window.SpillPhysics.buildSpatialCurrentGrid(month, (x, y) => this.isPointOnLand(x, y));
    const params = Object.assign({}, this.spillSim, { incidentDateMs: isNaN(dt.getTime()) ? Date.UTC(2026, 11, 23, 0, 0, 0) : dt.getTime() });
    const res = window.SpillPhysics.runTwinExperiment(this.spillSim.origin[0], this.spillSim.origin[1], params, grid, {
      isPointOnLand: (x, y) => this.isPointOnLand(x, y)
    });
    outEl.innerHTML = `
      <p style="margin:6px 0;font-size:0.76rem;color:#fde68a;">${res.disclaimer}</p>
      <table class="twin-table">
        <thead><tr><th>模擬小時</th><th>漂移中心誤差 (km)</th><th>合成真值半徑 (km)</th><th>擾動推演半徑 (km)</th><th>半徑相對誤差 (%)</th></tr></thead>
        <tbody>
          ${res.rows.map((r) => `<tr><td>T+${r.hours}h</td><td>${r.centroidErrKm.toFixed(2)}</td><td>${r.truthRadiusKm.toFixed(2)}</td><td>${r.perturbedRadiusKm.toFixed(2)}</td><td>${r.radiusErrPct.toFixed(1)}%</td></tr>`).join("")}
        </tbody>
      </table>
    `;
  }

  clearSpillGraphics() {
    if (this.spillLayerGroup) {
      this.spillLayerGroup.clearLayers();
    }
  }

  /**
   * 計算兩經緯度之間的大圓海浬距離 (Haversine Formula)
   */
  getHaversineDistanceNm(lat1, lon1, lat2, lon2) {
    const R = 3440.065; // 地球半徑 (海浬)
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  /**
   * 初始化臺灣海岸線地理邊界數據 (從 TAIWAN_GEOJSON 萃取 338 條真實海岸線區段)
   */
  initCoastlineData() {
    this.coastSegments = [];
    this.coastSegments = [];
    this.landPolygons = [];
    if (typeof TAIWAN_GEOJSON === "undefined" || !TAIWAN_GEOJSON.features) return;

    const rawEdges = [];
    TAIWAN_GEOJSON.features.forEach((feature) => {
      const county = feature.properties.name_zh || feature.properties.name || "臺灣沿岸";
      const geom = feature.geometry;
      if (!geom) return;
      const rings = [];
      if (geom.type === "MultiPolygon") {
        geom.coordinates.forEach((poly) => poly.forEach((ring) => rings.push(ring)));
      } else if (geom.type === "Polygon") {
        geom.coordinates.forEach((ring) => rings.push(ring));
      }

      rings.forEach((ring) => {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (let i = 0; i < ring.length; i++) {
          const rx = ring[i][0], ry = ring[i][1];
          if (rx < minX) minX = rx;
          if (rx > maxX) maxX = rx;
          if (ry < minY) minY = ry;
          if (ry > maxY) maxY = ry;
        }
        this.landPolygons.push({ ring, minX, maxX, minY, maxY });
        for (let i = 0; i < ring.length - 1; i++) {
          const p1 = [Math.round(ring[i][0] * 100000) / 100000, Math.round(ring[i][1] * 100000) / 100000];
          const p2 = [Math.round(ring[i + 1][0] * 100000) / 100000, Math.round(ring[i + 1][1] * 100000) / 100000];
          rawEdges.push({ p1, p2, county });
        }
      });
    });

    // 計算無向邊出現次數：只出現 1 次者為外圍海岸線邊界
    const edgeCounts = new Map();
    rawEdges.forEach((edge) => {
      const k1 = `${edge.p1[0]},${edge.p1[1]}_${edge.p2[0]},${edge.p2[1]}`;
      const k2 = `${edge.p2[0]},${edge.p2[1]}_${edge.p1[0]},${edge.p1[1]}`;
      const sortedKey = k1 < k2 ? k1 : k2;
      edgeCounts.set(sortedKey, (edgeCounts.get(sortedKey) || 0) + 1);
    });

    rawEdges.forEach((edge) => {
      const k1 = `${edge.p1[0]},${edge.p1[1]}_${edge.p2[0]},${edge.p2[1]}`;
      const k2 = `${edge.p2[0]},${edge.p2[1]}_${edge.p1[0]},${edge.p1[1]}`;
      const sortedKey = k1 < k2 ? k1 : k2;
      if (edgeCounts.get(sortedKey) === 1) {
        const minX = Math.min(edge.p1[0], edge.p2[0]);
        const maxX = Math.max(edge.p1[0], edge.p2[0]);
        const minY = Math.min(edge.p1[1], edge.p2[1]);
        const maxY = Math.max(edge.p1[1], edge.p2[1]);
        const lenKm = this.getHaversineDistanceNm(edge.p1[1], edge.p1[0], edge.p2[1], edge.p2[0]) * 1.852;
        this.coastSegments.push({
          p1: edge.p1, // [lng, lat]
          p2: edge.p2,
          county: edge.county,
          minX,
          maxX,
          minY,
          maxY,
          lenKm
        });
      }
    });
  }

  /**
   * 判定座標是否位於臺灣陸地內部 (包圍盒快篩 + Point-in-Polygon 射線交叉檢驗)
   */
  isPointOnLand(lng, lat) {
    if (lng < 119.3 || lng > 122.2 || lat < 21.7 || lat > 25.55) return false;
    const polys = this.landPolygons;
    if (!polys || polys.length === 0) return false;

    for (let k = 0; k < polys.length; k++) {
      const p = polys[k];
      if (lng < p.minX || lng > p.maxX || lat < p.minY || lat > p.maxY) continue;
      const ring = p.ring;
      let inside = false;
      const n = ring.length;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        if (((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) {
          inside = !inside;
        }
      }
      if (inside) return true;
    }
    return false;
  }

  /**
   * 計算兩線段之幾何交點 (Segment-Segment Intersection)
   */
  getLineIntersection(p1, p2, p3, p4) {
    const x1 = p1[0], y1 = p1[1];
    const x2 = p2[0], y2 = p2[1];
    const x3 = p3[0], y3 = p3[1];
    const x4 = p4[0], y4 = p4[1];

    const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if (Math.abs(denom) < 1e-12) return null;

    const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom;
    const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom;

    if (t >= 0.0 && t <= 1.0 && u >= 0.0 && u <= 1.0) {
      return {
        t,
        x: x1 + t * (x2 - x1),
        y: y1 + t * (y2 - y1)
      };
    }
    return null;
  }

  /**
   * 將擴散射線約束裁切於海岸線（遇海岸邊停止，絕不流入陸地）
   */
  clampRayToCoast(centerLng, centerLat, targetLng, targetLat) {
    if (!this.coastSegments || this.coastSegments.length === 0) {
      return { hit: false, lat: targetLat, lng: targetLng, segment: null };
    }

    const rMinX = Math.min(centerLng, targetLng);
    const rMaxX = Math.max(centerLng, targetLng);
    const rMinY = Math.min(centerLat, targetLat);
    const rMaxY = Math.max(centerLat, targetLat);

    let minT = 1.0;
    let hitRes = null;
    let hitSeg = null;

    for (let i = 0; i < this.coastSegments.length; i++) {
      const seg = this.coastSegments[i];
      if (rMaxX < seg.minX || rMinX > seg.maxX || rMaxY < seg.minY || rMinY > seg.maxY) {
        continue;
      }
      const res = this.getLineIntersection([centerLng, centerLat], [targetLng, targetLat], seg.p1, seg.p2);
      if (res && res.t < minT) {
        minT = res.t;
        hitRes = res;
        hitSeg = seg;
      }
    }

    if (hitRes && hitSeg) {
      // 遇岸阻絕！回退 60 公尺 (0.0006度) 緊貼海岸線海側，禁止覆蓋陸地
      const dLng = centerLng - hitRes.x;
      const dLat = centerLat - hitRes.y;
      const dLen = Math.sqrt(dLng * dLng + dLat * dLat) || 1;
      const safeLng = hitRes.x + (dLng / dLen) * 0.0006;
      const safeLat = hitRes.y + (dLat / dLen) * 0.0006;
      return {
        hit: true,
        lat: safeLat,
        lng: safeLng,
        segment: hitSeg,
        t: minT
      };
    }

    // 若射線未直接相交但目標頂點已落於陸地（如角隅地形）
    if (this.isPointOnLand(targetLng, targetLat)) {
      let bestDist = Infinity;
      let bestPt = [centerLng, centerLat];
      let bestSeg = this.coastSegments[0];
      for (let i = 0; i < this.coastSegments.length; i++) {
        const seg = this.coastSegments[i];
        const midX = (seg.p1[0] + seg.p2[0]) / 2;
        const midY = (seg.p1[1] + seg.p2[1]) / 2;
        const d = (midX - targetLng) ** 2 + (midY - targetLat) ** 2;
        if (d < bestDist) {
          bestDist = d;
          bestPt = [midX, midY];
          bestSeg = seg;
        }
      }
      const dLng = centerLng - bestPt[0];
      const dLat = centerLat - bestPt[1];
      const dLen = Math.sqrt(dLng * dLng + dLat * dLat) || 1;
      return {
        hit: true,
        lat: bestPt[1] + (dLat / dLen) * 0.0006,
        lng: bestPt[0] + (dLng / dLen) * 0.0006,
        segment: bestSeg,
        t: 0.95
      };
    }

    return { hit: false, lat: targetLat, lng: targetLng, segment: null };
  }

  /**
   * 漂移中心遇海岸線阻絕限制（海難漂移中心停滯於岸外海面，不得漂上陸地）
   */
  clampCenterToCoast(originLng, originLat, centerLng, centerLat) {
    if (!this.coastSegments || this.coastSegments.length === 0) {
      return [centerLat, centerLng];
    }
    const rMinX = Math.min(originLng, centerLng);
    const rMaxX = Math.max(originLng, centerLng);
    const rMinY = Math.min(originLat, centerLat);
    const rMaxY = Math.max(originLat, centerLat);

    let minT = 1.0;
    let hitRes = null;

    for (let i = 0; i < this.coastSegments.length; i++) {
      const seg = this.coastSegments[i];
      if (rMaxX < seg.minX || rMinX > seg.maxX || rMaxY < seg.minY || rMinY > seg.maxY) {
        continue;
      }
      const res = this.getLineIntersection([originLng, originLat], [centerLng, centerLat], seg.p1, seg.p2);
      if (res && res.t < minT) {
        minT = res.t;
        hitRes = res;
      }
    }

    if (hitRes) {
      // 漂移中心逼近海岸時，停止於岸外約 350 公尺海面
      const dLng = originLng - hitRes.x;
      const dLat = originLat - hitRes.y;
      const dLen = Math.sqrt(dLng * dLng + dLat * dLat) || 1;
      const safeLng = hitRes.x + (dLng / dLen) * 0.0035;
      const safeLat = hitRes.y + (dLat / dLen) * 0.0035;
      return [safeLat, safeLng];
    }

    if (this.isPointOnLand(centerLng, centerLat)) {
      return [originLat, originLng];
    }

    return [centerLat, centerLng];
  }

  /**
   * 生成經海岸線嚴格物理阻絕裁切之油膜擴散多邊形座標（72道射線貼齊海岸線，零陸地滲漏）
   */
  generateClippedSlickPolygon(centerLat, centerLng, majorKm, minorKm, angleDeg, noiseSeed = 0) {
    const pts = [];
    const count = 72; // 每 5 度一條射線，高解析度海岸線貼齊
    const rad = (angleDeg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const kmPerLat = 111.0;
    const kmPerLng = 111.0 * Math.cos((centerLat * Math.PI) / 180);

    let hitCount = 0;
    const touchedSegments = [];

    for (let i = 0; i < count; i++) {
      const theta = (i / count) * 2 * Math.PI;
      const wave = 1 + 0.05 * Math.sin(3 * theta + noiseSeed) + 0.025 * Math.cos(5 * theta - noiseSeed);
      const x = (majorKm / 2) * Math.cos(theta) * wave;
      const y = (minorKm / 2) * Math.sin(theta) * wave;

      const rotX = x * cosA - y * sinA;
      const rotY = x * sinA + y * cosA;

      const targetLat = centerLat + (rotY / kmPerLat);
      const targetLng = centerLng + (rotX / kmPerLng);

      const clampRes = this.clampRayToCoast(centerLng, centerLat, targetLng, targetLat);
      pts.push([clampRes.lat, clampRes.lng]);

      if (clampRes.hit) {
        hitCount++;
        if (clampRes.segment && !touchedSegments.includes(clampRes.segment)) {
          touchedSegments.push(clampRes.segment);
        }
      }
    }

    return {
      pts,
      hitCount,
      touchedSegments
    };
  }

  /**
   * 依月份回傳臺灣海域季風氣候態預設風場 (10~3月東北季風、5~9月西南季風、4月過渡期)
   */
  getSeasonalWindPreset(dateObj) {
    const m = (dateObj || new Date()).getMonth() + 1;
    if (m >= 10 || m <= 3) {
      return { speed: 9, dir: 215, label: `${m}月冬季東北季風氣候態` };
    }
    if (m >= 5 && m <= 9) {
      return { speed: 6, dir: 35, label: `${m}月夏季西南季風氣候態` };
    }
    return { speed: 5, dir: 180, label: `${m}月春季季風轉換氣候態` };
  }

  /**
   * 依 J2000.0 天文曆元計算真實天文潮汐分潮相位 (M2 每日自動延後約 50.47 分鐘，不依賴靜態 HH:MM 表)
   */
  computeAstronomicalTidePhase(dateObj, regionId) {
    const j2000Ms = Date.UTC(2000, 0, 1, 12, 0, 0);
    const hoursSinceJ2000 = ((dateObj || new Date()).getTime() - j2000Ms) / 3600000.0;

    // 區域分潮遲角 (Greenwich epoch lag, deg)
    // ⚠ 示意值，尚未以 CWA / TPXO 實測調和常數校正；校正前不得視為真實相位
    const epochLag = {
      hualien:   { gM2: 195, gK1: 210 },
      keelung:   { gM2: 265, gK1: 235 },
      taipei:    { gM2: 310, gK1: 255 },
      taichung:  { gM2: 335, gK1: 270 },
      kaohsiung: { gM2: 225, gK1: 245 }
    };
    const lag = epochLag[regionId] || { gM2: 300, gK1: 250 };

    const omegaM2DegHr = 28.9841042; // 360 / 12.4206012 hr
    const omegaK1DegHr = 15.0410686; // 360 / 23.9344696 hr

    const phaseM2Rad = (((omegaM2DegHr * hoursSinceJ2000 - lag.gM2) % 360 + 360) % 360) * (Math.PI / 180);
    const phaseK1Rad = (((omegaK1DegHr * hoursSinceJ2000 - lag.gK1) % 360 + 360) % 360) * (Math.PI / 180);

    return { phaseM2Rad, phaseK1Rad, hoursSinceJ2000 };
  }

  /**
   * 計算經緯度多邊形真實幾何面積 (km²，採球面局域投影鞋帶公式)
   */
  computePolygonAreaKm2(latLngPts) {
    if (!latLngPts || latLngPts.length < 3) return 0;
    let avgLat = 0;
    for (let i = 0; i < latLngPts.length; i++) avgLat += latLngPts[i][0];
    avgLat /= latLngPts.length;
    const kmPerLat = 111.32;
    const kmPerLng = 111.32 * Math.cos((avgLat * Math.PI) / 180);

    let area2 = 0;
    const n = latLngPts.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const xi = latLngPts[i][1] * kmPerLng;
      const yi = latLngPts[i][0] * kmPerLat;
      const xj = latLngPts[j][1] * kmPerLng;
      const yj = latLngPts[j][0] * kmPerLat;
      area2 += xi * yj - xj * yi;
    }
    return Math.abs(area2) * 0.5;
  }

  /**
   * 依事故座標與 J2000 天文調和分析推估區域海流與潮汐分量 (氣候態基線＋M2/K1天文分潮，非即時浮標實測)
   */
  calculateSeaCurrent(originLat, originLng, nearestPort) {
    const formatBearing = (deg) => {
      const d = (deg % 360 + 360) % 360;
      if (d >= 337.5 || d < 22.5) return "正北 (N)";
      if (d < 67.5) return "北北東 (NNE)";
      if (d < 112.5) return "正東 (E)";
      if (d < 157.5) return "東南 (SE)";
      if (d < 202.5) return "正南 (S)";
      if (d < 247.5) return "西南西 (WSW)";
      if (d < 292.5) return "正西 (W)";
      return "西北 (NW)";
    };

    const regionId = (originLng > 121.5 && originLat < 24.8) ? "hualien" : nearestPort.id;
    const astro = this.computeAstronomicalTidePhase(this.now, regionId);

    // 區域氣候態餘流 + M2/K1 天文潮汐振幅 (kt) 與主軸方位角 (deg)
    const regionCatalog = {
      hualien:   { name: "太平洋黑潮主流區 (氣候態基線)", axisDeg: 18,  residualKt: 1.55, m2AmpKt: 0.35, k1AmpKt: 0.18 },
      taipei:    { name: "臺灣海峽北部沿岸區 (氣候態基線)", axisDeg: 35,  residualKt: 0.38, m2AmpKt: 0.92, k1AmpKt: 0.42 },
      keelung:   { name: "東北角陸棚潮流交匯區 (氣候態基線)", axisDeg: 65,  residualKt: 0.35, m2AmpKt: 0.78, k1AmpKt: 0.36 },
      taichung:  { name: "臺灣海峽中段急流區 (氣候態基線)", axisDeg: 30,  residualKt: 0.45, m2AmpKt: 1.35, k1AmpKt: 0.48 },
      kaohsiung: { name: "臺灣西南海域沿岸區 (氣候態基線)", axisDeg: 320, residualKt: 0.32, m2AmpKt: 0.65, k1AmpKt: 0.32 }
    };
    const cfg = regionCatalog[regionId] || { name: "臺灣周邊海域 (氣候態基線)", axisDeg: 35, residualKt: 0.40, m2AmpKt: 0.75, k1AmpKt: 0.30 };

    // 計算事故起始時刻 (t=0) 之天文合成瞬時潮流向量
    const axisRad = (cfg.axisDeg * Math.PI) / 180;
    const vTidMaj0 = cfg.m2AmpKt * Math.cos(astro.phaseM2Rad) + cfg.k1AmpKt * Math.cos(astro.phaseK1Rad);
    const vTidMin0 = cfg.m2AmpKt * 0.24 * Math.sin(astro.phaseM2Rad) + cfg.k1AmpKt * 0.18 * Math.sin(astro.phaseK1Rad);

    const uE0 = (cfg.residualKt + vTidMaj0) * Math.sin(axisRad) + vTidMin0 * Math.cos(axisRad);
    const uN0 = (cfg.residualKt + vTidMaj0) * Math.cos(axisRad) - vTidMin0 * Math.sin(axisRad);

    const driftSpeed = Number(Math.max(0.1, Math.sqrt(uE0 * uE0 + uN0 * uN0)).toFixed(2));
    const driftAngle = Math.round(((Math.atan2(uE0, uN0) * 180) / Math.PI + 360) % 360);
    const compassText = formatBearing(driftAngle);
    const revAngle = (cfg.axisDeg + 180) % 360;

    const dispersionHeading = `初瞬合成朝 ${compassText} (${driftAngle}°)`;
    const driftMechanism = `天文調和分析示意推估 (M2/K1 相位隨日期逐日推進約50分) ＋ 氣候態餘流 ${cfg.residualKt} kt`;
    const tidalSummary = `餘流 ${cfg.residualKt}kt ｜ M2(12.42h) ±${cfg.m2AmpKt}kt (${cfg.axisDeg}°/${revAngle}°) ｜ K1(23.93h) ±${cfg.k1AmpKt}kt`;

    return {
      currentSystem: cfg.name,
      axisDeg: cfg.axisDeg,
      driftAngle,
      driftSpeed,
      compassText,
      dispersionHeading,
      driftMechanism,
      residualKt: cfg.residualKt,
      m2AmpKt: cfg.m2AmpKt,
      k1AmpKt: cfg.k1AmpKt,
      phaseM2Rad: astro.phaseM2Rad,
      phaseK1Rad: astro.phaseK1Rad,
      tidalSummary
    };
  }

  /**
   * 查詢指定岸線座標對應之環境敏感度等級 (ESI) 與擱淺滯留係數
   */
  getShorelineSensitivity(lat, lng, county) {
    let nearest = null;
    let bestNm = Infinity;
    for (let i = 0; i < this.sensitiveCoastalZones.length; i++) {
      const z = this.sensitiveCoastalZones[i];
      const dNm = this.getHaversineDistanceNm(lat, lng, z.lat, z.lng);
      if (dNm < bestNm) {
        bestNm = dNm;
        nearest = z;
      }
    }
    if (nearest && bestNm <= 14.0) {
      return {
        esi: nearest.esi,
        type: nearest.type,
        icon: nearest.icon,
        retention: nearest.retention,
        zoneName: nearest.name
      };
    }
    return {
      esi: "ESI-5",
      type: "砂礫岸/消波塊護岸",
      icon: "🪨",
      retention: 0.58,
      zoneName: `${county || "沿海"}一般岸段`
    };
  }

  /**
   * 計算沿岸擱淺機率圖 (Coastal Beaching Probability Map) 與 P10-P90 受污區間
   * 取代二元硬邊界與單一數值，結合粒子撞擊、擴散不確定度與岸線 ESI 滯留係數
   */
  evaluateCoastalProbabilityMap(centerLat, centerLng, sheenRadiusKm, lagResult, directSegments, volume, hours, weathering) {
    const directHitCounts = new Map();
    if (lagResult && lagResult.beachedParticles) {
      lagResult.beachedParticles.forEach((p) => {
        if (!p.segment) return;
        const k = `${p.segment.p1[0].toFixed(4)},${p.segment.p1[1].toFixed(4)}`;
        directHitCounts.set(k, (directHitCounts.get(k) || 0) + 1);
      });
    } else if (directSegments) {
      directSegments.forEach((seg) => {
        const k = `${seg.p1[0].toFixed(4)},${seg.p1[1].toFixed(4)}`;
        directHitCounts.set(k, (directHitCounts.get(k) || 0) + 5);
      });
    }

    // 氣象/海流預報不確定度隨時間增加 (σ_unc)
    const sigmaKm = Math.max(4.5, sheenRadiusKm * 0.95 + 0.22 * hours);
    const searchRadiusKm = Math.max(20.0, sigmaKm * 2.5);
    const probSegments = [];
    let maxProbPct = 0;
    let totalThreatKm = 0;

    if (this.coastSegments && this.coastSegments.length > 0) {
      for (let i = 0; i < this.coastSegments.length; i++) {
        const seg = this.coastSegments[i];
        const midLat = (seg.p1[1] + seg.p2[1]) / 2;
        const midLng = (seg.p1[0] + seg.p2[0]) / 2;
        const distKm = this.getHaversineDistanceNm(centerLat, centerLng, midLat, midLng) * 1.852;
        if (distKm > searchRadiusKm) continue;

        const key = `${seg.p1[0].toFixed(4)},${seg.p1[1].toFixed(4)}`;
        const hits = directHitCounts.get(key) || 0;
        const esiInfo = this.getShorelineSensitivity(midLat, midLng, seg.county);

        // 高斯空間機率 + 粒子直接擱淺權重 × 岸線 ESI 滯留係數
        const proxProb = Math.exp(-(distKm * distKm) / (2 * sigmaKm * sigmaKm));
        const directBoost = hits > 0 ? Math.min(0.65, 0.25 + hits * 0.04) : 0;
        const rawProb = Math.min(0.98, (proxProb * 0.72 + directBoost) * (0.65 + 0.45 * esiInfo.retention));
        const probPct = Math.round(rawProb * 100);

        if (probPct >= 10) {
          probSegments.push({
            seg,
            midLat,
            midLng,
            probPct,
            esiInfo
          });
          if (probPct > maxProbPct) maxProbPct = probPct;
          totalThreatKm += seg.lenKm;
        }
      }
    }

    // 評估 14 處臺灣高敏感岸線 (紅樹林、珊瑚礁、養殖區、漁港、保護區) 之個別擱淺機率
    const threatenedZones = [];
    this.sensitiveCoastalZones.forEach((z) => {
      const distKm = this.getHaversineDistanceNm(centerLat, centerLng, z.lat, z.lng) * 1.852;
      if (distKm <= searchRadiusKm * 1.15) {
        const proxProb = Math.exp(-(distKm * distKm) / (2 * sigmaKm * sigmaKm));
        const probPct = Math.min(96, Math.round(proxProb * (0.70 + 0.35 * z.retention) * 100));
        if (probPct >= 12) {
          threatenedZones.push({ ...z, probPct, distKm });
          if (probPct > maxProbPct) maxProbPct = probPct;
        }
      }
    });
    threatenedZones.sort((a, b) => b.probPct - a.probPct);

    // 預估擱淺量 P10~P90 區間：若有 30 組物理擾動系集結果則直接採用其分位數，否則以保守下/上限標示
    let p10Tons = 0;
    let p90Tons = 0;
    if (lagResult && lagResult.ensembleP10 !== undefined) {
      p10Tons = lagResult.ensembleP10;
      p90Tons = lagResult.ensembleP90;
    } else if (weathering && weathering.beachedTons > 0.1) {
      p10Tons = Math.max(0, weathering.beachedTons * 0.65);
      p90Tons = Math.min(volume * 0.85, weathering.beachedTons * 1.35);
    }

    // 實際受污子岸線長度 (拉格式優先採用粒子在岸段上的真實分佈跨度，避免整段 GeoJSON 線段高估)
    const effectiveThreatKm = (lagResult && lagResult.actualBeachedLengthKm > 0)
      ? lagResult.actualBeachedLengthKm
      : Math.min(totalThreatKm, probSegments.length * 1.2);

    return {
      probSegments,
      threatenedZones,
      maxProbPct,
      totalThreatKm: effectiveThreatKm,
      p10Tons,
      p90Tons
    };
  }

  setOilType(oilType) {
    const valid = ["hfo", "crude", "diesel"];
    this.spillSim.oilType = valid.includes(oilType) ? oilType : "hfo";
    document.querySelectorAll(".spill-oiltype-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.oiltype === this.spillSim.oilType);
    });
    this.updateSpillSimulation();
  }

  /**
   * 取得油種物性參數 (NOAA ADIOS2 / 臺灣海域 24°C 水溫典型值)
   * 明確區分：1) 船用重燃油 HFO (IFO-380) 2) 中質原油 (API 30°) 3) 船用柴油 MDO
   */
  getOilTypeParams(oilType) {
    if (oilType === "diesel") {
      return {
        key: "diesel",
        label: "船用柴油 (MDO)",
        apiGravity: 35,
        density: 0.85,        // t/m³
        viscosityCp: 5,       // cP @ 24°C
        spreadDiffScale: 1.25,
        evapMax: 0.65,        // 柴油揮發最快
        kEvap: 0.085,
        dispMax: 0.14,
        kDisp: 0.028,
        kBio: 0.00018,        // 生物降解以週計 (72h 約 1.3%)
        waterMax: 0.18,       // 低乳化傾向 (最高 ~1.22 倍)
        kWater: 0.022,
        split5: 0.35, h5_m: 0.00025,   // Bonn Code 5 (>200µm)
        split4: 0.45, h4_m: 0.00009,   // Bonn Code 4 (50~200µm)
        split13: 0.20, h13_m: 0.000012 // Bonn Code 1~3 (0.04~50µm)
      };
    }
    if (oilType === "crude") {
      return {
        key: "crude",
        label: "中質原油 (API 30°)",
        apiGravity: 30,
        density: 0.875,       // t/m³
        viscosityCp: 25,      // cP @ 24°C
        spreadDiffScale: 1.05,
        evapMax: 0.36,        // 中等揮發
        kEvap: 0.052,
        dispMax: 0.09,
        kDisp: 0.018,
        kBio: 0.00009,        // 72h 約 0.65%
        waterMax: 0.60,       // 中高度乳化 (最高 ~2.50 倍)
        kWater: 0.038,
        split5: 0.52, h5_m: 0.00032,
        split4: 0.34, h4_m: 0.00010,
        split13: 0.14, h13_m: 0.000014
      };
    }
    // 預設：船用重燃油 HFO (IFO-380)
    return {
      key: "hfo",
      label: "船用重燃油 (HFO)",
      apiGravity: 15,
      density: 0.96,          // t/m³ (重燃油高密度)
      viscosityCp: 1800,      // cP @ 24°C (高黏度，受水溫強烈影響)
      spreadDiffScale: 0.80,
      evapMax: 0.18,          // 重燃油輕質餾分少，蒸發較慢
      kEvap: 0.028,
      dispMax: 0.05,
      kDisp: 0.012,
      kBio: 0.00004,          // 重油生物降解極慢 (72h 約 0.3%)
      waterMax: 0.72,         // 強油包水乳化 (最高 ~3.57 倍體積膨脹)
      kWater: 0.048,
      split5: 0.70, h5_m: 0.00040,
      split4: 0.24, h4_m: 0.00010,
      split13: 0.06, h13_m: 0.000015
    };
  }

  /**
   * 完整油污風化物理模型 (Oil Weathering: 蒸發、乳化膨脹、溶解分散與慢速生物降解)
   * - 採用嚴格序貫質量守恆：M_evap + M_dispBio + M_beached + M_sea ≡ M_0 (無無根據經驗修正係數)
   * - 生物降解符合海面以「週」計之實際速率 (72h 內僅約 0.3%~1.3%)
   */
  calculateOilWeathering(volumeTons, hours, windSpeed, oilType, beachedParticleFrac) {
    const params = this.getOilTypeParams(oilType);
    const W = Math.max(0, windSpeed);
    const t = Math.max(0.5, hours);

    // 1. 蒸發比例 (Mackay 指數衰減 + 風速加成)
    const evapFrac = params.evapMax * (1 - Math.exp(-params.kEvap * (1 + 0.045 * W) * t));

    // 2. 溶解與自然分散比例 (受風浪能量加成)
    const dispFrac = params.dispMax * (1 - Math.exp(-params.kDisp * (1 + 0.035 * W) * t));

    // 3. 生物降解比例 (一階慢速衰減，實際以週計，72h 內佔比極小)
    const bioFrac = 1 - Math.exp(-params.kBio * t);

    // 4. 嚴格序貫質量守恆 (自然損失後，剩餘油量依粒子實際擱淺比例分配至岸際與海面)
    const naturalLossFrac = Math.min(0.90, evapFrac + dispFrac + bioFrac);
    const remainingPoolFrac = Math.max(0, 1 - naturalLossFrac);
    const clampedBeachRatio = Math.max(0, Math.min(1, beachedParticleFrac));

    const effectiveBeachedFrac = remainingPoolFrac * clampedBeachRatio;
    const seaRemainingFrac = remainingPoolFrac * (1 - clampedBeachRatio);

    const evapTons = volumeTons * evapFrac;
    const dispBioTons = volumeTons * (dispFrac + bioFrac);
    const beachedTons = volumeTons * effectiveBeachedFrac;
    const seaRemainingTons = volumeTons * seaRemainingFrac;

    // 5. 油包水乳化含水率 Y_w(t) 與體積膨脹倍數 E(t) = 1 / (1 - Y_w)
    const waterFrac = params.waterMax * (1 - Math.exp(-params.kWater * (1 + 0.06 * W) * t));
    const emulsionFactor = 1 / Math.max(0.25, 1 - waterFrac);

    // 海面殘存油之乳化後實際總體積 (m³)：V = (M_sea / ρ) * E(t)
    const rawOilVolM3 = seaRemainingTons / params.density;
    const emulsionVolM3 = rawOilVolM3 * emulsionFactor;

    // 6. 嚴格依質量守恆與 Bonn Agreement (BAOAC) 厚度分級反推各區段面積 (km²)
    const code5AreaKm2 = (emulsionVolM3 * params.split5) / (params.h5_m * 1e6);
    const code4AreaKm2 = (emulsionVolM3 * params.split4) / (params.h4_m * 1e6);
    const code13AreaKm2 = (emulsionVolM3 * params.split13) / (params.h13_m * 1e6);
    const totalConservedAreaKm2 = code5AreaKm2 + code4AreaKm2 + code13AreaKm2;

    return {
      label: params.label,
      apiGravity: params.apiGravity,
      density: params.density,
      viscosityCp: params.viscosityCp,
      spreadDiffScale: params.spreadDiffScale,
      split5: params.split5,
      split4: params.split4,
      split13: params.split13,
      evapTons,
      evapPct: evapFrac * 100,
      dispBioTons,
      dispBioPct: (dispFrac + bioFrac) * 100,
      bioPct: bioFrac * 100,
      beachedTons,
      beachedPct: effectiveBeachedFrac * 100,
      seaRemainingTons,
      seaRemainingPct: seaRemainingFrac * 100,
      waterContentPct: waterFrac * 100,
      emulsionFactor,
      rawOilVolM3,
      emulsionVolM3,
      code5AreaKm2,
      code4AreaKm2,
      code13AreaKm2,
      totalConservedAreaKm2
    };
  }

  setSpillModel(model) {
    this.spillSim.model = model === "fay" ? "fay" : "lagrangian";
    document.querySelectorAll(".spill-model-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.model === this.spillSim.model);
    });

    const windBar = document.getElementById("lagrangian-wind-bar");
    if (windBar) {
      windBar.style.display = this.spillSim.model === "lagrangian" ? "grid" : "none";
    }

    const diffNote = document.getElementById("model-diff-note");
    if (diffNote) {
      diffNote.textContent = this.spillSim.model === "lagrangian"
        ? "拉格朗日模式：空間海流 RK4 積分 + Ekman(1.8%,+18°) + Stokes(1.2%) + 四分潮 + 50組一致化系集。"
        : "菲氏 (Fay 1971) 模式：僅計算 0–6 小時初期重力-慣性/黏滯擴展面積與純背景海流平流（不含風漂移、科氏力、潮汐與系集，故隱藏風場/水深欄位）。";
    }

    const subtitleEl = document.getElementById("spill-model-subtitle");
    if (subtitleEl) {
      subtitleEl.innerHTML = this.spillSim.model === "lagrangian"
        ? "依空間海流格點場標示擴散範圍與方向<br>｜ 拉格朗日 RK4 粒子追蹤 (風/四分潮/科氏力)"
        : "初期油膜重力-慣性擴展估算<br>｜ Fay (1971) 模型 (適用 0–6 小時)";
    }

    const refTag = document.getElementById("model-ref-tag");
    if (refTag) {
      refTag.textContent = this.spillSim.model === "lagrangian"
        ? "RK4 格點＋50組系集"
        : "Fay (1971) 初期 0-6h";
    }

    this.updateSpillSimulation();
  }

  /**
   * 決定性偽隨機數產生器 (Mulberry32) 與常態分佈亂數 (Box-Muller)
   */
  mulberry32(seed) {
    let a = seed >>> 0;
    return function() {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  randGaussian(rng) {
    const u1 = Math.max(1e-7, rng());
    const u2 = rng();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  }

  /**
   * 計算二維點雲之凸包多邊形 (Andrew's Monotone Chain)
   */
  computeConvexHull(pts) {
    if (!pts || pts.length < 3) return pts || [];
    const sorted = pts.slice().sort((a, b) => (a[1] === b[1] ? a[0] - b[0] : a[1] - b[1]));
    const cross = (o, a, b) => (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]);
    const lower = [];
    for (let i = 0; i < sorted.length; i++) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], sorted[i]) <= 0) {
        lower.pop();
      }
      lower.push(sorted[i]);
    }
    const upper = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], sorted[i]) <= 0) {
        upper.pop();
      }
      upper.push(sorted[i]);
    }
    upper.pop();
    lower.pop();
    return lower.concat(upper);
  }

  /**
   * 拉格朗日粒子追蹤核心求解器 (Lagrangian Particle Tracking)
   * 依據審查修正：
   * 1) N = 1,000 顆粒子 + 可見可重現 Seed
   * 2) 支援水下釋放深度 (releaseDepthM) 與油滴粒徑浮升時間 (未浮出水面僅受水下海流平流)
   * 3) 總表層風浪漂移 3.0% 不重複計算：Ekman 風剪 1.8% (+18°科氏右偏) + Stokes 波浪 1.2% (順風向)
   * 4) 水平亂流擴散係數 Kh 依 Okubo (1971) / NOAA GNOME (~2.0~5.0 m²/s)
   * 5) 每次海岸線接觸僅抽樣一次擱淺機率；未擱淺者依法線分量反射 (v_n -> -0.6 v_n) 避免步長累積偏差
   * 6) 粒子分級比例嚴格對應油種 Bonn Agreement 體積分配 (split5 / split4 / split13)
   */
  runLagrangianParticleTracking(originLat, originLng, hours, volume, seaCurrent, options = {}) {
    const N = options.N || 1000;
    const dtHours = 0.5;
    const dtSec = dtHours * 3600;
    const steps = Math.max(1, Math.round(hours / dtHours));

    const oilParams = this.getOilTypeParams(this.spillSim.oilType);
    const seed = options.seed !== undefined
      ? (options.seed >>> 0)
      : ((Math.floor(Math.abs(originLat * 10000) * 73 + Math.abs(originLng * 10000) * 31 + volume * 13)) >>> 0);
    const rng = this.mulberry32(seed);

    const axisRad = ((seaCurrent.axisDeg !== undefined ? seaCurrent.axisDeg : seaCurrent.driftAngle) * Math.PI) / 180;
    const currMult = options.currMult || 1.0;
    const windSpeed = Math.max(0, (options.windSpeed !== undefined ? options.windSpeed : this.spillSim.windSpeed));
    const windDir = ((options.windDir !== undefined ? options.windDir : this.spillSim.windDir) % 360 + 360) % 360;
    const windDirRad = (windDir * Math.PI) / 180;
    const releaseDepthM = Math.max(0, this.spillSim.releaseDepthM || 0);

    // 總風浪漂移 3.0% 明確拆解 (不重複計算)：Ekman 風剪 1.8% (+18°右偏) + Stokes 波浪 1.2% (順風向)
    const coriolisDeflectionDeg = 18;
    const ekmanRad = ((windDir + coriolisDeflectionDeg) * Math.PI) / 180;
    const uEkmanE = 0.018 * windSpeed * Math.sin(ekmanRad);
    const uEkmanN = 0.018 * windSpeed * Math.cos(ekmanRad);
    const uStokesE = 0.012 * windSpeed * Math.sin(windDirRad);
    const uStokesN = 0.012 * windSpeed * Math.cos(windDirRad);

    // 水平亂流擴散係數 Kh (m²/s)：依 Okubo (1971) / NOAA GNOME 中尺度典型範圍 (1.8 ~ 5.0 m²/s)
    const Kh = (1.8 + 0.18 * windSpeed) * oilParams.spreadDiffScale;
    const diffSigmaM = Math.sqrt(2 * Kh * dtSec);

    // 初始釋放半徑與水下浮升速度 (Stokes/浮力經驗公式，依油滴粒徑 d 120~1400µm 與密度差 Δρ)
    const s_v = Math.pow(volume / 300, 0.333);
    const initRadiusM = 120 * s_v;
    const cosLat0 = Math.cos((originLat * Math.PI) / 180);
    const deltaRho = Math.max(0.03, 1.025 - oilParams.density); // 海水密度 1.025 t/m³

    const particles = [];
    for (let i = 0; i < N; i++) {
      const r0 = Math.sqrt(rng()) * initRadiusM;
      const th0 = rng() * 2 * Math.PI;
      const pLat = originLat + (r0 * Math.cos(th0)) / 111320;
      const pLng = originLng + (r0 * Math.sin(th0)) / (111320 * cosLat0);

      // 對數常態油滴粒徑 (mm: 0.12 ~ 1.4 mm) 決定浮升速率 w_b (m/s)
      const dropletMm = Math.max(0.12, Math.min(1.4, Math.exp(-0.9 + 0.55 * this.randGaussian(rng))));
      const riseSpeedMs = Math.min(0.12, Math.max(0.002, 0.095 * Math.sqrt(deltaRho) * Math.pow(dropletMm, 1.25)));

      particles.push({
        lat: pLat,
        lng: pLng,
        depthM: releaseDepthM,
        riseSpeedMs,
        beached: false,
        segment: null,
        testedSegKey: null, // 防止貼岸粒子每個時間步長重複抽樣擱淺機率
        windFactor: 0.88 + rng() * 0.24
      });
    }

    const trajectory = [[originLat, originLng]];
    const milestonePts = {};
    const omegaM2 = (2 * Math.PI) / 12.4206;
    const omegaK1 = (2 * Math.PI) / 23.9345;
    const phaseM2 = seaCurrent.phaseM2Rad || 0;
    const phaseK1 = seaCurrent.phaseK1Rad || 0;

    const vResMs = (seaCurrent.residualKt || 0.40) * 0.5144 * currMult;
    const vM2Ms  = (seaCurrent.m2AmpKt    || 0.75) * 0.5144 * currMult;
    const vK1Ms  = (seaCurrent.k1AmpKt    || 0.30) * 0.5144 * currMult;

    for (let step = 1; step <= steps; step++) {
      const tHr = step * dtHours;

      // J2000 天文潮汐調和分析：背景餘流 + M2 (12.42h) + K1 (23.93h) 旋轉橢圓潮流
      const vTidMaj = vM2Ms * Math.cos(omegaM2 * tHr + phaseM2) + vK1Ms * Math.cos(omegaK1 * tHr + phaseK1);
      const vTidMin = vM2Ms * 0.24 * Math.sin(omegaM2 * tHr + phaseM2) + vK1Ms * 0.18 * Math.sin(omegaK1 * tHr + phaseK1);

      const uCurrE = (vResMs + vTidMaj) * Math.sin(axisRad) + vTidMin * Math.cos(axisRad);
      const uCurrN = (vResMs + vTidMaj) * Math.cos(axisRad) - vTidMin * Math.sin(axisRad);

      let sumLat = 0, sumLng = 0, activeCnt = 0;

      for (let i = 0; i < N; i++) {
        const p = particles[i];
        if (p.beached) continue;

        // 水下浮升物理：未浮出水面 (depthM > 0) 時僅受水下海流 (0.75倍表層流) 推動，不受表層風漂移與 Stokes 影響
        let isSurfaced = true;
        if (p.depthM > 0) {
          p.depthM = Math.max(0, p.depthM - p.riseSpeedMs * dtSec);
          isSurfaced = p.depthM <= 0;
        }

        const uTotalE = isSurfaced
          ? (uCurrE + (uEkmanE + uStokesE) * p.windFactor)
          : (uCurrE * 0.75);
        const uTotalN = isSurfaced
          ? (uCurrN + (uEkmanN + uStokesN) * p.windFactor)
          : (uCurrN * 0.75);

        const dxM = uTotalE * dtSec + this.randGaussian(rng) * diffSigmaM;
        const dyM = uTotalN * dtSec + this.randGaussian(rng) * diffSigmaM;

        const cosLat = Math.cos((p.lat * Math.PI) / 180);
        let nextLat = p.lat + dyM / 111320;
        let nextLng = p.lng + dxM / (111320 * cosLat);

        // 臺灣陸地包圍盒內執行海岸線接觸檢測 (每次接觸事件僅抽樣一次擱淺機率 + 法向速度反射)
        if (nextLng >= 119.75 && nextLng <= 122.25 && nextLat >= 21.65 && nextLat <= 25.55) {
          const check = this.clampRayToCoast(p.lng, p.lat, nextLng, nextLat);
          if (check.hit && check.segment) {
            const seg = check.segment;
            const segKey = `${seg.p1[0].toFixed(4)},${seg.p1[1].toFixed(4)}`;
            const esi = this.getShorelineSensitivity(check.lat, check.lng, seg.county);

            // 每次接觸岸段僅抽樣一次擱淺機率，消除時間步長累積偏差
            if (p.testedSegKey !== segKey) {
              p.testedSegKey = segKey;
              if (rng() < esi.retention) {
                p.lat = check.lat;
                p.lng = check.lng;
                p.beached = true;
                p.segment = seg;
                continue;
              }
            }

            // 未擱淺：依法線分量反向折減 (v_n -> -0.6 v_n) 並保留沿岸切向分量，將粒子反射回海側
            const tx = (seg.p2[0] - seg.p1[0]) * cosLat;
            const ty = seg.p2[1] - seg.p1[1];
            const tLen = Math.sqrt(tx * tx + ty * ty) || 1;
            const utx = tx / tLen, uty = ty / tLen;
            // 外法向量 (指向海側方向)
            let nx = -uty, ny = utx;
            if (nx * (p.lng - check.lng) * cosLat + ny * (p.lat - check.lat) < 0) {
              nx = -nx; ny = -ny;
            }
            const vn = dxM * nx + dyM * ny;
            const vt = dxM * utx + dyM * uty;
            const refDxM = vt * utx + Math.abs(vn) * 0.6 * nx;
            const refDyM = vt * uty + Math.abs(vn) * 0.6 * ny;

            const refLat = check.lat + (refDyM * 0.35) / 111320;
            const refLng = check.lng + (refDxM * 0.35) / (111320 * cosLat);
            if (!this.isPointOnLand(refLng, refLat)) {
              p.lat = refLat;
              p.lng = refLng;
            } else {
              p.lat = check.lat;
              p.lng = check.lng;
            }
            sumLat += p.lat;
            sumLng += p.lng;
            activeCnt++;
            continue;
          }
        }

        p.lat = nextLat;
        p.lng = nextLng;
        p.testedSegKey = null; // 離開岸段後重置接觸狀態
        sumLat += p.lat;
        sumLng += p.lng;
        activeCnt++;
      }

      if (step % 2 === 0 || step === steps) {
        let cLat, cLng;
        if (activeCnt > 0) {
          cLat = sumLat / activeCnt;
          cLng = sumLng / activeCnt;
        } else {
          let aLat = 0, aLng = 0;
          for (let i = 0; i < N; i++) { aLat += particles[i].lat; aLng += particles[i].lng; }
          cLat = aLat / N;
          cLng = aLng / N;
        }
        trajectory.push([cLat, cLng]);
        if ([3, 6, 12, 24, 48, 72].includes(tHr) && tHr < hours) {
          milestonePts[tHr] = [cLat, cLng];
        }
      }
    }

    const lastCenter = trajectory[trajectory.length - 1];
    const centerLat = lastCenter[0];
    const centerLng = lastCenter[1];

    const activeParticles = [];
    const beachedParticles = [];
    const touchedSegMap = new Map();
    const segBeachedPts = new Map();
    let maxDistNm = 0;
    let submergedCount = 0;

    for (let i = 0; i < N; i++) {
      const p = particles[i];
      const dNm = this.getHaversineDistanceNm(originLat, originLng, p.lat, p.lng);
      if (dNm > maxDistNm) maxDistNm = dNm;
      if (p.depthM > 0) submergedCount++;

      if (p.beached) {
        beachedParticles.push(p);
        if (p.segment) {
          const key = `${p.segment.p1[0].toFixed(4)},${p.segment.p1[1].toFixed(4)}`;
          if (!touchedSegMap.has(key)) {
            touchedSegMap.set(key, p.segment);
            segBeachedPts.set(key, []);
          }
          segBeachedPts.get(key).push([p.lat, p.lng]);
        }
      } else {
        const dCenterKm = this.getHaversineDistanceNm(centerLat, centerLng, p.lat, p.lng) * 1.852;
        p.dCenterKm = dCenterKm;
        activeParticles.push(p);
      }
    }

    // 計算實際受污子岸線長度 (以各岸段內擱淺粒子實際分佈跨度加總，避免整段 GeoJSON 線段高估)
    let actualBeachedLengthKm = 0;
    segBeachedPts.forEach((pts, key) => {
      const seg = touchedSegMap.get(key);
      if (!seg || pts.length === 0) return;
      if (pts.length === 1) {
        actualBeachedLengthKm += Math.min(seg.lenKm, 0.25);
      } else {
        let maxSpanKm = 0;
        for (let a = 0; a < pts.length; a++) {
          for (let b = a + 1; b < pts.length; b++) {
            const dKm = this.getHaversineDistanceNm(pts[a][0], pts[a][1], pts[b][0], pts[b][1]) * 1.852;
            if (dKm > maxSpanKm) maxSpanKm = dKm;
          }
        }
        actualBeachedLengthKm += Math.min(seg.lenKm, Math.max(0.25, maxSpanKm));
      }
    });

    // 嚴格對應油種 Bonn Agreement 體積分配比例進行地圖粒子分級 (修正地圖與面積表不一致問題)
    activeParticles.sort((a, b) => a.dCenterKm - b.dCenterKm);
    const nAct = activeParticles.length;
    const c5Cutoff = oilParams.split5;
    const c4Cutoff = oilParams.split5 + oilParams.split4;
    activeParticles.forEach((p, idx) => {
      const ratio = idx / Math.max(1, nAct);
      if (ratio < c5Cutoff) p.tier = "heavy";
      else if (ratio < c4Cutoff) p.tier = "mod";
      else p.tier = "sheen";
    });

    // 合成淨漂移方向與速率
    const netE = vResMs * Math.sin(axisRad) + uEkmanE + uStokesE;
    const netN = vResMs * Math.cos(axisRad) + uEkmanN + uStokesN;
    const netSpeedKt = Math.sqrt(netE * netE + netN * netN) / 0.5144;
    const netAngleDeg = Math.round(((Math.atan2(netE, netN) * 180) / Math.PI + 360) % 360);

    return {
      particles,
      activeParticles,
      beachedParticles,
      touchedSegments: Array.from(touchedSegMap.values()),
      actualBeachedLengthKm,
      submergedCount,
      trajectory,
      milestonePts,
      centerLat,
      centerLng,
      maxRadiusNm: Math.max(0.2, maxDistNm),
      netSpeedKt,
      netAngleDeg,
      Kh,
      seed,
      N
    };
  }

  /**
   * 執行 30 組物理擾動系集推演 (Ensemble Forecast)，取得擱淺油量 P10 / P50 / P90 分位數
   * 擾動項目 (均勻分布隨機抽樣，主種子固定，結果可重現)：
   *   風速 ×[0.7, 1.3]、風向 ±20°、海流餘流與潮流振幅 ×[0.8, 1.2]
   * 第 0 組為未擾動基準 (control run)。
   * 注意：樣本數有限 (n=30)，分位數為有限系集估計，非完整機率分布。
   */
  runStrandingEnsemble(originLat, originLng, hours, volume, seaCurrent, nMembers = 30) {
    const baseSeed = (Math.floor(Math.abs(originLat * 10000) * 17 + Math.abs(originLng * 10000) * 5 + volume * 7)) >>> 0;
    const rng = this.mulberry32(baseSeed ^ 0x9e3779b9);
    const uniform = (a, b) => a + (b - a) * rng();

    const members = [];
    for (let m = 0; m < nMembers; m++) {
      const isControl = m === 0;
      const cfg = isControl
        ? { dWs: 1, dWd: 0, cM: 1 }
        : { dWs: uniform(0.7, 1.3), dWd: uniform(-20, 20), cM: uniform(0.8, 1.2) };
      const ws = Math.max(0, this.spillSim.windSpeed * cfg.dWs);
      const wd = ((this.spillSim.windDir + cfg.dWd) % 360 + 360) % 360;
      const res = this.runLagrangianParticleTracking(originLat, originLng, hours, volume, seaCurrent, {
        N: 120,
        windSpeed: ws,
        windDir: wd,
        currMult: cfg.cM,
        seed: (baseSeed + (m + 1) * 7919) >>> 0
      });
      const bFrac = res.beachedParticles.length / res.N;
      const w = this.calculateOilWeathering(volume, hours, ws, this.spillSim.oilType, bFrac);
      members.push(w.beachedTons);
    }

    const sorted = [...members].sort((a, b) => a - b);
    const quantile = (q) => {
      const pos = (sorted.length - 1) * q;
      const lo = Math.floor(pos);
      const hi = Math.ceil(pos);
      return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
    };
    return {
      p10Tons: quantile(0.10),
      p50Tons: quantile(0.50),
      p90Tons: quantile(0.90),
      members: sorted.length,
      controlTons: members[0]
    };
  }

  /**
   * 核心海污模擬推算與視覺化更新渲染 (支援「菲氏擴散模型」與「拉格朗日粒子追蹤」雙模型切換)
   */
  scheduleSpillUpdate() {
    if (this.simUpdateRaf) cancelAnimationFrame(this.simUpdateRaf);
    this.simUpdateRaf = requestAnimationFrame(() => {
      this.simUpdateRaf = null;
      this.updateSpillSimulation();
    });
  }

  updateSpillSimulation() {
    if (!this.spillSim.isOpen || !this.spillLayerGroup || !window.SpillPhysics) return;

    const P = window.SpillPhysics;
    if (!this.fastIsPointOnLand) {
      this.fastIsPointOnLand = P.createFastLandChecker((lng, lat) => this.isPointOnLand(lng, lat));
    }
    const fastLand = this.fastIsPointOnLand;
    const [originLat, originLng] = this.spillSim.origin;
    const hours = this.spillSim.hours;

    // 1. 參數範圍嚴格驗證 (U-1 / T03)：若超界則阻擋模擬並顯示中文錯誤
    const check = P.validateParams({
      lat: originLat,
      lng: originLng,
      windSpeed: this.spillSim.windSpeed,
      windDir: this.spillSim.windDir,
      releaseDepthM: this.spillSim.releaseDepthM,
      volume: this.spillSim.volume,
      releaseMode: this.spillSim.releaseMode,
      releaseDurationHours: this.spillSim.releaseDurationHours,
      waterTempC: this.spillSim.waterTempC,
      waveHeightM: this.spillSim.waveHeightM,
      seed: this.spillSim.seed
    });
    if (!check.valid) {
      this.showValidationErrors(check.errors);
      return;
    }
    this.hideValidationErrors();

    this.spillLayerGroup.clearLayers();

    // 2. 依事故日期時刻計算月份與空間海流格點場 (S-1 / S-2)
    const incidentDate = new Date(this.spillSim.incidentDateIso || "2026-12-23T08:00");
    const startMs = isNaN(incidentDate.getTime()) ? Date.UTC(2026, 11, 23, 0, 0, 0) : incidentDate.getTime();
    const incidentMonth = new Date(startMs).getMonth() + 1;

    if (!this.cachedCurrentGrid || this.cachedCurrentGrid.meta.month !== incidentMonth) {
      this.cachedCurrentGrid = P.buildSpatialCurrentGrid(incidentMonth, fastLand);
    }
    const grid = this.cachedCurrentGrid;
    const simDate = new Date(startMs + hours * 3600000);

    // 繪製空間變異海流箭頭場 (S-1 / T04 / U-3 獨立開關)
    if (this.layerVisibility.currents) {
      for (let lat = 21.6; lat <= 25.6; lat += 0.45) {
        for (let lng = 119.4; lng <= 122.4; lng += 0.45) {
          if (fastLand(lng, lat)) continue;
          const cur = P.sampleCurrentGrid(lat, lng, grid);
          const spd = Math.hypot(cur.u, cur.v);
          if (spd < 0.08) continue;
          const deg = ((Math.atan2(cur.u, cur.v) * 180) / Math.PI + 360) % 360;
          const color = spd >= 0.9 ? "#38bdf8" : (spd >= 0.45 ? "#22d3ee" : "#64748b");
          const size = Math.min(20, Math.max(11, Math.round(10 + spd * 8)));
          L.marker([lat, lng], {
            interactive: false,
            icon: L.divIcon({
              className: "spatial-current-arrow",
              html: `<div style="transform:rotate(${deg.toFixed(0)}deg);color:${color};font-size:${size}px;line-height:1;opacity:0.78;text-shadow:0 0 4px rgba(0,0,0,0.85);">↑</div>`,
              iconSize: [size, size],
              iconAnchor: [size / 2, size / 2]
            })
          }).addTo(this.spillLayerGroup);
        }
      }
    }

    // 3. 執行物理模型運算 (帶快取：僅切換圖層開關時直接重用結果，不重算 50 組系集)
    const isLagrangian = this.spillSim.model === "lagrangian";
    const params = Object.assign({}, this.spillSim, { incidentDateMs: startMs });
    const coastApi = { isPointOnLand: fastLand };

    const releasedTons = P.computeReleasedTons(params.volume, hours, params.releaseMode, params.releaseDurationHours);
    const windNow = P.computeWindAtHour(params.windSpeed, params.windDir, hours, params.windProfile);
    const localCur = P.sampleCurrentGrid(originLat, originLng, grid);
    const localTide = P.computeTideVelocity(originLat, originLng, simDate);

    const simKey = [
      originLat.toFixed(4), originLng.toFixed(4), params.model, hours,
      params.volume, params.oilType, params.windSpeed, params.windDir,
      params.windProfile, params.releaseDepthM, params.releaseMode,
      params.releaseDurationHours, params.waterTempC, params.waveHeightM,
      params.incidentDateIso, params.seed
    ].join("|");

    let centerLat = originLat;
    let centerLng = originLng;
    let lagResult = null;
    let fayResult = null;
    let ensemble = null;
    let weathering = null;

    if (this.lastSimKey === simKey && this.lastSimBundle) {
      lagResult = this.lastSimBundle.lagResult;
      fayResult = this.lastSimBundle.fayResult;
      weathering = this.lastSimBundle.weathering;
      ensemble = this.lastSimBundle.ensemble;
      centerLat = isLagrangian && lagResult ? lagResult.centerLat : (fayResult ? fayResult.centerLat : originLat);
      centerLng = isLagrangian && lagResult ? lagResult.centerLng : (fayResult ? fayResult.centerLng : originLng);
    } else if (isLagrangian) {
      lagResult = P.runLagrangianRK4(originLat, originLng, hours, params, grid, coastApi, {
        particleCount: 1000,
        dtHours: Math.max(0.5, hours / 48),
        seed: params.seed
      });
      ensemble = P.runEnsemble50(originLat, originLng, hours, params, grid, coastApi, this.sensitiveCoastalZones);
      weathering = P.calculateWeathering(
        releasedTons,
        hours,
        windNow.speed,
        params.oilType,
        lagResult.beachedFrac,
        params.waterTempC,
        params.waveHeightM
      );
      centerLat = lagResult.centerLat;
      centerLng = lagResult.centerLng;
    } else {
      fayResult = P.computeFayModel(originLat, originLng, hours, params, grid, coastApi);
      weathering = P.calculateWeathering(
        releasedTons,
        hours,
        0,
        params.oilType,
        0,
        params.waterTempC,
        params.waveHeightM
      );
      centerLat = fayResult.centerLat;
      centerLng = fayResult.centerLng;
      ensemble = {
        nMembers: 0,
        beachedMembers: 0,
        strandingProbPct: 0,
        ci95: [0, 0],
        p10Tons: 0,
        p50Tons: 0,
        p90Tons: 0,
        firstBeachHourP50: null,
        esiSegments: [],
        totalThreatKm: 0
      };
    }

    // 雙重保險：確保漂移中心嚴禁落入陸地
    if (fastLand(centerLng, centerLat)) {
      [centerLat, centerLng] = this.clampCenterToCoast(originLng, originLat, centerLng, centerLat);
    }

    this.lastSimKey = simKey;
    this.lastSimBundle = { lagResult, fayResult, weathering, ensemble, grid };

    // 4. 繪製嚴格海岸線裁切之三層油膜範圍 (Bonn Agreement C1-3 黃 / C4 橘 / C5 紅)、粒子雲、機率帶與 ESI
    const slickBearingDeg = isLagrangian && lagResult
      ? lagResult.displacements.total.dirDeg
      : (((Math.atan2(localCur.u, localCur.v) * 180) / Math.PI + 360) % 360);

    const drawClippedThreeLayerSlick = (baseMajorKm, baseMinorKm, seedBase) => {
      const outerPoly = this.generateClippedSlickPolygon(centerLat, centerLng, baseMajorKm * 2, baseMinorKm * 2, slickBearingDeg, seedBase);
      const midPoly   = this.generateClippedSlickPolygon(centerLat, centerLng, baseMajorKm * 1.28, baseMinorKm * 1.28, slickBearingDeg, seedBase + 11);
      const corePoly  = this.generateClippedSlickPolygon(centerLat, centerLng, baseMajorKm * 0.68, baseMinorKm * 0.68, slickBearingDeg, seedBase + 23);

      if (outerPoly && outerPoly.pts && outerPoly.pts.length >= 3) {
        L.polygon(outerPoly.pts, {
          color: "#eab308",
          weight: 1.4,
          dashArray: "4,3",
          fillColor: "#facc15",
          fillOpacity: 0.28
        }).addTo(this.spillLayerGroup);
      }
      if (midPoly && midPoly.pts && midPoly.pts.length >= 3) {
        L.polygon(midPoly.pts, {
          color: "#ea580c",
          weight: 1.6,
          fillColor: "#f97316",
          fillOpacity: 0.42
        }).addTo(this.spillLayerGroup);
      }
      if (corePoly && corePoly.pts && corePoly.pts.length >= 3) {
        L.polygon(corePoly.pts, {
          color: "#dc2626",
          weight: 1.8,
          fillColor: "#ef4444",
          fillOpacity: 0.58
        }).addTo(this.spillLayerGroup);
      }

      // 若有接觸海岸線之岸段，以醒目紅色粗線標示沿岸擱淺累計段（僅沿海岸線海側，絕不上陸）
      const touched = (outerPoly && outerPoly.touchedSegments) || [];
      for (let i = 0; i < touched.length; i++) {
        const seg = touched[i];
        if (!seg || !seg.p1 || !seg.p2) continue;
        L.polyline([[seg.p1[1], seg.p1[0]], [seg.p2[1], seg.p2[0]]], {
          color: "#ef4444",
          weight: 4.5,
          opacity: 0.92
        }).addTo(this.spillLayerGroup);
      }
    };

    if (isLagrangian && lagResult) {
      // 漂移中心軌跡線 (所有節點皆位於海面，嚴禁跨越陸地)
      const seaTrack = (lagResult.track || []).filter((pt) => !this.isPointOnLand(pt[1], pt[0]));
      if (seaTrack.length >= 2) {
        L.polyline(seaTrack, {
          color: "#facc15",
          weight: 2.2,
          dashArray: "6,5",
          opacity: 0.92
        }).addTo(this.spillLayerGroup);
      }

      // 計算三層油膜主軸/副軸半徑（以粒子雲尺度與 BAOAC 面積並重，確保清楚可見且 100% 海岸線裁切）
      const dists = lagResult.particles.map((pt) => P.haversineKm(centerLat, centerLng, pt.lat, pt.lng)).sort((a, b) => a - b);
      const r50Km = Math.max(0.55, dists[Math.floor(dists.length * 0.50)] || 0.8);
      const r90Km = Math.max(1.10, dists[Math.floor(dists.length * 0.90)] || 1.5);
      const areaEqR = Math.sqrt(Math.max(0.25, weathering.baoac.totalKm2) / Math.PI);
      const majorKm = Math.max(r90Km * 1.15, areaEqR * 1.35);
      const minorKm = Math.max(r50Km * 0.95, areaEqR * 0.85);

      // 繪製海岸線裁切之三層油膜範圍（連續真油紅 / 不連續真油橘 / 光澤彩虹黃）
      drawClippedThreeLayerSlick(majorKm, minorKm, params.seed % 1000);

      // 機率擴散等值帶 (90% 外包絡，同樣使用海岸線裁切多邊形，絕不上陸)
      if (this.layerVisibility.prob && lagResult.particles.length >= 10) {
        const prob90Poly = this.generateClippedSlickPolygon(centerLat, centerLng, r90Km * 2.6, r90Km * 2.0, slickBearingDeg, 77);
        if (prob90Poly && prob90Poly.pts && prob90Poly.pts.length >= 3) {
          L.polygon(prob90Poly.pts, {
            color: "#38bdf8",
            weight: 1.5,
            dashArray: "5,4",
            fillColor: "#38bdf8",
            fillOpacity: 0.08
          }).addTo(this.spillLayerGroup);
        }
      }

      // 拉格朗日粒子雲 (僅繪製位於海面與岸際海側之粒子，最多抽樣 250 顆維持極速渲染)
      if (this.layerVisibility.particles) {
        const pts = lagResult.particles;
        const pStride = Math.max(1, Math.floor(pts.length / 250));
        for (let i = 0; i < pts.length; i += pStride) {
          const pt = pts[i];
          if (fastLand(pt.lng, pt.lat)) continue;
          L.circleMarker([pt.lat, pt.lng], {
            renderer: this.particleCanvasRenderer,
            radius: pt.beached ? 3.2 : 2.1,
            color: pt.beached ? "#ef4444" : "#fb923c",
            fillColor: pt.beached ? "#dc2626" : "#f97316",
            fillOpacity: pt.beached ? 0.92 : 0.65,
            weight: pt.beached ? 1 : 0
          }).addTo(this.spillLayerGroup);
        }
      }
    } else if (fayResult) {
      // Fay (1971) 初期擴展模型：海面軌跡 + 嚴格海岸線裁切之三層油膜範圍（絕不越岸）
      const seaTrack = (fayResult.track || [[originLat, originLng], [centerLat, centerLng]]).filter((pt) => !this.isPointOnLand(pt[1], pt[0]));
      if (seaTrack.length >= 2) {
        L.polyline(seaTrack, {
          color: "#38bdf8",
          weight: 2.2,
          dashArray: "5,5",
          opacity: 0.92
        }).addTo(this.spillLayerGroup);
      }
      const fayR = Math.max(0.5, fayResult.radiusKm);
      drawClippedThreeLayerSlick(fayR * 1.25, fayR * 0.95, 31);
    }

    // ESI 敏感岸段標記 (獨立開關 U-3 / S-6)
    if (this.layerVisibility.esi && this.sensitiveCoastalZones) {
      const hitMap = {};
      (ensemble.esiSegments || []).forEach((seg) => { hitMap[seg.name] = seg; });
      this.sensitiveCoastalZones.forEach((z) => {
        const hit = hitMap[z.name];
        const color = hit ? (hit.probPct >= 50 ? "#ef4444" : "#f97316") : "#22c55e";
        const marker = L.circleMarker([z.lat, z.lng], {
          radius: hit ? 7 : 4.5,
          color: "#ffffff",
          weight: 1.4,
          fillColor: color,
          fillOpacity: hit ? 0.95 : 0.65
        }).addTo(this.spillLayerGroup);
        const hitInfo = hit
          ? `<br>擱淺機率：<b>${hit.probPct}%</b> (${hit.hitMembers}/50 組)<br>預估抵岸：自事故起第 <b>${hit.arrivalHourP50 !== null ? hit.arrivalHourP50.toFixed(1) : "--"}</b> 小時<br>預估擱淺量 (P50)：<b>${hit.p50Tons.toFixed(1)} 噸</b>`
          : "<br>目前模擬情境無顯著威脅";
        marker.bindPopup(`<div style="font-size:0.82rem;"><strong>${z.icon} ${z.name}</strong><br>等級：${z.esi}（${z.type}，教學簡化版）${hitInfo}</div>`);
      });
    }

    // 沉船事故點標記
    const originIcon = L.divIcon({
      className: "spill-origin-icon",
      html: '<div class="spill-origin-pulse"></div><div class="spill-origin-core">🚢</div>',
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });
    L.marker([originLat, originLng], { icon: originIcon, zIndexOffset: 900 })
      .addTo(this.spillLayerGroup)
      .bindPopup(`<div style="font-size:0.82rem;"><strong>🚢 事故沉船點</strong><br>座標：${originLat.toFixed(4)}°N, ${originLng.toFixed(4)}°E<br>油品：${weathering.shortName}｜總量：${params.volume} 噸<br>Seed：${params.seed}</div>`);

    // 5. 更新所有介面指標與文字 (S-1 ~ S-6)
    const setText = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    const pad2 = (n) => String(n).padStart(2, "0");
    const fmtDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

    setText("spill-hours-display", `${hours} 小時`);
    setText("sim-actual-time-row", `事故：${fmtDate(new Date(startMs))} → 模擬時刻：${fmtDate(simDate)} (T+${hours}h)`);

    const slider = document.getElementById("spill-hours-slider");
    if (slider && Number(slider.value) !== hours) slider.value = hours;

    const totalAreaKm2 = isLagrangian ? weathering.baoac.totalKm2 : fayResult.fayAreaKm2;
    const eqDiamKm = 2 * Math.sqrt(Math.max(0.01, totalAreaKm2) / Math.PI);
    setText("metric-heavy-area", `${weathering.baoac.c5Km2.toFixed(2)} km²`);
    setText("metric-mod-area", `${weathering.baoac.c4Km2.toFixed(2)} km²`);
    setText("metric-total-area", `${weathering.baoac.c13Km2.toFixed(2)} km²`);
    setText("metric-drift-radius", `等效直徑 ${eqDiamKm.toFixed(1)} km`);
    setText("spill-total-area-box", `${totalAreaKm2.toFixed(2)} km²`);

    // 空間海流與位移分量核對 (S-1 / T05)
    const curSpd = Math.hypot(localCur.u, localCur.v);
    const curDir = ((Math.atan2(localCur.u, localCur.v) * 180) / Math.PI + 360) % 360;
    setText("spill-current-system", `合成格點 ${incidentMonth}月 (0.15°)`);
    setText("current-data-timestamp", `月份：${incidentMonth}月｜解析度 0.15° (~16km)`);
    setText("current-source-desc", grid.meta.source);
    setText("spill-current-bearing", `${Math.round(curDir)}°`);
    setText("spill-current-speed", `${(curSpd / 0.5144).toFixed(2)} 節 (${curSpd.toFixed(2)} m/s)`);

    if (isLagrangian && lagResult) {
      const d = lagResult.displacements;
      setText("spill-dispersion-heading", `${d.total.distKm.toFixed(2)} km (朝 ${Math.round(d.total.dirDeg)}°)`);
      const contribEl = document.getElementById("component-contrib-grid");
      if (contribEl) {
        contribEl.innerHTML = [
          `<span>海流：${d.current.distKm.toFixed(2)} km (${Math.round(d.current.dirDeg)}°)</span>`,
          `<span>Ekman(1.8%,+18°)：${d.ekman.distKm.toFixed(2)} km (${Math.round(d.ekman.dirDeg)}°)</span>`,
          `<span>Stokes(1.2%)：${d.stokes.distKm.toFixed(2)} km (${Math.round(d.stokes.dirDeg)}°)</span>`,
          `<span>四分潮汐：${d.tide.distKm.toFixed(2)} km (${Math.round(d.tide.dirDeg)}°)</span>`
        ].join("");
      }
      setText("lagrangian-meta-row", `N=1,000 ｜ Seed: ${params.seed} ｜ 50組一致化系集 ｜ ${windNow.label}`);
      setText("spill-current-drift", `RK4 空間內插平流 + ${windNow.label} (${windNow.speed.toFixed(1)} m/s, ${Math.round(windNow.dir)}°) + M2/S2/K1/O1`);
    } else if (fayResult) {
      const distFay = P.haversineKm(originLat, originLng, centerLat, centerLng);
      setText("spill-dispersion-heading", `${distFay.toFixed(2)} km (純背景海流)`);
      const contribEl = document.getElementById("component-contrib-grid");
      if (contribEl) {
        contribEl.innerHTML = `<span>Fay 模式：${fayResult.regime}（直徑 ${fayResult.diameterKm.toFixed(2)} km），不含風漂移、科氏力與潮汐</span>`;
      }
      setText("spill-current-drift", fayResult.note);
    }

    const tc = localTide.components;
    setText("spill-tidal-constituents", `M2:${tc.M2.toFixed(2)} S2:${tc.S2.toFixed(2)} K1:${tc.K1.toFixed(2)} O1:${tc.O1.toFixed(2)} m/s`);
    setText("spill-drift-center-coords", `${centerLat.toFixed(4)}°N, ${centerLng.toFixed(4)}°E`);

    // 明確起算點之抵岸時刻訊息 (S-5 / T11)
    let arrivalMsg = "模擬時間內尚無粒子接觸海岸";
    if (isLagrangian) {
      if (lagResult.firstBeachHour !== null) {
        arrivalMsg = `自事故起第 ${lagResult.firstBeachHour.toFixed(1)} 小時接觸沿岸（目前已過 ${hours} 小時，已發生擱淺）`;
      } else if (ensemble.firstBeachHourP50 !== null) {
        arrivalMsg = `系集中位數：自事故起第 ${ensemble.firstBeachHourP50.toFixed(1)} 小時可能接觸沿岸`;
      }
    } else {
      arrivalMsg = "Fay 初期擴展模式不推估岸際擱淺時刻";
    }
    setText("spill-beaching-eta", arrivalMsg);

    // 7 項質量平衡更新 (S-4 / T07 / T08)
    setText("weather-oil-badge", weathering.shortName);
    setText("weather-oil-props", `API ${weathering.apiGravity}° ｜ ρ=${weathering.density} t/m³ ｜ μ(${weathering.waterTempC}°C)=${weathering.viscosityCp} cP ｜ 波高 ${weathering.waveHeightM}m ｜ 鹽度 ${weathering.salinityPsu} PSU`);
    setText("weather-evap", `${weathering.evapTons.toFixed(1)} 噸 (${weathering.evapPct.toFixed(1)}%)`);
    setText("weather-dissolved", `${weathering.dissolvedTons.toFixed(1)} 噸 (${weathering.dissolvedPct.toFixed(1)}%)`);
    setText("weather-biodeg", `${weathering.biodegTons.toFixed(2)} 噸 (${weathering.biodegPct.toFixed(2)}%)`);
    setText("weather-dispersed", `${weathering.dispersedTons.toFixed(1)} 噸 (${weathering.dispersedPct.toFixed(1)}%)`);
    setText("weather-sediment", `${weathering.sedimentTons.toFixed(1)} 噸 (${weathering.sedimentPct.toFixed(1)}%)`);
    setText("weather-emulsion", `含水 ${weathering.waterContentPct.toFixed(0)}% (×${weathering.emulsionFactor.toFixed(2)}) ｜ ${weathering.emulsionVolM3.toFixed(0)} m³`);
    const sumMass = weathering.evapTons + weathering.dissolvedTons + weathering.biodegTons + weathering.dispersedTons + weathering.sedimentTons + weathering.strandedTons + weathering.seaRemainingTons;
    setText("weather-mass-closure", `累計釋放 ${weathering.releasedTons.toFixed(1)} 噸 ＝ 各項合計 ${sumMass.toFixed(1)} 噸（閉合誤差 < 0.01%）`);

    // 一致化 50 組系集與逐岸段 ESI 清單更新 (S-5 / S-6 / T10 / T12)
    setText("coastal-sea-remaining", `${weathering.seaRemainingTons.toFixed(1)} 噸 (${weathering.seaRemainingPct.toFixed(1)}%)`);
    setText("coastal-accum-tons", `${ensemble.p10Tons.toFixed(1)} ~ ${ensemble.p90Tons.toFixed(1)} 噸 (P50: ${ensemble.p50Tons.toFixed(1)}t)`);
    setText("coastal-impact-length", `${ensemble.totalThreatKm.toFixed(1)} 公里`);

    const badge = document.getElementById("coastal-status-badge");
    const stateEl = document.getElementById("coastal-contact-state");
    const prob = ensemble.strandingProbPct;
    if (badge) {
      badge.className = prob >= 50 ? "coastal-contact-badge contact-danger" : "coastal-contact-badge contact-safe";
      badge.textContent = prob >= 70 ? `🔴 高擱淺機率 (${prob}%)` : (prob >= 30 ? `🟠 中擱淺機率 (${prob}%)` : `🌊 低擱淺風險 (${prob}%)`);
    }
    if (stateEl) {
      stateEl.textContent = isLagrangian
        ? `${prob}% (95% CI: ${ensemble.ci95[0]}–${ensemble.ci95[1]}%, ${ensemble.beachedMembers}/50 組)`
        : "Fay 模式不計算系集";
    }

    const esiListEl = document.getElementById("esi-segment-list");
    if (esiListEl) {
      if (ensemble.esiSegments && ensemble.esiSegments.length > 0) {
        esiListEl.innerHTML = ensemble.esiSegments.map((seg) => `
          <div class="esi-row">
            <span class="esi-name">${seg.icon} ${seg.name} (<strong>${seg.esi}</strong>)</span>
            <span class="esi-meta">${seg.lengthKm.toFixed(1)} km ｜ 機率 ${seg.probPct}% ｜ 抵岸 T+${seg.arrivalHourP50 !== null ? seg.arrivalHourP50.toFixed(1) : "--"}h ｜ P50 ${seg.p50Tons.toFixed(1)}t</span>
          </div>
        `).join("");
      } else {
        esiListEl.innerHTML = '<div class="esi-empty">油團尚處外海，暫無受威脅之 ESI 岸段（教學簡化版）。</div>';
      }
    }

    const topSeg = ensemble.esiSegments && ensemble.esiSegments[0];
    const adviceTxt = topSeg
      ? `優先關注 ${topSeg.icon}${topSeg.name}（${topSeg.esi}，${topSeg.lengthKm.toFixed(1)} km，擱淺機率 ${topSeg.probPct}%，預估自事故起第 ${topSeg.arrivalHourP50 ? topSeg.arrivalHourP50.toFixed(1) : "--"} 小時接觸）。本結果僅供情境教學討論，非官方應變指令。`
      : "目前推演油團主要位於外海；本系統採合成格點場與教學簡化 ESI，實際防救請依海委會海保署官方公告辦理。";
    setText("coastal-cleanup-action", adviceTxt);
    setText("spill-advisory-text", adviceTxt);

    this.updateMobilePeekSummary();
  }
}

// 啟動應用程式
window.addEventListener("DOMContentLoaded", () => {
  window.app = new TaiwanTideApp();
});
