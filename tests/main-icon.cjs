const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { delimiter, join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const { runInNewContext } = require('node:vm');

const root = resolve(__dirname, '..');
const javaAvailable = ['javac', 'java'].every(command => spawnSync(command, ['-version']).status === 0);
const androidJar = join(root, '.build/android.jar');
const androidAvailable = existsSync(androidJar) && spawnSync('aapt2', ['version']).status === 0;
const javaOptions = { skip: !javaAvailable && '需要 javac 和 java 验证 Android 主图标编码' };
let temporaryDirectory;

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, `${command} 执行失败：${result.error || result.stderr || result.stdout}`);
  return result.stdout.trim();
}

before(() => {
  if (!javaAvailable) return;
  temporaryDirectory = mkdtempSync(join(tmpdir(), 'weather-main-icon-'));
  const harness = join(temporaryDirectory, 'WeatherIconCodeTest.java');
  writeFileSync(harness, `
import com.qingshi.weather.WeatherIconCode;
import java.lang.reflect.Constructor;
import java.lang.reflect.Method;

public final class WeatherIconCodeTest {
    public static void main(String[] args) throws Exception {
        if ("suffix".equals(args[0])) {
            for (int index = 1; index < args.length; index += 4) {
                String unit = "<null>".equals(args[index + 1]) ? null : args[index + 1];
                System.out.println(WeatherIconCode.suffix(Double.parseDouble(args[index]), unit,
                        Integer.parseInt(args[index + 2]), Integer.parseInt(args[index + 3])));
            }
        } else if ("scene".equals(args[0])) {
            for (int index = 1; index < args.length; index += 2) {
                System.out.println(WeatherIconCode.scene(Integer.parseInt(args[index]), Integer.parseInt(args[index + 1])));
            }
        } else if ("replace".equals(args[0])) {
            Class<?> observation = Class.forName("com.qingshi.weather.WeatherIconState$Observation");
            Constructor<?> constructor = observation.getDeclaredConstructor(double.class, double.class,
                    double.class, int.class, int.class, long.class, String.class, String.class, boolean.class, boolean.class);
            constructor.setAccessible(true);
            Method replace = Class.forName("com.qingshi.weather.WeatherIconState")
                    .getDeclaredMethod("shouldReplace", observation, observation);
            replace.setAccessible(true);
            long now = System.currentTimeMillis() / 1000;
            for (int index = 1; index < args.length; index += 6) {
                Object existing = constructor.newInstance(39.9, 116.4, 20.0, 0, 1,
                        now + Long.parseLong(args[index]), "open-meteo", "晴",
                        Boolean.parseBoolean(args[index + 1]), Boolean.parseBoolean(args[index + 2]));
                Object incoming = constructor.newInstance(39.9, 116.4, 20.0, 0, 1,
                        now + Long.parseLong(args[index + 3]), "open-meteo", "晴",
                        Boolean.parseBoolean(args[index + 4]), Boolean.parseBoolean(args[index + 5]));
                System.out.println(replace.invoke(null, existing, incoming));
            }
        } else if ("aliases".equals(args[0])) {
            int[] codes = {0, 0, 2, 2, 3, 61, 63, 65, 73, 68, 95, 45, -1};
            int[] daylight = {1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1};
            for (int temperature = -99; temperature <= 199; temperature++) {
                for (int index = 0; index < codes.length; index++) {
                    System.out.println(WeatherIconCode.suffix(temperature, "C", codes[index], daylight[index]));
                }
            }
        }
    }
}
`);
  run('javac', ['--release', '8', '-d', temporaryDirectory,
    join(root, 'apk/src/com/qingshi/weather/WeatherIconCode.java'), harness]);
  if (existsSync(androidJar)) {
    run('javac', ['--release', '8', '-classpath', androidJar, '-d', temporaryDirectory,
      join(root, 'apk/src/com/qingshi/weather/WeatherIconState.java')]);
  }
});

after(() => {
  if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
});

function evaluate(mode, cases) {
  return run('java', ['-cp', [temporaryDirectory, androidJar].join(delimiter), 'WeatherIconCodeTest', mode,
    ...cases.flatMap(values => values.map(value => value === null ? '<null>' : String(value)))]).split(/\r?\n/);
}

test('主图标温度编码保留负温，负半数按页面规则向正无穷舍入', javaOptions, () => {
  assert.deepEqual(evaluate('suffix', [
    [-5, 'C', 73, 1], [-5.5, 'C', 73, 1], [-0.5, 'C', 0, 1],
    [-0.51, 'C', 3, 1], [19.5, 'C', 0, 1], [-0, 'C', 45, 1]
  ]), ['n5_snow', 'n5_snow', 'p0_clear', 'n1_cloud', 'p20_clear', 'p0_fog']);
});

test('主图标切换华氏单位时按换算后的整数选择资源', javaOptions, () => {
  assert.deepEqual(evaluate('suffix', [
    [20, 'F', 0, 1], [-40, 'F', 73, 1], [-5, 'F', 63, 1],
    [37.5, 'F', 95, 1], [93, 'F', 45, 1], [94, 'F', 45, 1]
  ]), ['p68_clear', 'n40_snow', 'p23_rain', 'p100_storm', 'p199_fog', 'stale']);
});

