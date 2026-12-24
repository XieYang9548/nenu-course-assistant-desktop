// The same state machine is used by the desktop app and the offline tests.
const Courses = (() => {
  const preference=typeof module==='undefined'?Priority:require('./priority');
  const pools = new Map([['02','本部专业'],['06','本部公共'],['07','净月专业'],['08','净月公共']]);
  const id = v => String(v ?? '').trim();
  const equal = (a,b) => !!id(a) && id(a) === id(b);
  const sameClass = (a,b) => equal(a.kcrwdm,b.kcrwdm);
  const sameCourse = (a,b) => sameClass(a,b) || equal(a.kcbh,b.kcbh) || equal(a.kcptdm,b.kcptdm);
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
  function rowsOf(d) {
    if(d && 'code' in d && codeOf(d)<0) throw Error(d.message || '教务查询失败，请检查登录状态');
    if(!Array.isArray(d?.rows) || d.rows.some(r=>!r || typeof r!=='object' || Array.isArray(r)))
      throw Error('没有收到有效课程列表，请检查登录状态');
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
  async function selected(call,stopped=()=>false) {
    const list=[];
    for(const pool of pools.keys()) {
      if(stopped()) break;
      const rows=await pages(call,'yxkc',pool,{},stopped);
      for(const row of rows) {
        if(!id(row.kcrwdm)) throw Error('已选记录缺少教学班标识，请到教务系统核对');
        const known=list.find(x=>sameClass(x,row));
        const origin=pools.has(id(row.xklxdm))?id(row.xklxdm):pool;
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
      if(items.slice(0,i).some(x=>sameCourse(x,c))) throw Error('每门课程只能选择一个教学班');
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
  function temporary(message) {
    // A refusal on eligibility or a conflict must never become an automatic retry.
    if(/冲突|确认|学分|限选|超限|权限|重复|已选过|不允许|未开放|不在选课|登录|资格|先修|停开|频繁|限流/.test(message)) return false;
    return /已满|满员|满额|人数满|人满|人数已达|余量不足|名额不足|名额已用完|名额.*抢|无剩余|没有名额|无名额|容量不足|课余量为0|系统繁忙|服务繁忙|稍后重试|稍后再试|^(抢课|选课)失败[！!。]?$/.test(message);
  }
  async function run({items,rounds=0,rate=1,call,signal,update,pause=wait,clock=()=>performance.now(),
                      onSchedule=()=>{},onRound=()=>{},onAttempt=()=>{},priorities=new Map(),approved=[]}) {
    validate(items);
    if(![0,1,3,5].includes(rounds)) throw Error('检查轮数无效');
    if(!Number.isFinite(rate)||rate<0.1||rate>5) throw Error('请设置每秒 0.1 至 5 次尝试');
    const stopped=()=>signal.aborted;
    const levels=new Map(priorities),retired=new Set();
    const rank=c=>preference.rank(c,levels);
    let pending=items.map(c=>({...c})).sort((a,b)=>rank(b)-rank(a));
    const grants=approved.map(p=>({high:{...p.high},low:{...p.low}}));
    const limit=rounds||Infinity,interval=1000/rate;
    let existing=[],lastSync=-Infinity,nextCheck=-Infinity;
    const reconcile=new Set();
    for(let round=1;round<=limit && pending.length && !stopped();round++) {
      onRound(round,pending.length);
      const next=[];
      for(const c of pending) {
        if(stopped()) return;
        if(retired.has(id(c.kcrwdm))) continue;
        // One shared clock for all classes. Do not catch up with bursts after slow responses.
        const gap=nextCheck-clock();
        if(gap>0) await pause(Math.ceil(gap),signal);
        if(stopped()) return;
        let rows;
        try {
          if(clock()-lastSync>=30000) {
            update(null,'检查中','正在核对已选课表');
            existing=await selected(call,stopped);
            if(stopped()) return;
            lastSync=clock();reconcile.clear();
            onSchedule([...existing]);
          }
          if(existing.some(x=>sameClass(x,c) || (sameCourse(x,c) &&
              !grants.some(p=>sameClass(p.high,c)&&sameClass(p.low,x)&&preference.conflict(x,c))))) {
            update(c,'已在课表','该课程已选，跳过申请');continue;
          }
          const blocked=existing.filter(x=>preference.conflict(x,c));
          if(blocked.length && (blocked.length!==1 || !grants.some(p=>sameClass(p.high,c)&&sameClass(p.low,blocked[0])&&rank(c)>rank(blocked[0])))) {
            update(c,'已跳过','与已选课上课时间冲突，保留原课');continue;
          }
          nextCheck=clock()+interval;
          onAttempt(c);
          update(c,'查询中','核对教学班和实时余量');
          rows=await detail(call,c,stopped);
        } catch(e) {
          if(stopped()) return;
          if(round===limit || !/网络异常|请求超时|响应超时|HTTP 50[234]/.test(e.message)) throw e;
          next.push(c);nextCheck=clock()+10000;
          update(c,'待重试','只读查询暂时失败，暂停 10 秒');continue;
        }
        if(stopped()) return;
        const found=rows.filter(x=>sameClass(x,c));
        const fresh=found[0];
        if(found.length!==1 || ['kcmc','kcbh','teaxms','jxbmc','xqjc'].some(k=>id(c[k]) && !equal(c[k],fresh[k]))) {
          update(c,'已跳过','教学班缺失、重复或信息有变化，请重新查询');continue;
        }
        const free=seats(fresh);
        if(free===null) {update(c,'已跳过','无法确认名额');continue;}
        if(free===0) {
          if(round<limit) next.push(c);
          update(c,'已满',round<limit?'满员，继续等待名额':'本轮无余量，未申请');continue;
        }
        const clashes=existing.filter(x=>preference.conflict(x,c));
        if(clashes.length) {
          const pair=grants.find(p=>sameClass(p.high,c)&&sameClass(p.low,clashes[0]));
          if(!pair || clashes.length!==1) {update(c,'已跳过','没有对应换课授权，保留原课');continue;}
          const swap=await preference.exchange({pair,target:c,levels,api:Courses,call,signal,update,onSchedule});
          if(swap.retry && round<limit) next.push(c);
          if(swap.after) existing=swap.after;
          if(swap.removed) {
            retired.add(id(swap.removed.kcrwdm));
            if(items.some(x=>sameClass(x,swap.removed))) update(swap.removed,'已换出','已由高优先级课程替换，本次不再申请');
          }
          if(swap.restored) throw Error('换课未成功，已恢复原课，停止后续任务');
          continue;
        }
        if(reconcile.has(id(c.kcrwdm))) {
          const after=await pages(call,'yxkc',c.pool,{},stopped);
          if(stopped()) return;
          const present=after.find(x=>sameCourse(x,c));
          if(present) {
            existing.push(present);onSchedule([...existing]);
            update(c,'已在课表','已经核实该课在课表内，不再申请');continue;
          }
          reconcile.delete(id(c.kcrwdm));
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
        const msg=String(d.message||'');
        if(code===-401 || /登录|会话过期/.test(msg)) {
          update(c,'登录失效','请重新连接教务系统'); throw Error('登录失效，已停止');
        }
        if(code===-2 || /冲突|确认/.test(msg)) {
          update(c,'已跳过',msg||'需要额外确认，已跳过');continue;
        }
        if(Math.abs(code)===429 || /频繁|限流|请求过多/.test(msg)) {
          update(c,'已暂停','教务系统限制请求频率');
          throw Error('教务系统限流，请稍后降低尝试频率再启动');
        }
        if(code<0) {
          if(round<limit && temporary(msg)) {
            next.push(c);
            reconcile.add(id(c.kcrwdm));
            if(/繁忙|稍后/.test(msg)) nextCheck=clock()+30000;
            update(c,'待重试',msg+'，下一轮重新核对后申请');
          } else update(c,'未选上',msg||'教务系统拒绝申请');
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
      pending=next.filter(c=>!retired.has(id(c.kcrwdm)));
    }
  }
  return {pools,id,sameClass,sameCourse,seats,codeOf,rowsOf,pages,selected,detail,validate,run};
})();
if(typeof module!=='undefined') module.exports=Courses;
