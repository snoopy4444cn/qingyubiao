const { test } = require('node:test');
const assert = require('node:assert/strict');
global.window = { location: { origin: 'https://appassets.androidplatform.net' } };
require('../providers.js');
const api = window.QingshiWeatherProviders;
const city = {latitude: 39.9042, longitude: 116.4074, timezone: 'Asia/Shanghai'};
const start = Date.parse('2026-12-28T00:00:00+08:00');
const iso = h => new Date(start + h * 3600000).toISOString();
function mock(t, change = () => {}) {
  const metadata = {attributions: ['天气数据提供方']};
  const condition = {text:'晴', code:'100'};
  const data = {
    current: {metadata, validTime:iso(16), temperature:{value: 0}, feelsLike:{value:-3.5}, condition,
      humidity:.64, wind:{speed:{value:5},direction:{degree:270}}, pressure:{value:1012}},
    hourly:{metadata, hours:Array.from({length:24}, (_,i) => ({forecastTime:iso(17+i), condition,
      temperature:{value:i}, precipitation:{probability:.15}}))},
    daily:{metadata, days:Array.from({length:7}, (_,i) => ({forecastStartTime:iso(24*i),forecastEndTime:iso(24*i+24),
      temperatureMax:{value:3}, temperatureMin:{value:-6}, uvIndexMax:2,
      astro:{sunrise:iso(24*i+7), sunset:iso(24*i+18)},
      daytime:{condition:{code:'305',text:'小雨'},precipitation:{probability:.25}}, nighttime:{precipitation:{probability:.86}}}))}
  };
  change(data);
  t.mock.method(Date,'now', () => Date.parse(iso(16.2)));
  const calls = [];
  t.mock.method(global, 'fetch', async url => {
    assert.equal(url.origin, window.location.origin);
    assert.equal(url.search, '?lat=39.90&lon=116.41');
    assert.match(url.pathname, /^\/api\/qweather\/(current|hourly|daily)$/);
    const route = url.pathname.split('/').pop();
    calls.push(route);
    return Response.json(data[route]);
  });
  return calls;
}
test('和风天气三类预报走本机接口，单位、跨日昼夜和来源正确',async t=>{
  const calls = mock(t);
  const {current, hourly, daily, attributions} = await api.fetch('qweather',city);
  assert.deepEqual(calls.sort(),['current','daily','hourly']);
  assert.deepEqual(attributions,['天气数据提供方']);
  assert.equal(current.temperature_2m,0);
  assert.equal(current.wind_speed_10m,18);
  assert.equal(current.relative_humidity_2m,64);
  assert.equal(current.is_day,1);
  assert.equal(hourly.time.length,24);
  assert.equal(hourly.is_day[1],0);
  assert.equal(hourly.is_day[14],1);
  assert.equal(hourly.precipitation_probability[1],15);
  assert.equal(daily.time.length,7);
  assert.equal(daily.time[0],start/1000);
  assert.equal(daily.weather_code[0],61);
  assert.equal(daily.precipitation_probability_max[0],86);
});
test('和风天气缺失概率不误报为零',async t=>{
  mock(t,d=>{delete d.daily.days[0].daytime.precipitation;delete d.daily.days[0].nighttime.precipitation;});
  const data = await api.fetch('qweather',city);
  assert.equal(data.daily.precipitation_probability_max[0],null);
});
test('和风天气实况、分时和逐日预报均区分雨夹雪与冻雨',async t=>{
  for(const [code,expected] of [['404',68],['405',68],['406',83],['456',83],['313',66]]) {
    mock(t,d=>{
      const condition={code,text:code==='313'?'冻雨':'雨夹雪'};
      d.current.condition=condition;
      d.hourly.hours[0].condition=condition;
      d.daily.days[0].daytime.condition=condition;
    });
    const data=await api.fetch('qweather',city);
    assert.equal(data.current.weather_code,expected,code);
    assert.equal(data.hourly.weather_code[0],expected,code);
    assert.equal(data.daily.weather_code[0],expected,code);
  }
});
test('和风天气拒绝空预报',async t=>{
  mock(t,d=>{d.hourly.hours=[];});
  await assert.rejects(api.fetch('qweather',city),/不完整/);
});
test('和风天气缺少天文数据时使用明确昼夜码，不按固定钟点猜昼夜',async t=>{
  for (const [code,expected] of [['150',0],['152',0],['100',1],['102',1],['305',-1]]) {
    mock(t,data=>{
      for (const day of data.daily.days) delete day.astro;
      data.current.condition={code,text:'测试天气'};
      data.hourly.hours[0].condition={code,text:'测试天气'};
    });
    const data=await api.fetch('qweather',city);
    assert.equal(data.current.is_day,expected,code);
    assert.equal(data.hourly.is_day[0],expected,code);
  }
});
test('和风天气拒绝过期实况',async t=>{
  mock(t,d=>{d.current.validTime=iso(1);});
  await assert.rejects(api.fetch('qweather',city),/已过期/);
});
test('和风天气认证失败提示检查凭据',async t=>{
  t.mock.method(global,'fetch',async()=>new Response('',{status:401}));
  await assert.rejects(api.fetch('qweather',city),/API Host 和 Key/);
});
