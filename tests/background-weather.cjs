const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const { runInNewContext } = require('node:vm');

const root = resolve(__dirname, '..');
const source = readFileSync(join(root, 'background-weather.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const observedAt = Math.floor(Date.now() / 1000);
const location = { name: '西湖', country: '中国', admin1: '浙江 · 杭州', chinaCityId: '101210113',
  latitude: 30.27, longitude: 120.15, timezone: 'Asia/Shanghai' };
const weather = current => ({ current: { time: observedAt, temperature_2m: -5.4,
  weather_code: 68, is_day: 0, ...current } });

function background({ selected = 'china-weather', place = location, configuration } = {}) {
  const requests = [];
  const updates = [];
  const events = new Map();
  let failures = 0;
  const window = {
    addEventListener: (name, handler) => events.set(name, handler),
    BackgroundWeather: {
      configuration: () => configuration ?? JSON.stringify({ source: selected, location: place }),
      complete: value => updates.push(JSON.parse(value)),
      failed: () => failures++
    },
    QingshiWeatherProviders: {
      SOURCES: Object.fromEntries(['china-weather', 'open-meteo', 'wttr', 'qweather'].map(name => [name, {}])),
      fetch: (provider, place, { signal }) => new Promise((resolve, reject) => requests.push({
        provider, place, signal, resolve, reject
      }))
    }
  };
  runInNewContext(source, { window, AbortController });
  return { requests, updates, failures: () => failures, pagehide: () => events.get('pagehide')(),
    async succeed(current) { requests.at(-1).resolve(weather(current)); await tick(); },
    async reject() { requests.at(-1).reject(new Error('offline')); await tick(); } };
}

test('后台优先用户所选来源，并保留区县站号、原始摄氏温度和观测时间', async () => {
  const app = background();
  assert.equal(app.requests[0].provider, 'china-weather');
  assert.deepEqual(JSON.parse(JSON.stringify(app.requests[0].place)), location);
  await app.succeed({ forecastLabel: '雨夹雪' });
  assert.deepEqual(app.updates, [{ temperatureC: -5.4, weatherCode: 68, isDay: 0,
    observedAt, activeSource: 'china-weather', condition: '雨夹雪', cached: false, forecastOnly: false }]);
  assert.equal(app.requests[0].signal.aborted, true);
  assert.equal(app.failures(), 0);
});

test('后台国内和境外候选顺序与前台一致，去重且不重试已失败来源', async () => {
  for (const [selected, place, expected] of [
    ['china-weather', location, ['china-weather', 'open-meteo', 'wttr']],
    ['open-meteo', location, ['open-meteo', 'wttr', 'china-weather']],
    ['wttr', location, ['wttr', 'open-meteo', 'china-weather']],
    ['qweather', location, ['qweather', 'open-meteo', 'wttr', 'china-weather']],
    ['qweather', { ...location, latitude: 51.5, longitude: -0.12 }, ['qweather', 'open-meteo', 'wttr']]
  ]) {
    const app = background({ selected, place });
    for (const provider of expected) {
      assert.equal(app.requests.at(-1).provider, provider);
      await app.reject();
    }
    assert.deepEqual(app.requests.map(request => request.provider), expected);
    assert.equal(app.failures(), 1);
    assert.deepEqual(app.updates, []);
    assert.equal(app.requests[0].signal.aborted, true);
  }
});

test('备用来源记录实际来源，不把分时预报或未知天气昼夜伪装为确定实况', async () => {
  const app = background();
  await app.reject();
  await app.succeed({ weather_code: null, is_day: null, forecastOnly: true, time: observedAt - 600 });
  assert.equal(app.updates[0].activeSource, 'open-meteo');
  assert.equal(app.updates[0].weatherCode, -1);
  assert.equal(app.updates[0].isDay, -1);
  assert.equal(app.updates[0].forecastOnly, true);
  assert.equal(app.updates[0].observedAt, observedAt - 600);
});

test('首源过期、未来异常或无效实况必须继续备用来源，不提前完成任务', async () => {
  for (const current of [
    { time: observedAt - 3 * 3600 }, { time: observedAt + 1200 },
    { time: null }, { temperature_2m: null }
  ]) {
    const app = background();
    await app.succeed(current);
    assert.deepEqual(app.updates, []);
    assert.equal(app.requests.at(-1).provider, 'open-meteo');
    await app.succeed();
    assert.equal(app.updates[0].activeSource, 'open-meteo');
    assert.equal(app.failures(), 0);
  }
});

test('页面销毁会取消请求，迟到响应不能写入状态或启动备用来源', async () => {
  for (const success of [true, false]) {
    const app = background();
    app.pagehide();
    assert.equal(app.requests[0].signal.aborted, true);
    if (success) await app.succeed();
    else await app.reject();
    assert.equal(app.requests.length, 1);
    assert.deepEqual(app.updates, []);
    assert.equal(app.failures(), 0);
  }
});

test('非法后台配置立即失败，不产生网络请求', () => {
  for (const configuration of ['{}', '{', JSON.stringify({ source: 'unknown', location })]) {
    const app = background({ configuration });
    assert.equal(app.failures(), 1);
    assert.equal(app.requests.length, 0);
  }
});

test('实际共享中国天气网解析器在前后台返回相同站点、天气、温度及时间', async () => {
  const now = Date.parse('2027-01-02T10:15:00+08:00');
  class FixedDate extends Date {
    static now() { return now; }
  }
  const page = [
    '<input id="fc_24h_internal_update_time" value="2027010208"/>',
    '<ul class="t clearfix"><li><h1>2日（今天）</h1><big class="png40 d06"></big>',
    '<p class="wea">雨夹雪</p><p class="tem"><span>0</span>/<i>-8℃</i></p></li></ul>',
    '<script>var hour3data={"7d":[["2日10时,d06,雨夹雪,-5℃,北风,<3级,0"]]};</script>',
    '<script>var observe24h_data={"od":{"od0":"202701021000","od1":"杭州",',
    '"od2":[{"od21":"10","od22":"-5.4","od25":"2","od27":"59"}]}};</script>'
  ].join('');
  const updates = [];
  let requests = 0;
  const window = { location: { origin: 'https://appassets.androidplatform.net' }, addEventListener() {},
    BackgroundWeather: {
      configuration: () => JSON.stringify({ source: 'china-weather', location }),
      complete: payload => updates.push(JSON.parse(payload)),
      failed: () => assert.fail('共享解析器不应失败')
    } };
  const runtime = { window, AbortController, clearTimeout, setTimeout, URL, Date: FixedDate,
    fetch: async url => {
      requests++;
      assert.equal(url.href, 'https://appassets.androidplatform.net/api/china-weather?city=101210113');
      return new Response(page);
    } };
  runInNewContext(readFileSync(join(root, 'china-cities.js'), 'utf8'), runtime);
  runInNewContext(readFileSync(join(root, 'providers.js'), 'utf8'), runtime);
  const foreground = await window.QingshiWeatherProviders.fetch('china-weather', location);
  runInNewContext(source, runtime);
  await tick();
  assert.equal(requests, 2);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].temperatureC, foreground.current.temperature_2m);
  assert.equal(updates[0].weatherCode, foreground.current.weather_code);
  assert.equal(updates[0].isDay, foreground.current.is_day);
  assert.equal(updates[0].observedAt, foreground.current.time);
  assert.equal(updates[0].forecastOnly, foreground.current.forecastOnly);
  assert.equal(updates[0].activeSource, 'china-weather');
});

