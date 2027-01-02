const {test} = require('node:test');
const assert = require('node:assert/strict');
global.window = {location: {origin: 'https://appassets.androidplatform.net'}};
require('../providers.js');
const {fetchWarnings} = window.QingshiWeatherProviders;
const city = {latitude:39.9042, longitude:116.4074};
const alert = {
  id: 'wind', messageType: {code:'alert'}, eventType: {name:'大风'},
  headline: '测试区气象台发布大风蓝色预警', color: {code:'blue'}, senderName:'测试区气象台',
  issuedTime:'2026-12-28T09:00+08:00', effectiveTime:'2026-12-28T10:00+08:00',
  expireTime:'2026-12-28T17:00+08:00', description:'预计有大风。', instruction:'注意防范。'
};
function setup(t) {
  t.mock.method(Date,'now',()=>Date.parse('2026-12-28T12:00+08:00'));
  let response;
  t.mock.method(global,'fetch',async url=>{
    assert.equal(url.href,window.location.origin+'/api/qweather/warning?lat=39.90&lon=116.41');
    return response;
  });
  return (body, status=200)=>{
    response = body instanceof Response ? body : Response.json(body,{status});
    return fetchWarnings(city);
  };
}
test('按新版结构解析预警颜色、时效、发布单位、详情和防御指南', async t=>{
  const load=setup(t);
  const result=await load({metadata:{zeroResult:false,attributions:['测试来源']},alerts:[alert]});
  assert.equal(result.status,'ok');
  assert.deepEqual(result.attributions,['测试来源']);
  assert.deepEqual(result.items,[{title:alert.headline, color:'blue',level:'蓝色', sender:alert.senderName,
    text:alert.description, instruction:alert.instruction, pubTime:alert.issuedTime,
    startTime:alert.effectiveTime, endTime:alert.expireTime}]);
});
test('只显示仍有效的更新，处理乱序替换、撤销和到期',async t=>{
  const load=setup(t);
  const update={...alert,id:'new',messageType:{code:'update',supersedes:['wind']},color:{code:'red'},headline:null};
  const expired={...alert,id:'old',expireTime:'2026-12-28T12:00+08:00'};
  const result=await load({alerts:[update,expired,alert]});
  assert.deepEqual(result.items.map(x=>x.title),['大风红色预警']);
  const cancel={id:'stop',messageType:{code:'cancel',supersedes:['new']}};
  const ended=await load({alerts:[cancel,update,alert]});
  assert.equal(ended.status,'ok');
  assert.deepEqual(ended.items,[]);
});
test('识别明确空结果，避免将损坏或矛盾的响应当成无预警',async t=>{
  const load=setup(t);
  for(const body of [{alerts:[]},{metadata:{zeroResult:true}},{metadata:{zeroResult:true},alerts:[]}]) {
    const result=await load(body);
    assert.equal(result.status,'ok');
    assert.deepEqual(result.items,[]);
  }
  for(const body of [{}, {warning:[]}, {alerts:{}}, {alerts:[{}]}, {alerts:[null]},
      {alerts:[alert],metadata:{zeroResult:true}}, {code:'403',alerts:[]}, new Response('<html>')]) {
    assert.equal((await load(body)).status,'unavailable');
  }
});
test('识别和风嵌套错误，403 不再显示对象字符串',async t=>{
  const load=setup(t);
  const body={error:{status:403,title:'Forbidden',detail:'接口已停用'}};
  for(const status of [403,200]) {
    const result=await load(body,status);
    assert.equal(result.status,'unavailable');
    assert.equal(result.reason,'接口已停用（403）');
  }
  assert.match((await load({},429)).reason,/超限/);
  assert.match((await load(new Response('',{status:401}))).reason,/API Host 和 Key/);
});

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function weatherData() {
  const now=Date.now()/1000;
  return {timezone:'Asia/Shanghai',current:{time:now,temperature_2m:20,weather_code:0,is_day:1},
    hourly:{time:[]},daily:{time:[now],weather_code:[0],temperature_2m_max:[25],temperature_2m_min:[15],
      precipitation_probability_max:[null],uv_index_max:[null],sunrise:[null],sunset:[null]}};
}
function createApp(cache=[]) {
  const element=()=>({style:{},children:[],classList:{add(){},remove(){},toggle(){}},blur(){},setAttribute(){},querySelectorAll(){return [];},
    append(...nodes){this.children.push(...nodes);},replaceChildren(){this.children=[];},
    addEventListener(event,fn){this[event]=fn;}});
  const nodes=new Map();
  const get=id=>{if(!nodes.has(id)) nodes.set(id,element());return nodes.get(id);};
  const pending=[],weather=[],intervals=[];
  const storage=new Map([['qing-shi:source',JSON.stringify('open-meteo')],['qing-shi:cache-v1',JSON.stringify(cache)]]);
  const providers={...window.QingshiWeatherProviders,validate:data=>data,
    fetch:(source,place,{signal})=>new Promise((resolve,reject)=>weather.push({source,place,resolve,reject,signal})),
    fetchWarnings:(place,{signal})=>new Promise(resolve=>pending.push({place,resolve,signal})),
    localPlaces:name=>[{name,latitude:name==='上海'?31.23:30.27,longitude:name==='上海'?121.47:120.15}]};
  const document={...element(),visibilityState:'visible',getElementById:get,createElement:element};
  const win={...element(),QingshiWeatherProviders:providers,QWeatherSettings:{configured:()=>true}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../app.js'),'utf8'),
    {document,window:win,AbortController,clearTimeout,setTimeout(){},setInterval(fn){intervals.push(fn);},
      localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)}});
  return {get,pending,weather,win,intervals,
    async choose(name) {get('searchInput').value=name;await get('searchForm').submit({preventDefault(){}});},
    async succeed() {weather.at(-1).resolve(weatherData());await tick();},
    async fail() {
      for(let i=0;i<3;i++) {weather.at(-1).reject(new Error('offline'));await tick();}
      assert.equal(get('refreshButton').disabled,false);
    }};
}

