const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

async function createApp(source = 'open-meteo') {
  const element = () => ({
    style: {}, classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, replaceChildren() {}, querySelectorAll() { return []; },
    addEventListener(event, handler) { this[event] = handler; }
  });
  const html = readFileSync(require.resolve('../index.html'), 'utf8');
  const nodes = new Map(Array.from(html.matchAll(/id="([^"]+)"/g), match => [match[1], element()]));
  const storage = new Map([['qing-shi:source', JSON.stringify(source)]]);
  const now = Date.now() / 1000;
  let current = {};
  let rain = null;
  let offline = false;
  const providers = {
    SOURCES: Object.fromEntries(['open-meteo', 'china-weather', 'wttr', 'qweather'].map(name => [name, { label: name }])),
    validate: data => data,
    fetchWarnings: async () => ({ status: 'ok', items: [] }),
    fetch: async () => {
      if (offline) throw new Error('offline');
      return {
        timezone: 'Asia/Shanghai', hourly: { time: [] },
        current: { time: now, temperature_2m: 20, weather_code: 3, is_day: 1, ...current },
        daily: { time: [now], temperature_2m_max: [25], temperature_2m_min: [15],
          weather_code: [3], precipitation_probability_max: [rain], uv_index_max: [null], sunrise: [null], sunset: [null] }
      };
    }
  };
  const document = { ...element(), getElementById: id => nodes.get(id) };
  const window = { ...element(), QingshiWeatherProviders: providers, QWeatherSettings: { configured: () => true } };
  runInNewContext(readFileSync(require.resolve('../app.js'), 'utf8'), {
    document, window, AbortController, clearTimeout, setTimeout() {}, setInterval() {},
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  });
  await new Promise(resolve => setImmediate(resolve));
  return {
    text: id => nodes.get(id).textContent,
    toggleUnit: () => nodes.get('unitToggle').click(),
    setOffline: value => { offline = value; },
    async refresh(next = {}, probability = null) {
      current = next;
      rain = probability;
      await nodes.get('refreshButton').click();
      assert.equal(nodes.get('refreshButton').disabled, false);
    }
  };
}

test('普通天气显示日常建议，温度变化和单位切换后同步更新', async () => {
  const app = await createApp();
  assert.match(app.text('suggestion'), /气温适宜.*增减衣物/);
  assert.doesNotMatch(app.text('suggestion'), /结合当地实际天气/);
  await app.refresh({ temperature_2m: 12 });
  assert.match(app.text('suggestion'), /偏凉.*外套/);
  app.toggleUnit();
  assert.match(app.text('suggestionDetail'), /54°F/);
  assert.match(app.text('suggestion'), /偏凉.*外套/);
  await app.refresh({ temperature_2m: 29 });
  assert.match(app.text('suggestion'), /轻薄衣物.*补水/);
  await app.refresh({ temperature_2m: 35 });
  assert.match(app.text('suggestion'), /防暑.*补水/);
  await app.refresh({ temperature_2m: 0 });
  assert.match(app.text('suggestion'), /厚外套.*保暖/);
});

test('体感温度优先于气温，缺失体感和降水概率时仍有具体建议', async () => {
  for (const source of ['open-meteo', 'china-weather', 'wttr', 'qweather']) {
    const app = await createApp(source);
    await app.refresh({ apparent_temperature: 4, forecastLabel: '阴' });
    assert.match(app.text('suggestion'), /保暖/, source);
    assert.match(app.text('suggestionDetail'), /体感 4°C/, source);
    await app.refresh({ apparent_temperature: null, forecastLabel: '阴' });
    assert.match(app.text('suggestion'), /增减衣物/, source);
    assert.match(app.text('suggestionDetail'), /气温 20°C.*阴/, source);
  }
});

test('晴天提醒遮阳，夜间不显示遮阳建议，未知天气不误报雷雨', async () => {
  const app = await createApp();
  await app.refresh({ weather_code: 0 });
  assert.match(app.text('suggestion'), /晴朗.*遮阳/);
  await app.refresh({ weather_code: 0, is_day: 0 });
  assert.match(app.text('suggestion'), /增减衣物/);
  assert.doesNotMatch(app.text('suggestion'), /遮阳/);
  await app.refresh({ weather_code: 999 });
  assert.doesNotMatch(app.text('suggestion'), /雷雨/);
});

test('降水、降温和大风同时提醒，刷新后移除过时建议', async () => {
  const app = await createApp();
  await app.refresh({ weather_code: 61, temperature_2m: 4, windLevel: 5 });
  for (const action of [/带伞/, /保暖/, /防风/]) assert.match(app.text('suggestion'), action);
  await app.refresh({}, 70);
  assert.match(app.text('suggestion'), /带伞/);
  await app.refresh({ precipitation: 0.5 });
  assert.match(app.text('suggestion'), /带伞/);
  await app.refresh({ wind_speed_10m: 35 });
  assert.match(app.text('suggestion'), /防风/);
  await app.refresh({}, 0);
  assert.match(app.text('suggestion'), /增减衣物/);
  assert.doesNotMatch(app.text('suggestion'), /带伞|保暖|防风/);
  assert.match(app.text('suggestionDetail'), /降水概率 0%/);
});

test('雷雨、冻雨、降雪和雾分别给出对应的出行动作', async () => {
  const app = await createApp();
  for (const [code, action] of [[95, /室内避雷/], [66, /结冰.*慢行/], [73, /防滑鞋/], [45, /能见度.*慢行/]]) {
    await app.refresh({ weather_code: code });
    assert.match(app.text('suggestion'), action);
  }
});

test('雨夹雪的天气名称和建议均不再误报为冻雨', async () => {
  const app = await createApp();
  for (const code of [68, 69, 83, 84]) {
    await app.refresh({ weather_code: code });
    assert.match(app.text('currentCondition'), /雨夹雪/);
    assert.match(app.text('suggestion'), /雨夹雪.*雨雪用具.*路滑/);
    assert.doesNotMatch(app.text('suggestion'), /冻雨/);
  }
  await app.refresh({ weather_code: 66 });
  assert.match(app.text('currentCondition'), /冻雨/);
  assert.match(app.text('suggestion'), /冻雨.*结冰/);
});

test('断网时优先提示历史天气，联网刷新后恢复当前建议', async () => {
  const app = await createApp();
  app.setOffline(true);
  await app.refresh();
  assert.match(app.text('suggestion'), /历史天气.*联网/);
  assert.doesNotMatch(app.text('suggestion'), /气温适宜/);
  app.setOffline(false);
  await app.refresh({ temperature_2m: 12 });
  assert.match(app.text('suggestion'), /偏凉.*外套/);
  assert.doesNotMatch(app.text('suggestion'), /历史天气/);
});
