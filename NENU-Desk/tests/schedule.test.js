const test=require('node:test');
const assert=require('node:assert/strict');
const T=require('../src/timetable');
const C=require('../src/core');
const item={pool:'08',kcrwdm:'A',kcptdm:'PA',kcmc:'课程 A',pkrs:12,jxbrs:12};
const second={...item,kcrwdm:'B',kcptdm:'PB',kcmc:'课程 B'};
test('多日、全角标点、连续与不连续节次',()=>{
  const {events,unknown}=T.parse({xqjc:'星期一 第01，02节；周二 3-4 节<br>周日 5、7节'});
  assert.equal(unknown.length,0);
  assert.deepEqual(events.map(e=>[e.day,e.start,e.end]),[[1,1,2],[2,3,4],[7,5,5],[7,7,7]]);
});
test('按起止周与单双周筛选',()=>{
  const [a,b]=T.parse({xqjc:'第1-8周(单) 星期三 第3-4节;星期四5-6节 2-16周(双)'}).events;
  assert.ok(T.occurs(a,3));assert.ok(!T.occurs(a,2));assert.ok(!T.occurs(a,9));
  assert.ok(T.occurs(b,16));assert.ok(!T.occurs(b,1));
});
test('同一时段不互相遮盖，无法识别的时间保留原文',()=>{
  const {events,unknown}=T.parse({xqjc:'周二3-4节;待安排;周二第4-6节'});
  const blocks=T.groups(events.map((x,index)=>({...x,index})));
  assert.equal(blocks.length,1);assert.equal(blocks[0].entries.length,2);
  assert.deepEqual(unknown,['待安排']);assert.equal(T.parse({}).unknown.length,1);
});
function runner({rate=2,rounds=0,items=[item],response,step=0,stopAt=Infinity}) {
  const abort=new AbortController(),attempts=[],actions=[],tables=[],waits=[];
  let now=0;
  const run=()=>C.run({rate,rounds,items,signal:abort.signal,clock:()=>now,
    pause:async ms=>{now+=ms;waits.push(ms);if(now>=stopAt)abort.abort();},
    onAttempt:c=>{attempts.push([c.kcrwdm,now]);if(attempts.length>100) throw Error('Unexpected loop');},
    onSchedule:rows=>tables.push(rows),update:()=>{},
    call:async(op,pool,data)=>{
      actions.push(op);
      if(op==='kxkc') now+=step;
      return response?.(op,attempts.length,actions)??{rows:op==='kxkc'?items.filter(x=>x.kcptdm===data.kcptdm):[]};
    }});
  return {run,attempts,actions,tables,waits};
}
test('整个池共享每秒两次，按顺序轮流检查，没有每门都乘倍',async()=>{
  const f=runner({items:[item,second],rounds:3});
  await f.run();assert.deepEqual(f.attempts,[['A',0],['B',500],['A',1000],['B',1500],['A',2000],['B',2500]]);
  assert.equal(f.actions.filter(x=>x==='yxkc').length,4);
});
test('持续模式超过 5 轮，先满员、再被抢走，随后抢到并即时更新课表',async()=>{
  let adds=0;
  const f=runner({rate:5,response:(op,n)=>{
    if(op==='kxkc'&&n>=7)return {rows:[{...item,jxbrs:11}]};
    if(op==='add')return ++adds===1?{code:-1,message:'名额已满'}:{code:0};
    if(op==='yxkc'&&adds===2)return {rows:[{...item,xqjc:'周一 3-4 节'}]};
  }});
  await f.run();assert.equal(adds,2);assert.equal(f.attempts.length,8);
  assert.deepEqual(f.attempts.at(-1),['A',1400]);
  assert.equal(f.tables[0].length,0);assert.equal(f.tables.at(-1)[0].xqjc,'周一 3-4 节');
});
test('临时失败后发现该课已选，不重复提交',async()=>{
  const f=runner({response:(op,n,actions)=>{
    if(op==='kxkc')return {rows:[{...item,jxbrs:9}]};
    if(op==='add')return {code:-1,message:'选课失败'};
    if(op==='yxkc'&&actions.includes('add'))return {rows:[item]};
  }});
  await f.run();assert.equal(f.actions.filter(x=>x==='add').length,1);
});
test('慢响应不并发补发，频率可设回每 10 秒一次',async()=>{
  const f=runner({rate:5,rounds:3,step:650});await f.run();
  assert.deepEqual(f.attempts.map(x=>x[1]),[0,650,1300]);
  const slow=runner({rate:.1,rounds:3});await slow.run();assert.deepEqual(slow.waits,[10000,10000]);
});
test('持续抢课中每 30 秒重新核对课表，可在等待时立即停止',async()=>{
  const f=runner({rate:1,stopAt:34000});await f.run();
  assert.equal(f.attempts.length,34);assert.equal(f.tables.length,2);
});
test('遇到限流立即停止，非法速率在请求前拒绝',async()=>{
  const f=runner({response:op=>op==='kxkc'?{rows:[{...item,jxbrs:3}]}:op==='add'?{code:-429}:null});
  await assert.rejects(f.run(),/限流/);assert.equal(f.attempts.length,1);
  for(const rate of [0,-1,6,NaN,Infinity]) {
    const bad=runner({rate});await assert.rejects(bad.run(),/每秒/);assert.equal(bad.actions.length,0);
  }
});