test('切换地点清除旧详情，迟到的查询不能覆盖新城市的空结果',async()=>{
  const {get,pending,weather,win,choose,succeed}=createApp();
  const active={status:'ok',items:[{title:'北京大风预警',level:'蓝色',color:'blue',instruction:'注意防范'}]};
  assert.equal(get('warningBanner').hidden,true);
  await succeed();
  pending[0].resolve(active);
  await tick();
  assert.equal(get('warningBanner').hidden,false);
  get('warningSummary').click();
  assert.equal(get('warningDetails').hidden,false);
  assert.match(get('warningDetails').children[0].children[2].textContent,/防御指南/);
  get('sourceSelect').change({target:{value:'wttr'}});
  assert.equal(get('warningBanner').hidden,true);
  assert.equal(get('warningDetails').hidden,true);
  assert.equal(get('warningDetails').children.length,0);
  await succeed();
  await choose('杭州');
  assert.equal(pending[1].signal.aborted,true);
  assert.equal(weather.at(-1).place.name,'杭州');
  assert.equal(pending.length,2);
  await succeed();
  pending[2].resolve({status:'ok',items:[]});
  await tick();
  pending[1].resolve(active);
  await tick();
  assert.equal(get('warningBanner').hidden,true);
  assert.match(get('warningTitle').textContent,/暂无官方气象预警/);
  assert.match(get('warningSubtitle').textContent,/杭州/);
  assert.equal(get('warningSummary').disabled,true);
  get('sourceSelect').change({target:{value:'open-meteo'}});
  await succeed();
  pending[3].resolve({status:'unavailable',reason:'预警查询失败'});
  await tick();
  assert.equal(get('warningBanner').hidden,true);
  get('sourceSelect').change({target:{value:'wttr'}});
  await succeed();
  pending[4].resolve(active);
  await tick();
  assert.equal(get('warningBanner').hidden,false);
  win.QWeatherSettings.configured=()=>false;
  get('sourceSelect').change({target:{value:'open-meteo'}});
  await succeed();
  assert.equal(get('warningBanner').hidden,true);
  assert.equal(get('warningDetails').hidden,true);
  assert.equal(get('warningDetails').children.length,0);
});

test('新城市天气失败时，预警查询及到期刷新都跟随实际保留的城市',async()=>{
  const {get,pending,intervals,choose,succeed,fail}=createApp();
  await succeed();
  await choose('杭州');
  pending[0].resolve({status:'ok',items:[{title:'北京旧预警'}]});
  await tick();
  assert.equal(get('warningBanner').hidden,true);
  await fail();
  assert.equal(get('locationName').textContent,'北京');
  assert.match(get('updatedAt').textContent,/获取杭州失败.*北京/);
  assert.deepEqual(pending.map(request=>request.place.name),['北京','北京']);
  pending[1].resolve({status:'ok',items:[{title:'北京大风预警',endTime:new Date(Date.now()-1000).toISOString()}]});
  await tick();
  assert.equal(get('warningBanner').hidden,false);
  assert.match(get('warningSubtitle').textContent,/北京/);
  intervals[0]();
  assert.equal(pending.at(-1).place.name,'北京');
});

test('新城市联网失败但有本城缓存时，天气和预警一起切换至缓存城市',async()=>{
  const location={name:'杭州',latitude:30.27,longitude:120.15,timezone:'Asia/Shanghai'};
  const {get,pending,choose,succeed,fail}=createApp([{location,source:'open-meteo',savedAt:Date.now(),data:weatherData()}]);
  await succeed();
  await choose('杭州');
  await fail();
  assert.equal(get('locationName').textContent,'杭州');
  assert.match(get('sourceStatus').textContent,/缓存/);
  assert.equal(pending.at(-1).place.name,'杭州');
  pending.at(-1).resolve({status:'ok',items:[{title:'杭州大风预警'}]});
  await tick();
  assert.equal(get('warningBanner').hidden,false);
  assert.match(get('warningSubtitle').textContent,/杭州/);
});

test('连续切换城市时，迟到的天气不能启动旧城市预警查询',async()=>{
  const {get,pending,weather,choose,succeed}=createApp();
  await choose('杭州');
  await choose('上海');
  await succeed();
  assert.equal(get('locationName').textContent,'上海');
  assert.deepEqual(pending.map(request=>request.place.name),['上海']);
  weather[0].resolve(weatherData());
  weather[1].resolve(weatherData());
  await tick();
  assert.equal(get('locationName').textContent,'上海');
  assert.equal(pending.length,1);
});

test('首次加载天气失败且没有缓存时，仍可查看当前城市预警',async()=>{
  const {get,pending,fail}=createApp();
  await fail();
  assert.equal(get('locationName').textContent,'北京');
  assert.equal(pending[0].place.name,'北京');
  pending[0].resolve({status:'ok',items:[{title:'北京大风预警'}]});
  await tick();
  assert.equal(get('warningBanner').hidden,false);
  assert.match(get('warningSubtitle').textContent,/北京/);
});
