const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../src/core');
const P=require('../src/priority');
const old={pool:'02',kcrwdm:'001',kcmc:'原课',kcptdm:'old',jxbdm:'0801',jxbmc:'一班',xqjc:'星期三 7-8 节',zcsm:'1-16周'};
const target={pool:'08',kcrwdm:'002',kcmc:'新课',kcptdm:'new',xqjc:'周三第8-9节',zcsm:'1-16周',pkrs:30,jxbrs:28};
const levels=new Map([['001',1],['002',3]]);
function scenario(options={}) {
  const calls=[],states=[],views=[];
  const abort=new AbortController();
  let rows=options.rows||[old],checks=0;
  const approved=options.approved||P.plans([target],[old],levels);
  async function call(op,pool,data) {
    if(op==='yxkc') return {rows:rows.filter(c=>c.pool===pool)};
    if(op==='kxkc') {
      checks++;
      if(checks===2&&options.stop) abort.abort();
      return {rows:[checks===2?{...target,...options.changed}:target]};
    }
    calls.push([op,pool,data.kcrwdm]);
    if(op==='cancel') {
      assert.deepEqual(data,{kcrwdm:'001',kcmc:'原课',jxbdm:'0801',target:'002'});
      if(options.rejectDrop)return {code:-1,message:'不能退课'};
      if(!options.stillHere) rows=rows.filter(c=>c.kcrwdm!==old.kcrwdm);
      if(options.stopAfter) abort.abort();
      return {code:0};
    }
    assert.equal(op,'add');
    if(data.kcrwdm===target.kcrwdm && options.timeout) throw Error('响应超时');
    if(options.rejectNew && (data.kcrwdm===target.kcrwdm||options.rejectRestore))return {code:-1,message:'已满'};
    rows.push(data.kcrwdm===target.kcrwdm?target:old);return {code:0};
  }
  return {calls,states,views,run:()=>C.run({items:options.items||[target],priorities:options.levels||levels,
    approved,call,rounds:1,signal:abort.signal,update:(c,label)=>states.push(label),onSchedule:list=>views.push(list.map(P.key)),pause:async()=>{}})};
}
test('正确区分相交、相邻、单双周和不同周次',()=>{
  assert.ok(P.conflict(old,target));
  assert.ok(!P.conflict({...old,xqjc:'周三6-7节'},target));
  assert.ok(!P.conflict({...old,zcsm:'单周'},{...target,zcsm:'双周'}));
  assert.ok(!P.conflict({...old,zcsm:'第1-5周'},{...target,zcsm:'6-16周'}));
  assert.ok(!P.conflict({...old,zcsm:'1-5'},{...target,zcsm:'6-16'}));
  assert.equal(P.plans([target],[{...old,zcsm:'17-2周'}],levels).length,0);
  assert.equal(P.plans([target],[{...old,ambiguousPool:true}],levels).length,0);
});
test('同级、低级、未勾选、身份变化或多个冲突都不能退',async()=>{
  for(const opts of [{levels:new Map()},{levels:new Map([['001',3],['002',1]])},{approved:[]},
    {rows:[{...old,jxbdm:'999'}]},{rows:[old,{...old,kcrwdm:'003'}]},{rows:[{...old,kcrwdm:'003'}]}]) {
    const f=scenario(opts);await f.run();assert.deepEqual(f.calls,[]);
  }
});
test('已授权换课先核对原课和余量，只退指定池中的目标班',async()=>{
  const f=scenario({rows:[old,{...old,kcrwdm:'003',xqjc:'星期四 1-2 节'}]});
  await f.run();assert.deepEqual(f.calls,[['cancel','02','001'],['add','08','002']]);
  assert.deepEqual(f.views.at(-1),['003','002']);
});
test('复查发现新课已满、容量不确定、教师变动或用户点停止时不退课',async()=>{
  for(const opts of [{changed:{jxbrs:30}},{changed:{jxbrs:null}},{changed:{teaxms:'新教师'}},{stop:true}]) {
    const f=scenario(opts);await f.run();assert.deepEqual(f.calls,[]);
  }
});
test('退选被拒绝或仍在课表时不提交新课',async()=>{
  for(const opts of [{rejectDrop:true},{stillHere:true},{stopAfter:true}]) {
    const f=scenario(opts);await assert.rejects(f.run(),/核对/);assert.equal(f.calls.length,1);
  }
});
test('新课失败后仅恢复一次并回查，恢复也失败时提示人工介入',async()=>{
  for(const rejectRestore of [false,true]) {
    const f=scenario({rejectNew:true,rejectRestore});
    await assert.rejects(f.run(),rejectRestore?/未恢复/:/已恢复原课/);
    assert.deepEqual(f.calls.map(x=>x[2]),['001','002','001']);
    assert.deepEqual(f.views.at(-1),rejectRestore?[]:['001']);
  }
});
test('提交结果未知时停止，不盲目补选',async()=>{
  const f=scenario({timeout:true});await assert.rejects(f.run(),/核对/);
  assert.equal(f.calls.length,2);assert.equal(f.states.at(-1),'待核对');
});
test('预选池优先级排序，同池被换出的低优先级课不再申请',async()=>{
  const f=scenario({items:[old,target]});await f.run();
  assert.deepEqual(f.calls.map(x=>x[2]),['001','002']);assert.ok(f.states.includes('已换出'));
});
test('两班都在池中，先抢到低优先级，后续出现余量才换为高优先级',async()=>{
  const rows=[],actions=[];
  const low={...old,pkrs:30,jxbrs:20};
  const items=[low,target];
  let highChecks=0;
  const approved=P.plans(items,[],levels);
  assert.ok(approved[0].conditional);
  await C.run({items,priorities:levels,approved,rounds:3,signal:new AbortController().signal,
    pause:async()=>{},update:()=>{},call:async(op,pool,data)=>{
      if(op==='yxkc') return {rows:rows.filter(c=>c.pool===pool)};
      if(op==='kxkc') return {rows:[pool===old.pool?low:{...target,jxbrs:++highChecks===1?30:29}]};
      actions.push(op+' '+data.kcrwdm);
      if(op==='cancel') rows.pop();
      else rows.push(pool===low.pool?low:target);
      return {code:0};
    }});
  assert.deepEqual(actions,['add 001','cancel 001','add 002']);
  assert.deepEqual(rows.map(P.key),['002']);
});