test('主图标区分多云与阴天、降水强度、雨雪和雾', javaOptions, () => {
  const groups = [
    ['overcast', [3]], ['fog', [45, 48]], ['drizzle', [51, 56, 61, 80]],
    ['rain', [53, 63, 66, 81]], ['downpour', [55, 57, 65, 67, 82]],
    ['sleet', [68, 69, 83, 84]], ['snow', [71, 73, 75, 77, 85, 86]],
    ['storm', [95, 96, 99]], ['unknown', [-1, 4, 100, 999]]
  ];
  const cases = [[0, 1], [0, 0], [1, 1], [1, 0], [2, 1], [2, 0]];
  const expected = ['clear', 'night', 'partly', 'partly_night', 'partly', 'partly_night'];
  for (const [scene, codes] of groups) {
    for (const code of codes) {
      cases.push([code, 1], [code, 0]);
      expected.push(scene, scene);
    }
  }
  assert.deepEqual(evaluate('scene', cases), expected);
  assert.deepEqual(evaluate('suffix', [[20, 'C', 999, 1], [20, 'C', 0, 0]]),
    ['p20_unknown', 'p20_night']);
});

test('主图标和天气页对全部天气码采用相同图形语义', javaOptions, () => {
  const element = () => ({
    style: {}, classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, setAttribute() {}, replaceChildren() {}, querySelectorAll() { return []; }
  });
  const nodes = new Map();
  const document = { ...element(), getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  } };
  const window = { ...element(), QingshiWeatherProviders: {
    SOURCES: { 'open-meteo': { label: 'Open-Meteo' } }, fetch: () => new Promise(() => {})
  } };
  const source = readFileSync(join(root, 'app.js'), 'utf8');
  assert.match(source, /\}\)\(\);\s*$/);
  runInNewContext(source.replace(/\}\)\(\);\s*$/, 'window.weatherInfoForTest = weatherInfo;})();'),
    { document, window, AbortController, clearTimeout() {}, setTimeout() {}, setInterval() {} });
  const cases = [];
  const expected = [];
  for (let code = -1; code <= 100; code++) {
    for (const isDay of [0, 1]) {
      cases.push([code, isDay]);
      const [, artwork] = window.weatherInfoForTest(code, isDay);
      const scene = artwork.match(/class="sky ([^"]+)"/)[1];
      const night = artwork.includes('href="#crescent"');
      expected.push(scene === 'clear' && night ? 'night' : scene === 'partly' && night ? 'partly_night' : scene);
    }
  }
  assert.deepEqual(evaluate('scene', cases), expected);
});

test('未知昼夜不会把晴或多云图标误画成确定的白天', javaOptions, () => {
  const cases = [0, 1, 2].flatMap(code => [-1, 2, -2147483648, 2147483647].map(isDay => [code, isDay]));
  assert.deepEqual(evaluate('scene', cases), cases.map(() => 'unknown'));
  assert.deepEqual(evaluate('scene', [[3, -1], [61, -1], [95, -1]]), ['overcast', 'drizzle', 'storm']);
});

test('主图标在零度和华氏负半数边界与页面温度舍入一致', javaOptions, () => {
  const cases = [-0.5000000001, -0.5, -Number.MIN_VALUE, 0, 0.49999999999999994, 0.5, 0.5000000001, -17.5, -12.5, -7.5, -2.5]
    .flatMap(temperature => ['C', 'F'].map(unit => [temperature, unit, 1, 0]));
  const expected = cases.map(([temperature, unit]) => {
    const rounded = Math.round(unit === 'F' ? temperature * 9 / 5 + 32 : temperature);
    return `${rounded < 0 ? 'n' + -rounded : 'p' + rounded}_partly_night`;
  });
  assert.deepEqual(evaluate('suffix', cases), expected);
});

test('主图标编码拒绝无效温度和单位，按舍入结果检查资源边界', javaOptions, () => {
  const invalid = [NaN, Infinity, -Infinity, 200, -100, 1e308, -1e308];
  assert.deepEqual(evaluate('suffix', invalid.map(temperature => [temperature, 'C', 0, 1])),
    invalid.map(() => 'stale'));
  assert.deepEqual(evaluate('suffix', [
    [20, null, 0, 1], [20, '', 0, 1], [20, 'c', 0, 1], [20, 'K', 0, 1],
    [199.49, 'C', 0, 1], [199.5, 'C', 0, 1], [-99.49, 'C', 0, 1],
    [-99.5, 'C', 0, 1], [-99.51, 'C', 0, 1], [1e308, 'F', 0, 1]
  ]), ['stale', 'stale', 'stale', 'stale', 'p199_clear', 'stale',
    'n99_clear', 'n99_clear', 'stale', 'stale']);
});

