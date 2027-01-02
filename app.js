(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const providers = window.QingshiWeatherProviders;
  const SOURCES = providers.SOURCES;
  const DEFAULT_LOCATION = { name: "北京", country: "中国", latitude: 39.9042, longitude: 116.4074, timezone: "Asia/Shanghai" };
  const STORAGE = { location: "qing-shi:last-location", favorite: "qing-shi:favorite", unit: "qing-shi:unit", source: "qing-shi:source", cache: "qing-shi:cache-v1" };
  const WEATHER = {
    0: ["晴", "clear"], 1: ["大致晴朗", "partly"], 2: ["局部多云", "partly"], 3: ["阴", "overcast"],
    45: ["雾或霾", "fog"], 48: ["雾凇", "fog"], 51: ["小毛毛雨", "drizzle"], 53: ["毛毛雨", "rain"], 55: ["较强毛毛雨", "downpour"],
    56: ["冻毛毛雨", "drizzle"], 57: ["强冻毛毛雨", "downpour"], 61: ["小雨", "drizzle"], 63: ["中雨", "rain"], 65: ["大雨", "downpour"],
    66: ["冻雨", "rain"], 67: ["强冻雨", "downpour"], 68: ["雨夹雪", "sleet"], 69: ["较强雨夹雪", "sleet"],
    71: ["小雪", "snow"], 73: ["中雪", "snow"], 75: ["大雪", "snow"],
    77: ["雪粒", "snow"], 80: ["阵雨", "drizzle"], 81: ["较强阵雨", "rain"], 82: ["强阵雨", "downpour"],
    83: ["阵性雨夹雪", "sleet"], 84: ["较强阵性雨夹雪", "sleet"],
    85: ["阵雪", "snow"], 86: ["强阵雪", "snow"], 95: ["雷雨", "storm"], 96: ["雷雨伴冰雹", "storm"], 99: ["强雷雨伴冰雹", "storm"]
  };
  const DIRECTIONS = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];
  const WIND_NAMES = ["无风", "软风", "轻风", "微风", "和风", "清风", "强风", "劲风", "大风", "烈风", "狂风", "暴风"];
  // 各级风速上限（不含），单位 km/h，按和风天气的风力等级对照表换算。
  const WIND_LIMITS = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118, 134, 150, 167, 184, 202, 221];
  function readStorage(key, fallback) {
    try { const value = localStorage.getItem(key); return value ? JSON.parse(value) : fallback; }
    catch { return fallback; }
  }
  function saveStorage(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Weather remains usable without storage. */ }
  }
  function validLocation(value) {
    return value && Number.isFinite(value.latitude) && Math.abs(value.latitude) <= 90 && Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180;
  }
  const saved = readStorage(STORAGE.location, null);
  let favorite = readStorage(STORAGE.favorite, null);
  if (!validLocation(favorite)) favorite = null;
  let currentLocation = favorite || (validLocation(saved) ? saved : DEFAULT_LOCATION);
  let requestedLocation = currentLocation;
  let unit = readStorage(STORAGE.unit, "C") === "F" ? "F" : "C";
  let source = readStorage(STORAGE.source, "china-weather");
  const qweather = window.QWeatherSettings;
  const mainWeatherIcon = window.MainWeatherIcon;
  if (source === "qweather" && !qweather?.configured()) source = "china-weather";
  if (!SOURCES[source]) source = "open-meteo";
  let activeSource = source;
  let forecast = null;
  let warningExpiry = Infinity;
  let cached = false;
  let loading = false;
  let weatherSequence = 0;
  let weatherController;
  let lastSuccessfulFetch = 0;
  let lastAttempt = 0;
  let searchTimer = 0;
  let searchSequence = 0;
  let searchController;
  let toastTimer = 0;

  function setText(id, value) { $(id).textContent = value; }
  function showToast(message) {
    setText("toast", message);
    $("toast").classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").classList.remove("show"), 4200);
  }
  // Only local artwork goes into the SVG. Provider labels are rendered as text.
  const sun = '<use href="#sun-disc"/><use class="rays" href="#sun-rays"/>';
  const moon = '<use href="#crescent"/><use class="spark" href="#star" x="84" y="31"/><use class="spark" href="#star" x="67" y="47"/>';
  const cloud = '<use class="cloud" href="#puff" fill="url(#day-cloud)"/>';
  const darkCloud = '<use class="cloud" href="#puff" fill="url(#rain-cloud)"/>';
  const farCloud = '<g transform="translate(32 -5) scale(.77)"><use class="far-cloud" href="#puff" fill="#9ab7d0"/></g>';
  function weatherInfo(code, isDay = 1) {
    let [label, scene] = WEATHER[code] || ["天气状况未知", "unknown"];
    if ((scene === "clear" || scene === "partly") && isDay !== 0 && isDay !== 1) scene = "unknown";
    const sky = isDay ? sun : moon;
    let art;
    if (scene === "clear") art = sky;
    else if (scene === "partly") {
      art = '<g transform="translate(34 1) scale(.7)">' + sky + '</g>'
        + '<g transform="translate(2 25) scale(.89)">' + cloud + '</g>';
    } else if (scene === "overcast") {
      art = farCloud + '<g transform="translate(-3 21) scale(.92)">' + cloud + '</g>';
    } else if (scene === "fog") {
      art = '<g transform="translate(10 -3) scale(.83)">' + cloud + '</g>'
        + '<g stroke="#73a4ba" stroke-width="6" stroke-linecap="round"><path class="mist" d="M17 65h74M32 91h65"/><path class="mist" d="M39 78h64"/></g>';
    } else if (scene === "snow") {
      art = cloud + '<use class="flake" href="#flake" x="34" y="86"/><use class="flake" href="#flake" x="60" y="95"/><use class="flake" href="#flake" x="85" y="87"/>';
    } else if (scene === "sleet") {
      art = cloud + '<g stroke="#369ddc" stroke-linecap="round" stroke-width="6"><path class="drop" d="M36 84l-5 12"/><path class="drop" d="M72 84l-5 12"/></g>'
        + '<use class="flake" href="#flake" x="52" y="93"/><use class="flake" href="#flake" x="88" y="93"/>';
    } else if (scene === "unknown") {
      art = '<path d="M38 54h.1M60 54h.1M82 54h.1" stroke="#9fbac4" stroke-width="12" stroke-linecap="round"/>';
    } else {
      const storm = scene === "storm";
      const drops = storm ? [36, 86] : scene === "downpour" ? [28, 44, 60, 76, 92] : [36, 61, 86];
      art = (scene === "drizzle" ? cloud : darkCloud) + '<g stroke="#369ddc" stroke-linecap="round" stroke-width="6">';
      for (const x of drops) art += '<path class="drop" d="M' + x + ' 84l-5 12"/>';
      art += '</g>';
      if (storm) art += '<path class="bolt" fill="url(#sunlight)" d="M58 52h21L64 74h12l-28 32 8-24H43Z"/>';
    }
    const icon = '<svg viewBox="0 0 120 108" class="sky ' + scene + '" aria-hidden="true">' + art + '</svg>';
    return [scene === "clear" && !isDay ? "晴朗" : label, icon];
  }
  function temperature(value) {
    return Number.isFinite(value) ? Math.round(unit === "F" ? value * 9 / 5 + 32 : value) : "--";
  }
  function currentDaylight(current) {
    return current.is_day === 0 || current.is_day === 1 ? current.is_day : -1;
  }
  function mainWeatherIconPayload() {
    const current = forecast.current;
    return JSON.stringify({
      latitude: currentLocation.latitude, longitude: currentLocation.longitude,
      timezone: forecast.timezone || currentLocation.timezone || "Asia/Shanghai",
      country: currentLocation.country || "", admin1: currentLocation.admin1 || "",
      chinaCityId: currentLocation.chinaCityId || "",
      source, activeSource, temperatureC: current.temperature_2m,
      unit, condition: current.forecastLabel || weatherInfo(current.weather_code, currentDaylight(current))[0],
      city: currentLocation.name || "我的位置", cached, forecastOnly: Boolean(current.forecastOnly),
      observedAt: current.time, weatherCode: Number.isInteger(current.weather_code) ? current.weather_code : -1,
      isDay: currentDaylight(current)
    });
  }
  function syncMainWeatherIcon() {
    if (!mainWeatherIcon) return;
    $("mainWeatherStatus").hidden = false;
    try {
      const status = mainWeatherIcon.update(mainWeatherIconPayload());
      const age = Date.now() / 1000 - forecast.current.time;
      const unavailable = forecast.current.forecastOnly || age < -600 || age > 7200;
      setText("mainWeatherStatus", status === "updated"
        ? (unavailable ? "当前数据不是近期实况，主图标不冒充实时温度。" : "已保存当前城市、温度单位和天气，离开页面后更新主图标。")
          + "后台约每 30 分钟尝试更新，与应用使用相同数据源和备用顺序。"
        : status === "foreground-only" ? "已保存图标数据，离开页面后尝试更新；后台任务登记失败，请重新打开应用后重试。"
        : "主图标暂未更新，请稍后刷新重试。");
    } catch { setText("mainWeatherStatus", "主图标暂未更新，请稍后刷新重试。"); }
  }
  function localTime(value, options = {}) {
    if (value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value))) return "--";
    const date = new Date(typeof value === "number" ? value * 1000 : value);
    if (Number.isNaN(date.getTime())) return "--";
    return new Intl.DateTimeFormat("zh-CN", { ...options, timeZone: forecast?.timezone || currentLocation.timezone || "Asia/Shanghai" }).format(date);
  }
  function dayKey(time) { return localTime(time, { year: "numeric", month: "2-digit", day: "2-digit" }); }
  function sameLocation(a, b) {
    return validLocation(a) && validLocation(b) && Math.abs(a.latitude - b.latitude) < .001 && Math.abs(a.longitude - b.longitude) < .001;
  }
  function setLoading(value) {
    loading = value;
    $("refreshButton").disabled = value;
    $("refreshButton").setAttribute("aria-busy", String(value));
    $("refreshButton").title = value ? "正在更新天气" : "刷新天气";
    $("refreshButton").classList.toggle("refreshing", value);
  }
  function cacheEntries() {
    const entries = readStorage(STORAGE.cache, []);
    return Array.isArray(entries) ? entries.filter((entry) => validLocation(entry?.location) && SOURCES[entry.source] && Number.isFinite(entry.savedAt) && entry.savedAt <= Date.now() && Date.now() - entry.savedAt < 72 * 3600000) : [];
  }
  function rememberForecast() {
    const entry = { location: currentLocation, source: activeSource, data: forecast, savedAt: Date.now() };
    saveStorage(STORAGE.cache, [entry, ...cacheEntries().filter((old) => !(sameLocation(old.location, currentLocation) && old.source === activeSource))].slice(0, 12));
  }
  function showCached(location) {
    const entries = cacheEntries().filter((entry) => sameLocation(entry.location, location));
    entries.sort((a, b) => Number(b.source === source) - Number(a.source === source) || b.savedAt - a.savedAt);
    for (const entry of entries) {
      try {
        forecast = providers.validate(entry.data, { cached: true });
        currentLocation = entry.location;
        activeSource = entry.source;
        cached = true;
        render();
        return true;
      } catch { /* Ignore damaged cache records. */ }
    }
    return false;
  }
  async function loadWeather(location) {
    if (!validLocation(location)) location = DEFAULT_LOCATION;
    requestedLocation = location;
    const sequence = ++weatherSequence;
    weatherController?.abort();
    const controller = new AbortController();
    weatherController = controller;
    renderWarnings(location.name || "当前位置", { status: "loading" });
    const requestedSource = source;
    const domestic = location.latitude >= 18 && location.latitude <= 54 && location.longitude >= 73 && location.longitude <= 135;
    const candidates = [...new Set([requestedSource, "open-meteo", "wttr", ...(domestic ? ["china-weather"] : [])])];
    lastAttempt = Date.now();
    setLoading(true);
    setText("updatedAt", "正在获取" + (location.name || "当前位置") + "的最新天气…");
    let lastError = "天气数据暂时不可用";
    let preferredError = "";
    try {
      for (const candidate of candidates) {
        if (controller.signal.aborted || sequence !== weatherSequence) return;
        try {
          const data = await providers.fetch(candidate, location, { signal: controller.signal });
          if (sequence !== weatherSequence) return;
          currentLocation = { ...location, timezone: data.timezone };
          forecast = data;
          cached = false;
          activeSource = candidate;
          lastSuccessfulFetch = Date.now();
          saveStorage(STORAGE.location, currentLocation);
          rememberForecast();
          render();
          loadWarnings(currentLocation, controller.signal);
          if (candidate !== requestedSource) showToast(SOURCES[requestedSource].label + "暂不可用（" + preferredError + "），本次使用 " + SOURCES[candidate].label);
          return;
        } catch (error) {
          if (controller.signal.aborted) return;
          lastError = error instanceof Error ? error.message : "请求失败";
          if (candidate === requestedSource) preferredError = lastError;
        }
      }
      if (sequence !== weatherSequence) return;
      if (showCached(location)) {
        setText("updatedAt", observationLabel() + " · 网络不可用，显示缓存");
      } else if (forecast) {
        cached = true;
        render();
        setText("updatedAt", "获取" + (location.name || "当前位置") + "失败，仍显示" + (currentLocation.name || "上次位置") + "的历史天气");
      } else {
        currentLocation = location;
        updateFavoriteButton();
        setText("sourceStatus", "未能连接天气服务");
        setText("sourceAttribution", "暂无数据");
        setText("forecastSourceNote", "");
        setText("locationName", location.name || "我的位置");
        setText("locationCountry", location.country || "");
        setText("updatedAt", "天气加载失败，请检查网络后点击刷新");
        setText("currentCondition", "暂时无法获取");
        setText("suggestion", "暂无天气数据");
      }
      loadWarnings(currentLocation, controller.signal);
      showToast("更新失败：" + (preferredError || lastError));
    } finally {
      if (sequence === weatherSequence) setLoading(false);
    }
  }
  async function loadWarnings(location, signal) {
    const place = location.name || "当前位置";
    if (!qweather?.configured()) {
      renderWarnings(place, { status: "unavailable", reason: "设置和风天气账号后可查询官方预警" });
      return;
    }
    renderWarnings(place, { status: "loading" });
    const result = await providers.fetchWarnings(location, { signal });
    if (!signal.aborted) renderWarnings(place, result);
  }
  function renderWarnings(place, { status, items = [], reason, attributions = [] }) {
    const banner = $("warningBanner");
    const details = $("warningDetails");
    const summary = $("warningSummary");
    const first = items[0];
    warningExpiry = Math.min(...items.map(item => Date.parse(item.endTime)).filter(Number.isFinite), Infinity);
    banner.hidden = !first;
    banner.className = "warning-banner";
    summary.disabled = !first;
    summary.setAttribute("aria-expanded", "false");
    details.hidden = true;
    details.replaceChildren();
    setText("warningToggle", "查看详情⌄");
    if (!first) {
      const loading = status === "loading";
      const ok = status === "ok";
      banner.classList.add("inactive");
      setText("warningMark", loading ? "…" : ok ? "✓" : "?");
      setText("warningTitle", loading ? "正在查询官方预警…" : ok ? "当前暂无官方气象预警" : "官方预警暂不可查询");
      setText("warningSubtitle", place + " · " + (reason || "和风天气"));
      return;
    }
    setText("warningMark", "!");
    if (["blue", "yellow", "orange", "red"].includes(first.color)) banner.classList.add("level-" + first.color);
    setText("warningTitle", first.title);
    setText("warningSubtitle", [place, first.level, items.length > 1 ? "共 " + items.length + " 条预警" : "和风天气"].filter(Boolean).join(" · "));
    for (const item of items) {
      const article = document.createElement("article");
      article.className = "warning-item";
      const meta = document.createElement("div");
      meta.className = "warning-detail-meta";
      const info = [item.sender, item.level, item.pubTime && "发布 " + item.pubTime,
        item.startTime && item.startTime !== item.pubTime && "生效 " + item.startTime, item.endTime && "失效 " + item.endTime];
      for (const value of info.filter(Boolean)) {
        const span = document.createElement("span");
        span.textContent = value;
        meta.append(span);
      }
      const title = document.createElement("strong");
      title.textContent = item.title;
      const text = document.createElement("p");
      text.textContent = [item.text, item.instruction && "防御指南\n" + item.instruction].filter(Boolean).join("\n\n") || "暂无详细说明";
      article.append(meta, title, text);
      details.append(article);
    }
    if (attributions.length) {
      const credit = document.createElement("small");
      credit.textContent = attributions.join("\n");
      details.append(credit);
    }
  }
  $("warningSummary").addEventListener("click", () => {
    const details = $("warningDetails");
    details.hidden = !details.hidden;
    $("warningSummary").setAttribute("aria-expanded", String(!details.hidden));
    setText("warningToggle", details.hidden ? "查看详情⌄" : "收起详情⌃");
  });
  function observationLabel() {
    const prefix = forecast.stationName ? forecast.stationName + "站 " : "当地 ";
    return prefix + localTime(forecast.current.time, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) + (forecast.current.forecastOnly ? " 预报" : " 实况");
  }
  function updateSourceLabels() {
    const label = SOURCES[activeSource].label;
    const station = forecast?.stationName ? " · " + forecast.stationName + "站" : "";
    const status = cached ? "缓存" : activeSource !== source ? "备用来源" : forecast.current.forecastOnly ? "分时预报" : "天气实况";
    setText("sourceStatus", label + " · " + status);
    const credits = activeSource === "qweather" ? forecast.attributions || [] : [];
    setText("sourceAttribution", ["数据来源 " + label + station + (cached ? " · 缓存数据" : ""), ...credits].join("\n"));
    setText("forecastSourceNote", label);
    const days = forecast?.daily.time.length || SOURCES[activeSource].days;
    setText("forecastPeriod", days >= 7 ? "未来一周" : "未来 " + days + " 天");
    setText("dailyForecastTitle", days + " 天预报");
  }
  function render() {
    const current = forecast.current;
    const daily = forecast.daily;
    const todayKey = dayKey(Date.now() / 1000);
    const todayIndex = daily.time.findIndex((time) => dayKey(time) === todayKey);
    const index = todayIndex < 0 ? 0 : todayIndex;
    const [condition, icon] = weatherInfo(current.weather_code, currentDaylight(current));
    setText("locationName", currentLocation.name || "我的位置");
    setText("locationCountry", currentLocation.admin1 && currentLocation.admin1 !== currentLocation.name ? currentLocation.admin1 : currentLocation.country || "当前位置");
    setText("updatedAt", observationLabel() + (cached ? " · 缓存，等待联网更新" : ""));
    setText("currentTemp", temperature(current.temperature_2m));
    setText("tempUnit", "°" + unit);
    setText("currentCondition", current.forecastLabel || condition);
    $("currentIcon").innerHTML = icon;
    setText("feelsLike", Number.isFinite(current.apparent_temperature) ? "体感温度 " + temperature(current.apparent_temperature) + "°" + unit : "暂无体感温度");
    setText("overviewTitle", todayIndex < 0 ? "预报概览" : "今日概览");
    setText("todayLabel", localTime(daily.time[index], { month: "long", day: "numeric", weekday: "long" }));
    setText("maxTemp", temperature(daily.temperature_2m_max[index]) + "°");
    setText("minTemp", temperature(daily.temperature_2m_min[index]) + "°");
    const rain = daily.precipitation_probability_max[index];
    setText("rainChance", Number.isFinite(rain) ? Math.round(rain) + "%" : "--");
    const uv = daily.uv_index_max[index];
    setText("uvIndex", Number.isFinite(uv) ? uv.toFixed(1) : "--");
    for (const id of ["sunrise", "sunset"]) setText(id, Number.isFinite(daily[id][index]) ? localTime(daily[id][index], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "--:--");
    const china = activeSource === "china-weather";
    $("sunTimes").hidden = china;
    $("chinaNote").hidden = !china;
    setText("rainLabel", china ? "天气预报" : "降水概率");
    setText("uvLabel", china ? "昼夜温差" : "紫外线");
    if (china) {
      const high = daily.temperature_2m_max[index];
      const low = daily.temperature_2m_min[index];
      const clock = current.forecastTime ? localTime(current.forecastTime, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "";
      setText("feelsLike", clock ? clock + " 分时预报" : "当日天气预报");
      setText("rainChance", daily.labels?.[index] || "--");
      setText("uvIndex", Number.isFinite(high) && Number.isFinite(low) ? Math.round((high - low) * (unit === "F" ? 1.8 : 1)) + "°" : "--");
      setText("chinaNote", current.forecastOnly ? "本站暂无近期观测，温度和天气均为分时预报。" : "气温来自" + forecast.stationName + "站实测，天气状况取自预报。");
    }
    const humidity = current.relative_humidity_2m;
    setText("humidityValue", Number.isFinite(humidity) ? Math.round(humidity) + "%" : "--");
    $("humidityBar").style.width = Number.isFinite(humidity) ? Math.max(0, Math.min(100, humidity)) + "%" : "0%";
    setText("humidityHint", !Number.isFinite(humidity) ? "暂无湿度数据" : humidity >= 70 ? "空气较湿润" : humidity <= 35 ? "空气较干燥" : "相对湿度适中");
    renderWind(current);
    setText("pressureLabel", china ? "降水量" : "气压");
    setText("pressureHint", china ? "小时观测" : "海平面气压");
    const pressure = Number.isFinite(current.pressure_msl) ? Math.round(current.pressure_msl) + " hPa" : "--";
    const measuredRain = Number.isFinite(current.precipitation) ? current.precipitation + " mm" : "--";
    setText("pressureValue", china ? measuredRain : pressure);
    renderSuggestion(current, rain);
    renderHourly();
    renderDaily();
    updateFavoriteButton();
    updateSourceLabels();
    syncMainWeatherIcon();
  }
  function renderWind({ windLevel, wind_speed_10m: speed, wind_direction_10m: degrees }) {
    const hasSpeed = Number.isFinite(speed) && speed >= 0;
    const hasLevel = Number.isInteger(windLevel) && windLevel >= 0 && windLevel <= 17;
    const kmh = speed < 1 ? speed : Math.round(speed);
    const level = hasLevel ? windLevel : hasSpeed ? WIND_LIMITS.findIndex(limit => kmh < limit) : null;
    setText("windValue", level === null ? "--" : level === -1 ? "17 级以上" : level + " 级");
    setText("windName", level === null ? "" : WIND_NAMES[level] || "极强风");
    setText("windSpeed", hasSpeed ? (kmh > 0 && kmh < 1 ? "<1" : kmh) + " km/h" : "");

    // 风向数据表示来向，箭头指向风吹去的方向。
    const directed = level !== 0 && Number.isFinite(degrees) && degrees >= 0 && degrees <= 360;
    const from = directed ? Math.round(degrees / 45) % 8 : null;
    const to = directed ? (from + 4) % 8 : null;
    const hint = directed ? DIRECTIONS[from] + "风" : level === 0 ? "无明显风向" : level === null ? "暂无数据" : "风向未知";
    setText("windHint", hint);
    $("windDirection").setAttribute("aria-label", directed ? hint + "，吹向" + DIRECTIONS[to] : hint);
    $("windArrow").setAttribute("display", directed ? "inline" : "none");
    if (directed) $("windPointer").setAttribute("transform", "rotate(" + (to * 45) + " 10 10)");

    // 风力越大，风向袋越接近水平。向西吹时翻转整根风杆。
    $("windSock").setAttribute("display", level === null ? "none" : "inline");
    if (level === null) return;
    const tilt = [85, 60, 42, 26, 14, 6][level] ?? 0;
    const radians = tilt * Math.PI / 180;
    const dx = 7 * Math.sin(radians), dy = 7 * Math.cos(radians);
    $("windCord").setAttribute("d", `M${20 + dx} ${12 - dy}L9 12L${20 - dx} ${12 + dy}`);
    $("windSock").setAttribute("transform", to >= 5 ? "translate(56 0) scale(-1 1)" : "");
    $("windFabric").setAttribute("transform", "rotate(" + tilt + " 20 12)");
    $("windStreaks").setAttribute("display", level >= 6 || level === -1 ? "inline" : "none");
  }
  function renderSuggestion(current, rain) {
    const feelsLike = Number.isFinite(current.apparent_temperature);
    const temp = feelsLike ? current.apparent_temperature : current.temperature_2m;
    const code = current.weather_code;
    const advice = [];
    if (code >= 95 && code <= 99) advice.push("有雷雨，减少户外停留并到室内避雷");
    else if ([68, 69, 83, 84].includes(code)) advice.push("有雨夹雪，带好雨雪用具并注意路滑");
    else if ([56, 57, 66, 67].includes(code)) advice.push("有冻雨，留意路面结冰并谨慎慢行");
    else if ([71, 73, 75, 77, 85, 86].includes(code)) advice.push("有降雪，穿防滑鞋并注意路面");
    else if ((Number.isFinite(rain) && rain >= 60) || (code >= 51 && code <= 86) || current.precipitation > 0) {
      advice.push("有降水可能，出门带伞并留意路滑");
    } else if (code === 45 || code === 48) advice.push("能见度可能较低，出行谨慎慢行");
    if (current.wind_speed_10m >= 30 || current.windLevel >= 5) advice.push("风力较大，注意防风");
    if (temp >= 32) advice.push("天气炎热，注意防暑并及时补水");
    else if (temp <= 5) advice.push("天气偏冷，穿厚外套并注意保暖");
    else if (temp < 15) advice.push("天气偏凉，建议加件外套");
    else if (temp >= 28) advice.push("天气较热，穿轻薄衣物并及时补水");
    if (!advice.length) {
      advice.push((code === 0 || code === 1) && current.is_day === 1
        ? "天气晴朗，外出注意遮阳" : "气温适宜，按需增减衣物");
    }
    setText("suggestion", cached ? "当前为历史天气，请联网后再安排出行" : advice.join("；"));
    setText("suggestionDetail", (feelsLike ? "体感 " : "气温 ") + temperature(temp) + "°" + unit + " · " + (Number.isFinite(rain) ? "降水概率 " + Math.round(rain) + "%" : current.forecastLabel || "暂无降水概率"));
  }
  function renderHourly() {
    const hourly = forecast.hourly;
    const now = Date.now() / 1000;
    let previous = -Infinity;
    const items = [];
    const labels = [];
    for (let index = 0; index < hourly.time.length && items.length < 8; index++) {
      const time = hourly.time[index];
      if (time < now || time >= now + 24 * 3600 || time - previous < 3 * 3600) continue;
      previous = time;
      const [, icon] = weatherInfo(hourly.weather_code[index], hourly.is_day?.[index] ?? 1);
      const rain = hourly.precipitation_probability[index];
      labels.push(hourly.labels?.[index]);
      const label = localTime(time, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      items.push(`<article class="hour-card${items.length === 0 ? " current-hour" : ""}"><span class="hour-time">${label}</span><span class="hour-icon" aria-hidden="true">${icon}</span><strong class="hour-temp">${temperature(hourly.temperature_2m[index])}°</strong><span class="hour-rain">☂ ${Number.isFinite(rain) ? Math.round(rain) + "%" : "--"}</span></article>`);
    }
    $("hourlyForecast").innerHTML = items.join("") || "<p class=\"search-empty\">暂无未来 24 小时预报</p>";
    $("hourlyForecast").querySelectorAll(".hour-rain").forEach((node, i) => {
      if (labels[i]) node.textContent = labels[i];
    });
    setText("hourlyForecastNote", items.length ? "每隔 3 小时展示" : "当前暂无小时预报");
  }
  function renderDaily() {
    const daily = forecast.daily;
    const today = dayKey(Date.now() / 1000);
    $("dailyForecast").innerHTML = daily.time.map((date, index) => {
      const [condition, icon] = weatherInfo(daily.weather_code[index]);
      const day = dayKey(date) === today ? "今天" : localTime(date, { month: "numeric", day: "numeric" });
      const rain = daily.precipitation_probability_max[index];
      return `<div class="day-row"><span class="day-name">${day}</span><span class="day-icon" aria-hidden="true">${icon}</span><span class="day-condition">${condition}</span><span class="day-temperatures"><span>${temperature(daily.temperature_2m_min[index])}°</span><span>${temperature(daily.temperature_2m_max[index])}°</span></span><span class="day-rain">${Number.isFinite(rain) ? "☂ " + Math.round(rain) + "%" : "--"}</span></div>`;
    }).join("");
    if (daily.labels) $("dailyForecast").querySelectorAll(".day-condition").forEach((node, i) => {
      if (daily.labels[i]) node.textContent = daily.labels[i];
    });
    $("dailyForecast").classList.toggle("no-probability", !daily.precipitation_probability_max.some(Number.isFinite));
  }
  function invalidateSearch() {
    clearTimeout(searchTimer);
    searchController?.abort();
    return ++searchSequence;
  }
  async function searchPlaces(query, sequence) {
    const local = providers.localPlaces(query);
    if (local.length || query.length < 2) return local;
    searchController = new AbortController();
    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    for (const [key, value] of Object.entries({ name: query, count: 6, language: "zh", format: "json" })) url.searchParams.set(key, value);
    const data = await providers.request(url, { signal: searchController.signal });
    return sequence === searchSequence ? (data.results || []).filter(validLocation) : [];
  }
  function choosePlace(place) {
    invalidateSearch();
    $("searchInput").value = [place.name, place.admin1, place.country].filter((value, index, values) => value && values.indexOf(value) === index).join(" · ");
    $("searchResults").classList.remove("open");
    $("searchInput").blur();
    loadWeather({ name: place.name, country: place.country || "", admin1: place.admin1, latitude: place.latitude, longitude: place.longitude, timezone: place.timezone, chinaCityId: place.chinaCityId });
  }
  function showSearchResults(places) {
    const panel = $("searchResults");
    panel.replaceChildren();
    if (!places.length) {
      const empty = document.createElement("div");
      empty.className = "search-empty";
      empty.textContent = "没有找到匹配的城市";
      panel.append(empty);
    } else for (const place of places) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "search-result";
      const title = document.createElement("strong");
      title.textContent = place.name;
      const detail = document.createElement("small");
      detail.textContent = [place.admin1, place.country].filter(Boolean).join(" · ");
      button.append(title, detail);
      button.addEventListener("click", () => choosePlace(place));
      panel.append(button);
    }
    panel.classList.add("open");
  }
  $("searchInput").addEventListener("input", (event) => {
    const sequence = invalidateSearch();
    const query = event.target.value.trim();
    $("searchResults").classList.remove("open");
    if (!query) return;
    searchTimer = setTimeout(async () => {
      try { const places = await searchPlaces(query, sequence); if (sequence === searchSequence) showSearchResults(places); }
      catch { if (sequence === searchSequence) showToast("城市搜索暂时不可用，请稍后重试"); }
    }, 280);
  });
  $("searchForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = $("searchInput").value.trim();
    const sequence = invalidateSearch();
    if (!query) return;
    try {
      const places = await searchPlaces(query, sequence);
      if (sequence !== searchSequence) return;
      if (!places.length) showToast("没有找到匹配的城市");
      else if (places.length === 1) choosePlace(places[0]);
      else showSearchResults(places);
    } catch { if (sequence === searchSequence) showToast("城市搜索暂时不可用"); }
  });
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".search")) { invalidateSearch(); $("searchResults").classList.remove("open"); }
  });
  $("searchInput").addEventListener("keydown", (event) => {
    if (event.key === "Escape") { invalidateSearch(); $("searchResults").classList.remove("open"); }
  });
  $("unitToggle").addEventListener("click", () => {
    unit = unit === "C" ? "F" : "C";
    saveStorage(STORAGE.unit, unit);
    setText("unitToggle", "°" + unit);
    if (forecast) render();
  });
  setText("unitToggle", "°" + unit);
  function selectSource(next) {
    source = next;
    $("sourceSelect").value = next;
    saveStorage(STORAGE.source, source);
    loadWeather(requestedLocation);
  }
  $("sourceSelect").value = source;
  $("sourceSelect").addEventListener("change", (event) => {
    const next = event.target.value;
    if (!SOURCES[next]) return;
    if (next === "qweather" && !qweather?.configured()) {
      event.target.value = source;
      if (qweather) qweather.configure();
      else showToast("请在晴雨表安卓版中设置和风天气");
      return;
    }
    selectSource(next);
  });
  if (qweather) {
    let taps = 0;
    let firstTap = 0;
    $("sourceBadge").addEventListener("click", (event) => {
      if (!taps || event.timeStamp - firstTap > 2500) {
        firstTap = event.timeStamp;
        taps = 0;
      }
      if (++taps === 5) {
        taps = 0;
        qweather.configure();
      }
    });
    window.addEventListener("qweatherchange", () => {
      if (qweather.configured()) selectSource("qweather");
      else selectSource(source === "qweather" ? "china-weather" : source);
    });
  }
  $("refreshButton").addEventListener("click", () => loadWeather(requestedLocation));
  function updateFavoriteButton() {
    const selected = sameLocation(favorite, currentLocation);
    $("favoriteButton").classList.toggle("active", selected);
    setText("favoriteButton", selected ? "★" : "☆");
    $("favoriteButton").setAttribute("aria-pressed", String(selected));
    $("favoriteButton").setAttribute("aria-label", selected ? "取消收藏当前城市" : "收藏当前城市");
    $("favoriteButton").title = selected ? "取消收藏当前城市" : "收藏当前城市";
  }
  $("favoriteButton").addEventListener("click", () => {
    favorite = sameLocation(favorite, currentLocation) ? null : { ...currentLocation };
    saveStorage(STORAGE.favorite, favorite);
    updateFavoriteButton();
    showToast(favorite ? "已收藏这个城市，下次打开时优先显示" : "已取消收藏");
  });
  $("locateButton").addEventListener("click", () => {
    if (!navigator.geolocation) { showToast("当前浏览器不支持位置服务"); return; }
    setText("updatedAt", "正在获取你的位置…");
    $("locateButton").disabled = true;
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      $("locateButton").disabled = false;
      const location = { name: "我的位置", country: "当前位置", latitude: coords.latitude, longitude: coords.longitude };
      try {
        const city = providers.nearestChinaCity(location);
        location.name = city.name + "附近";
        location.country = "中国";
        location.timezone = "Asia/Shanghai";
      } catch { location.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone; }
      loadWeather(location);
    }, () => {
      $("locateButton").disabled = false;
      if (forecast) render();
      else setText("updatedAt", "位置获取失败，请手动搜索城市");
      showToast("请允许位置权限并开启手机定位，或手动搜索城市");
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  });
  function refreshIfNeeded() {
    if (document.visibilityState !== "visible") return;
    if (!loading && Date.now() - lastSuccessfulFetch > 30 * 60000 && Date.now() - lastAttempt > 60000) loadWeather(requestedLocation);
    else if (!loading && Date.now() >= warningExpiry) loadWarnings(currentLocation, weatherController.signal);
  }
  setInterval(refreshIfNeeded, 60000);
  document.addEventListener("visibilitychange", refreshIfNeeded);
  const hero = $("currentIcon");
  let inView = true;
  function syncMotion() {
    hero.classList.toggle("paused", document.hidden || !inView);
  }
  document.addEventListener("visibilitychange", syncMotion);
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncMotion();
    }).observe(hero);
  }
  syncMotion();
  window.addEventListener("online", () => { if (!loading) loadWeather(requestedLocation); });
  setText("locationName", currentLocation.name || "我的位置");
  setText("locationCountry", currentLocation.country || "");
  updateFavoriteButton();
  showCached(currentLocation);
  loadWeather(currentLocation);
})();
