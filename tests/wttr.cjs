const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window={location:{origin:'https://appassets.androidplatform.net'}};
require('../providers.js');
const api=window.QingshiWeatherProviders;
const city={latitude:39.9042,longitude:116.4074,timezone:'Asia/Shanghai'};
function load(t,hours,currentCode='113',change=()=>{}) {
  t.mock.method(Date,'now',()=>Date.parse('2026-12-28T12:00:00+08:00'));
  const data={current_condition:[{temp_C:'0',localObsDateTime:'2026-12-28 12:00 PM',
    observation_time:'04:00 AM',weatherCode:currentCode}],weather:[{date:'2026-12-28',
      maxtempC:'3',mintempC:'-3',astronomy:[{sunrise:'07:00 AM',sunset:'05:00 PM'}],
      hourly:hours.map((hour,i)=>({time:String(i*100),tempC:'1',weatherCode:'113',...hour}))}]};
  change(data);
  t.mock.method(global,'fetch',async url=>{
    assert.equal(url.pathname,'/api/wttr');
    assert.equal(url.searchParams.get('coords'),'39.9042,116.4074');
    return Response.json(data);
  });
  return api.fetch('wttr',city);
}
test('wttr.in 缺失或无效的雨雪概率显示为未知',async t=>{
  const invalid=[undefined,null,'','bad','-1','101'];
  const data=await load(t,invalid.map(value=>({chanceofrain:value,chanceofsnow:value})));
  assert.deepEqual(data.hourly.precipitation_probability,invalid.map(()=>null));
  assert.deepEqual(data.daily.precipitation_probability_max,[null]);
});
test('wttr.in 保留真实的 0%，并从有效雨雪概率中取最大值',async t=>{
  const data=await load(t,[{chanceofrain:'0'},{chanceofsnow:'65'},
    {chanceofrain:'20',chanceofsnow:'40'},{chanceofrain:'0',chanceofsnow:''}]);
  assert.deepEqual(data.hourly.precipitation_probability,[0,65,40,0]);
  assert.deepEqual(data.daily.precipitation_probability_max,[65]);
  const dry=await load(t,[{chanceofrain:'0',chanceofsnow:'0'}]);
  assert.deepEqual(dry.daily.precipitation_probability_max,[0]);
});
test('wttr.in 区分雨夹雪、阵性雨夹雪与冻雨',async t=>{
  const cases=[[182,68],[317,68],[320,69],[362,83],[365,84],[311,66],[314,67],[185,56]];
  const data=await load(t,cases.map(([code])=>({weatherCode:String(code)})),'182');
  assert.equal(data.current.weather_code,68);
  assert.deepEqual(data.hourly.weather_code,cases.map(([,code])=>code));
  assert.equal(data.daily.weather_code[0],68);
});
test('wttr.in 缺少日出日落不假定白天，无观测时间不伪造午夜实况',async t=>{
  for (const astronomy of [undefined, [{sunrise:'invalid',sunset:'05:00 PM'}]]) {
    const data=await load(t,[{}],'113',value=>{value.weather[0].astronomy=astronomy;});
    assert.equal(data.current.is_day,-1);
    assert.deepEqual(data.hourly.is_day,[-1]);
  }
  await assert.rejects(load(t,[{}],'113',value=>{
    delete value.current_condition[0].localObsDateTime;
    delete value.current_condition[0].observation_time;
  }),/格式不完整/);
});
test('联网实况超过两小时或超前十分钟时拒绝使用，避免前后台时效不同',async t=>{
  for (const clock of ['09:00 AM','12:11 PM']) {
    await assert.rejects(load(t,[{}],'113',value=>{
      value.current_condition[0].localObsDateTime='2026-12-28 '+clock;
    }),/已过期/);
  }
});