test('主图标优先使用新鲜实况，旧缓存和未来时间污染不能覆盖后台观测', {
  skip: !javaAvailable ? '需要 javac 和 java' : !existsSync(androidJar) && '需要 .build/android.jar 作为类型声明'
}, () => {
  assert.deepEqual(evaluate('replace', [
    [-300, false, false, -900, true, false],
    [-300, false, false, -300, true, false],
    [-900, false, false, -300, true, false],
    [0, false, false, 3600, true, false],
    [3600, true, false, 0, false, false],
    [0, false, false, 300, false, true],
    [300, false, true, 0, false, false],
    [-10800, false, false, 0, false, false]
  ]), ['false', 'false', 'true', 'false', 'true', 'false', 'true', 'true']);
});

test('所有主图标编码都能找到唯一桌面别名，生成资源可以编译链接', {
  skip: !javaAvailable ? '需要 javac 和 java' : !androidAvailable && '需要 aapt2 和 .build/android.jar'
}, () => {
  const generator = join(root, 'tools/GenerateWeatherIcons.java');
  assert.ok(existsSync(generator), '主图标资源生成器必须存在');
  const resources = join(temporaryDirectory, 'resources');
  const manifest = join(temporaryDirectory, 'AndroidManifest.xml');
  const sourceManifest = join(temporaryDirectory, 'legacy-source.xml');
  writeFileSync(sourceManifest, readFileSync(join(root, 'apk/AndroidManifest.xml'), 'utf8')
    .replace('</application>', '<activity-alias android:name=".Icon_p20_overcast" android:targetActivity=".MainActivity" /></application>'));
  mkdirSync(join(resources, 'drawable'), { recursive: true });
  const obsolete = join(resources, 'drawable/weather_live_scene_overcast.xml');
  writeFileSync(obsolete, '<obsolete />');
  run('java', [generator, sourceManifest, resources, manifest]);
  assert.equal(existsSync(obsolete), false, '重新构建应移除旧版生成资源');
  const contents = readFileSync(manifest, 'utf8');
  const aliases = Array.from(contents.matchAll(/<activity-alias\b[^>]*\bandroid:name="(?:com\.qingshi\.weather\.|\.)(Icon_[^"]+)"/g), match => match[1]);
  const expected = evaluate('aliases', []).map(suffix => 'Icon_' + suffix);
  assert.equal(new Set(expected).size, 299 * 13);
  expected.push('Icon_stale');
  assert.equal(new Set(expected).size, 299 * 13 + 1);
  assert.equal(aliases.length, expected.length);
  assert.deepEqual(new Set(aliases), new Set(expected));
  assert.equal((contents.match(/android:name="(?:com\.qingshi\.weather\.|\.)LauncherDefault"/g) || []).length, 1);
  const components = contents.match(/<(?:activity|activity-alias|service|receiver|provider)\b/g) || [];
  assert.equal(components.length, 3892);
  const targets = [...contents.matchAll(/android:targetActivity="([^"]+)"/g)].map(match => match[1]);
  assert.equal(targets.length, 3889);
  assert.ok(targets.every(target => target === '.LauncherActivity'), '所有桌面入口均先转入稳定页面');
  assert.ok(components.length <= 4000, '生成清单必须低于 Android 组件数量限制');
  for (let temperature = -99; temperature <= 199; temperature++) {
    const token = temperature < 0 ? 'n' + -temperature : 'p' + temperature;
    for (const scene of ['clear', 'night', 'cloud', 'rain', 'snow', 'sleet', 'storm', 'fog', 'unknown']) {
      assert.ok(aliases.includes(`Icon_${token}_${scene}`), '保留 1.6.0 已安装图标入口');
    }
  }
  const cloud = readFileSync(join(resources, 'drawable/weather_live_scene_cloud.xml'), 'utf8');
  assert.doesNotMatch(cloud, /sun|crescent/);
  const baseResources = join(temporaryDirectory, 'base-resources.zip');
  const generatedResources = join(temporaryDirectory, 'generated-resources.zip');
  run('aapt2', ['compile', '--dir', join(root, 'apk/res'), '-o', baseResources]);
  run('aapt2', ['compile', '--dir', resources, '-o', generatedResources]);
  run('aapt2', ['link', '-o', join(temporaryDirectory, 'icons.apk'), '-I', androidJar,
    '--manifest', manifest, baseResources, generatedResources]);
});

test('生成器在写入资源前拒绝超出组件上限的清单', javaOptions, () => {
  const manifest = join(temporaryDirectory, 'oversized-source.xml');
  const output = join(temporaryDirectory, 'oversized-output.xml');
  const resources = join(temporaryDirectory, 'oversized-resources');
  const extra = Array.from({ length: 109 }, (_, index) => `<activity android:name=".Extra${index}" />`).join('');
  writeFileSync(manifest, readFileSync(join(root, 'apk/AndroidManifest.xml'), 'utf8')
    .replace('</application>', extra + '</application>'));
  const result = spawnSync('java', [join(root, 'tools/GenerateWeatherIcons.java'), manifest, resources, output],
    { cwd: root, encoding: 'utf8', timeout: 120000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Too many application components: 4001 \(maximum 4000\)/);
  assert.equal(existsSync(output), false);
  assert.equal(existsSync(resources), false);
});
