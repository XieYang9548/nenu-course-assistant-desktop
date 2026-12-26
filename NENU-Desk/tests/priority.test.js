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
test('一次同意后两组独立冲突依次换课，无授权、同级或多重冲突保留原课',async()=>{
  const second={...old,kcrwdm:'003',kcptdm:'other',xqjc:'周四1-2节'};
  const next={...target,kcrwdm:'004',kcptdm:'other-new',xqjc:'周四1-2节'};
  for(const kind of ['enabled','disabled','equal','multiple']) {
    let rows=[old,second];
    if(kind==='multiple') rows.push({...old,kcrwdm:'005'},{...second,kcrwdm:'006'});
    const actions=[];
    await C.run({items:[target,next],priorities:kind==='equal'?new Map():new Map([['002',3],['004',3]]),
      autoSwap:kind!=='disabled',rounds:1,signal:new AbortController().signal,
      pause:async()=>{},update:()=>{},call:async(op,pool,data)=>{
        if(op==='yxkc')return {rows:rows.filter(x=>x.pool===pool)};
        if(op==='kxkc')return {rows:[target,next].filter(x=>x.kcptdm===data.kcptdm)};
        actions.push(op+' '+data.kcrwdm);
        if(op==='cancel')rows=rows.filter(x=>x.kcrwdm!==data.kcrwdm);
        else rows.push([target,next].find(x=>x.kcrwdm===data.kcrwdm));
        return {code:0};
      }});
    assert.deepEqual(actions,kind==='enabled'?['cancel 001','add 002','cancel 003','add 004']:[]);
  }
});
test('最后一轮异步加入的课程获得完整轮数并共用速率限制',async()=>{
  const first={...target,jxbrs:30},second={...first,kcrwdm:'003',kcptdm:'other'};
  for(const rounds of [1,3]) {
    let now=0,round=0;
    const queue=[],seen=[];
    await C.run({items:[first],rounds,rate:2,signal:new AbortController().signal,
      clock:()=>now,pause:async ms=>{now+=ms;},update:()=>{},onRound:n=>round=n,
      takeNew:()=>queue.splice(0),call:async(op,pool,data)=>{
        if(op==='yxkc') return {rows:[]};
        assert.equal(op,'kxkc');
        seen.push([data.kcptdm,now]);
        if(round===rounds) queue.push({course:second,level:3});
        return {rows:[data.kcptdm==='other'?second:first]};
      }});
    assert.deepEqual(seen,Array.from({length:rounds*2},(_,i)=>[i<rounds?'new':'other',500*i]));
  }
});
test('运行中加入高优先级课程仅在同意自动换课后可退原课',async()=>{
  for(const autoSwap of [false,true]) {
    let rows=[old];
    const actions=[],queue=[{course:target,level:3}];
    await C.run({items:[old],autoSwap,rounds:1,signal:new AbortController().signal,
      pause:async()=>{},update:()=>{},takeNew:()=>queue.splice(0),call:async(op,pool,data)=>{
        if(op==='yxkc') return {rows:rows.filter(c=>c.pool===pool)};
        if(op==='kxkc')return {rows:[target]};
        actions.push(op);rows=op==='cancel'?[]:[target];return {code:0};
      }});
    assert.deepEqual(actions,autoSwap?['cancel','add']:[]);
  }
});
test('高优先级未到选课时间，低优先级选上后不能因有余量提前退课',async()=>{
  const low={...old,jxbrs:1,pkrs:2},actions=[];
  let rows=[],round=0;
  await C.run({items:[low,target],priorities:levels,rounds:5,autoSwap:true,
    signal:new AbortController().signal,pause:async()=>{},onRound:n=>round=n,update:()=>{},
    call:async(op,pool,data)=>{
      if(op==='yxkc')return {rows:rows.filter(x=>x.pool===pool)};
      if(op==='kxkc')return {rows:[pool===low.pool?low:target]};
      actions.push([round,op,data.kcrwdm]);
      if(op==='cancel')rows=[];
      else if(pool===target.pool && round<=3)return {code:-1,message:'不在选课时间'};
      else if(pool===target.pool && rows.length)return {code:-1,message:'上课时间有冲突'};
      else rows.push(pool===target.pool?target:low);
      return {code:0};
    }});
  assert.deepEqual(actions,[[1,'add','002'],[1,'add','001'],[2,'add','002'],[3,'add','002'],
    [4,'add','002'],[5,'cancel','001'],[5,'add','002']]);
});
test('退课前的临时查询失败可重试，退课后读超时绝不自动重复退课',async()=>{
  let drops=0,reads=0;
  await assert.rejects(C.run({items:[target],priorities:levels,rounds:0,autoSwap:true,
    signal:new AbortController().signal,pause:async()=>{},update:()=>{},onRound:n=>assert.ok(n<=3),
    call:async(op,pool)=>{
      if(op==='yxkc') {
        if(drops)throw Error('响应超时');
        return {rows:pool===old.pool?[old]:[]};
      }
      if(op==='kxkc'){
        if(++reads===2) return {code:-1,message:'选课尚未开放'};
        if(reads===4) throw Error('请求超时');
        return {rows:[target]};
      }
      assert.equal(op,'cancel');drops++;return {code:0};
    }}),/退选异常/);
  assert.equal(drops,1);assert.equal(reads,6);
});
const sports=[
  {jxbmc:'羽毛球',xqjc:'周二7-8节'},
  {jxbmc:'网球',xqjc:'周四7-8节'},
  {jxbmc:'排球',xqjc:'周一5-6节'}
].map((x,i)=>({...x,pool:'08',kcmc:'体育4',kcptdm:'PE',kcbh:'PE004',kcrwdm:String(i+1),pkrs:30,jxbrs:20}));
async function chooseSport(opts={}) {
  const calls=[],states=new Map(),inbox=[];
  let round=0,rows=opts.selected||[];
  await C.run({items:opts.items||sports,rounds:3,signal:new AbortController().signal,
    priorities:opts.levels||new Map([['1',1],['2',3]]),pause:async()=>{},onRound:n=>round=n,
    autoSwap:!!opts.autoSwap,takeNew:()=>inbox.splice(0),
    update:(c,label)=>{if(c)states.set(c.kcrwdm,label);},
    call:async(op,pool,data)=>{
      if(op==='yxkc')return {rows:rows.filter(x=>x.pool===pool)};
      if(op==='kxkc'){
        if(opts.live && round===1 && !inbox.length) inbox.push({course:sports[1],level:3});
        return {rows:sports.map(x=>({...x,jxbrs:opts.full?.(x.kcrwdm,round)?30:20}))};
      }
      calls.push(op+' '+data.kcrwdm);
      if(op==='cancel')rows=rows.filter(x=>x.kcrwdm!==data.kcrwdm);
      else {
        if(opts.reject && data.kcrwdm==='2' && round===1)return {code:-1,message:'选课失败'};
        const chosen=sports.find(x=>x.kcrwdm===data.kcrwdm);
        rows.push(opts.sparse?{pool,kcrwdm:chosen.kcrwdm}:chosen);
      }
      return {code:0};
    }});
  return {calls,states};
}
test('同课三班优先级独立，回查仅有教学任务码也只选一次',async()=>{
  const f=await chooseSport({sparse:true});
  assert.deepEqual(f.calls,['add 2']);
  assert.equal(f.states.get('2'),'已选上');
  for(const key of ['1','3'])assert.equal(f.states.get(key),'已选其他班');
  assert.deepEqual((await chooseSport({levels:new Map()})).calls,['add 1']);
});
test('首选满员或明确失败时尝试备选，未授权自动换课则保留备选',async()=>{
  const full=(id,n)=>id==='2'&&n===1;
  assert.deepEqual((await chooseSport({full})).calls,['add 3']);
  assert.deepEqual((await chooseSport({reject:true})).calls,['add 2','add 3']);
});
test('授权后只换池内同课候选班，首选有位前不退，跨时段不动池外已选班',async()=>{
  const opts={autoSwap:true};
  assert.deepEqual((await chooseSport({...opts,full:(id,n)=>id==='2'&&n===1})).calls,['add 3','cancel 3','add 2']);
  assert.deepEqual((await chooseSport({...opts,full:id=>id==='2'})).calls,['add 3']);
  assert.deepEqual((await chooseSport({...opts,items:[sports[1]],selected:[sports[0]]})).calls,[]);
  assert.deepEqual((await chooseSport({...opts,selected:[sports[0]],levels:new Map()})).calls,[]);
});
test('同一授权下同课高优先级可替换低优先级，同级及低优先级不能反向替换',async()=>{
  for(const selected of sports) {
    const f=await chooseSport({autoSwap:true,selected:[selected]});
    assert.deepEqual(f.calls,selected===sports[1]?[]:['cancel '+selected.kcrwdm,'add 2']);
  }
  const sameRank=await chooseSport({autoSwap:true,selected:[sports[2]],levels:new Map()});
  assert.deepEqual(sameRank.calls,[]);
  const highHeld=await chooseSport({autoSwap:true,selected:[sports[1]],items:[sports[1],sports[2]]});
  assert.deepEqual(highHeld.calls,[]);
});
test('运行中加入同课高优先级班，从下一轮优先检查',async()=>{
  const f=await chooseSport({items:[sports[0]],live:true,full:(_,n)=>n===1});
  assert.deepEqual(f.calls,['add 2']);
});
test('同级满员班后来放位，已选班不变，不发出任何退选请求',async()=>{
  for(const level of [1,2,3]) {
    const f=await chooseSport({items:[sports[0],sports[1]],autoSwap:true,
      levels:new Map([['1',level],['2',level]]),full:(id,n)=>id==='1'&&n===1});
    assert.deepEqual(f.calls,['add 2']);
    assert.equal(f.states.get('1'),'已选其他班');
  }
});
test('退选前最后一次核对时优先级变为同级，不提交退课',async()=>{
  const current=new Map(levels),writes=[];
  const result=await P.exchange({pair:{low:old,high:target},target,levels:current,api:C,
    signal:new AbortController().signal,update(){},onSchedule(){},call:async(op,pool)=>{
      if(op==='yxkc')return {rows:pool===old.pool?[old]:[]};
      if(op==='kxkc'){current.set('001',3);return {rows:[target]};}
      writes.push(op);
    }});
  assert.ok(result.skip);assert.deepEqual(writes,[]);
});
test('换课只读核对最多两个池并发，退课成功后只回查原池，刷新界面前立即申请',async()=>{
  let active=0,peak=0,rows=[old];
  const events=[];
  await C.run({items:[target],priorities:levels,autoSwap:true,rate:0.1,rounds:1,
    signal:new AbortController().signal,pause:async()=>events.push('pause'),
    onSchedule:()=>events.push('render'),update:(_,label)=>events.push(label),
    call:async(op,pool)=>{
      events.push(op+' '+pool);
      if(op==='yxkc'){
        peak=Math.max(peak,++active);
        await new Promise(resolve=>setImmediate(resolve));
        active--;return {rows:rows.filter(x=>x.pool===pool)};
      }
      assert.equal(active,0);
      if(op==='kxkc')return {rows:[target]};
      rows=op==='cancel'?[]:[target];
      return {code:0};
    }});
  assert.equal(peak,2);
  const at=events.indexOf('cancel 02');
  assert.deepEqual(events.slice(at,at+3),['cancel 02','yxkc 02','add 08']);
  assert.ok(!events.includes('pause'));
  assert.equal(events.at(-1),'已选上');
});
test('并发核对时有一个池失败，等待另一池返回并禁止退课',async()=>{
  let finished=false;
  const ops=[];
  await assert.rejects(C.run({items:[target],priorities:levels,autoSwap:true,rounds:1,
    signal:new AbortController().signal,update(){},call:async(op,pool)=>{
      ops.push(op+' '+pool);
      if(pool==='02') throw Error('课表读取失败');
      await new Promise(resolve=>setImmediate(resolve));
      finished=true;return {rows:[]};
    }}),/课表读取失败/);
  assert.equal(finished,true);assert.deepEqual(ops,['yxkc 02','yxkc 06']);
});
