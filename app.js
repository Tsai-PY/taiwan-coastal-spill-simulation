/**
 * 台灣環島五大商港即時潮位系統 - 核心前端應用程式
 * 涵蓋港口：台北港、基隆港、花蓮港、高雄港、台中港
 * 功能：Leaflet 地圖整合、五港旁即時潮位浮動卡片、潮位動態推算、24H天文潮位曲線、五大商港環島巡航、近海船難海污擴散模擬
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

    // 船難油料外洩污染擴散模擬狀態 (左側欄位優先啟動，僅保留地圖點選沉船)
    this.spillSim = {
      isOpen: true,
      isMinimized: false,
      origin: [25.2000, 121.3200],
      shipName: "近海事故遇險船舶",
      cargoDesc: "假設此海域發生船難進水沉沒，油料破裂外洩",
      preset: "custom",
      model: "lagrangian",      // 預設拉格朗日粒子追蹤 ("lagrangian" | "fay")
      oilType: "hfo",           // 油種 ("hfo" | "crude" | "diesel")
      windSpeed: seasonalWind.speed,
      windDir: seasonalWind.dir,
      windSeasonLabel: seasonalWind.label,
      releaseDepthM: 30,        // 沉船水下油艙釋放深度 (m)
      volume: 300,              // 預設 300 公噸
      hours: 6,                 // 經過 6 小時
      isPlaying: false,
      playTimer: null,
      isDroppingPin: true       // 預設常駐啟用「地圖點選沉船」模式
    };
    this.spillLayerGroup = null;
    this.particleCanvasRenderer = null;

    // 海流與潮汐資料來源與靜態基線版本 (誠實標示為靜態氣候態與天文調和分析，絕不以頁面開啟時間冒充即時觀測)
    this.currentDataMeta = {
      source: "J2000 天文潮汐調和分析 (M2/K1) + 臺灣海域氣候態餘流基線",
      baselineVersion: "2026-09-26 (靜態基線)",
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

    // 預設使用臺灣通用電子地圖 (NLSC)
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

  /**
   * 計算特定港口在當前時間點的即時推算潮位、漲退潮狀態與下次極值
   */
  calculateRealtimeTide(port, targetTime = this.now) {
    const tides = port.tides;
    if (!tides || tides.length === 0) {
      return { level: 0, trendText: "平潮", trendIcon: "—", trendClass: "", nextTide: { type: "平潮", timeStr: "--:--" }, countdownStr: "--", progressRatio: 0 };
    }

    const parseTimeToMinutes = (timeStr) => {
      const [h, m] = timeStr.split(":").map(Number);
      return h * 60 + m;
    };

    const currentMinutes = targetTime.getHours() * 60 + targetTime.getMinutes() + targetTime.getSeconds() / 60;

    // 建立 24 小時的潮位循環節點
    const cycleNodes = tides.map((t) => ({
      type: t.type,
      timeStr: t.time,
      minutes: parseTimeToMinutes(t.time),
      level: t[this.currentDatum]
    })).sort((a, b) => a.minutes - b.minutes);

    const firstNode = cycleNodes[0];
    const lastNode = cycleNodes[cycleNodes.length - 1];

    const extendedNodes = [
      { ...lastNode, minutes: lastNode.minutes - 1440 },
      ...cycleNodes,
      { ...firstNode, minutes: firstNode.minutes + 1440 }
    ];

    let prevNode = extendedNodes[0];
    let nextNode = extendedNodes[1];

    for (let i = 0; i < extendedNodes.length - 1; i++) {
      if (currentMinutes >= extendedNodes[i].minutes && currentMinutes <= extendedNodes[i + 1].minutes) {
        prevNode = extendedNodes[i];
        nextNode = extendedNodes[i + 1];
        break;
      }
    }

    // 餘弦調和插值 (Astronomical Cosine Interpolation)
    const duration = nextNode.minutes - prevNode.minutes;
    const elapsed = currentMinutes - prevNode.minutes;
    const progressRatio = Math.max(0, Math.min(1, elapsed / duration));

    const avgLevel = (prevNode.level + nextNode.level) / 2;
    const amp = (prevNode.level - nextNode.level) / 2;
    const interpolatedLevel = avgLevel + amp * Math.cos(Math.PI * progressRatio);

    const isRising = nextNode.level > prevNode.level;
    const trendText = isRising ? "漲潮中" : "退潮中";
    const trendIcon = isRising ? "▲ 🌊" : "▼";
    const trendClass = isRising ? "trend-rising" : "trend-falling";

    const minutesLeft = Math.round(nextNode.minutes - currentMinutes);
    const hoursLeft = Math.floor(minutesLeft / 60);
    const minsRemainder = minutesLeft % 60;
    const countdownStr = hoursLeft > 0 ? `${hoursLeft}小時${minsRemainder}分` : `${minsRemainder}分鐘`;

    return {
      level: Math.round(interpolatedLevel),
      trendText,
      trendIcon,
      trendClass,
      isRising,
      prevTide: prevNode,
      nextTide: nextNode,
      countdownStr,
      progressRatio: Math.round(progressRatio * 100)
    };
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

      marker.addTo(this.map);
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
     10. 臺灣周邊海域海流推演情境定位 (Sea Area Current Presets)
     ------------------------------------------------------------- */
  selectSeaArea(sea) {
    const isMobile = window.innerWidth <= 768;
    if (sea === "all") {
      this.map.flyTo(isMobile ? [23.7, 120.95] : [23.95, 121.0], isMobile ? 6.8 : 7.8, { duration: 1.2 });
    } else if (sea === "north") {
      this.setSpillCoordinates(25.3200, 121.5500, true, false);
    } else if (sea === "strait") {
      this.setSpillCoordinates(24.1500, 120.3000, true, false);
    } else if (sea === "south") {
      this.setSpillCoordinates(22.5800, 120.1500, true, false);
    } else if (sea === "east") {
      this.setSpillCoordinates(23.9500, 121.8500, true, false);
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

    // 拉格式風場與釋放水深參數輸入
    const windSpeedInput = document.getElementById("input-wind-speed");
    const windDirInput = document.getElementById("input-wind-dir");
    const releaseDepthInput = document.getElementById("input-release-depth");
    if (windSpeedInput) windSpeedInput.value = this.spillSim.windSpeed;
    if (windDirInput) windDirInput.value = this.spillSim.windDir;
    if (releaseDepthInput) releaseDepthInput.value = this.spillSim.releaseDepthM;

    const syncEnvParams = () => {
      const ws = parseFloat(windSpeedInput ? windSpeedInput.value : this.spillSim.windSpeed);
      const wd = parseFloat(windDirInput ? windDirInput.value : this.spillSim.windDir);
      const rd = parseFloat(releaseDepthInput ? releaseDepthInput.value : this.spillSim.releaseDepthM);
      this.spillSim.windSpeed = isNaN(ws) ? 9 : Math.max(0, Math.min(35, ws));
      this.spillSim.windDir = isNaN(wd) ? 215 : ((wd % 360) + 360) % 360;
      this.spillSim.releaseDepthM = isNaN(rd) ? 30 : Math.max(0, Math.min(200, rd));
      this.updateSpillSimulation();
    };
    [windSpeedInput, windDirInput, releaseDepthInput].forEach((el) => {
      if (!el) return;
      el.addEventListener("change", syncEnvParams);
      el.addEventListener("input", syncEnvParams);
    });

    // 原油外洩規模按鈕
    document.querySelectorAll(".spill-vol-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.setSpillVolume(Number(btn.dataset.volume));
      });
    });

    // 油種選擇按鈕 (重質原油 / 船用柴油)
    document.querySelectorAll(".spill-oiltype-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.setOilType(btn.dataset.oiltype);
      });
    });

    // 時間軸滑桿 (0-72小時)
    const hoursSlider = document.getElementById("spill-hours-slider");
    if (hoursSlider) {
      hoursSlider.addEventListener("input", (e) => {
        this.stopSpillPlay();
        this.setSpillHours(Number(e.target.value));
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

    // 初始化經緯度座標輸入欄位與事件綁定
    const inputLat = document.getElementById("input-spill-lat");
    const inputLng = document.getElementById("input-spill-lng");
    const btnCoordsApply = document.getElementById("btn-coords-apply");

    if (inputLat) inputLat.value = this.spillSim.origin[0].toFixed(4);
    if (inputLng) inputLng.value = this.spillSim.origin[1].toFixed(4);

    const handleApplyCoords = () => {
      const latVal = parseFloat(inputLat ? inputLat.value : NaN);
      const lngVal = parseFloat(inputLng ? inputLng.value : NaN);
      if (isNaN(latVal) || isNaN(lngVal)) {
        alert("請輸入有效的緯度與經度數值！");
        return;
      }
      if (latVal < 18.0 || latVal > 29.0 || lngVal < 115.0 || lngVal > 126.0) {
        alert("輸入座標超出臺灣周邊海域合理範圍 (緯度 18°N~29°N，經度 115°E~126°E)，請重新輸入！");
        return;
      }
      this.setSpillCoordinates(latVal, lngVal, true, true);
    };

    if (btnCoordsApply) {
      btnCoordsApply.onclick = handleApplyCoords;
    }
    if (inputLat) {
      inputLat.onkeydown = (e) => {
        if (e.key === "Enter") handleApplyCoords();
      };
      inputLat.onchange = handleApplyCoords;
    }
    if (inputLng) {
      inputLng.onkeydown = (e) => {
        if (e.key === "Enter") handleApplyCoords();
      };
      inputLng.onchange = handleApplyCoords;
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

    let finalLat = Number(lat);
    let finalLng = Number(lng);
    let wasAdjusted = false;

    // 檢查點擊或輸入之座標是否位於陸域
    if (this.isPointOnLand(finalLng, finalLat)) {
      wasAdjusted = true;
      let bestDist = Infinity;
      let bestSeg = this.coastSegments && this.coastSegments.length > 0 ? this.coastSegments[0] : null;
      if (this.coastSegments) {
        for (let i = 0; i < this.coastSegments.length; i++) {
          const s = this.coastSegments[i];
          const mx = (s.p1[0] + s.p2[0]) / 2;
          const my = (s.p1[1] + s.p2[1]) / 2;
          const d = (mx - finalLng) ** 2 + (my - finalLat) ** 2;
          if (d < bestDist) {
            bestDist = d;
            bestSeg = s;
          }
        }
      }
      if (bestSeg) {
        const coastLng = (bestSeg.p1[0] + bestSeg.p2[0]) / 2;
        const coastLat = (bestSeg.p1[1] + bestSeg.p2[1]) / 2;
        const dLng = finalLng - 120.95;
        const dLat = finalLat - 23.75;
        const dLen = Math.sqrt(dLng * dLng + dLat * dLat) || 1;
        finalLng = coastLng + (dLng / dLen) * 0.04;
        finalLat = coastLat + (dLat / dLen) * 0.04;
      }
    }

    this.spillSim.origin = [finalLat, finalLng];
    this.spillSim.preset = "custom";
    this.spillSim.shipName = "自訂近海遇險船舶";
    this.spillSim.cargoDesc = "假設此海域發生船難進水沉沒，油料破裂外洩";

    // 同步更新經緯度手動輸入欄位
    const inputLat = document.getElementById("input-spill-lat");
    const inputLng = document.getElementById("input-spill-lng");
    if (inputLat) inputLat.value = finalLat.toFixed(4);
    if (inputLng) inputLng.value = finalLng.toFixed(4);

    const pinBtn = document.getElementById("btn-custom-pin");
    if (pinBtn) pinBtn.classList.add("active");

    const statusTag = document.getElementById("pin-status-tag");
    if (statusTag) statusTag.textContent = "● 點選模式常駐中";

    const incidentCoordsEl = document.getElementById("spill-incident-coords");
    if (incidentCoordsEl) {
      if (wasAdjusted) {
        incidentCoordsEl.textContent = `⚠️ 座標已修正至近海：${finalLat.toFixed(4)}°N, ${finalLng.toFixed(4)}°E`;
      } else {
        incidentCoordsEl.textContent = `📍 當前沉沒座標：${finalLat.toFixed(4)}°N, ${finalLng.toFixed(4)}°E`;
      }
    }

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
    this.setSpillHours(1);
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
   * 判定座標是否位於臺灣陸地內部 (Point-in-Polygon 射線交叉檢驗)
   */
  isPointOnLand(lng, lat) {
    if (lng < 119.8 || lng > 122.2 || lat < 21.7 || lat > 25.5) return false;
    if (typeof TAIWAN_GEOJSON === "undefined" || !TAIWAN_GEOJSON.features) return false;

    const pointInRing = (x, y, ring) => {
      let inside = false;
      const n = ring.length;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
        if (intersect) inside = !inside;
      }
      return inside;
    };

    for (let f = 0; f < TAIWAN_GEOJSON.features.length; f++) {
      const geom = TAIWAN_GEOJSON.features[f].geometry;
      if (!geom) continue;
      if (geom.type === "MultiPolygon") {
        for (let p = 0; p < geom.coordinates.length; p++) {
          if (pointInRing(lng, lat, geom.coordinates[p][0])) return true;
        }
      } else if (geom.type === "Polygon") {
        if (pointInRing(lng, lat, geom.coordinates[0])) return true;
      }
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

    // 區域分潮遲角 (Greenwich epoch lag, deg)：依臺灣周邊海區潮波傳播特徵設定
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

    // 預估擱淺量 P10~P90 區間：若有 7 組物理擾動系集結果則直接採用真實分位數，否則以保守下/上限標示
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

    const subtitleEl = document.getElementById("spill-model-subtitle");
    if (subtitleEl) {
      subtitleEl.innerHTML = this.spillSim.model === "lagrangian"
        ? "依海流現況標示預估擴散範圍與方向<br>｜ 拉格朗日粒子追蹤 (風/潮/Stokes/科氏力)"
        : "依海流現況標示預估擴散範圍與方向<br>｜ 菲氏擴散模型 (初期重力-慣性擴展)";
    }

    const refTag = document.getElementById("model-ref-tag");
    if (refTag) {
      refTag.textContent = this.spillSim.model === "lagrangian"
        ? "OpenDrift / GNOME"
        : "Fay (1971) 初期擴展";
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
   * 執行 7 組物理擾動系集推演 (Ensemble Forecast) 取得真實 P10 與 P90 擱淺油量分位數
   * 擾動項目：風速 ±20%、風向 ±15°、海流 ±15%、不同 PRNG 種子
   */
  runStrandingEnsemble(originLat, originLng, hours, volume, seaCurrent) {
    const perturbations = [
      { dWs: 1.00, dWd: 0,   cM: 1.00, sOff: 101 },
      { dWs: 0.80, dWd: -15, cM: 0.85, sOff: 211 },
      { dWs: 1.20, dWd: +15, cM: 1.15, sOff: 307 },
      { dWs: 1.15, dWd: -12, cM: 0.90, sOff: 401 },
      { dWs: 0.85, dWd: +12, cM: 1.10, sOff: 509 },
      { dWs: 1.00, dWd: -15, cM: 1.15, sOff: 613 },
      { dWs: 1.00, dWd: +15, cM: 0.85, sOff: 719 }
    ];

    const beachedTonsList = [];
    for (let m = 0; m < perturbations.length; m++) {
      const cfg = perturbations[m];
      const ws = Math.max(0, this.spillSim.windSpeed * cfg.dWs);
      const wd = ((this.spillSim.windDir + cfg.dWd) % 360 + 360) % 360;
      const res = this.runLagrangianParticleTracking(originLat, originLng, hours, volume, seaCurrent, {
        N: 120,
        windSpeed: ws,
        windDir: wd,
        currMult: cfg.cM,
        seed: (Math.floor(Math.abs(originLat * 10000)) + cfg.sOff * 97) >>> 0
      });
      const bFrac = res.beachedParticles.length / res.N;
      const w = this.calculateOilWeathering(volume, hours, ws, this.spillSim.oilType, bFrac);
      beachedTonsList.push(w.beachedTons);
    }

    beachedTonsList.sort((a, b) => a - b);
    // 7 組排序後，index 0~1 線性內插為 P10，index 5~6 線性內插為 P90
    const p10Tons = beachedTonsList[0] * 0.4 + beachedTonsList[1] * 0.6;
    const p90Tons = beachedTonsList[5] * 0.4 + beachedTonsList[6] * 0.6;
    return { p10Tons, p90Tons, members: beachedTonsList.length };
  }

  /**
   * 核心海污模擬推算與視覺化更新渲染 (支援「菲氏擴散模型」與「拉格朗日粒子追蹤」雙模型切換)
   */
  updateSpillSimulation() {
    if (!this.spillSim.isOpen || !this.spillLayerGroup) return;

    this.spillLayerGroup.clearLayers();

    const [originLat, originLng] = this.spillSim.origin;
    const hours = this.spillSim.hours;
    const volume = this.spillSim.volume;

    // 1. 尋找距離事故點最近之商港
    let nearestPort = TIDE_PORTS_DATA[0];
    let minDistance = 999999;
    TIDE_PORTS_DATA.forEach((p) => {
      const d = this.getHaversineDistanceNm(originLat, originLng, p.coords[0], p.coords[1]);
      if (d < minDistance) {
        minDistance = d;
        nearestPort = p;
      }
    });

    // 2. 依 J2000.0 天文調和分析 (M2/K1) 與臺灣海域氣候態餘流推估海流 (不依賴靜態 HH:MM 時刻表)
    const seaCurrent = this.calculateSeaCurrent(originLat, originLng, nearestPort);
    const driftAngle = seaCurrent.driftAngle;
    const driftSpeed = seaCurrent.driftSpeed;
    const isLagrangian = this.spillSim.model === "lagrangian";

    // 4. 依所選物理模型運算 (拉格朗日粒子追蹤 vs 菲氏擴散定律)
    let centerLat, centerLng;
    let heavyAreaKm2, modAreaKm2, sheenAreaKm2, maxRadiusNm;
    let isBeached = false;
    let beachedTons = 0;
    let beachedPct = 0;
    let beachedCoastlineKm = 0;
    let touchedSegments = [];
    let touchedCountyNames = [];
    let seaRemainingTons = volume;
    let sheenMinorKm = 1.0;
    let lagResult = null;
    let sheenData = null, modData = null, heavyData = null;
    let residualSpeed = driftSpeed * 0.35;
    let tidalOsc = driftSpeed * 0.65;
    let rad = (driftAngle * Math.PI) / 180;
    let displayAngle = driftAngle;
    let displaySpeed = driftSpeed;
    let displayMechanism = seaCurrent.driftMechanism;

    let weathering = null;
    const activeWindForWeathering = isLagrangian ? this.spillSim.windSpeed : 6;

    if (isLagrangian) {
      lagResult = this.runLagrangianParticleTracking(originLat, originLng, hours, volume, seaCurrent);
      // 執行 7 組物理擾動系集推演取得真實 P10 / P90 擱淺分位數
      const ens = this.runStrandingEnsemble(originLat, originLng, hours, volume, seaCurrent);
      lagResult.ensembleP10 = ens.p10Tons;
      lagResult.ensembleP90 = ens.p90Tons;

      centerLat = lagResult.centerLat;
      centerLng = lagResult.centerLng;
      touchedSegments = lagResult.touchedSegments;
      isBeached = lagResult.beachedParticles.length > 0;
      const rawBeachedFrac = lagResult.beachedParticles.length / lagResult.N;

      // 執行完整風化過程計算與嚴格質量守恆反推 Bonn Agreement 各級面積
      weathering = this.calculateOilWeathering(volume, hours, activeWindForWeathering, this.spillSim.oilType, rawBeachedFrac);

      heavyAreaKm2 = weathering.code5AreaKm2;
      modAreaKm2 = weathering.code4AreaKm2;
      sheenAreaKm2 = weathering.code13AreaKm2;
      maxRadiusNm = lagResult.maxRadiusNm;
      displayAngle = lagResult.netAngleDeg;
      displaySpeed = Number(lagResult.netSpeedKt.toFixed(1));
      const depthNote = this.spillSim.releaseDepthM > 0 ? `水下 ${this.spillSim.releaseDepthM}m 浮升釋放 (未浮出 ${lagResult.submergedCount} 顆)` : "海面釋放";
      displayMechanism = `拉格朗日 ${lagResult.N} 粒子 (${weathering.label}, ${depthNote}) ｜ 總風浪3% (Ekman 1.8%+18° / Stokes 1.2%) + Kh=${lagResult.Kh.toFixed(1)} m²/s + ${this.spillSim.windSeasonLabel}`;

      const metaRowEl = document.getElementById("lagrangian-meta-row");
      if (metaRowEl) {
        metaRowEl.textContent = `N=${lagResult.N} ｜ Seed:#${lagResult.seed} ｜ 7組系集 ｜ ${this.spillSim.windSeasonLabel}`;
      }

      if (isBeached) {
        beachedCoastlineKm = lagResult.actualBeachedLengthKm;
        touchedCountyNames = Array.from(new Set(touchedSegments.map((s) => s.county).filter(Boolean)));
        if (touchedCountyNames.length === 0) touchedCountyNames = [nearestPort.county];
      }
      beachedTons = weathering.beachedTons;
      beachedPct = weathering.beachedPct;
      seaRemainingTons = weathering.seaRemainingTons;
      sheenMinorKm = Math.sqrt(weathering.totalConservedAreaKm2 / Math.PI);
    } else {
      // 菲氏擴散模型 (Fay's Spreading Law)：結合 M2/K1 潮汐往復位移 ＋ 嚴格質量守恆反推 Bonn Agreement 面積
      const omegaM2 = (2 * Math.PI) / 12.42;
      const omegaK1 = (2 * Math.PI) / 23.93;
      const resKt = seaCurrent.residualKt || driftSpeed * 0.35;
      const m2Kt = seaCurrent.m2AmpKt || driftSpeed * 0.50;
      const k1Kt = seaCurrent.k1AmpKt || driftSpeed * 0.22;
      const netDriftNm = (resKt * hours) + (m2Kt * 1.4 * Math.sin(omegaM2 * hours / 2)) + (k1Kt * 1.8 * Math.sin(omegaK1 * hours / 2));
      const safeDriftNm = Math.max(0.15, netDriftNm);

      const dLat = (safeDriftNm * Math.cos(rad)) / 60.0;
      const dLng = (safeDriftNm * Math.sin(rad)) / (60.0 * Math.cos(originLat * Math.PI / 180));
      const rawCenterLat = originLat + dLat;
      const rawCenterLng = originLng + dLng;

      // 漂移中心海岸線安全裁切
      [centerLat, centerLng] = this.clampCenterToCoast(originLng, originLat, rawCenterLng, rawCenterLat);

      // 先以未擱淺風化推算總守恆面積以產生幾何多邊形
      const preWeather = this.calculateOilWeathering(volume, hours, activeWindForWeathering, this.spillSim.oilType, 0);
      const aspect = 1.65; // 沿流向伸長比
      const calcAxes = (areaKm2) => {
        const safeA = Math.max(0.05, areaKm2);
        const minor = 2 * Math.sqrt(safeA / (Math.PI * aspect));
        return [minor * aspect, minor];
      };

      const [heavyMajorKm, heavyMinorKm] = calcAxes(preWeather.code5AreaKm2);
      const [modMajorKm, modMinorKm] = calcAxes(preWeather.code5AreaKm2 + preWeather.code4AreaKm2);
      const [sheenMajorKm, sheenMinTmp] = calcAxes(preWeather.totalConservedAreaKm2);
      sheenMinorKm = sheenMinTmp;

      maxRadiusNm = safeDriftNm + (sheenMajorKm / 2) / 1.852;

      sheenData = this.generateClippedSlickPolygon(centerLat, centerLng, sheenMajorKm, sheenMinorKm, driftAngle, 1.2);
      modData = this.generateClippedSlickPolygon(centerLat, centerLng, modMajorKm, modMinorKm, driftAngle, 2.5);
      heavyData = this.generateClippedSlickPolygon(centerLat, centerLng, heavyMajorKm, heavyMinorKm, driftAngle, 3.8);

      touchedSegments = sheenData.touchedSegments;
      isBeached = sheenData.hitCount > 0;
      const rawBeachedFrac = isBeached
        ? Math.min(0.70, (0.16 + 0.48 * (sheenData.hitCount / 72.0)) * (1 - Math.exp(-0.065 * hours)))
        : 0;

      // 執行最終風化與嚴格質量守恆反推面積
      weathering = this.calculateOilWeathering(volume, hours, activeWindForWeathering, this.spillSim.oilType, rawBeachedFrac);

      heavyAreaKm2 = weathering.code5AreaKm2;
      modAreaKm2 = weathering.code4AreaKm2;
      sheenAreaKm2 = weathering.code13AreaKm2;

      if (isBeached) {
        touchedSegments.forEach((seg) => { beachedCoastlineKm += seg.lenKm; });
        beachedCoastlineKm = Math.max(0.6, beachedCoastlineKm);
        touchedCountyNames = Array.from(new Set(touchedSegments.map((s) => s.county).filter(Boolean)));
        if (touchedCountyNames.length === 0) touchedCountyNames = [nearestPort.county];
      }
      beachedTons = weathering.beachedTons;
      beachedPct = weathering.beachedPct;
      seaRemainingTons = weathering.seaRemainingTons;
    }

    // 6. 距離最近商港之威脅警戒評估
    const distToNearestPort = this.getHaversineDistanceNm(centerLat, centerLng, nearestPort.coords[0], nearestPort.coords[1]);
    let threatLevel = "港外安全";
    if (distToNearestPort < 3.0) {
      threatLevel = "🚨 極度高危！油膜直逼商港主航道";
    } else if (distToNearestPort < 6.0) {
      threatLevel = "⚠️ 高度警戒！逼近商港防波堤外海";
    } else {
      threatLevel = "中度警戒 (港外監控戒備)";
    }

    // 7. 沿岸拍岸預警評估 (Shoreline Beaching ETA)
    const distToCoastNm = Math.max(0, minDistance - (sheenMinorKm / 1.852));
    let beachingEta = "";
    if (isBeached) {
      beachingEta = `🚨 油膜已接觸海岸！正持續沿岸際堆積沉積 (已累計 ${beachedTons.toFixed(1)} 噸)`;
    } else if (distToCoastNm <= 0.3) {
      beachingEta = "⚠️ 油膜前鋒逼近海岸線 (<0.3 nm)，即將接觸潮間帶！";
    } else {
      const estHours = (distToCoastNm / Math.max(0.6, driftSpeed)).toFixed(1);
      beachingEta = `約 ${estHours} 小時後接觸沿岸 (距岸約 ${distToCoastNm.toFixed(1)} 海浬)`;
    }

    // 8. 模擬情境應變參考建議 (非官方指引，實際作業以海洋委員會海洋保育署公告為準)
    let boomAdvice = "";
    let opAdvice = "";
    if (volume <= 50) {
      boomAdvice = "模擬參考：可評估於港灣航道佈設約 600 公尺防污攔油索。";
      opAdvice = "模擬建議配置除污艇與汲油器進行油膜圍捕；近岸淺水區應審慎避免使用化學分散劑。";
    } else if (volume <= 300) {
      boomAdvice = "模擬參考：可評估於防波堤主航道佈設約 1,200 公尺雙層防污攔油索。";
      opAdvice = "模擬建議於重度油帶上風處進行汲油作業，並配合主管機關航行通告實施分流。";
    } else {
      boomAdvice = "模擬參考：重大外洩情境，可評估跨區調度約 2,500 公尺外海抗浪攔油索。";
      opAdvice = "模擬建議優先圍阻阻絕油污進入紅樹林濕地、珊瑚礁與養殖區等高敏感岸線。";
    }

    // ==========================================
    // Leaflet 地圖視覺化圖層繪製 (依海流現況標示)
    // ==========================================

    // Layer 0: 周遭海面即時海流動態流向箭頭矩陣 (Ambient Current Streamline Field)
    const arrowGrid = [
      [-0.10, -0.12], [-0.10, 0.00], [-0.10, 0.12],
      [0.00, -0.14],                 [0.00, 0.14],
      [0.10, -0.12],  [0.10, 0.00],  [0.10, 0.12]
    ];
    arrowGrid.forEach(([dLa, dLo]) => {
      const aLat = originLat + dLa;
      const aLng = originLng + dLo;
      const arrowIcon = L.divIcon({
        className: "leaflet-div-icon",
        html: `
          <div class="ambient-current-arrow" style="transform: rotate(${driftAngle}deg);" title="海流現況 ｜ 流向: ${driftAngle}° (${seaCurrent.compassText}) ｜ 流速: ${driftSpeed} 節">
            <svg viewBox="0 0 24 24" fill="none" stroke="#00f2fe" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
              <line x1="12" y1="21" x2="12" y2="4"></line>
              <polyline points="6 10 12 4 18 10"></polyline>
            </svg>
          </div>
        `,
        iconSize: [24, 24],
        iconAnchor: [12, 12]
      });

      L.marker([aLat, aLng], { icon: arrowIcon, interactive: true, zIndexOffset: 150 })
        .bindTooltip(`🌊 當前海流現況 ｜ 流向: ${driftAngle}° (${seaCurrent.compassText}) ｜ 流速: ${driftSpeed} 節`, { sticky: true })
        .addTo(this.spillLayerGroup);
    });

    // Layer 1~3: 依模型渲染油污視覺化 (拉格朗日粒子雲 vs 菲氏三層多邊形)
    if (isLagrangian && lagResult) {
      // 1) 外圍粒子雲半透明凸包範圍 (明確區分「凸包幾何面積」與「質量守恆油膜實際覆蓋總面積」)
      const cloudCoords = lagResult.activeParticles.map((p) => [p.lat, p.lng]);
      if (cloudCoords.length >= 3) {
        const hullPts = this.computeConvexHull(cloudCoords);
        const hullGeomAreaKm2 = this.computePolygonAreaKm2(hullPts);
        L.polygon(hullPts, {
          color: "#eab308",
          weight: 1.2,
          dashArray: "4, 4",
          fillColor: "#facc15",
          fillOpacity: 0.12,
          interactive: true
        })
          .bindTooltip(
            `🧪 拉格朗日粒子雲外圍凸包 (${lagResult.N} 粒子 ｜ Seed #${lagResult.seed})<br>` +
            `凸包幾何包絡面積：${hullGeomAreaKm2.toFixed(2)} km²<br>` +
            `質量守恆油膜總面積：${weathering.totalConservedAreaKm2.toFixed(2)} km² (Bonn C1~C5)<br>` +
            `海面活動：${lagResult.activeParticles.length} 顆 ｜ 岸際擱淺：${lagResult.beachedParticles.length} 顆`,
            { sticky: true }
          )
          .addTo(this.spillLayerGroup);
      }

      // 2) 以高速 Canvas 繪製全部海面拉格朗日油滴粒子 (先畫輕度 -> 中度 -> 重度核心)
      const drawOrder = ["sheen", "mod", "heavy"];
      const tierStyle = {
        sheen: { radius: 3.0, color: "#eab308", fillColor: "#facc15", fillOpacity: 0.72 },
        mod:   { radius: 3.7, color: "#ea580c", fillColor: "#f97316", fillOpacity: 0.85 },
        heavy: { radius: 4.5, color: "#dc2626", fillColor: "#991b1b", fillOpacity: 0.95 }
      };
      drawOrder.forEach((tier) => {
        const st = tierStyle[tier];
        lagResult.activeParticles.forEach((p) => {
          if (p.tier !== tier) return;
          L.circleMarker([p.lat, p.lng], {
            renderer: this.particleCanvasRenderer,
            radius: st.radius,
            color: st.color,
            weight: 1,
            fillColor: st.fillColor,
            fillOpacity: st.fillOpacity,
            interactive: false
          }).addTo(this.spillLayerGroup);
        });
      });

      // 3) 繪製已擱淺停滯於海岸線的油污粒子 (亮紅高顯著標記)
      lagResult.beachedParticles.forEach((p) => {
        L.circleMarker([p.lat, p.lng], {
          renderer: this.particleCanvasRenderer,
          radius: 4.2,
          color: "#ffffff",
          weight: 1,
          fillColor: "#ff1e42",
          fillOpacity: 0.95,
          interactive: false
        }).addTo(this.spillLayerGroup);
      });
    } else {
      // Layer 1: Bonn Agreement Code 1~3 光澤/彩虹/金屬光澤外圍 (0.04~50µm)
      const sheenPoly = L.polygon(sheenData.pts, {
        color: "#eab308",
        weight: 1.5,
        dashArray: "4, 4",
        fillColor: "#facc15",
        fillOpacity: 0.22
      }).addTo(this.spillLayerGroup);
      sheenPoly.bindTooltip(`🟡 Bonn Code 1~3：光澤/彩虹/金屬光澤 (0.04~50 µm)<br>質量守恆反推面積：${sheenAreaKm2.toFixed(2)} km²<br>最遠擴散半徑：${maxRadiusNm.toFixed(1)} nm`, { sticky: true });

      // Layer 2: Bonn Agreement Code 4 不連續真油 (50~200µm)
      const modPoly = L.polygon(modData.pts, {
        color: "#ea580c",
        weight: 2,
        fillColor: "#f97316",
        fillOpacity: 0.42
      }).addTo(this.spillLayerGroup);
      modPoly.bindTooltip(`🟠 Bonn Code 4：不連續真油 (50~200 µm)<br>質量守恆反推面積：${modAreaKm2.toFixed(2)} km²`, { sticky: true });

      // Layer 3: Bonn Agreement Code 5 連續真油 (>200µm)
      const heavyPoly = L.polygon(heavyData.pts, {
        color: "#dc2626",
        weight: 2.5,
        fillColor: "#7f1d1d",
        fillOpacity: 0.75
      }).addTo(this.spillLayerGroup);
      heavyPoly.bindTooltip(`🔴 Bonn Code 5：連續真油 (&gt;200 µm)<br>質量守恆反推面積：${heavyAreaKm2.toFixed(2)} km²`, { sticky: true });
    }

    // 計算沿岸擱淺機率圖 (Probability Map) 與高敏感岸線 (ESI) 威脅評估
    const coastalProb = this.evaluateCoastalProbabilityMap(
      centerLat,
      centerLng,
      Math.max(2.0, sheenMinorKm * 1.4),
      lagResult,
      touchedSegments,
      volume,
      hours,
      weathering
    );

    // Layer 3.5: 繪製沿岸擱淺機率圖 (色盲友善：同時以顏色＋線型區分：實線≥70% / 虛線35-69% / 點線10-34%)
    if (coastalProb.probSegments.length > 0) {
      coastalProb.probSegments.forEach(({ seg, probPct, esiInfo }) => {
        const lineColor = probPct >= 70 ? "#dc2626" : (probPct >= 35 ? "#f97316" : "#facc15");
        const lineWeight = probPct >= 70 ? 6.5 : (probPct >= 35 ? 5.0 : 3.5);
        const lineDash = probPct >= 70 ? null : (probPct >= 35 ? "10, 5" : "3, 5");
        const riskLabel = probPct >= 70 ? "高擱淺機率" : (probPct >= 35 ? "中擱淺機率" : "低度潛在機率");

        L.polyline([[seg.p1[1], seg.p1[0]], [seg.p2[1], seg.p2[0]]], {
          color: lineColor,
          weight: lineWeight,
          dashArray: lineDash,
          opacity: probPct >= 70 ? 0.95 : 0.85,
          className: probPct >= 70 ? "beached-shore-line" : ""
        }).bindTooltip(
          `🏖️ 岸際擱淺機率圖 ｜ ${seg.county}<br>` +
          `<strong>${esiInfo.icon} 岸線敏感度：${esiInfo.esi} (${esiInfo.type})</strong><br>` +
          `擱淺機率：<strong>${probPct}% (${riskLabel})</strong><br>` +
          `預估受污區間 (P10-P90)：${coastalProb.p10Tons.toFixed(1)} ~ ${coastalProb.p90Tons.toFixed(1)} 噸`,
          { sticky: true }
        ).addTo(this.spillLayerGroup);
      });
    }

    // 標註受威脅之高敏感生態區位 (紅樹林、珊瑚礁、養殖區、漁港、保護區)
    coastalProb.threatenedZones.slice(0, 4).forEach((z) => {
      const cls = z.probPct >= 70 ? "esi-high" : (z.probPct >= 35 ? "esi-med" : "");
      const zoneIcon = L.divIcon({
        className: "leaflet-div-icon",
        html: `<div class="esi-zone-badge ${cls}">${z.icon} ${z.name} (${z.esi}) ｜ 擱淺機率 ${z.probPct}%</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });
      L.marker([z.lat, z.lng], { icon: zoneIcon, zIndexOffset: 760 })
        .bindTooltip(
          `<strong>${z.icon} ${z.name}</strong><br>` +
          `環境敏感度：${z.esi} ${z.type}<br>` +
          `預估油污擱淺機率：<strong>${z.probPct}%</strong> (滯留係數 ${Math.round(z.retention * 100)}%)<br>` +
          `距離油團中心：${z.distKm.toFixed(1)} km`,
          { sticky: true }
        )
        .addTo(this.spillLayerGroup);
    });

    // Layer 4: 預估擴散軌跡軸 (拉格式繪製真實潮汐+風+科氏力彎曲質心軌跡；菲式繪製直線軸)
    const trajectoryPts = (isLagrangian && lagResult) ? lagResult.trajectory : [this.spillSim.origin, [centerLat, centerLng]];
    const vectorLine = L.polyline(trajectoryPts, {
      color: "#00f2fe",
      weight: 3.0,
      dashArray: "6, 6"
    }).addTo(this.spillLayerGroup);
    vectorLine.bindTooltip(
      isLagrangian
        ? `🧭 拉格朗日合成漂移軌跡：淨方向 ${displayAngle}° ｜ 淨流速 ${displaySpeed} 節 (含3%風漂移+18°科氏右偏+Stokes+潮汐)`
        : `🧭 依海流預估擴散主方向：${driftAngle}° (${seaCurrent.compassText}) ｜ 流速：${driftSpeed} 節`,
      {
        permanent: false,
        sticky: true,
        className: "spill-vector-tooltip"
      }
    );

    // 向量端點標記：微型點狀符號 (Point Dot Marker)
    const directionDotIcon = L.divIcon({
      className: "leaflet-div-icon",
      html: `
        <div class="dispersion-direction-dot-wrap" title="預估擴散主方向中心點">
          <div class="direction-dot-pulse"></div>
          <div class="direction-dot-core"></div>
        </div>
      `,
      iconSize: [14, 14],
      iconAnchor: [7, 7]
    });
    const dirMarker = L.marker([centerLat, centerLng], { icon: directionDotIcon, zIndexOffset: 700 }).addTo(this.spillLayerGroup);
    dirMarker.bindTooltip(
      isLagrangian
        ? `🧭 拉格式質心位置 (T+${hours}h) ｜ 合成漂移：${displayAngle}° / ${displaySpeed} 節`
        : `🧭 預估擴散主方向：${driftAngle}° (${seaCurrent.compassText}) ｜ 實時海流：${driftSpeed} 節`,
      {
        sticky: true,
        direction: "top",
        className: "spill-vector-tooltip"
      }
    );

    // Layer 5: 漂移軌跡推延時間節點 (T+3h, T+6h, T+12h, T+24h, T+48h, T+72h)
    const milestones = [3, 6, 12, 24, 48, 72].filter((m) => m < hours);
    milestones.forEach((m) => {
      let mPt, mDistNm;
      if (isLagrangian && lagResult && lagResult.milestonePts[m]) {
        mPt = lagResult.milestonePts[m];
        mDistNm = this.getHaversineDistanceNm(originLat, originLng, mPt[0], mPt[1]);
      } else {
        mDistNm = Math.max(0.1, (residualSpeed * m) + (tidalOsc * 1.5 * Math.sin((2 * Math.PI * m) / 24.84)));
        const mDLat = (mDistNm * Math.cos(rad)) / 60.0;
        const mDLng = (mDistNm * Math.sin(rad)) / (60.0 * Math.cos(originLat * Math.PI / 180));
        mPt = [originLat + mDLat, originLng + mDLng];
      }

      const mIcon = L.divIcon({
        className: "leaflet-div-icon",
        html: `<div class="milestone-marker-icon"></div>`,
        iconSize: [8, 8],
        iconAnchor: [4, 4]
      });
      L.marker(mPt, { icon: mIcon, zIndexOffset: 550 })
        .bindTooltip(`⏱️ 預估 T+${m}h 擴散中心 (漂移 ${mDistNm.toFixed(1)} nm)`, { sticky: true })
        .addTo(this.spillLayerGroup);
    });

    // Layer 6: 沉船事故點標記 (Shipwreck Marker)
    const shipwreckIcon = L.divIcon({
      className: "leaflet-div-icon",
      html: `
        <div class="shipwreck-marker-icon" title="船難沉沒點: ${this.spillSim.shipName}">
          <div class="shipwreck-pulse-ring"></div>
          <div class="shipwreck-core">🚢</div>
        </div>
      `,
      iconSize: [38, 38],
      iconAnchor: [19, 19]
    });

    const shipwreckMarker = L.marker(this.spillSim.origin, {
      icon: shipwreckIcon,
      zIndexOffset: 600
    }).addTo(this.spillLayerGroup);

    shipwreckMarker.bindPopup(`
      <div style="font-family: inherit; font-size: 0.82rem; line-height: 1.5; color: #1e293b; min-width: 220px;">
        <div style="font-weight: 700; color: #dc2626; font-size: 0.92rem; margin-bottom: 4px; display: flex; align-items: center; gap: 4px;">
          <span>🚢💥 假設船難沉沒事故點</span>
        </div>
        <div><strong>遇險船舶：</strong>${this.spillSim.shipName}</div>
        <div><strong>沉沒座標：</strong>${this.spillSim.origin[0].toFixed(4)}°N, ${this.spillSim.origin[1].toFixed(4)}°E</div>
        <div><strong>外洩原油：</strong>${this.spillSim.volume} 公噸 (重柴油/原油)</div>
        <div><strong>經過時間：</strong>${this.spillSim.hours} 小時</div>
        <div style="margin-top: 6px; padding: 4px 6px; background: #fee2e2; border-left: 3px solid #ef4444; border-radius: 4px; font-size: 0.74rem; color: #991b1b;">
          ${this.spillSim.cargoDesc}
        </div>
      </div>
    `);

    // ==========================================
    // 更新控制面板 DOM 數據數值
    // ==========================================
    const hoursDisplay = document.getElementById("spill-hours-display");
    if (hoursDisplay) hoursDisplay.textContent = `${this.spillSim.hours} 小時`;

    const slider = document.getElementById("spill-hours-slider");
    if (slider && Number(slider.value) !== this.spillSim.hours) {
      slider.value = this.spillSim.hours;
    }

    const heavyEl = document.getElementById("metric-heavy-area");
    if (heavyEl) heavyEl.textContent = `${heavyAreaKm2.toFixed(2)} km²`;

    const modEl = document.getElementById("metric-mod-area");
    if (modEl) modEl.textContent = `${modAreaKm2.toFixed(2)} km²`;

    const totalEl = document.getElementById("metric-total-area");
    if (totalEl) totalEl.textContent = `${sheenAreaKm2.toFixed(2)} km²`;

    const radiusEl = document.getElementById("metric-drift-radius");
    if (radiusEl) radiusEl.textContent = `${maxRadiusNm.toFixed(1)} nm`;

    // 當前海面海流現況數值
    const curSystemEl = document.getElementById("spill-current-system");
    if (curSystemEl) curSystemEl.textContent = seaCurrent.currentSystem;

    const curBearingEl = document.getElementById("spill-current-bearing");
    if (curBearingEl) curBearingEl.textContent = `${driftAngle}° (${seaCurrent.compassText})`;

    const curSpeedEl = document.getElementById("spill-current-speed");
    if (curSpeedEl) curSpeedEl.textContent = `${driftSpeed} 節 (~${(driftSpeed * 0.5144).toFixed(2)} m/s)`;

    const dispHeadingEl = document.getElementById("spill-dispersion-heading");
    if (dispHeadingEl) dispHeadingEl.textContent = seaCurrent.dispersionHeading;

    const totalAreaBoxEl = document.getElementById("spill-total-area-box");
    if (totalAreaBoxEl) {
      const totArea = weathering ? weathering.totalConservedAreaKm2 : (heavyAreaKm2 + modAreaKm2 + sheenAreaKm2);
      totalAreaBoxEl.textContent = `${totArea.toFixed(2)} km²`;
    }

    // 更新海流資料來源、時間戳記、過期/離線推估警示與 M2/K1 潮汐分量
    const tsEl = document.getElementById("current-data-timestamp");
    const freshBadgeEl = document.getElementById("current-freshness-badge");
    const srcDescEl = document.getElementById("current-source-desc");
    const tidalConstEl = document.getElementById("spill-tidal-constituents");

    if (this.currentDataMeta) {
      if (tsEl) tsEl.textContent = `基線：${this.currentDataMeta.baselineVersion}`;
      if (freshBadgeEl) {
        freshBadgeEl.textContent = "⚠️ 離線天文調和推估 (非即時觀測)";
      }
      if (srcDescEl) {
        srcDescEl.textContent = `來源：${this.currentDataMeta.source}（未連線任何即時浮標或 API，基準日期為靜態模型版本日）`;
      }
    }
    if (tidalConstEl) {
      tidalConstEl.textContent = seaCurrent.tidalSummary || "餘流 + M2 + K1";
    }

    const driftEl = document.getElementById("spill-current-drift");
    if (driftEl) driftEl.textContent = displayMechanism;

    const driftCenterEl = document.getElementById("spill-drift-center-coords");
    if (driftCenterEl) driftCenterEl.textContent = `${centerLat.toFixed(4)}°N, ${centerLng.toFixed(4)}°E`;


    const beachingEl = document.getElementById("spill-beaching-eta");
    if (beachingEl) beachingEl.textContent = beachingEta;

    const advEl = document.getElementById("spill-advisory-text");
    if (advEl) advEl.textContent = `${boomAdvice} ${opAdvice}`;

    // 風化過程與質量平衡 DOM 更新
    if (weathering) {
      const wBadgeEl = document.getElementById("weather-oil-badge");
      if (wBadgeEl) wBadgeEl.textContent = weathering.label;

      const wPropsEl = document.getElementById("weather-oil-props");
      if (wPropsEl) {
        wPropsEl.textContent = `API ${weathering.apiGravity}° ｜ ρ=${weathering.density} t/m³ ｜ μ(24°C)=${weathering.viscosityCp} cP`;
      }

      const wEvapEl = document.getElementById("weather-evap");
      if (wEvapEl) wEvapEl.textContent = `${weathering.evapTons.toFixed(1)} 噸 (${weathering.evapPct.toFixed(1)}%)`;

      const wDispBioEl = document.getElementById("weather-disp-bio");
      if (wDispBioEl) wDispBioEl.textContent = `${weathering.dispBioTons.toFixed(1)} 噸 (${weathering.dispBioPct.toFixed(1)}%)`;

      const wEmulEl = document.getElementById("weather-emulsion");
      if (wEmulEl) wEmulEl.textContent = `含水 ${weathering.waterContentPct.toFixed(0)}% (×${weathering.emulsionFactor.toFixed(2)})`;

      const wVolEl = document.getElementById("weather-emulsion-vol");
      if (wVolEl) wVolEl.textContent = `${weathering.emulsionVolM3.toFixed(0)} m³`;
    }

    // 岸際擱淺機率與環境敏感度 (ESI) DOM 更新 (以機率區間取代單一確定數值)
    const coastalBox = document.getElementById("spill-coastal-box");
    const coastalStatusBadge = document.getElementById("coastal-status-badge");
    const coastalStateEl = document.getElementById("coastal-contact-state");
    const coastalAccumEl = document.getElementById("coastal-accum-tons");
    const coastalSeaEl = document.getElementById("coastal-sea-remaining");
    const coastalLenEl = document.getElementById("coastal-impact-length");
    const coastalLocEl = document.getElementById("coastal-impact-locations");
    const coastalActionEl = document.getElementById("coastal-cleanup-action");
    const seaRemainLabel = weathering
      ? `${seaRemainingTons.toFixed(1)} 噸 (${weathering.seaRemainingPct.toFixed(1)}%)`
      : `${seaRemainingTons.toFixed(1)} 噸`;

    const maxP = coastalProb.maxProbPct;
    const hasCoastalRisk = maxP >= 10 || isBeached;

    if (coastalSeaEl) coastalSeaEl.textContent = seaRemainLabel;
    if (coastalAccumEl) {
      coastalAccumEl.textContent = `${coastalProb.p10Tons.toFixed(1)} ~ ${coastalProb.p90Tons.toFixed(1)} 噸`;
    }
    if (coastalLenEl) {
      coastalLenEl.textContent = `${coastalProb.totalThreatKm.toFixed(1)} 公里`;
    }

    if (hasCoastalRisk) {
      const isHighRisk = maxP >= 70;
      const isMedRisk = maxP >= 35 && maxP < 70;
      if (coastalBox) coastalBox.classList.toggle("beached-active", isHighRisk);
      if (coastalStatusBadge) {
        coastalStatusBadge.className = isHighRisk
          ? "coastal-contact-badge contact-danger"
          : "coastal-contact-badge contact-safe";
        coastalStatusBadge.textContent = isHighRisk
          ? `🔴 高擱淺機率 (${maxP}%)`
          : (isMedRisk ? `🟠 中度擱淺機率 (${maxP}%)` : `🟡 低度潛在機率 (${maxP}%)`);
      }
      if (coastalStateEl) {
        const cls = isHighRisk ? "text-red" : (isMedRisk ? "text-orange" : "text-warning");
        coastalStateEl.innerHTML = `<span class="${cls}">${maxP}% (${isHighRisk ? "高風險" : (isMedRisk ? "中風險" : "低中風險")})</span>`;
      }
      if (coastalLocEl) {
        if (coastalProb.threatenedZones.length > 0) {
          coastalLocEl.textContent = coastalProb.threatenedZones
            .slice(0, 3)
            .map((z) => `${z.icon}${z.name}(${z.esi}, ${z.probPct}%)`)
            .join("、");
        } else {
          const counties = Array.from(new Set(coastalProb.probSegments.map((s) => s.seg.county).filter(Boolean)));
          coastalLocEl.textContent = `${counties.slice(0, 3).join("、") || nearestPort.county} 沿岸 (ESI-5 砂礫岸/護岸)`;
        }
      }
      if (coastalActionEl) {
        const topZone = coastalProb.threatenedZones[0];
        if (topZone) {
          coastalActionEl.textContent = `優先保護 ${topZone.icon}${topZone.name} (${topZone.esi} ${topZone.type}，擱淺機率 ${topZone.probPct}%)！請於迎流側預置雙層防污攔油索與吸油棉索，禁止於珊瑚礁／紅樹林／養殖區使用化學分散劑。`;
        } else {
          coastalActionEl.textContent = "依岸際擱淺機率圖提前佈防高風險岸段，預置陸上吸油索與真空抽吸機具，並監控再漂浮油團動態。";
        }
      }
    } else {
      if (coastalBox) coastalBox.classList.remove("beached-active");
      if (coastalStatusBadge) {
        coastalStatusBadge.className = "coastal-contact-badge contact-safe";
        coastalStatusBadge.textContent = "🌊 低擱淺風險 (<10%)";
      }
      if (coastalStateEl) {
        coastalStateEl.innerHTML = `<span class="text-cyan">&lt; 10% (低風險)</span>`;
      }
      if (coastalLocEl) coastalLocEl.textContent = "油團尚處外海，暫無高敏感岸線威脅";
      if (coastalActionEl) {
        coastalActionEl.textContent = "持續觀察模擬海流、風場與擱淺機率圖演變；實際防救作業請依主管機關海洋委員會海洋保育署公告辦理。";
      }
    }

    // 同步更新手機版底部收合條之時間與規模摘要
    this.updateMobilePeekSummary();
  }
}

// 啟動應用程式
window.addEventListener("DOMContentLoaded", () => {
  window.app = new TaiwanTideApp();
});
