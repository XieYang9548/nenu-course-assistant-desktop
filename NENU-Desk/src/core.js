// The same state machine is used by the desktop app and the offline tests.
const Courses = (() => {
  const preference=typeof module==='undefined'?Priority:require('./priority');
  const pools = new Map([['02','本部专业'],['06','本部公共'],['07','净月专业'],['08','净月公共']]);
  const id = v => String(v ?? '').trim();
  const equal = (a,b) => !!id(a) && id(a) === id(b);
  const sameClass = (a,b) => equal(a.kcrwdm,b.kcrwdm);
  const sameCourse = (a,b) => sameClass(a,b) || equal(a.kcbh,b.kcbh) || equal(a.kcptdm,b.kcptdm);
  // Some selected-list responses only include the teaching task ID.
  function matchesCourse(row,course,candidates) {
    return sameCourse(row,course) || candidates.some(x=>sameClass(x,row) && sameCourse(x,course));
  }
  const count = n => /^\d+$/.test(id(n)) && Number.isSafeInteger(Number(n)) ? Number(n) : null;
  function seats(row) {
    const max=count(row.pkrs), used=count(row.jxbrs);
    return max===null || used===null ? null : Math.max(0,max-used);
  }
  function codeOf(reply) {
    const v=reply?.code;
    if(!['number','string'].includes(typeof v) || !/^-?\d+$/.test(String(v)) || !Number.isSafeInteger(Number(v)))
      throw Error('教务响应缺少有效状态码，请检查登录并核对课表');
    return Number(v);
  }
  const messageOf=d=>String(d?.message||d?.msg||'').trim();
  const restricted=msg=>/学分|限选|超限|权限|重复|已选过|已选中|已选该|资格|先修|停开|禁选|不可选课对象|不符合|不满足|年级限制|专业限制|验证码/.test(msg);
  function outsideWindow(msg) {
    if(/冲突|确认|登录|会话|频繁|限流|请求过多/.test(msg)||restricted(msg)) return false;
    const text=msg.replace(/\s+/g,'');
    return /(?:不在|不属于|不是|未到|没到|尚未到|未进入|非).{0,14}选课(?:的)?(?:时间|时段|阶段|期间|期)|选课.{0,12}(?:未开始|没开始|未到|未开放|未开启|未开通|不在开放时间|已结束)|未开放|未开始选课/.test(text);
  }
  class WindowClosed extends Error {}
  class TemporaryReadFailure extends Error {}
  function rowsOf(d) {
    const code=d && typeof d==='object' && 'code' in d?codeOf(d):null;
    const msg=messageOf(d);
    if(Math.abs(code)===429 || /限流|请求过多|频繁/.test(msg)) throw Error('教务系统限流，请稍后降低尝试频率再启动');
    if(Math.abs(code)===401 || /未登录|会话过期|登录失效/.test(msg)) throw Error('教务查询失败，请检查登录状态');
    if(outsideWindow(msg) && (code<0 || !d?.rows?.length)) throw new WindowClosed(msg);
    if(code<0 && /繁忙|稍后|查询失败|服务异常|系统异常/.test(msg) && !restricted(msg))
      throw new TemporaryReadFailure(msg);
    if(code<0) throw Error(msg || '教务查询失败，请检查登录状态');
    if(!Array.isArray(d?.rows) || d.rows.some(r=>!r || typeof r!=='object' || Array.isArray(r)))
      throw new TemporaryReadFailure('没有收到有效课程列表，请检查登录状态');
    return d.rows;
  }
  async function pages(call,op,pool,params,stopped=()=>false) {
    const rows=[], seen=new Set();
    const size=op==='hzkc'?60:50;
    for(let page=1;page<=40;page++) {
      if(stopped()) return [];
      const d=await call(op,pool,{...params,page:String(page),rows:String(size)});
      const list=rowsOf(d);
      const signature=JSON.stringify(list.map(r=>[r.kcptdm,r.kcrwdm,r.kcbh]));
      if(seen.has(signature)) throw Error('教务系统重复返回同一页，请缩小查询范围');
      seen.add(signature);
      rows.push(...list.map(row=>({...row,pool})));
      const total=count(d.total);
      if(total!==null && rows.length>=total) return rows;
      if(total===null && list.length<size) return rows;
      if(!list.length) throw Error('课程列表不完整，请稍后重新查询');
    }
    throw Error('返回课程过多，请缩小查询范围');
  }
  async function selected(call,stopped=()=>false,review=false) {
    const list=[],sources=[...pools.keys()],width=review?2:1;
    for(let i=0;i<sources.length;i+=width) {
      if(stopped()) return [];
      const batch=sources.slice(i,i+width);
      // Drain both reads before returning an error, so no write can race a late response.
      const results=await Promise.allSettled(batch.map(pool=>pages(call,'yxkc',pool,{},stopped)));
      const failed=results.find(r=>r.status==='rejected');
      if(failed) throw failed.reason;
      for(const row of results.flatMap(r=>r.value)) {
        if(!id(row.kcrwdm)) throw Error('已选记录缺少教学班标识，请到教务系统核对');
        const known=list.find(x=>sameClass(x,row));
        const origin=pools.has(id(row.xklxdm))?id(row.xklxdm):row.pool;
        if(!known) list.push({...row,pool:origin});
        else if(known.pool!==origin || !preference.compatible(known,{...row,pool:origin})) known.ambiguousPool=true;
      }
    }
    return list;
  }
  async function detail(call,c,stopped) {
    if(!id(c.kcptdm) || !pools.has(c.pool)) throw Error('缺少课程标识');
    const rows=await pages(call,'kxkc',c.pool,{kcptdm:id(c.kcptdm),hasme:'0'},stopped);
    return rows.map(row=>{
      if(row.kcptdm && !equal(row.kcptdm,c.kcptdm)) throw Error('教学班与课程不匹配，请重新查询');
      return {...row,kcptdm:c.kcptdm,kcmc:row.kcmc||c.kcmc,kcbh:row.kcbh||c.kcbh,xf:row.xf??c.xf};
    });
  }
  function validate(items) {
    if(!items.length) throw Error('请先加入教学班');
    items.forEach((c,i)=>{
      if(!pools.has(c.pool)||!id(c.kcrwdm)||!id(c.kcmc)||!id(c.kcptdm)) throw Error('教学班信息不完整');
      if(items.slice(0,i).some(x=>sameClass(x,c))) throw Error('该教学班已在预选池中');
    });
  }
  function wait(ms,signal) {
    return new Promise(resolve=>{
      if(signal.aborted) return resolve();
      const timer=setTimeout(finish,ms);
      function finish(){clearTimeout(timer);signal.removeEventListener('abort',finish);resolve();}
      signal.addEventListener('abort',finish,{once:true});
    });
  }
  async function run({items,rounds=0,rate=1,call,signal,update,pause=wait,clock=()=>performance.now(),
                      onSchedule=()=>{},onRound=()=>{},onAttempt=()=>{},priorities=new Map(),approved=[],autoSwap=false,takeNew=()=>[],waitForNew=null}) {
    validate(items);
    if(![0,1,3,5].includes(rounds)) throw Error('检查轮数无效');
    if(!Number.isFinite(rate)||rate<0.1||rate>5) throw Error('请设置每秒 0.1 至 5 次尝试');
    const stopped=()=>signal.aborted;
    const levels=new Map(priorities),retired=new Set();
    const rank=c=>preference.rank(c,levels);
    const order=(a,b)=>rank(b)-rank(a);
    const included=items.map(c=>({...c}));
    const related=(row,c)=>matchesCourse(row,c,included);
    // The same one-run consent covers alternate sections in the pool, even on different days.
    const canSwitch=(row,c)=>autoSwap && !sameClass(row,c) && rank(c)>rank(row)
      && included.some(x=>sameClass(x,row) && x.pool===row.pool && sameCourse(x,c)
        && ['kcbh','kcptdm'].every(k=>!id(row[k])||!id(x[k])||equal(row[k],x[k])));
    let pending=[...included].sort(order);
    const firstRound=new Map();
    const grants=approved.map(p=>({high:{...p.high},low:{...p.low}}));
    const limit=rounds||Infinity,interval=1000/rate;
    let existing=[],lastSync=-Infinity,nextCheck=-Infinity;
    const reconcile=new Set(),closedApplications=new Set();
    function markOther(c,other) {
      update(c,'已选其他班','已保留同课的「'+(other.jxbmc||other.kcrwdm)+'」，跳过当前教学班');
    }
    function defer(c,next,pass,msg,closed) {
      if(pass>=limit) {
        update(c,'未选上',msg+'，已达到设置轮数');return;
      }
      next.push(c);
      update(c,closed?'等待开放':'待重试',msg+'，下一轮按优先级重新检查');
    }
    function retryRead(e,c,next,pass,start) {
      if(e.afterWrite) throw e;
      if(e instanceof WindowClosed) {
        nextCheck=Math.max(nextCheck,start+interval);
        defer(c,next,pass,e.message,true);return;
      }
      if(pass===limit || !(e instanceof TemporaryReadFailure ||
        /网络异常|请求超时|响应超时|HTTP 50[0234]|Failed to fetch|NetworkError/.test(e.message))) throw e;
      next.push(c);nextCheck=clock()+10000;
      update(c,'待重试','只读查询失败，暂停 10 秒后继续 · '+e.message);
    }
    for(let round=1;pending.length && !stopped();round++) {
      onRound(round,pending.length);
      const next=[];
      for(const c of pending) {
        if(stopped()) return;
        if(retired.has(id(c.kcrwdm))) continue;
        const pass=round-(firstRound.get(id(c.kcrwdm))||1)+1;
        let pair;
        // One shared clock for all classes. Do not catch up with bursts after slow responses.
        const gap=nextCheck-clock();
        if(gap>0) await pause(Math.ceil(gap),signal);
        if(stopped()) return;
        let rows;
        const checkStart=clock();
        try {
          // A failed submission may already have taken effect. Recheck before trying its sibling.
          const checkSibling=included.some(x=>reconcile.has(id(x.kcrwdm)) && !sameClass(x,c) && sameCourse(x,c));
          if(checkSibling || clock()-lastSync>=30000) {
            update(null,'检查中','正在核对已选课表');
            existing=await selected(call,stopped,autoSwap);
            if(stopped()) return;
            lastSync=clock();reconcile.clear();
            onSchedule([...existing]);
          }
          if(existing.some(x=>sameClass(x,c))) {
            update(c,'已在课表','该教学班已选，跳过申请');continue;
          }
          const other=existing.find(x=>related(x,c));
          const blocked=existing.filter(x=>preference.conflict(x,c)||canSwitch(x,c));
          if(blocked.length===1) {
            pair=autoSwap?preference.plans([c],existing,levels,canSwitch)[0]:
              grants.find(p=>sameClass(p.high,c)&&sameClass(p.low,blocked[0])&&rank(c)>rank(blocked[0]));
          }
          if(other && (!pair || !sameClass(pair.low,other) || closedApplications.has(id(c.kcrwdm))
            || existing.some(x=>!sameClass(x,other)&&related(x,c)))) {
            markOther(c,other);continue;
          }
          if(blocked.length && !pair) {
            update(c,'已跳过','与已选课上课时间冲突，保留原课');continue;
          }
          nextCheck=clock()+interval;
          onAttempt(c);
          update(c,'查询中','核对教学班和实时余量');
          rows=await detail(call,c,stopped);
        } catch(e) {
          if(stopped()) return;
          retryRead(e,c,next,pass,checkStart);continue;
        }
        if(stopped()) return;
        const found=rows.filter(x=>sameClass(x,c));
        const fresh=found[0];
        if(!found.length && !rounds) {
          defer(c,next,pass,'暂未查到教学班，不提交申请',false);continue;
        }
        if(found.length!==1 || ['kcmc','kcbh','teaxms','jxbmc','xqjc'].some(k=>id(c[k]) && !equal(c[k],fresh[k]))) {
          update(c,'已跳过','教学班缺失、重复或信息有变化，请重新查询');continue;
        }
        const free=seats(fresh);
        if(free===null) {
          if(!rounds) defer(c,next,pass,'暂时无法确认名额，不提交申请',false);
          else update(c,'已跳过','无法确认名额');
          continue;
        }
        if(free===0) {
          if(pass<limit) next.push(c);
          update(c,'已满',pass<limit?'满员，继续等待名额':'本轮无余量，未申请');continue;
        }
        const key=id(c.kcrwdm);
        // A free seat alone does not mean the application window has opened.
        // After an explicit time refusal, retry without dropping a newly selected fallback.
        if(pair && !closedApplications.has(key)) {
          let swap;
          try {
            swap=await preference.exchange({pair,target:c,levels,api:Courses,call,signal,update,onSchedule,canSwitch});
          } catch(e) {
            if(stopped() && !e.afterWrite) return;
            retryRead(e,c,next,pass,checkStart);continue;
          }
          if(swap.retry && pass<limit) next.push(c);
          if(swap.after) existing=swap.after;
          if(swap.removed) {
            retired.add(id(swap.removed.kcrwdm));
            if(included.some(x=>sameClass(x,swap.removed))) update(swap.removed,'已换出','已由高优先级课程替换，本次不再申请');
          }
          if(swap.restored) throw Error('换课未成功，已恢复原课，停止后续任务');
          continue;
        }
        if(reconcile.has(key)) {
          let after;
          try {after=await pages(call,'yxkc',c.pool,{},stopped);}
          catch(e) {
            if(stopped()) return;
            retryRead(e,c,next,pass,checkStart);continue;
          }
          if(stopped()) return;
          const present=after.find(x=>related(x,c));
          if(present) {
            existing.push(present);onSchedule([...existing]);
            if(sameClass(present,c)) update(c,'已在课表','已经核实该班在课表内，不再申请');
            else markOther(c,present);
            continue;
          }
          reconcile.delete(key);
        }
        if(stopped()) return;
        update(c,'提交中','发送一次普通选课申请');
        let d,code;
        try {
          d=await call('add',c.pool,{kcrwdm:id(c.kcrwdm),kcmc:id(c.kcmc)});
          code=codeOf(d);
        } catch(e) {
          update(c,'待核对','提交结果未知，请先核对已选课表');
          throw e;
        }
        const msg=messageOf(d);
        if(Math.abs(code)===401 || /登录|会话过期/.test(msg)) {
          update(c,'登录失效','请重新连接教务系统'); throw Error('登录失效，已停止');
        }
        if(Math.abs(code)===429 || /频繁|限流|请求过多/.test(msg)) {
          update(c,'已暂停','教务系统限制请求频率');
          throw Error('教务系统限流，请稍后降低尝试频率再启动');
        }
        const closed=outsideWindow(msg);
        if(!closed && (code===-2 || /冲突|确认/.test(msg))) {
          if(pair && closedApplications.has(key) && code<0 && /上课时间.*冲突/.test(msg) && !/确认/.test(msg)) {
            closedApplications.delete(key);
            defer(c,next,pass,'已返回上课时间冲突，保留原课',false);
          } else update(c,'已跳过',msg||'需要额外确认，已跳过');
          continue;
        }
        if(code<0 || closed) {
          if(restricted(msg) || (!closed && /不允许|禁止|不存在|已取消|无效/.test(msg)) || Math.abs(code)===403) {
            update(c,'未选上',msg||'无选课权限');continue;
          }
          reconcile.add(key);
          if(closed) closedApplications.add(key);
          else if(/繁忙|稍后/.test(msg)) nextCheck=clock()+30000;
          defer(c,next,pass,msg||'选课失败',closed);
          continue;
        }
        // Check an in-flight submission even when Stop was clicked. Never repeat it.
        let verified;
        try {
          const after=await pages(call,'yxkc',c.pool,{});
          verified=after.find(x=>sameClass(x,c));
        } finally {
          if(!verified) update(c,'待核对','未在课表中确认，请到教务系统核对');
        }
        if(!verified) throw Error('提交结果待核对，已停止');
        existing.push(verified);
        onSchedule([...existing]);
        update(c,'已选上','已在课表中核实');
      }
      if(stopped()) return;
      // Additions join at a round boundary and share the existing rate limiter.
      let additions=takeNew();
      pending=next.filter(c=>!retired.has(id(c.kcrwdm)));
      // An empty live queue sleeps until an addition or Stop. Never replay completed items.
      while(!rounds && waitForNew && !pending.length && !additions.length) {
        await waitForNew(signal);
        if(stopped()) return;
        lastSync=-Infinity;
        additions=takeNew();
      }
      for(const {course,level} of additions) {
        validate([...included,course]);
        const added={...course};
        if([1,2,3].includes(level)) levels.set(id(added.kcrwdm),level);
        firstRound.set(id(added.kcrwdm),round+1);
        included.push(added);pending.push(added);
      }
      pending.sort(order);
    }
  }
  return {pools,id,sameClass,sameCourse,matchesCourse,seats,codeOf,rowsOf,pages,selected,detail,validate,run};
})();
if(typeof module!=='undefined') module.exports=Courses;
