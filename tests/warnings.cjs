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

test('切换地点清除旧详情，迟到的查询不能覆盖新城市的空结果',async()=>{
  const element=()=>({children:[],classList:{add(){},remove(){},toggle(){}},blur(){},setAttribute(){},
    append(...nodes){this.children.push(...nodes);},replaceChildren(){this.children=[];},
    addEventListener(event,fn){this[event]=fn;}});
  const nodes=new Map();
  const get=id=>{if(!nodes.has(id)) nodes.set(id,element());return nodes.get(id);};
  const pending=[];
  const providers={...window.QingshiWeatherProviders,fetch:()=>new Promise(()=>{}),
    fetchWarnings:(place,{signal})=>new Promise(resolve=>pending.push({resolve,signal})),
    localPlaces:name=>[{name,latitude:30,longitude:120}]};
  const document={...element(),getElementById:get,createElement:element};
  const win={...element(),QingshiWeatherProviders:providers,QWeatherSettings:{configured:()=>true}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../app.js'),'utf8'),
    {document,window:win,AbortController,clearTimeout,setInterval(){}});
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const active={status:'ok',items:[{title:'北京大风预警',level:'蓝色',color:'blue',instruction:'注意防范'}]};
  pending[0].resolve(active);
  await tick();
  get('warningSummary').click();
  assert.equal(get('warningDetails').hidden,false);
  assert.match(get('warningDetails').children[0].children[2].textContent,/防御指南/);
  get('sourceSelect').change({target:{value:'wttr'}});
  assert.equal(get('warningDetails').hidden,true);
  assert.equal(get('warningDetails').children.length,0);
  get('searchInput').value='杭州';
  await get('searchForm').submit({preventDefault(){}});
  assert.equal(pending[1].signal.aborted,true);
  pending[2].resolve({status:'ok',items:[]});
  await tick();
  pending[1].resolve(active);
  await tick();
  assert.match(get('warningTitle').textContent,/暂无官方气象预警/);
  assert.match(get('warningSubtitle').textContent,/杭州/);
  assert.equal(get('warningSummary').disabled,true);
});
