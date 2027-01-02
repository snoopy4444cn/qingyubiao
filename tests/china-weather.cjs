// Run from weather-app with node --test tests/china-weather.cjs. No network used.
const { test } = require('node:test');
const assert = require('node:assert/strict');
global.window = { location: { origin: 'https://appassets.androidplatform.net' } };
require('../china-cities.js');
require('../providers.js');
const api = window.QingshiWeatherProviders;
const city = api.localPlaces('杭州西湖区')[0];
const page = [
  '<input id="fc_24h_internal_update_time" value="2026123120"/>',
  '<ul class="t clearfix">',
  '<li><h1>31日（今天）</h1><big class="png40 n02"></big><p class="wea">阴</p><p class="tem"><i>-3℃</i></p></li>',
  '<li><h1>1日（明天）</h1><big class="png40 d07"></big><p class="wea">小雨转阴</p><p class="tem"><span>6</span>/<i>0℃</i></p></li>',
  '</ul>',
  '<script>var hour3data={"7d":[["31日23时,n02,阴,1℃,北风,<3级,0","1日02时,n07,小雨,-1℃,北风,<3级,0"]]}\n</script>',
  '<script>var observe24h_data = {"od":{"od0":"202612312200","od1":"杭州","od2":[{"od21":"22","od22":"0.6","od25":"2","od27":"59"}]}};</script>'
].join('\n');
function fetchPage(t, html, now = '2026-12-31T23:15:00+08:00') {
  t.mock.method(Date, 'now', () => Date.parse(now));
  t.mock.method(global, 'fetch', async (url) => {
    assert.equal(url.href, 'https://appassets.androidplatform.net/api/china-weather?city=101210113');
    return new Response(html);
  });
  return api.fetch('china-weather', city);
}
test('区县保留所选站号，观测站可与区县不同，跨年分时不跳回本年', async t => {
  const data = await fetchPage(t, page);
  assert.equal(data.stationName, '杭州');
  assert.equal(data.current.temperature_2m, 0.6);
  assert.equal(data.current.time, Date.parse('2026-12-31T22:00:00+08:00') / 1000);
  assert.equal(data.current.relative_humidity_2m, 59);
  assert.equal(data.daily.labels[1], '小雨转阴');
  assert.equal(data.daily.temperature_2m_min[0], -3);
  assert.ok(!Number.isFinite(data.daily.temperature_2m_max[0]));
  assert.equal(data.hourly.time[1], Date.parse('2027-01-01T02:00:00+08:00') / 1000);
});
test('过期观测只能使用标明时间的分时预报，跨日移除昨日', async t => {
  const data = await fetchPage(t, page.replace('202612312200','202612302200'), '2027-01-01T00:45:00+08:00');
  assert.equal(data.current.forecastOnly, true);
  assert.equal(data.current.temperature_2m, -1);
  assert.equal(data.stationName, '');
  assert.deepEqual(data.daily.labels, ['小雨转阴']);
});
test('拒绝失效页面，允许应用使用备用来源', async t => {
  await assert.rejects(fetchPage(t, '<html>页面不存在</html>'), /日期无效/);
});
test('超过两小时的观测不冒充当前实况，温度明确降级为分时预报', async t => {
  const data = await fetchPage(t, page.replaceAll('202612312200', '202612312000').replaceAll('\"od21\":\"22\"', '\"od21\":\"20\"'));
  assert.equal(data.current.forecastOnly, true);
  assert.equal(data.current.temperature_2m, 1);
  assert.equal(data.current.time, Date.parse('2026-12-31T23:00:00+08:00') / 1000);
});
test('中国天气网的雨夹雪与冻雨使用不同天气分类', async t => {
  const sleet=await fetchPage(t,page.replaceAll('n02','n06').replaceAll('阴','雨夹雪'));
  assert.equal(sleet.current.weather_code,68);
  assert.equal(sleet.hourly.weather_code[0],68);
  assert.equal(sleet.daily.weather_code[0],68);
  const freezing=await fetchPage(t,page.replaceAll('n02','n19').replaceAll('阴','冻雨'));
  assert.equal(freezing.current.weather_code,56);
});
test('相同地名保留省市信息，旧收藏和新选站均用正确城市', () => {
  assert.equal(api.localPlaces('北京朝阳区')[0].chinaCityId, '101010300');
  assert.equal(api.nearestChinaCity({ name: '杭州', latitude: 30.2741, longitude: 120.1551 }).id, '101210101');
  assert.throws(() => api.nearestChinaCity({ latitude: 51.5, longitude: -0.12 }), /中国境内/);
});
