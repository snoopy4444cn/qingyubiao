const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

test('风力卡片展示等级、风速和吹向，刷新后清除失效信息', async () => {
  const element = () => ({
    style: {}, classList: { add() {}, remove() {}, toggle() {} },
    attrs: {}, setAttribute(key, value) { this.attrs[key] = value; },
    replaceChildren() {}, querySelectorAll() { return []; },
    addEventListener(event, fn) { this[event] = fn; }
  });
  const html = readFileSync(require.resolve('../index.html'), 'utf8');
  const nodes = new Map(Array.from(html.matchAll(/id="([^"]+)"/g), m => [m[1], element()]));
  const document = { ...element(), getElementById: id => nodes.get(id) };
  const now = Date.now() / 1000;
  let wind = {};
  const providers = {
    SOURCES: { 'open-meteo': { label: 'Open-Meteo' } },
    fetch: async () => ({
      timezone: 'Asia/Shanghai', hourly: { time: [] },
      current: { time: now, temperature_2m: 20, weather_code: 0, ...wind },
      daily: { time: [now], temperature_2m_max: [25], temperature_2m_min: [15],
        weather_code: [0], precipitation_probability_max: [], uv_index_max: [], sunrise: [], sunset: [] }
    })
  };
  const window = { ...element(), QingshiWeatherProviders: providers };
  runInNewContext(readFileSync(require.resolve('../app.js'), 'utf8'),
    { document, window, AbortController, clearTimeout, setInterval() {} });
  await new Promise(resolve => setImmediate(resolve));
  async function check(data, expected) {
    wind = data;
    await nodes.get('refreshButton').click();
    const values = ['windValue', 'windName', 'windSpeed', 'windHint'].map(id => nodes.get(id).textContent);
    assert.deepEqual(values, expected);
  }
  const attrs = id => nodes.get(id).attrs;
  await check({ wind_speed_10m: 14, wind_direction_10m: 45 }, ['3 级', '微风', '14 km/h', '东北风']);
  assert.equal(attrs('windDirection')['aria-label'], '东北风，吹向西南');
  assert.equal(attrs('windArrow').display, 'inline');
  assert.equal(attrs('windPointer').transform, 'rotate(225 10 10)');
  assert.equal(attrs('windSock').transform, 'translate(56 0) scale(-1 1)');
  assert.equal(attrs('windStreaks').display, 'none');
  await check({ windLevel: 2, wind_direction_10m: 360 }, ['2 级', '轻风', '', '北风']);
  assert.equal(attrs('windPointer').transform, 'rotate(180 10 10)');
  assert.equal(attrs('windSock').transform, '');
  await check({ wind_speed_10m: 0, wind_direction_10m: 90 }, ['0 级', '无风', '0 km/h', '无明显风向']);
  assert.equal(attrs('windArrow').display, 'none');
  assert.equal(attrs('windFabric').transform, 'rotate(85 20 12)');
  await check({ wind_speed_10m: 39 }, ['6 级', '强风', '39 km/h', '风向未知']);
  assert.equal(attrs('windArrow').display, 'none');
  assert.equal(attrs('windFabric').transform, 'rotate(0 20 12)');
  assert.equal(attrs('windStreaks').display, 'inline');
  await check({ wind_speed_10m: 221, wind_direction_10m: 270 }, ['17 级以上', '极强风', '221 km/h', '西风']);
  assert.equal(attrs('windPointer').transform, 'rotate(90 10 10)');
  await check({ windLevel: null, wind_speed_10m: null, wind_direction_10m: null }, ['--', '', '', '暂无数据']);
  assert.equal(attrs('windSock').display, 'none');
  assert.equal(attrs('windArrow').display, 'none');
});
