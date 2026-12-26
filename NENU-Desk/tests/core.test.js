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
test('同课可以添加不同教学班，相同教学任务仍然去重',()=>{
  assert.doesNotThrow(()=>C.validate([target,{...target,kcrwdm:'102'}]));
  assert.throws(()=>C.validate([target,{...target,kcrwdm:100,jxbmc:'别名'}]),/已在预选池/);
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
test('未开放、普通失败按设置轮数反复提交，权限和学分限制不重试',async()=>{
  for(const message of ['当前不在选课时间范围内，请稍后再试','选课尚未开放','还未到本轮选课时间',
    '非选课时段','当前选课未开始','选课失败，操作未成功','申请未成功','']) {
    const f=setup({rounds:5,reply:{code:-1,message}});
    await f.run();
    assert.equal(f.adds(),5,message);
    assert.equal(f.events.at(-1).state,'未选上');
  }
  for(const message of ['没有选课权限','先修不满足','超过学分上限','需要确认','不具备选课资格']) {
    const f=setup({rounds:5,reply:{code:-1,message}});
    await f.run();assert.equal(f.adds(),1,message);
  }
});
test('持续模式经过 1000 轮未开放仍按优先级尝试，成功后休眠，新课唤醒再手动停止',async()=>{
  const signal=new AbortController(),queue=[],added=[],courseList=[target,other];
  const third={...other,kcrwdm:'103',kcptdm:'3',kcbh:'third',kcmc:'新加入'};
  const chosen=[];
  let round=0,now=0,idles=0,closed=0;
  await C.run({items:courseList,rate:5,priorities:new Map([['100',1],['101',3]]),signal:signal.signal,
    clock:()=>now,pause:async ms=>{now+=ms;},onRound:n=>{round=n;assert.ok(n<=1002);},
    update:(c,state)=>{if(state==='等待开放') closed++;},
    waitForNew:async()=>{
      if(++idles===1) {
        assert.equal(chosen.length,2);
        queue.push({course:third,level:3});
      } else signal.abort();
    },takeNew:()=>queue.splice(0),
    call:async(op,pool,d)=>{
      if(op==='yxkc') return {rows:chosen.filter(c=>c.pool===pool)};
      if(op==='kxkc') return {rows:[...courseList,third].filter(x=>x.kcptdm===d.kcptdm)};
      assert.equal(op,'add');
      assert.equal(now,200*added.length);
      added.push(d.kcrwdm);
      if(round<=1000)return {code:-1,msg:'不在选课时间，请稍后再试'};
      chosen.push([...courseList,third].find(c=>c.kcrwdm===d.kcrwdm));
      return {code:0};
    }});
  assert.equal(closed,2000);assert.equal(idles,2);
  assert.deepEqual(added,[...Array(1001).fill(['101','100']).flat(),'103']);
});
test('读课表、查余量、失败后复查遇到未开放均可继续，间隔不被跳过',async()=>{
  let now=0,reads=0,checks=0,adds=0;
  const waits=[],labels=[];
  await C.run({items:[target],rounds:0,signal:new AbortController().signal,clock:()=>now,
    pause:async ms=>{now+=ms;waits.push(ms);},update:(c,state)=>labels.push(state),
    onRound:n=>assert.ok(n<12),call:async(op,pool)=>{
      if(op==='yxkc'){
        if(++reads===1 || reads===6) return {code:-1,message:'当前不在选课时间'};
        return {rows:adds===2?[target]:[]};
      }
      if(op==='kxkc'){
        if(++checks===1)return {code:-1,message:'选课尚未开放'};
        if(checks===2)return {code:-1,message:'系统繁忙'};
        if(checks===3)return {rows:[]};
        if(checks===4)return {rows:[{...target,pkrs:null}]};
        return {rows:[target]};
      }
      assert.equal(op,'add');
      return ++adds===1?{code:-1,message:'申请失败'}:{code:0};
    }});
  assert.equal(adds,2);assert.equal(labels.at(-1),'已选上');
  assert.equal(labels.filter(x=>x==='等待开放').length,3);
  assert.equal(waits[0],1000);assert.ok(waits.includes(10000));
});
test('持续模式在等待开放时可立即停止，限流优先于重试提示',async()=>{
  const f=setup({rounds:0,reply:{code:-1,message:'不在选课时间'},pause:async()=>f.abort.abort()});
  await f.run();assert.equal(f.adds(),1);
  const limited=setup({rounds:0,reply:{code:-429,message:'不在选课时间'}});
  await assert.rejects(limited.run(),/限流/);assert.equal(limited.adds(),1);
});