test('原生后台仅运行受控本地资源，采用原生硬超时和独立离线过期任务', () => {
  const native = readFileSync(join(root, 'apk/src/com/qingshi/weather/WeatherUpdateJob.java'), 'utf8');
  assert.ok(native.includes('WeatherRequests.serve(getApplicationContext(), request)'));
  for (const forbidden of ['HttpURLConnection', 'api.open-meteo.com', 'wttr.in', 'localDay(']) {
    assert.ok(!native.includes(forbidden));
  }
  assert.ok(native.includes('setAllowFileAccess(false)'));
  assert.ok(native.includes('setAllowContentAccess(false)'));
  assert.match(native, /default-src 'none';/);
  assert.ok(native.includes('mainHandler.postDelayed(run.timeout, RUN_TIMEOUT_MILLIS)'));
  assert.ok(native.includes('if (!active(run)) return;'));
  assert.ok(native.includes('run.parameters.getJobId() == parameters.getJobId()'));
  assert.ok(!native.includes('run.parameters == parameters'));
  assert.ok(native.includes('pending.destroy()'));
  const expiry = native.slice(native.indexOf('private static void ensureExpiryScheduled'), native.indexOf('@Override'));
  assert.ok(expiry.includes('setMinimumLatency(delay).setOverrideDeadline'));
  assert.doesNotMatch(expiry, /setRequiredNetworkType/);
  const expiryStart = native.slice(native.indexOf('if (parameters.getJobId() == EXPIRY_JOB_ID)'), native.indexOf('WeatherIconState.Config config ='));
  assert.ok(expiryStart.includes('MainWeatherIcon.expireIfNeeded'));
  assert.doesNotMatch(expiryStart, /new WebView/);
});

