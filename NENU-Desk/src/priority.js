'use strict';
const Priority=(()=>{
  const table=typeof module==='undefined'?Timetable:require('./timetable');
  const key=c=>String(c?.kcrwdm??'').trim();
  const names=['','低','中','高'];
  const rank=(c,levels)=>levels.get(key(c))||2;
  function overlaps(a,b) {
    if(a.day!==b.day||a.end<b.start||b.end<a.start) return false;
    for(let w=1;w<=40;w++) if(table.occurs(a,w)&&table.occurs(b,w)) return true;
    return false;
  }
  function conflict(a,b) {
    if(key(a)===key(b)) return false;
    const left=table.parse(a),right=table.parse(b);
    return left.events.some(x=>right.events.some(y=>overlaps(x,y)));
  }
  function compatible(a,b) {
    return !!key(a) && key(a)===key(b) && ['pool','kcptdm','kcmc','kcbh','jxbmc','teaxms','xqjc','zcsm','zcmc','skzc','jxbdm']
      .every(k=>String(a[k]??'').trim()===String(b[k]??'').trim());
  }
  function eligible(c) {
    return !!key(c) && !!String(c.kcmc||'').trim() && !c.ambiguousPool && ['02','06','07','08'].includes(c.pool)
      && !table.parse(c).unknown.length;
  }
  function plans(items,selected,levels,canSwitch=()=>false) {
    const pairs=[];
    const pending=items.filter(c=>!selected.some(x=>key(x)===key(c)));
    for(const high of pending) {
      if(!eligible(high)) continue;
      const actual=selected.filter(x=>conflict(x,high)||canSwitch(x,high));
      if(actual.length>1) continue;
      const options=actual.length?actual:pending.filter(x=>conflict(x,high));
      for(const low of options) {
        if(eligible(low) && rank(high,levels)>rank(low,levels))
          pairs.push({high:{...high},low:{...low},conditional:!actual.length});
      }
    }
    return pairs;
  }

  // Always recheck both teaching tasks and seat availability before a withdrawal.
  async function exchange({pair,target,levels,api,call,signal,update,onSchedule,canSwitch=()=>false}) {
    const reject=msg=>{update(target,'已跳过',msg);return {skip:true};};
    const stop=()=>signal.aborted;
    const old=pair.low;
    const blocks=x=>conflict(x,target)||canSwitch(x,target);
    if(!compatible(pair.high,target) || rank(target,levels)<=rank(old,levels) || !blocks(old) ||
       !eligible(old) || !eligible(target)) return reject('换课信息不匹配，保留原课');
    const pendingSchedule=api.selected(call,stop,true);
    update(target,'核对中','正在复核原课、冲突和新课余量');
    const before=await pendingSchedule;
    if(stop()) return {skip:true};
    const hits=before.filter(blocks);
    if(hits.length!==1 || !eligible(hits[0]) || !compatible(old,hits[0]) ||
        before.some(x=>key(x)===key(target) || (key(x)!==key(old)&&api.sameCourse(x,target)))) {
      onSchedule(before);return reject('课表或冲突组合已改变，未退课');
    }
    const pendingDetail=api.detail(call,target,stop);
    update(target,'换课中','正在确认「'+(target.jxbmc||target.kcmc)+'」余量，有名额才退选原课');
    onSchedule(before);
    const fresh=(await pendingDetail).filter(x=>api.sameClass(x,target));
    if(stop()) return {skip:true};
    if(fresh.length!==1||!compatible(target,fresh[0])||api.seats(fresh[0])===null)
      return reject('新课身份或余量不确定，未退课');
    if(api.seats(fresh[0])===0) {
      update(target,'已满','复核时已满，保留原课');return {retry:true};
    }
    if(rank(target,levels)<=rank(hits[0],levels)) return reject('目标班优先级未高于原班，保留原课');
    if(stop()) return {skip:true};
    const add=c=>call('add',c.pool,{kcrwdm:key(c),kcmc:c.kcmc});
    let stage='退选',removed=false;
    try {
      const out=await call('cancel',old.pool,{kcrwdm:key(old),kcmc:old.kcmc,jxbdm:String(old.jxbdm??''),target:key(target)});
      if(api.codeOf(out)<0) throw Error(out.message||'教务拒绝退课');
      const cancelledAt=performance.now();
      const afterDrop=await api.pages(call,'yxkc',old.pool,{});
      if(afterDrop.some(x=>api.sameClass(x,old))) throw Error('原课仍在课表中，未申请新课');
      if(afterDrop.some(x=>!key(x))) throw Error('退课回查缺少教学班标识，未申请新课');
      removed=true;
      if(stop()) {
        onSchedule(before.filter(x=>!api.sameClass(x,old)));
        throw Error('已停止，原课已退，未申请新课');
      }
      // Dispatch before any timetable repaint or log rendering. Never overlap the two writes.
      stage='申请新课';
      const pendingAdd=add(target);
      const elapsed=Math.round(performance.now()-cancelledAt);
      update(target,'提交中','收到退课成功响应后 '+elapsed+' 毫秒内完成回查并发起选课');
      onSchedule(before.filter(x=>!api.sameClass(x,old)));
      const reply=await pendingAdd;
      const code=api.codeOf(reply);
      const after=await api.selected(call,undefined,true);
      onSchedule(after);
      if(after.some(x=>api.sameClass(x,target)) && !after.some(x=>api.sameClass(x,old))) {
        update(target,'已选上','已核实换课成功，原课「'+(old.jxbmc||old.kcmc)+'」已退。退课响应至新申请用时 '+elapsed+' 毫秒');
        return {after,removed:old};
      }
      if(after.some(x=>api.sameClass(x,old))) throw Error('原课仍在课表，未确认换课');
      if(code>=0 || after.some(x=>api.sameCourse(x,target))) throw Error('新课结果不明确，已停止');
      const reason=String(reply.message||'教务拒绝选课');
      if(stop() || [-401,401,-429,429].includes(code) || /登录|超时|频繁|限流|请求过多/.test(reason))
        throw Error(reason+'，已停止，请立即核对原课');
      stage='恢复原课';
      update(target,'恢复中',reason+'，尝试恢复「'+old.kcmc+'」一次');
      if(stop()) throw Error('已停止，未恢复原课');
      await add(old);
      const restored=await api.selected(call,undefined,true);
      onSchedule(restored);
      if(restored.some(x=>api.sameClass(x,old))) {
        update(target,'已恢复原课','新课申请失败，已核实原课恢复');
        return {restored:true,after:restored};
      }
      throw Error('原课未恢复，请立即到教务系统处理');
    } catch(e) {
      const msg=stage+'异常：'+e.message+'。'+(removed?'原课可能已失去，':'')+'请立即核对「'+old.kcmc+'」和「'+target.kcmc+'」。';
      update(target,'待核对',msg);
      const failure=Error(msg);
      failure.afterWrite=true;
      throw failure;
    }
  }
  return {names,key,rank,conflict,overlaps,compatible,plans,exchange};
})();
if(typeof module!=='undefined') module.exports=Priority;
