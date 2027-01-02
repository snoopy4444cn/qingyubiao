(() => {
  "use strict";
  const bridge = window.BackgroundWeather;
  if (!bridge) return;
  const controller = new AbortController();
  let finished = false;

  function fail() {
    if (finished) return;
    finished = true;
    controller.abort();
    bridge.failed();
  }

  async function refresh() {
    try {
      const { source, location } = JSON.parse(bridge.configuration());
      const providers = window.QingshiWeatherProviders;
      if (!providers?.SOURCES[source] || !location || !Number.isFinite(location.latitude)
          || !Number.isFinite(location.longitude)) throw new Error("后台天气配置无效");
      const domestic = location.latitude >= 18 && location.latitude <= 54
        && location.longitude >= 73 && location.longitude <= 135;
      const candidates = [...new Set([source, "open-meteo", "wttr", ...(domestic ? ["china-weather"] : [])])];
      for (const candidate of candidates) {
        if (finished || controller.signal.aborted) return;
        try {
          const data = await providers.fetch(candidate, location, { signal: controller.signal });
          if (finished || controller.signal.aborted) return;
          const current = data.current;
          if (!current || !Number.isFinite(current.temperature_2m) || !Number.isFinite(current.time)) {
            throw new Error("后台天气数据无效");
          }
          const age = Date.now() / 1000 - current.time;
          if (!current.forecastOnly && (age > 2 * 3600 || age < -600)) {
            throw new Error("后台天气实况已过期");
          }
          const payload = {
            temperatureC: current.temperature_2m,
            weatherCode: Number.isInteger(current.weather_code) ? current.weather_code : -1,
            isDay: current.is_day === 0 || current.is_day === 1 ? current.is_day : -1,
            observedAt: current.time, activeSource: candidate,
            condition: typeof current.forecastLabel === "string" ? current.forecastLabel.slice(0, 100) : "",
            cached: false, forecastOnly: Boolean(current.forecastOnly)
          };
          bridge.complete(JSON.stringify(payload));
          finished = true;
          controller.abort();
          return;
        } catch {
          if (finished || controller.signal.aborted) return;
        }
      }
      fail();
    } catch {
      fail();
    }
  }

  window.addEventListener("pagehide", () => { finished = true; controller.abort(); }, { once: true });
  refresh();
})();