const javaAvailable = ['javac', 'java'].every(command => spawnSync(command, ['-version']).status === 0);
let temporaryDirectory;

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 120000 });
  assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
  return result.stdout.trim();
}

before(() => {
  if (!javaAvailable) return;
  temporaryDirectory = mkdtempSync(join(tmpdir(), 'weather-background-'));
  const files = {
    'android/content/Context.java': `
package android.content;
public abstract class Context {
    public static final int MODE_PRIVATE = 0;
    public abstract SharedPreferences getSharedPreferences(String name, int mode);
}
`,
    'android/content/SharedPreferences.java': `
package android.content;
public interface SharedPreferences {
    String getString(String key, String fallback);
    Editor edit();
    interface Editor {
        Editor putString(String key, String value);
        void apply();
    }
}
`,
    'org/json/JSONException.java': `
package org.json;
public class JSONException extends Exception {
    public JSONException(String message) { super(message); }
}
`,
    'org/json/JSONObject.java': `
package org.json;
import java.util.LinkedHashMap;
import java.util.Map;
public class JSONObject {
    private static final Map<String, Map<String, Object>> documents = new LinkedHashMap<>();
    private final Map<String, Object> values = new LinkedHashMap<>();
    public JSONObject() { }
    public JSONObject(String text) throws JSONException {
        if (!documents.containsKey(text)) throw new JSONException("Unknown fixture");
        values.putAll(documents.get(text));
    }
    public Object get(String key) throws JSONException {
        if (!values.containsKey(key)) throw new JSONException("Missing " + key);
        return values.get(key);
    }
    public Object opt(String key) { return values.get(key); }
    public boolean has(String key) { return values.containsKey(key); }
    public JSONObject put(String key, Object value) throws JSONException { values.put(key, value); return this; }
    public String toString() {
        String text = values.toString();
        documents.put(text, new LinkedHashMap<>(values));
        return text;
    }
}
`,
    'org/json/JSONArray.java': `
package org.json;
import java.util.ArrayList;
import java.util.List;
public class JSONArray {
    private final List<Object> values = new ArrayList<>();
    public JSONArray put(Object value) { values.add(value); return this; }
    public String toString() { return values.toString(); }
}
`,
    'BackgroundStateTest.java': `
import android.content.Context;
import android.content.SharedPreferences;
import com.qingshi.weather.WeatherIconState;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONObject;

public final class BackgroundStateTest {
    private static final long NOW = System.currentTimeMillis() / 1000;
    private static int checks;

    private static final class Preferences implements SharedPreferences, SharedPreferences.Editor {
        final Map<String, String> values = new LinkedHashMap<>();
        public String getString(String key, String fallback) { return values.getOrDefault(key, fallback); }
        public SharedPreferences.Editor edit() { return this; }
        public SharedPreferences.Editor putString(String key, String value) { values.put(key, value); return this; }
        public void apply() { }
    }

    private static final class Application extends Context {
        final Preferences preferences = new Preferences();
        public SharedPreferences getSharedPreferences(String name, int mode) { return preferences; }
    }

    private static JSONObject payload(String selected, String actual, long offset, String station) throws Exception {
        return new JSONObject().put("latitude", 30.27).put("longitude", 120.15).put("city", "西湖")
                .put("timezone", "Asia/Shanghai").put("unit", "C").put("source", selected)
                .put("activeSource", actual).put("country", "中国").put("admin1", "浙江 · 杭州")
                .put("chinaCityId", station).put("temperatureC", -5.4).put("weatherCode", 68)
                .put("isDay", -1).put("observedAt", NOW + offset).put("condition", "雨夹雪")
                .put("cached", false).put("forecastOnly", false);
    }

    private static void equal(Object actual, Object expected) {
        if (!expected.equals(actual)) throw new AssertionError(actual + " != " + expected);
        checks++;
    }

    public static void main(String[] args) throws Exception {
        Application context = new Application();
        WeatherIconState.updateForeground(context, payload("open-meteo", "open-meteo", 0, "101210113").toString());
        WeatherIconState.Config original = WeatherIconState.readConfig(context);
        equal(original.country, "中国");
        equal(original.admin1, "浙江 · 杭州");
        equal(original.chinaCityId, "101210113");
        equal(WeatherIconState.readObservation(context).isDay, -1);
        equal(WeatherIconState.saveBackground(context, original.signature,
                payload("open-meteo", "open-meteo", -60, "101210113").toString()), false);
        equal(WeatherIconState.saveBackground(context, original.signature,
                payload("open-meteo", "open-meteo", -8000, "101210113").toString()), false);
        equal(WeatherIconState.saveBackground(context, original.signature,
                payload("open-meteo", "open-meteo", 1200, "101210113").toString()), false);
        WeatherIconState.updateForeground(context, payload("china-weather", "china-weather", -600, "101210113").toString());
        equal(WeatherIconState.readObservation(context).actualSource, "china-weather");
        equal(WeatherIconState.readObservation(context).observedAt, NOW - 600);
        equal(WeatherIconState.saveBackground(context, original.signature,
                payload("open-meteo", "open-meteo", 0, "101210113").toString()), false);
        WeatherIconState.Config current = WeatherIconState.readConfig(context);
        equal(WeatherIconState.saveBackground(context, current.signature,
                payload("china-weather", "china-weather", -300, "101210113").toString()), true);
        equal(WeatherIconState.readObservation(context).observedAt, NOW - 300);
        equal(WeatherIconState.saveBackground(context, current.signature,
                payload("china-weather", "china-weather", 0, "101210113").put("forecastOnly", true).toString()), false);
        WeatherIconState.updateForeground(context, payload("china-weather", "china-weather", -1800, "101210101")
                .put("forecastOnly", true).put("cached", true).toString());
        equal(WeatherIconState.readObservation(context).forecastOnly, true);
        equal(WeatherIconState.readConfig(context).chinaCityId, "101210101");
        equal(WeatherIconState.saveBackground(context, current.signature,
                payload("china-weather", "china-weather", 0, "101210113").toString()), false);
        String stationSignature = WeatherIconState.readConfig(context).signature;
        equal(WeatherIconState.saveBackground(context, stationSignature,
                payload("china-weather", "china-weather", 0, "101210101").put("forecastOnly", true).toString()), true);
        equal(WeatherIconState.readObservation(context).forecastOnly, true);
        WeatherIconState.updateForeground(context, payload("china-weather", "china-weather", 0, "101210101").toString());
        equal(WeatherIconState.readObservation(context).forecastOnly, false);
        context.preferences.values.remove("observation_location");
        WeatherIconState.updateForeground(context, payload("china-weather", "china-weather", -1800, "101210113")
                .put("forecastOnly", true).put("cached", true).toString());
        equal(WeatherIconState.readObservation(context).forecastOnly, true);
        equal(WeatherIconState.readConfig(context).chinaCityId, "101210113");
        equal(WeatherIconState.saveBackground(context, WeatherIconState.readConfig(context).signature,
                payload("china-weather", "china-weather", 0, "101210113").toString()), true);
        equal(WeatherIconState.readObservation(context).forecastOnly, false);
        System.out.println("PASS " + checks + " background state checks");
    }
}
`
  };
  const paths = Object.entries(files).map(([name, text]) => {
    const path = join(temporaryDirectory, name);
    mkdirSync(require('node:path').dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  });
  run('javac', ['--release', '8', '-d', temporaryDirectory,
    join(root, 'apk/src/com/qingshi/weather/WeatherIconState.java'), ...paths]);
});

after(() => {
  if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
});

test('原生状态拒绝迟到配置和旧实况，切换来源及同坐标站号后不会串用观测', {
  skip: !javaAvailable && '需要 javac 和 java 验证原生状态逻辑'
}, () => {
  assert.match(run('java', ['-cp', temporaryDirectory, 'BackgroundStateTest']), /^PASS 23 background state checks$/);
});
