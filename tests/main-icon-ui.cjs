const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const tick = () => new Promise(resolve => setImmediate(resolve));
const observedAt = Math.floor(Date.now() / 1000);
const location = { name: '北京', latitude: 39.9042, longitude: 116.4074, timezone: 'Asia/Shanghai' };
const weather = (current = {}) => ({
  timezone: 'Asia/Shanghai', hourly: { time: [] },
  current: { time: observedAt, temperature_2m: -5.4, weather_code: 68, is_day: 0, ...current },
  daily: { time: [observedAt], weather_code: [68], temperature_2m_max: [0], temperature_2m_min: [-8],
    precipitation_probability_max: [null], uv_index_max: [null], sunrise: [null], sunset: [null] }
});

function createApp({ bridge = true, cache = [], initialLocation } = {}) {
  const element = () => ({
    style: {}, classList: { add() {}, remove() {}, toggle() {} },
    blur() {}, setAttribute() {}, replaceChildren() {}, querySelectorAll() { return []; },
    addEventListener(event, handler) { this[event] = handler; }
  });
  const html = readFileSync(require.resolve('../index.html'), 'utf8');
  const nodes = new Map(Array.from(html.matchAll(/id="([^"]+)"/g), match => [match[1], element()]));
  nodes.get('mainWeatherStatus').hidden = true;
  const storage = new Map([['qing-shi:source', JSON.stringify('open-meteo')],
    ['qing-shi:cache-v1', JSON.stringify(cache)]]);
  if (initialLocation) storage.set('qing-shi:last-location', JSON.stringify(initialLocation));
  const requests = [];
  const updates = [];
  let status = 'updated';
  const providers = {
    SOURCES: Object.fromEntries(['open-meteo', 'wttr', 'china-weather'].map(name => [name, { label: name }])),
    validate: data => data,
    localPlaces: name => [{ name, latitude: name === '上海' ? 31.23 : 30.27, longitude: name === '上海' ? 121.47 : 120.15 }],
    fetch: (source, place, { signal }) => new Promise((resolve, reject) => requests.push({ source, place, signal, resolve, reject }))
  };
  const window = { ...element(), QingshiWeatherProviders: providers };
  if (bridge) window.MainWeatherIcon = { update(payload) {
    updates.push(JSON.parse(payload));
    if (status === 'throw') throw new Error('native unavailable');
    return status;
  } };
  runInNewContext(readFileSync(require.resolve('../app.js'), 'utf8'), {
    window, document: { ...element(), getElementById: id => nodes.get(id) },
    AbortController, clearTimeout, setTimeout() {}, setInterval() {},
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  });
  return {
    nodes, requests, updates, setStatus(value) { status = value; },
    async succeed(current = {}) { requests.at(-1).resolve(weather(current)); await tick(); },
    async choose(name) {
      nodes.get('searchInput').value = name;
      await nodes.get('searchForm').submit({ preventDefault() {} });
    },
    async fail() {
      for (let attempt = 0; attempt < 3; attempt++) { requests.at(-1).reject(new Error('offline')); await tick(); }
      assert.equal(nodes.get('refreshButton').disabled, false);
    }
  };
}

test('浏览器正常展示天气，原生主图标接入不要求添加快捷方式', async () => {
  const app = createApp({ bridge: false });
  await app.succeed();
  assert.equal(app.nodes.get('currentTemp').textContent, -5);
  assert.equal(app.nodes.get('mainWeatherStatus').hidden, true);
  assert.equal(app.nodes.has('desktopWeatherButton'), false);
});

test('主图标保存实际城市、原始摄氏温度与单位，缺失天气码归为未知', async () => {
  const app = createApp();
  await app.succeed();
  assert.deepEqual(app.updates.at(-1), {
    latitude: location.latitude, longitude: location.longitude, timezone: location.timezone,
    country: '中国', admin1: '', chinaCityId: '',
    source: 'open-meteo', activeSource: 'open-meteo', temperatureC: -5.4, unit: 'C',
    condition: '雨夹雪', city: '北京', cached: false, forecastOnly: false,
    observedAt, weatherCode: 68, isDay: 0
  });
  app.nodes.get('unitToggle').click();
  assert.equal(app.updates.at(-1).temperatureC, -5.4);
  assert.equal(app.updates.at(-1).unit, 'F');
  app.nodes.get('refreshButton').click();
  await app.succeed({ weather_code: null, is_day: null });
  assert.equal(app.updates.at(-1).weatherCode, -1);
  assert.equal(app.updates.at(-1).isDay, -1);
  assert.match(app.nodes.get('mainWeatherStatus').textContent, /后台约每 30 分钟/);
});

test('主图标保留区县站号和地域信息，后台不能按简称换站', async () => {
  const selected = { name: '西湖区', latitude: 30.259, longitude: 120.13, timezone: 'Asia/Shanghai',
    country: '中国', admin1: '浙江', chinaCityId: '101210113' };
  const app = createApp({ initialLocation: selected });
  await app.succeed();
  for (const field of ['latitude', 'longitude', 'country', 'admin1', 'chinaCityId']) {
    assert.equal(app.updates.at(-1)[field], selected[field]);
  }
  assert.equal(app.updates.at(-1).city, selected.name);
});

test('页面和主图标对缺失昼夜都保持未知，多云和阴天不再画成晴天', async () => {
  const app = createApp();
  for (const [code, isDay, scene] of [[0, null, 'unknown'], [1, undefined, 'unknown'],
    [1, 1, 'partly'], [2, 0, 'partly'], [3, 1, 'overcast']]) {
    await app.succeed({ weather_code: code, is_day: isDay });
    assert.equal(app.updates.at(-1).isDay, isDay === 0 || isDay === 1 ? isDay : -1);
    assert.match(app.nodes.get('currentIcon').innerHTML, new RegExp('class="sky ' + scene + '"'));
    app.nodes.get('refreshButton').click();
  }
});

test('页面明确说明预报或过期数据不冒充主图标实时温度', async () => {
  const app = createApp();
  await app.succeed({ forecastOnly: true });
  assert.match(app.nodes.get('mainWeatherStatus').textContent, /不是近期实况/);
  assert.equal(app.updates.at(-1).forecastOnly, true);
  app.nodes.get('refreshButton').click();
  await app.succeed({ time: observedAt - 7201 });
  assert.match(app.nodes.get('mainWeatherStatus').textContent, /不是近期实况/);
});

test('缓存同步保留原观测时间，联网成功后恢复当前观测', async () => {
  const oldTime = observedAt - 3600;
  const app = createApp({ cache: [{ location, source: 'open-meteo', savedAt: Date.now() - 60000,
    data: weather({ time: oldTime, forecastOnly: true, forecastLabel: '阴' }) }] });
  assert.equal(app.updates[0].cached, true);
  assert.equal(app.updates[0].forecastOnly, true);
  assert.equal(app.updates[0].observedAt, oldTime);
  await app.succeed();
  assert.equal(app.updates.at(-1).cached, false);
  assert.equal(app.updates.at(-1).forecastOnly, false);
  assert.equal(app.updates.at(-1).observedAt, observedAt);
});

test('新城市失败保留真实显示城市，迟到请求不能覆盖较新城市', async () => {
  const app = createApp();
  await app.succeed();
  await app.choose('上海');
  await app.fail();
  assert.equal(app.updates.at(-1).city, '北京');
  assert.equal(app.updates.at(-1).latitude, location.latitude);
  assert.equal(app.updates.at(-1).cached, true);
  await app.choose('上海');
  const late = app.requests.at(-1);
  await app.choose('杭州');
  await app.succeed({ temperature_2m: 8 });
  const latest = app.updates.at(-1);
  assert.equal(latest.city, '杭州');
  late.resolve(weather({ temperature_2m: 30 }));
  await tick();
  assert.deepEqual(app.updates.at(-1), latest);
});

test('主图标或后台任务失败有明确提示，不中断天气页及后续刷新', async () => {
  const app = createApp();
  app.setStatus('throw');
  await app.succeed();
  assert.equal(app.nodes.get('currentTemp').textContent, -5);
  assert.match(app.nodes.get('mainWeatherStatus').textContent, /暂未更新/);
  for (const [status, expected] of [['failed', /暂未更新/], ['foreground-only', /后台任务登记失败/], ['updated', /后台约每 30 分钟/]]) {
    app.setStatus(status);
    app.nodes.get('refreshButton').click();
    await app.succeed({ temperature_2m: 12 });
    assert.equal(app.nodes.get('currentTemp').textContent, 12);
    assert.match(app.nodes.get('mainWeatherStatus').textContent, expected);
    assert.equal(app.nodes.get('refreshButton').disabled, false);
  }
});
