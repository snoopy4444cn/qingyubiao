(() => {
  "use strict";
  const SOURCES = {
    "open-meteo": { label: "Open-Meteo", days: 7 },
    qweather: { label: "和风天气", days: 7 },
    wttr: { label: "wttr.in", days: 3 },
    "china-weather": { label: "中国天气网", days: 7 }
  };
  const WMO_BY_WTTR = {
    113: 0, 116: 2, 119: 3, 122: 3, 143: 45, 146: 45, 149: 45, 248: 45, 260: 48,
    176: 80, 179: 71, 182: 68, 185: 56, 200: 95, 227: 75, 230: 75,
    263: 51, 266: 51, 281: 56, 284: 57, 293: 61, 296: 61, 299: 63,
    302: 63, 305: 65, 308: 65, 311: 66, 314: 67, 317: 68, 320: 69,
    323: 71, 326: 71, 329: 73, 332: 75, 335: 75, 338: 75, 350: 77,
    353: 80, 356: 81, 359: 82, 362: 83, 365: 84, 368: 71, 371: 75,
    374: 77, 377: 77, 386: 95, 389: 95, 392: 85, 395: 86
  };
  const WMO_BY_CHINA_ICON = {
    0: 0, 1: 2, 2: 3, 3: 80, 4: 95, 5: 96, 6: 68, 7: 61, 8: 63,
    9: 65, 10: 65, 11: 65, 12: 65, 13: 85, 14: 71, 15: 73, 16: 75,
    17: 75, 18: 45, 19: 56, 20: 45, 21: 61, 22: 63, 23: 65, 24: 65,
    25: 65, 26: 71, 27: 73, 28: 75, 29: 45, 30: 45, 31: 45, 53: 45
  };
  const PROVINCES = ["", "北京", "上海", "天津", "重庆", "黑龙江", "吉林", "辽宁", "内蒙古", "河北", "山西", "陕西", "山东", "新疆", "西藏", "青海", "甘肃", "宁夏", "河南", "江苏", "湖北", "浙江", "安徽", "福建", "江西", "湖南", "贵州", "四川", "广东", "云南", "广西", "海南", "香港", "澳门", "台湾"];

  function number(value, fallback = NaN) {
    if (value === null || value === undefined || String(value).trim() === "") return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function validTimezone(value) {
    try { new Intl.DateTimeFormat("en", { timeZone: value }).format(); return value; }
    catch { return "UTC"; }
  }

  // Convert a wall-clock time at the destination, including its daylight saving offset.
  function timestamp(date, clock = "0000", timezone = "UTC") {
    const text = String(clock).trim();
    const ampm = text.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    const digits = text.replace(/\D/g, "").padStart(4, "0");
    const hour = ampm ? Number(ampm[1]) % 12 + (/PM/i.test(ampm[3]) ? 12 : 0) : Number(digits.slice(-4, -2));
    const minute = ampm ? Number(ampm[2]) : Number(digits.slice(-2));
    const [year, month, day] = String(date).split("-").map(Number);
    if (![year, month, day, hour, minute].every(Number.isFinite) || hour > 23 || minute > 59) return NaN;
    const wall = Date.UTC(year, month - 1, day, hour, minute);
    const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: validTimezone(timezone), year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    let result = wall;
    for (let attempt = 0; attempt < 3; attempt++) {
      const parts = Object.fromEntries(formatter.formatToParts(new Date(result)).map((part) => [part.type, part.value]));
      const represented = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
      const next = wall - (represented - result);
      if (next === result) break;
      result = next;
    }
    return result / 1000;
  }

  function transportUrl(value) {
    const url = new URL(value);
    if (window.location?.origin !== "https://appassets.androidplatform.net") return url;
    if (url.origin === window.location.origin && url.pathname.startsWith("/api/qweather/")) return url;
    const paths = { "api.open-meteo.com": "open-meteo", "geocoding-api.open-meteo.com": "geocoding", "wttr.in": "wttr", "www.weather.com.cn": "china-weather" };
    const route = paths[url.hostname];
    if (!route) throw new Error("不支持的数据服务");
    const proxy = new URL("/api/" + route, window.location.origin);
    proxy.search = url.search;
    if (route === "wttr") proxy.searchParams.set("coords", url.pathname.slice(1));
    if (route === "china-weather") proxy.searchParams.set("city", url.pathname.match(/(\d{9})\.shtml$/)?.[1] || "");
    return proxy;
  }

  function qweatherError(status, body) {
    const hints = {
      401: "请检查和风天气 API Host 和 Key",
      403: "和风天气拒绝了请求",
      404: "和风天气接口不存在",
      429: "和风天气请求超限，请稍后重试"
    };
    const detail = [body?.error?.detail, body?.error?.title, body?.message, body?.msg, body?.error]
      .find(s => typeof s === "string" && s.trim());
    const reason = status === 401 ? hints[401] : detail?.trim().slice(0, 180) || hints[status] || "和风天气请求失败";
    return new Error(reason + (status ? "（" + status + "）" : ""));
  }

  async function request(value, { signal, text = false, timeout = 12000 } = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, timeout);
    try {
      const response = await fetch(transportUrl(value), { signal: controller.signal, cache: "no-store" });
      if (!response.ok) {
        if (value.pathname?.startsWith("/api/qweather/")) {
          const body = await response.json().catch(() => null);
          throw qweatherError(response.status, body);
        }
        throw new Error("请求失败（" + response.status + "）");
      }
      return await (text ? response.text() : response.json());
    } catch (error) {
      if (controller.signal.aborted && !signal?.aborted) throw new Error("连接超时");
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  function openMeteoUrl(location) {
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    const params = { latitude: location.latitude, longitude: location.longitude,
      current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m",
      hourly: "temperature_2m,precipitation_probability,weather_code,is_day",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset",
      forecast_days: 7, timeformat: "unixtime", timezone: "auto" };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url;
  }

  const WMO_BY_QWEATHER = {
    100: 0, 101: 2, 102: 1, 103: 2, 104: 3, 150: 0, 151: 2, 152: 1, 153: 2,
    300: 80, 301: 82, 302: 95, 303: 95, 304: 96, 305: 61, 306: 63, 307: 65,
    308: 65, 309: 51, 310: 65, 311: 65, 312: 65, 313: 66, 314: 63, 315: 65,
    316: 65, 317: 65, 318: 65, 350: 80, 351: 82, 399: 61,
    400: 71, 401: 73, 402: 75, 403: 75, 404: 68, 405: 68, 406: 83, 407: 85,
    408: 73, 409: 75, 410: 75, 456: 83, 457: 85, 499: 71,
    500: 45, 501: 45, 502: 45, 503: 45, 504: 45, 507: 45, 508: 45, 509: 45,
    510: 45, 511: 45, 512: 45, 513: 45, 514: 45, 515: 45
  };

  async function fetchQWeather(location, options) {
    const origin = window.location?.origin;
    if (origin !== "https://appassets.androidplatform.net") throw new Error("请在晴雨表安卓版中设置和风天气");
    const load = (kind) => {
      const url = new URL("/api/qweather/" + kind, origin);
      url.searchParams.set("lat", location.latitude.toFixed(2));
      url.searchParams.set("lon", location.longitude.toFixed(2));
      return request(url, options);
    };
    const [now, hourly, daily] = await Promise.all([load("current"), load("hourly"), load("daily")]);
    const hours = hourly?.hours, days = daily?.days;
    const at = (iso) => Date.parse(iso) / 1000;
    if (!now?.condition || !Array.isArray(hours) || !hours.length || !Array.isArray(days) || !days.length ||
        hours.some(h => !Number.isFinite(at(h?.forecastTime)) || !Number.isFinite(number(h?.temperature?.value))) ||
        days.some(d => !Number.isFinite(number(d?.temperatureMax?.value)) || !Number.isFinite(number(d?.temperatureMin?.value)))) {
      throw new Error("和风天气预报不完整");
    }
    const percent = (value) => {
      const fraction = number(value);
      return fraction >= 0 && fraction <= 1 ? Math.round(fraction * 100) : null;
    };
    const probability = period => percent(period?.precipitation?.probability);
    const code = period => WMO_BY_QWEATHER[number(period?.condition?.code)] ?? -1;
    const isDay = (time, period) => {
      const day = days.find(d => at(d.forecastStartTime) <= time && time < at(d.forecastEndTime));
      const rise = at(day?.astro?.sunrise), set = at(day?.astro?.sunset);
      if (Number.isFinite(rise) && set > rise) return Number(time >= rise && time < set);
      const conditionCode = number(period?.condition?.code);
      if (conditionCode >= 100 && conditionCode <= 103) return 1;
      if (conditionCode >= 150 && conditionCode <= 153) return 0;
      return -1;
    };
    const timezone = validTimezone(location.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone);
    const observed = at(now.validTime);
    if (!Number.isFinite(observed)) throw new Error("和风天气实况时间无效");
    return {
      timezone,
      attributions: [...new Set([now, hourly, daily].flatMap(part => part.metadata?.attributions || []).filter(s => typeof s === 'string'))],
      current: {
        time: observed, temperature_2m: number(now.temperature?.value), apparent_temperature: number(now.feelsLike?.value),
        weather_code: code(now), forecastLabel: now.condition.text, is_day: isDay(observed, now),
        relative_humidity_2m: percent(now.humidity), pressure_msl: number(now.pressure?.value),
        wind_speed_10m: number(now.wind?.speed?.value) * 3.6, wind_direction_10m: number(now.wind?.direction?.degree),
        precipitation: number(now.precipitation?.amount?.value)
      },
      hourly: {
        time: hours.map(h => at(h.forecastTime)), temperature_2m: hours.map(h => number(h.temperature.value)),
        weather_code: hours.map(code), is_day: hours.map(h => isDay(at(h.forecastTime), h)),
        precipitation_probability: hours.map(probability)
      },
      daily: {
        time: days.map(d => at(d.forecastStartTime)), weather_code: days.map(d => code(d.daytime)),
        labels: days.map(d => d.daytime?.condition?.text),
        temperature_2m_max: days.map(d => number(d.temperatureMax.value)), temperature_2m_min: days.map(d => number(d.temperatureMin.value)),
        precipitation_probability_max: days.map(d => {
          const chances = [probability(d.daytime), probability(d.nighttime)].filter(Number.isFinite);
          return chances.length ? Math.max(...chances) : null;
        }),
        uv_index_max: days.map(d => number(d.uvIndexMax)), sunrise: days.map(d => at(d.astro?.sunrise)), sunset: days.map(d => at(d.astro?.sunset))
      }
    };
  }

  const alertColors = new Map(Object.entries({
    white: "白色", gray: "灰色", green: "绿色", blue: "蓝色", yellow: "黄色",
    amber: "琥珀色", orange: "橙色", red: "红色", purple: "紫色", black: "黑色"
  }));

  function parseWarnings(data) {
    if (data?.error || (data?.code != null && Number(data.code) !== 200)) {
      throw qweatherError(Number(data.error?.status || data.code), data);
    }
    const invalid = () => new Error("和风天气预警数据不完整，请稍后刷新");
    const empty = data?.metadata?.zeroResult;
    const alerts = data?.alerts ?? (empty === true ? [] : null);
    if (!Array.isArray(alerts) || (empty != null && empty !== (alerts.length === 0))) throw invalid();
    const replaced = new Set();
    for (const alert of alerts) {
      const kind = alert?.messageType?.code;
      if (!alert || (kind != null && !["alert", "update", "cancel"].includes(kind))) throw invalid();
      if (kind === "update" || kind === "cancel") {
        const ids = alert.messageType.supersedes ?? [];
        if (!Array.isArray(ids)) throw invalid();
        for (const id of ids) replaced.add(id);
      }
    }
    const clean = s => typeof s === "string" ? s.trim() : "";
    const items = [];
    for (const alert of alerts) {
      if (alert.messageType?.code === "cancel" || replaced.has(alert.id)) continue;
      const endTime = clean(alert.expireTime);
      if (endTime && !Number.isFinite(Date.parse(endTime))) throw invalid();
      if (endTime && Date.parse(endTime) <= Date.now()) continue;
      const type = clean(alert.eventType?.name);
      const headline = clean(alert.headline);
      const text = clean(alert.description);
      if (!headline && !type && !text) throw invalid();
      const color = clean(alert.color?.code).toLowerCase();
      const level = alertColors.get(color) || "";
      items.push({
        title: headline || (type || "气象") + level + "预警", level, color, text,
        instruction: clean(alert.instruction), sender: clean(alert.senderName),
        pubTime: clean(alert.issuedTime), startTime: clean(alert.effectiveTime), endTime
      });
    }
    const attributions = Array.isArray(data.metadata?.attributions) ? data.metadata.attributions.map(clean).filter(Boolean) : [];
    return { status: "ok", items, attributions };
  }

  async function fetchWarnings(location, options = {}) {
    if (window.location?.origin !== "https://appassets.androidplatform.net") return { status: "unavailable", items: [] };
    const url = new URL("/api/qweather/warning", window.location.origin);
    url.searchParams.set("lat", location.latitude.toFixed(2));
    url.searchParams.set("lon", location.longitude.toFixed(2));
    try {
      return parseWarnings(await request(url, options));
    } catch (error) {
      const reason = error instanceof SyntaxError ? "预警服务返回格式异常" : error.message || "预警请求失败";
      return { status: "unavailable", items: [], reason };
    }
  }

  function normalizeWttr(data, location) {
    const current = data.current_condition?.[0];
    const days = (data.weather || []).slice(0, 3);
    if (!current || !days.length) throw new Error("wttr.in 天气数据格式不完整");
    const timezone = validTimezone(location.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    const at = (date, clock) => timestamp(date, clock, timezone);
    const daylight = (date, time, astronomy) => {
      if (![astronomy?.sunrise, astronomy?.sunset].every(clock => /^\d{1,2}:\d{2}\s*[AP]M$/i.test(String(clock || "").trim()))) return -1;
      const sunrise = astronomy?.sunrise ? at(date, astronomy.sunrise) : NaN;
      const sunset = astronomy?.sunset ? at(date, astronomy.sunset) : NaN;
      return Number.isFinite(sunrise) && sunset > sunrise ? Number(time >= sunrise && time < sunset) : -1;
    };
    const code = (value) => WMO_BY_WTTR[number(value)] ?? -1;
    const rain = (hour) => {
      const chances = [number(hour.chanceofrain), number(hour.chanceofsnow)]
        .filter(value => Number.isFinite(value) && value >= 0 && value <= 100);
      return chances.length ? Math.max(...chances) : null;
    };
    const hours = days.flatMap((day) => (day.hourly || []).map((hour) => {
      const time = at(day.date, hour.time);
      return { time, temperature_2m: number(hour.tempC), precipitation_probability: rain(hour), weather_code: code(hour.weatherCode),
        is_day: daylight(day.date, time, day.astronomy?.[0]) };
    })).sort((a, b) => a.time - b.time);
    // observation_time is UTC. Choose its nearest UTC calendar day to handle midnight.
    const todayUTC = new Date().toISOString().slice(0, 10);
    const utcTime = /^\d{1,2}:\d{2}\s*[AP]M$/i.test(String(current.observation_time || "").trim())
      ? timestamp(todayUTC, current.observation_time, "UTC") : NaN;
    const candidates = [-86400, 0, 86400].map((offset) => utcTime + offset);
    const observation = current.localObsDateTime ? String(current.localObsDateTime).match(/^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2}\s*[AP]M)/i) : null;
    const currentTime = observation ? at(observation[1], observation[2]) : candidates.sort((a, b) => Math.abs(a * 1000 - Date.now()) - Math.abs(b * 1000 - Date.now()))[0];
    const today = days.find((day) => currentTime >= at(day.date, "0000") && currentTime < at(day.date, "2359") + 60) || days[0];
    const maximum = (day, field) => {
      const values = (day.hourly || []).map(field).filter(Number.isFinite);
      return values.length ? Math.max(...values) : null;
    };
    return { timezone, current: { time: currentTime, temperature_2m: number(current.temp_C), relative_humidity_2m: number(current.humidity),
      apparent_temperature: number(current.FeelsLikeC), is_day: daylight(today.date, currentTime, today.astronomy?.[0]),
      precipitation: number(current.precipMM), weather_code: code(current.weatherCode), pressure_msl: number(current.pressure),
      wind_speed_10m: number(current.windspeedKmph), wind_direction_10m: number(current.winddirDegree) },
      hourly: Object.fromEntries(["time", "temperature_2m", "precipitation_probability", "weather_code", "is_day"].map((key) => [key, hours.map((hour) => hour[key])])),
      daily: { time: days.map((day) => at(day.date, "0000")),
        weather_code: days.map((day) => code(((day.hourly || []).find((hour) => number(hour.time) === 1200) || day.hourly?.[0])?.weatherCode)),
        temperature_2m_max: days.map((day) => number(day.maxtempC)), temperature_2m_min: days.map((day) => number(day.mintempC)),
        precipitation_probability_max: days.map((day) => maximum(day, rain)),
        uv_index_max: days.map((day) => maximum(day, (hour) => number(hour.uvIndex))),
        sunrise: days.map((day) => day.astronomy?.[0]?.sunrise ? at(day.date, day.astronomy[0].sunrise) : NaN),
        sunset: days.map((day) => day.astronomy?.[0]?.sunset ? at(day.date, day.astronomy[0].sunset) : NaN) } };
  }

  // In these station groups the regional entry isn't the first entry in china-cities.js.
  const REGIONAL_STATIONS = new Map([
    "101051002", "101060306", "101080405", "101080811", "101080902", "101081013", "101081108", "101081213",
    "101090402", "101130609", "101131012", "101131505", "101131604", "101150207", "101150305", "101150402",
    "101150507", "101150702", "101150804", "101161010", "101161209", "101210507", "101251509", "101260413",
    "101260506", "101260803", "101260906", "101291305", "101291602"
  ].map((id) => [id.slice(0, 7), id]));

  function localPlaces(query) {
    const raw = query.replace(/[\s·]/g, "");
    if (!raw) return [];
    const needle = raw.replace(/[市县区]$/, "");
    const cities = window.QingshiChinaWeatherCities || {};
    const matches = [];
    for (const [id, city] of Object.entries(cities)) {
      const region = Number(id.slice(3, 5));
      const province = PROVINCES[region];
      // The station groups for municipalities, Hainan and Taiwan don't encode prefectures.
      const group = id.slice(0, 7);
      const regional = cities[REGIONAL_STATIONS.get(group)] || cities[group + "00"] || cities[group + "01"];
      const main = region > 4 && region < 31 ? regional?.n : null;
      const prefecture = main !== city.n && main !== province ? main : null;
      let name = raw;
      for (const prefix of [province, prefecture]) {
        if (prefix && name.startsWith(prefix) && name.length > prefix.length) {
          name = name.slice(prefix.length).replace(/^[省市](?=.)/, "");
        }
      }
      const rank = city.n === raw ? 0 : city.n === needle ? 1
        : city.n === name || city.n === name.replace(/[市县区]$/, "") ? 2
        : city.n.includes(raw) || (needle.length >= 2 && city.n.includes(needle)) ? 3 : -1;
      if (rank >= 0) matches.push({ id, city, rank, admin1: [province, prefecture].filter(Boolean).join(" · ") });
    }
    return matches.sort((a, b) => a.rank - b.rank || a.city.n.length - b.city.n.length)
      .slice(0, 8).map(({ id, city, admin1 }) => ({ name: city.n, country: "中国", admin1,
        latitude: number(city.y), longitude: number(city.x), timezone: "Asia/Shanghai", chinaCityId: id }));
  }

  function nearestChinaCity(location) {
    if (!Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)
        || Math.abs(location.latitude) > 90 || Math.abs(location.longitude) > 180) throw new Error("地点坐标无效");
    let nearest = null;
    let named = null;
    const name = String(location.name || "").trim();
    const shortName = name.replace(/[市县区]$/, "");
    for (const [id, city] of Object.entries(window.QingshiChinaWeatherCities || {})) {
      const lat = number(city.y);
      const lon = number(city.x);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const a = Math.sin((lat - location.latitude) * Math.PI / 360) ** 2 + Math.cos(location.latitude * Math.PI / 180) * Math.cos(lat * Math.PI / 180) * Math.sin((lon - location.longitude) * Math.PI / 360) ** 2;
      const distance = 6371 * 2 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, a))));
      if (distance > 100) continue;
      const station = { id, name: city.n, distance };
      if (location.chinaCityId === id) return station;
      // Older favorites have coordinates and a city name, but no station ID.
      if (distance <= 20 && (city.n === name || city.n === shortName)
          && (!named || distance < named.distance || (distance === named.distance && city.n === name))) named = station;
      if (!nearest || distance < nearest.distance) nearest = station;
    }
    if (!nearest) throw new Error("中国天气网当前仅支持中国境内地点");
    return named || nearest;
  }

  // Only parse the public forecast page as text. Never run scripts from the site.
  function pageData(page, name) {
    const pattern = new RegExp("\\bvar\\s+" + name + "\\s*=\\s*(\\{[\\s\\S]*?\\})\\s*;?\\s*</script>", "i");
    const match = page.match(pattern);
    if (!match) return null;
    try { return JSON.parse(match[1]); } catch { return null; }
  }

  function chinaCode(icon) {
    const match = String(icon || "").match(/^[dn](\d{2})$/);
    return match ? (WMO_BY_CHINA_ICON[Number(match[1])] ?? -1) : -1;
  }

  const CN_OFFSET = 8 * 3600;
  const DAY = 86400;
  function chinaTime(value) {
    const parts = String(value).match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})?$/);
    if (!parts || +parts[4] > 23 || +parts[5] > 59) return NaN;
    const time = Date.UTC(+parts[1], +parts[2] - 1, +parts[3], +parts[4], +(parts[5] || 0));
    if (new Date(time).getUTCDate() !== +parts[3]) return NaN;
    return time / 1000 - CN_OFFSET;
  }

  function chinaDays(page, firstDay) {
    const list = page.match(/<ul\b[^>]*class=["']t\s+clearfix["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1] || "";
    const days = [];
    for (const [, item] of list.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const day = number(item.match(/<h1>\s*(\d{1,2})日/)?.[1]);
      const time = firstDay + days.length * DAY;
      if (new Date((time + CN_OFFSET) * 1000).getUTCDate() !== day) throw new Error("中国天气网预报日期不匹配");
      const temperatures = item.match(/<p\b[^>]*class=["']tem["'][^>]*>([\s\S]*?)<\/p>/i)?.[1] || "";
      // After the evening update only the overnight low may be published for today.
      const high = number(temperatures.match(/<span>\s*(-?\d+)/)?.[1]);
      const low = number(temperatures.match(/<i>\s*(-?\d+)/)?.[1]);
      const icons = Array.from(item.matchAll(/<big\b[^>]*\s([dn]\d\d)["']/gi), (match) => match[1]);
      const label = item.match(/<p\b[^>]*class=["']wea["'][^>]*>\s*([^<]+)<\/p>/i)?.[1].trim();
      if (!Number.isFinite(low) && !Number.isFinite(high)) throw new Error("中国天气网预报温度缺失");
      days.push({ time, high, low, label, code: chinaCode(icons[0]), dayIcon: icons.find(icon => icon[0] === "d"), nightIcon: icons.find(icon => icon[0] === "n") });
    }
    if (!days.length) throw new Error("中国天气网未提供逐日预报");
    return days;
  }

  function chinaHours(page, firstDay) {
    const series = pageData(page, "hour3data");
    const entries = series?.["7d"] || series?.["1d"];
    if (!Array.isArray(entries)) return [];
    // The site supplies only day-of-month and hour. Build the calendar across month/year boundaries.
    const dates = new Map();
    for (let i = -1; i <= 8; i++) {
      const midnight = firstDay + i * DAY;
      dates.set(new Date((midnight + CN_OFFSET) * 1000).getUTCDate(), midnight);
    }
    const hours = new Map();
    for (const entry of entries.flat()) {
      const [clock, icon, label, temp] = String(entry).split(",");
      const match = clock.match(/^(\d{1,2})日(\d{1,2})时$/);
      const value = number(temp?.match(/^-?\d+(?:\.\d+)?/)?.[0]);
      if (!match || +match[2] > 23 || !dates.has(+match[1]) || !Number.isFinite(value)) continue;
      const time = dates.get(+match[1]) + +match[2] * 3600;
      hours.set(time, { time, icon, label, value });
    }
    return [...hours.values()].sort((a, b) => a.time - b.time);
  }

  async function fetchChinaWeather(location, options) {
    const city = nearestChinaCity(location);
    const url = "https://www.weather.com.cn/weather/" + city.id + ".shtml";
    const page = await request(url, { ...options, text: true });
    const issued = chinaTime(page.match(/id=["']fc_24h_internal_update_time["'][^>]*value=["'](\d{10})["']/)?.[1]);
    const now = Date.now() / 1000;
    const today = Math.floor((now + CN_OFFSET) / DAY) * DAY - CN_OFFSET;
    const firstDay = Math.floor((issued + CN_OFFSET) / DAY) * DAY - CN_OFFSET;
    if (!Number.isFinite(issued) || firstDay < today - DAY || firstDay > today) throw new Error("中国天气网预报日期无效");
    const days = chinaDays(page, firstDay).filter(day => day.time >= today);
    if (!days.length) throw new Error("中国天气网预报已过期");
    const hours = chinaHours(page, firstDay);
    const near = hours.reduce((best, hour) => Math.abs(hour.time - now) < Math.abs((best?.time ?? Infinity) - now) ? hour : best, null);
    const slot = near && Math.abs(near.time - now) <= 3 * 3600 ? near : null;
    const observation = pageData(page, "observe24h_data")?.od;
    const observedAt = chinaTime(observation?.od0);
    const record = observation?.od2?.[0];
    const temp = number(record?.od22);
    const hasObservation = Math.abs(temp) <= 90 && observedAt <= now + 600 && now - observedAt <= 2 * 3600
      && number(record.od21) === new Date((observedAt + CN_OFFSET) * 1000).getUTCHours();
    if (!hasObservation && !slot) throw new Error("中国天气网缺少近期观测和分时预报");
    const measured = (key, max) => {
      const value = hasObservation ? number(record[key]) : NaN;
      return value >= 0 && value <= max ? value : NaN;
    };
    const icon = slot?.icon || days[0].dayIcon || days[0].nightIcon;
    return {
      timezone: "Asia/Shanghai", stationName: hasObservation ? observation.od1 || city.name : "",
      current: {
        time: hasObservation ? observedAt : slot.time, temperature_2m: hasObservation ? temp : slot.value,
        forecastOnly: !hasObservation, forecastLabel: slot?.label || days[0].label,
        forecastTime: slot?.time, weather_code: chinaCode(icon), is_day: Number(icon?.startsWith("d")),
        relative_humidity_2m: measured("od27", 100), precipitation: measured("od26", 1000),
        wind_direction_10m: measured("od23", 360), windLevel: measured("od25", 17)
      },
      hourly: {
        time: hours.map(h => h.time), temperature_2m: hours.map(h => h.value),
        weather_code: hours.map(h => chinaCode(h.icon)), is_day: hours.map(h => Number(h.icon.startsWith("d"))),
        labels: hours.map(h => h.label), precipitation_probability: hours.map(() => null)
      },
      daily: {
        time: days.map(day => day.time), weather_code: days.map(day => day.code), labels: days.map(day => day.label),
        temperature_2m_max: days.map(day => day.high), temperature_2m_min: days.map(day => day.low),
        precipitation_probability_max: days.map(() => null), uv_index_max: days.map(() => null),
        sunrise: days.map(() => null), sunset: days.map(() => null)
      }
    };
  }

  function validate(data, { cached = false } = {}) {
    if (!data?.current || !Number.isFinite(data.current.temperature_2m) || !Number.isFinite(data.current.time) || !data.hourly || !data.daily) throw new Error("天气数据格式不完整");
    const required = ["time", "weather_code", "temperature_2m_max", "temperature_2m_min", "precipitation_probability_max", "uv_index_max", "sunrise", "sunset"];
    const count = data.daily.time?.length;
    if (!count || required.some((key) => !Array.isArray(data.daily[key]) || data.daily[key].length !== count) || !data.daily.time.every(Number.isFinite)) throw new Error("逐日预报不完整");
    if (["time", "temperature_2m", "weather_code", "precipitation_probability"].some((key) => !Array.isArray(data.hourly[key]) || data.hourly[key].length !== data.hourly.time.length)) throw new Error("小时预报不完整");
    const age = Date.now() / 1000 - data.current.time;
    if (!cached && (data.current.forecastOnly ? Math.abs(age) > 3 * 3600 : age > 2 * 3600 || age < -600)) throw new Error("天气数据已过期");
    data.timezone = validTimezone(data.timezone);
    return data;
  }

  async function fetchFrom(source, location, options = {}) {
    let data;
    if (source === "open-meteo") data = await request(openMeteoUrl(location), options);
    else if (source === "qweather") data = await fetchQWeather(location, options);
    else if (source === "wttr") {
      const url = new URL("https://wttr.in/" + location.latitude + "," + location.longitude);
      url.searchParams.set("format", "j1");
      url.searchParams.set("lang", "zh");
      data = normalizeWttr(await request(url, options), location);
    } else if (source === "china-weather") data = await fetchChinaWeather(location, options);
    else throw new Error("未知天气数据源");
    return validate(data);
  }
  window.QingshiWeatherProviders = { SOURCES, fetch: fetchFrom, fetchWarnings, request, localPlaces, validate, nearestChinaCity };
})();
