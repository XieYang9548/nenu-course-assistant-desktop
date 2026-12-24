const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../src/core');
const target={pool:'08',kcrwdm:'100',kcptdm:'20',kcbh:'PY',kcmc:'程序设计',jxbmc:'01',teaxms:'王老师',jxbrs:'0',pkrs:'1'};
const other={...target,kcrwdm:'101',kcptdm:'21',kcbh:'PE',kcmc:'体育'};
function setup({items=[target],initial=[],fresh=target,reply={code:0},verify=true,rounds=1,onCall,pause=async()=>{},rate=1}={}) {
  const calls=[],events=[],selected=[...initial],abort=new AbortController();
  const call=async(op,pool,data)=>{
    calls.push({op,pool,data});
    if(onCall) onCall(op,abort);
    if(op==='yxkc') return {rows:selected};
    if(op==='kxkc') return {rows:[data.kcptdm===target.kcptdm?fresh:other]};
    assert.equal(op,'add');
    assert.deepEqual(Object.keys(data).sort(),['kcmc','kcrwdm']);
    if(reply instanceof Error) throw reply;
    if(verify && reply.code===0) selected.push(items.find(x=>x.kcrwdm===data.kcrwdm));
    return reply;
  };
  return {calls,selected,events,abort,adds:()=>calls.filter(c=>c.op==='add').length,
    run:()=>C.run({items,call,rounds,pause,rate,clock:()=>0,signal:abort.signal,update:(c,state,msg)=>events.push({c,state,msg})})};
}
test('同名旧课保持不变，冲突只提交一次，不强制确认',async()=>{
  const old=[{...other,kcmc:target.kcmc},{...other,kcmc:target.kcmc,kcrwdm:'102'}];
  const f=setup({initial:old,rounds:5,reply:{code:-2,message:'与 您的《程序设计》上课时间有冲突'}});
  await f.run();assert.equal(f.adds(),1);assert.deepEqual(f.selected,old);assert.equal(f.events.at(-1).state,'已跳过');
});
test('已选任务码数字和字符串一致，直接跳过',async()=>{
  const f=setup({initial:[{kcrwdm:100}]});await f.run();assert.equal(f.adds(),0);assert.equal(f.events.at(-1).state,'已在课表');
});
test('同一课程多个班不能同时提交',async()=>{
  await assert.rejects(setup({items:[target,{...target,kcrwdm:'102'}]}).run(),/只能/);
});
test('成功后必须按标识查到课表',async()=>{
  const f=setup();await f.run();assert.equal(f.adds(),1);assert.equal(f.events.at(-1).state,'已选上');assert.equal(f.calls.at(-1).op,'yxkc');
});
test('提交成功但查不到，终止剩余任务',async()=>{
  const f=setup({items:[target,other],verify:false});await assert.rejects(f.run(),/核对/);assert.equal(f.adds(),1);assert.equal(f.events.at(-1).state,'待核对');
});
test('登录过期停止后续提交',async()=>{
  const f=setup({items:[target,other],reply:{code:-401}});await assert.rejects(f.run(),/登录/);assert.equal(f.adds(),1);
});
test('响应超时不重复提交',async()=>{
  const f=setup({rounds:5,reply:Error('超时')});await assert.rejects(f.run(),/超时/);assert.equal(f.adds(),1);assert.equal(f.events.at(-1).state,'待核对');
});
test('查询余量时停止，此后没有写请求',async()=>{
  const f=setup({onCall:(op,a)=>{if(op==='kxkc') a.abort();}});await f.run();assert.equal(f.adds(),0);
});
test('提交期间停止，仍核对已发请求，不发下一单',async()=>{
  const f=setup({items:[target,other],onCall:(op,a)=>{if(op==='add') a.abort();}});await f.run();assert.equal(f.adds(),1);assert.equal(f.calls.at(-1).op,'yxkc');
});
test('满员只复查，限制轮数与等待时间',async()=>{
  const delays=[];const f=setup({fresh:{...target,jxbrs:1},rounds:3,pause:async n=>delays.push(n)});
  await f.run();assert.equal(f.adds(),0);assert.deepEqual(delays,[1000,1000]);assert.equal(f.calls.filter(c=>c.op==='kxkc').length,3);
});
test('等待中停止取消下一轮',async()=>{
  const f=setup({fresh:{...target,jxbrs:1},rounds:3,pause:async()=>f.abort.abort()});
  await f.run();assert.equal(f.calls.filter(c=>c.op==='kxkc').length,1);
});
test('未知人数与教师变动都不提交',async()=>{
  for(const change of [{jxbrs:null},{pkrs:'1?'},{teaxms:'李老师'}]){
    const f=setup({fresh:{...target,...change}});await f.run();assert.equal(f.adds(),0);
  }
});
test('拒绝空值、布尔值等异常状态码',()=>{
  for(const code of [null,undefined,false,'',{},'OK']) assert.throws(()=>C.codeOf({code}));
  assert.equal(C.codeOf({code:'-2'}),-2);
});
test('查询失败不能当作空课表',async()=>{
  await assert.rejects(C.selected(async()=>({code:-401,rows:[]})),/查询失败/);
  await assert.rejects(C.selected(async()=>({})),/有效课程/);
});
test('重复分页时终止查询',async()=>{
  await assert.rejects(C.pages(async()=>({rows:Array(50).fill(target)}),'kxkc','08',{}),/重复/);
});
test('远端未确认的业务错误不自动循环',async()=>{
  const f=setup({rounds:5,reply:{code:-1,message:'超过学分上限'}});await f.run();assert.equal(f.adds(),1);assert.equal(f.events.at(-1).state,'未选上');
});
