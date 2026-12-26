'use strict';
const $=id=>document.getElementById(id);
const icons={
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  calendar:'M4 5h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V6q0-1 1-1ZM7 3v4m10-4v4M3 10h18M7 14h2m3 0h2m3 0h.2M7 17h2m3 0h2',
  clock:'M3 12a9 9 0 1 0 2-5.7L3 8m0-5v5h5m4-1v5l3 2',
  link:'M9 15l6-6m-5-2 3-3a5 5 0 0 1 7 7l-3 3m-3 3-3 3a5 5 0 0 1-7-7l3-3',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  list:'M9 5h12M9 12h12M9 19h12M3 5l1 1 2-2m-3 8 1 1 2-2m-3 8 1 1 2-2',
  shield:'M12 2 3.5 5v6q0 7 8.5 11 8.5-4 8.5-11V5ZM8 12l3 3 5-6',
  refresh:'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  down:'m6 9 6 6 6-6',close:'M6 6l12 12M6 18 18 6',plus:'M12 5v14M5 12h14',play:'M6 4v16l13-8Z',stop:'M5 5h14v14H5z',
  code:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  film:'M3 8h18v12H3zM2 5l18-3 1 3L3 8ZM7 5l2 2m4-3 2 2m-5 6 5 2-5 3z',
  math:'M20 5H10l-4 15-3-8H1m10-2 8 8m-8 0 8-8',
  globe:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c-5 3-5 15 0 18 5-3 5-15 0-18',
  heart:'M12 20 4 12C-2 5 8 0 12 7c4-7 14-2 8 5ZM3 13h5l2-3 3 5 2-3h5',
  book:'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15',
};
const icon=name=>'<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[name]+'"/></svg>';
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
const esc=value=>String(value??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
const empty=(text,symbol='book')=>'<div class="empty">'+icon(symbol)+esc(text)+'</div>';
const nameOf=c=>[c.kcmc,c.jxbmc,c.teaxms].filter(Boolean).join(' · ');
const classLabel=c=>[c.jxbmc||c.kcrwdm,c.teaxms].filter(Boolean).join(' · ');
const isAlternative=(x,c)=>!Courses.sameClass(x,c)&&Courses.sameCourse(x,c);
const hasAlternatives=c=>items.some(x=>isAlternative(x,c));
const info=c=>[Courses.pools.get(c.pool),c.xqjc||'时间待定'].join(' · ');
const host=window.chrome?.webview, requests=new Map();
let seq=0;
host?.addEventListener('message',({data})=>{
  const slot=requests.get(data.id);
  if(!slot) return;
  requests.delete(data.id);
  if(data.expired) {expired=true;controller?.abort();}
  if(data.error) slot.reject(Error(data.error)); else slot.resolve(data.value);
});
function remote(op,pool='',data={},browse=false) {
  if(!host) return Promise.reject(Error('请在 Windows 桌面版中连接教务系统'));
  const id=++seq;
  return new Promise((resolve,reject)=>{
    requests.set(id,{resolve,reject});
    host.postMessage({id,op,pool,data,browse});
  });
}

let demo=demoSession(), items=demo.items, logs=[], selected=[], list=[], pool='', page=0, rounds=0;
let currentRound=0,attempts=new Map(),remaining=0;
const priorities=new Map();
let prepared=false,searchBusy=false,canSave=false,poolSave=Promise.resolve(),saveVersion=0;
function storageNote(msg='') {
  $('storageNote').textContent=msg;$('storageNote').hidden=!msg;
}
function persistPool() {
  if(demo||!canSave) return;
  const fields=['pool','kcptdm','kcrwdm','kcmc','kcbh','jxbdm','jxbmc','teaxms','xqjc','zcsm','zcmc','skzc',
    'jxcdmcs','jxcdmc','jsmc','xf','pkrs','jxbrs','kkyxmc'];
  const courses=items.map(c=>Object.fromEntries(fields.filter(k=>['string','number'].includes(typeof c[k])).map(k=>[k,c[k]])));
  const snapshot=JSON.stringify({courses,levels:[...priorities]});
  const version=++saveVersion;
  poolSave=remote('savePool','',{snapshot}).then(()=>{
    if(version===saveVersion) storageNote();
  }).catch(e=>{
    if(version===saveVersion) storageNote('更改未保存 · '+e.message);
  });
}
function loadPool(result) {
  ++saveVersion;
  canSave=!demo&&!result.warning;
  storageNote(result.warning);
  if(!canSave||!result.snapshot) return;
  try {
    const {courses,levels}=JSON.parse(result.snapshot);
    if(!Array.isArray(courses)||!Array.isArray(levels)) throw Error();
    if(courses.length) Courses.validate(courses);
    for(const [key,rank] of levels) if(typeof key==='string'&&[1,3].includes(rank)) priorities.set(key,rank);
    items=courses;
  } catch {
    priorities.clear();canSave=false;storageNote('本地预选池格式异常，已保留原文件，本次变更不会保存。');
  }
}
const levelOf=c=>Priority.rank(c,priorities);
function prioritySelect(c,attr) {
  return '<select class="priority" '+attr+' aria-label="'+esc(c.kcmc+' '+classLabel(c))+'优先级" '+(busy?'disabled':'')+'>'+
    [3,2,1].map(n=>'<option value="'+n+'" '+(n===levelOf(c)?'selected':'')+'>'+Priority.names[n]+'优先</option>').join('')+'</select>';
}
function setPriority(c,n) {
  if(busy||![1,2,3].includes(n)) return;
  if(n===2) priorities.delete(Priority.key(c)); else priorities.set(Priority.key(c),n);
  persistPool();states.clear();attempts.clear();currentRound=0;status();
  drawQueue();if(active==='mine') renderSchedule();
}
let checks=0,checkTimes=[],startedAt=0;
function renderMetrics() {
  $('metrics').hidden=!currentRound;
  const now=performance.now(),seconds=Math.min(10,(now-startedAt)/1000);
  checkTimes=checkTimes.filter(t=>t>now-10000);
  const speed=seconds>=1?(checkTimes.length/seconds).toFixed(1)+' 次/秒':'统计中';
  $('metrics').textContent='累计尝试 '+checks+' 次'+(controller?'  ·  实际 '+speed:'');
}
function rateHint() {
  const rate=$('rate').valueAsNumber;
  $('roundHint').textContent=$('rate').validity.valid?
    '全池每 '+Number((1/rate).toFixed(2))+' 秒查一个班。'+(!rounds?'持续运行，空闲待命。':rounds===1?'只查一轮。':'有余量就申请。'):
    '请输入 0.1–5 之间的数值，步长 0.1。';
}
$('rate').oninput=drawQueue;
let busy=false, controller=null, active='search', states=new Map(), filters={}, expanded=new Map(), toastTimer, expired=false;
const pageSize=10;
const call=(...args)=>demo?demo.call(...args):remote(...args);
const browse=(op,pool,data)=>call(op,pool,data,true);
function toast(msg) {
  $('toast').textContent=msg;$('toast').hidden=false;clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('toast').hidden=true,3300);
}
function log(msg) {
  logs.unshift([new Date().toLocaleTimeString('zh-CN',{hour12:false}),msg]);
  logs.length=Math.min(logs.length,200);
  $('logs').innerHTML=logs.map(([t,m])=>'<div class="line"><time>'+esc(t)+'</time><div>'+esc(m)+'</div></div>').join('')||empty('暂无操作记录','clock');
}
function status(msg='') { $('status').textContent=msg;$('status').hidden=!msg; }
function ask(title,msg,yes,review=[],risk=false) {
  $('message').innerHTML='<h2>'+esc(title)+'</h2><p>'+esc(msg)+'</p><div class="review">'+review.map(c=>'<div><strong>'+esc(nameOf(c))+'</strong><br>'+esc(info(c))+'<br><span class="sub">教学班标识 '+esc(c.kcrwdm)+'</span></div>').join('')+'</div>';
  const dialog=$('modal');
  dialog.classList.toggle('risk',risk);
  $('yes').textContent=yes;
  $('yes').onclick=()=>dialog.close('yes');
  $('back').onclick=()=>dialog.close('back');
  dialog.returnValue='';
  return new Promise(resolve=>{
    dialog.onclose=()=>resolve(dialog.returnValue==='yes');
    dialog.showModal();$('back').focus();
  });
}
function switchTab(tab) {
  active=tab;
  document.querySelectorAll('[data-tab]').forEach(el=>{
    const on=el.dataset.tab===tab;
    el.classList.toggle('on',on);$(el.dataset.tab).hidden=!on;
  });
  document.querySelector('main').classList.toggle('showSchedule',tab==='mine');
  if(tab==='mine') {renderSchedule();if(!busy) refresh();}
}
function canBrowse() {
  return !expired && !searchBusy && (!busy || (controller && !controller.signal.aborted && !controller.finishing));
}
function syncControls() {
  if(expired && !busy && !searchBusy) {sessionEnded();return;}
  for(const el of document.querySelectorAll('#filters input,#filters button,#filters select,#pager button,#results button,#results select'))
    el.disabled=!canBrowse() || el.hasAttribute('data-fixed');
  $('connect').disabled=busy||searchBusy;
  $('refresh').disabled=busy;
}
function lock(value) {
  busy=value;syncControls();drawQueue();
}
function lockSearch(value) {
  searchBusy=value;syncControls();
}
function drawQueue() {
  $('amount').textContent=items.length;
  $('clear').disabled=busy || !items.length;
  const ordered=[...items].sort((a,b)=>levelOf(b)-levelOf(a));
  $('items').innerHTML=items.map((c,i)=>{
    const key=Courses.id(c.kcrwdm),chosen=selected.some(x=>Courses.sameClass(x,c)),tries=attempts.get(key)||0;
    const group=ordered.filter(x=>Courses.sameCourse(x,c));
    const ordinal=group.length>1?'<span class="classOrder">同课顺位 '+(group.indexOf(c)+1)+'/'+group.length+'</span>':'';
    let label=states.get(key);
    if(!chosen && !controller && selected.some(x=>Courses.matchesCourse(x,c,items)) &&
       (!label || ['已满','未选上','待重试'].includes(label))) label='已选其他班';
    if(chosen && !label) label='已在课表';
    if(!chosen && ['已在课表','已选上'].includes(label)) label='待核对';
    const kind=['已选上','已在课表'].includes(label)?'won':['已满','待重试','等待开放'].includes(label)?'pending':'';
    return '<div class="queued"><div><strong>'+esc(c.kcmc)+'</strong>'+ordinal+'<div class="sub">'+esc(classLabel(c))+'</div><div class="sub">'+esc(info(c))+'</div>'+
      '<span class="chip '+kind+'">'+esc(label||(Courses.seats(c)===0?'满员候补':'待抢'))+'</span>'+
      (tries?'<span class="tries">已提交 '+tries+' 次</span>':'')+'</div>'+
      (demo && controller && Courses.seats(c)===0?'<button class="release" data-release="'+i+'">模拟放位</button>':prioritySelect(c,'data-rank="'+i+'"'))+
      '<button class="text" data-remove="'+i+'" aria-label="从预选池移除'+esc(nameOf(c))+'" title="仅从预选池移除" '+(busy?'disabled':'')+'>'+icon('close')+'</button></div>';
  }).join('')||empty('展开课程，加入教学班。满员也可预选。','list');
  $('rounds').innerHTML=[0,1,3,5].map(n=>'<button data-n="'+n+'" class="'+(rounds===n?'on':'')+'" '+(busy?'disabled':'')+'>'+(n?n+' 轮':'持续')+'</button>').join('');
  $('rate').disabled=busy;rateHint();renderMetrics();
  $('prepareSwap').disabled=busy||prepared;
  $('prepareSwap').classList.toggle('ready',prepared);
  $('prepareSwap').textContent=prepared?(controller?'✓ 本次自动换课已开启':'✓ 已同意本次自动换课'):'同意自动换课';
  $('revokeSwap').hidden=!prepared||busy;
  $('armed').hidden=!prepared;
  $('armed').textContent=prepared?'本次含同课换班 · 先退后选，可能失去原课':'';
  $('poolProgress').hidden=!currentRound;
  $('poolProgress').textContent=controller?.idle?'持续运行 · 等待新课程':'第 '+currentRound+' 轮'+(controller?'  ·  本轮 '+remaining+' 个教学班':'  ·  本次检查结束');
  $('start').classList.toggle('stop',!!controller);
  $('start').disabled=controller?controller.signal.aborted:(busy||!items.length);
  $('start').innerHTML=controller?icon('stop')+(controller.signal.aborted?'正在停止…':'停止抢课'):icon('play')+(prepared?(demo?'启动已授权模拟':'启动已授权抢课'):(demo?'模拟抢课':'开始抢课'))+(items.length?'（'+items.length+'）':'');
}
function drawList() {
  $('total').textContent='共 '+list.length+' 门';
  const symbols=['code','film','math','globe','heart','book'];
  const offset=page*pageSize;
  $('results').innerHTML=list.slice(offset,offset+pageSize).map((c,j)=>{
    const i=offset+j;
    const details=expanded.get(i);
    const symbol=/程序|计算机/.test(c.kcmc)?0:/电影|影视/.test(c.kcmc)?1:/数学/.test(c.kcmc)?2:/英语|地理/.test(c.kcmc)?3:/心理/.test(c.kcmc)?4:5;
    return '<div class="course"><div class="row"><div class="info"><div class="subject c'+symbol+'">'+icon(symbols[symbol])+'</div><div><div class="name">'+esc(c.kcmc)+'</div><div class="meta"><span>'+esc(c.kcbh||'—')+'</span><span>'+esc(Courses.pools.get(c.pool))+'</span></div></div></div>'+
      '<span class="unit">'+esc(c.kkyxmc||'—')+'</span><span>'+esc(c.xf??'—')+'</span><button class="expand" aria-expanded="'+!!details+'" data-detail="'+i+'">'+(details?'收起':'查看')+icon('down')+'</button></div>'+
      (details?'<div class="details">'+(typeof details==='string'?empty(details,'clock'):details.map((r,k)=>{
        const seats=Courses.seats(r), inList=items.some(item=>Courses.sameClass(item,r));
        const fixed=inList||!Courses.id(r.kcrwdm);
        return '<div class="entry"><div><strong>'+esc(r.kcmc && r.kcmc!==c.kcmc?r.kcmc+' · '+classLabel(r):classLabel(r))+'</strong><div class="sub">'+esc(r.xqjc||'时间待定')+'</div></div><span class="seats '+(!seats?'full':'')+'">'+(seats===null?'余量未知':seats?'余 '+seats+' / '+esc(r.pkrs):'已满')+'</span>'+
          (controller&&!fixed?'<select class="priority" aria-label="加入时的优先级"><option value="3">高优先</option><option selected value="2">中优先</option><option value="1">低优先</option></select>':'')+
          '<button class="outline" data-add="'+i+','+k+'" '+(fixed?'disabled data-fixed':'')+'>'+(inList?'已预选':fixed?'无标识':icon('plus')+(controller?'加入并抢':'预选'))+'</button></div>';
      }).join('')||empty('没有符合条件的教学班'))+'</div>':'')+'</div>';
  }).join('')||empty('没有找到课程，请尝试调整筛选条件','search');
  const max=Math.ceil(list.length/pageSize);
  $('pager').innerHTML=max<=1?'':'<button data-page="-1" '+(!page?'data-fixed disabled':'')+'>上一页</button>'+(page+1)+' / '+max+'<button data-page="1" '+(page+1===max?'data-fixed disabled':'')+'>下一页</button>';
}
function resetQueue(next) {
  for(const old of items) if(![...next,...selected].some(c=>Courses.sameClass(old,c))) priorities.delete(Priority.key(old));
  items=next;currentRound=0;
  for(const map of [states,attempts]) for(const key of map.keys()) if(!items.some(c=>Courses.id(c.kcrwdm)===key)) map.delete(key);
  persistPool();status();drawQueue();if(!searchBusy) drawList();
  if(active==='mine') renderSchedule();
}
function poolButtons() {
  $('pools').innerHTML=[['','全部'],...Courses.pools].map(([key,name])=>'<button type="button" data-pool="'+key+'" class="'+(key===pool?'on':'')+'">'+name+'</button>').join('');
}
async function search(first=false) {
  if(!canBrowse()) return;
  filters={kcxx:$('keyword').value.trim(),xq:$('day').value,nd:'',zydm:'',hasme:$('free').checked?'1':'0'};
  list=[];page=0;expanded.clear();poolButtons();
  $('pager').innerHTML='';$('total').textContent='';
  $('results').innerHTML=empty('正在查询课程…','clock');lockSearch(true);
  try {
    if(demo) {
      list=demo.search(pool,filters);
      if(first) expanded.set(0,demo.classes.filter(c=>c.kcptdm===list[0]?.kcptdm));
    } else {
      const seen=new Set();
      for(const p of pool?[pool]:Courses.pools.keys()) {
        const rows=await Courses.pages(browse,'hzkc',p,filters);
        for(const c of rows) {
          const key=p+'|'+Courses.id(c.kcptdm);
          if(!Courses.id(c.kcptdm)||!Courses.id(c.kcmc)) throw Error('课程信息不完整，请重新查询');
          if(!seen.has(key)) {list.push(c);seen.add(key);}
        }
      }
    }
    drawList();
  } catch(e) {list=[];$('results').innerHTML=empty(e.message,'refresh');log('查询失败 · '+e.message);}
  finally {lockSearch(false);}
}
async function showDetail(i) {
  if(expanded.has(i)) {expanded.delete(i);drawList();return;}
  expanded.set(i,'正在加载教学班…');drawList();lockSearch(true);
  try {
    let rows=await Courses.detail(browse,list[i]);
    if(filters.hasme==='1') rows=rows.filter(c=>Courses.seats(c)>0);
    if(demo && filters.xq) rows=rows.filter(c=>c.xqjc.includes('周'+' 一二三四五六日'[filters.xq]));
    expanded.set(i,rows);
  } catch(e) {expanded.set(i,e.message);log(e.message);}
  finally {drawList();lockSearch(false);}
}
function resetMode(session,term='',result={}) {
  prepared=false;
  if($('modal').open) $('modal').close('back');
  $('message').replaceChildren();$('armed').hidden=true;$('armed').replaceChildren();
  demo=session;logs=[];states.clear();items=demo?demo.items:[];pool='';rounds=0;selected=[];list=[];expanded.clear();
  currentRound=0;attempts.clear();priorities.clear();resetSchedule();loadPool(result);
  $('mode').classList.toggle('live',!demo);
  $('mode').textContent=demo?'离线演示':'教务已登录';
  $('connect').innerHTML=icon('link')+(demo?'登录教务':'退出登录');
  $('intro').textContent=demo?'当前使用模拟课程，可体验完整选课流程，不会影响真实课表。':(term?term+' · ':'')+'已连接学校教务系统。确认选课后将提交真实申请。';
  if(result.manualOwner) $('intro').textContent+=' 预选池按填写的学号保存，请确认与校方账号一致。';
  $('filters').reset();status();switchTab('search');$('schedule').replaceChildren();
  log(demo?'已进入离线演示，所有操作只影响模拟数据':'教务连接已验证，已恢复 '+items.length+' 个预选教学班');
  if(demo) {lock(false);search(true);}
  else {
    poolButtons();drawQueue();$('pager').replaceChildren();$('total').textContent='';
    $('results').innerHTML=empty('选择课程池或输入关键词，点击查询','search');
  }
}
async function approveSwap() {
  if(busy||prepared) return;
  const consent=await ask(demo?'同意本次模拟自动换课？':'同意本次自动换课？',
    '高优先级班有余量时，会先退掉与它时间冲突的低优先级课，再申请新课。同一门课的两个班都在池中时，即使时间不同也会按此规则换班。同级或更低优先级不能替换已选班。名额无法锁定，可能退课后新课没选上，原课也无法恢复。授权包括运行中加入的课程，仅对下一次任务有效，换课时不再询问。',
    '我已知晓风险，同意自动换课',[],true);
  if(!consent||expired||$('signIn').open) return;
  prepared=true;status('点击启动后执行，启动前可撤销授权。');drawQueue();
}
async function waitForNew(signal) {
  const task=controller;
  task.idle=true;
  const note='暂无待尝试课程。点击「加入并抢」即可继续，已选课程不会重复提交。';
  status(note);log(note);drawQueue();syncLabel();
  try {
    if(prepared && !demo && !expired) await remote('clearSwaps');
    while(!signal.aborted && !task.inbox.length) {
      await new Promise(resolve=>{
        const timer=setTimeout(wake,30000);
        function wake() {
          clearTimeout(timer);
          signal.removeEventListener('abort',wake);
          task.wake=null;
          resolve();
        }
        task.wake=wake;
        signal.addEventListener('abort',wake,{once:true});
      });
      if(signal.aborted || task.inbox.length || active!=='mine' || document.hidden) continue;
      try {
        const rows=await Courses.selected(call,()=>signal.aborted);
        if(!signal.aborted) {acceptSchedule(rows);drawQueue();}
      } catch(e) {
        if(/限流|频繁|请求过多|HTTP 429|登录失效/.test(e.message)) throw e;
        syncError=true;syncLabel();log('课表同步失败 · '+e.message);
      }
    }
  } finally {
    task.idle=false;syncLabel();
  }
}
async function start() {
  if(controller) {
    controller.abort();syncControls();drawQueue();status('正在停止，已发出的请求仍需核对结果。');return;
  }
  if(busy||expired||!items.length) return;
  const rate=$('rate').valueAsNumber;
  if(!$('rate').reportValidity()) {rateHint();return;}
  const autoSwap=prepared;
  const ordered=[...items].sort((a,b)=>levelOf(b)-levelOf(a));
  const mode=rounds?'最多检查 '+rounds+' 轮。':'持续运行，全部选完也会等待新课，点击停止可结束任务。';
  const summary=(demo?'仅使用模拟数据。':'将向教务系统提交真实申请。')+mode+'全池每秒最多尝试 '+rate+' 次。'+(rounds!==1?'未到选课时间、满员或普通失败时按优先级重试。':'');
  if(!autoSwap && !await ask(demo?'模拟抢课':'提交真实选课申请',summary+
    (items.some(hasAlternatives)?'同一门课按优先级尝试，选中一个班后保留该班。':'')+'未开启自动换课，时间冲突时保留原课。运行中点击「加入并抢」的课程也会自动申请。',demo?'开始模拟':'确认提交',ordered)) return;
  if(expired||$('signIn').open||busy) return;
  controller=new AbortController();controller.inbox=[];
  states.clear();attempts.clear();currentRound=checks=0;checkTimes=[];startedAt=performance.now();
  if(!searchBusy) drawList();
  lock(true);syncLabel();
  async function submit(op,pool,data) {
    if(op==='cancel') {
      if(!autoSwap||controller.signal.aborted) throw Error('本次未允许退课');
      if((priorities.get(data.target)||2)<=(priorities.get(data.kcrwdm)||2))
        throw Error('目标班优先级未高于已选班，未退课');
      if(!demo) await remote('allowSwap',pool,data);
      if(controller.signal.aborted) throw Error('已停止，未发出退课请求');
    }
    return call(op,pool,data);
  }
  const meter=setInterval(renderMetrics,1000);
  let failed=false;
  try {
    await Courses.run({items,rounds,rate,priorities,autoSwap,call:submit,signal:controller.signal,onSchedule:acceptSchedule,
      waitForNew,takeNew:()=>controller.inbox.splice(0),
      onAttempt(){checks++;checkTimes.push(performance.now());},
      onRound(n,count){currentRound=n;remaining=count;},update(c,label,msg) {
      if(c) {
        const key=Courses.id(c.kcrwdm);
        states.set(key,label);
        if(label==='提交中') attempts.set(key,(attempts.get(key)||0)+1);
      }
      const detail=(c?(hasAlternatives(c)?nameOf(c):c.kcmc)+' · ':'')+msg;
      if(!['查询中','已满','提交中','待重试','等待开放'].includes(label)||currentRound===1||currentRound%30===0||
         (c && (attempts.get(Priority.key(c))||0)===1 && label!=='查询中')) log(detail);
      status(detail);drawQueue();
    }});
  } catch(e) {
    failed=true;const msg='已停止 · '+e.message;log(msg);status(msg);
  } finally {
    clearInterval(meter);
    controller.finishing=true;syncControls();
    if(!demo && autoSwap && !expired) await remote('clearSwaps').catch(()=>{expired=true;});
    const stopped=controller.signal.aborted;
    for(const c of items) {
      const key=Courses.id(c.kcrwdm);
      if(!states.has(key)||['查询中','下一轮加入','核对中'].includes(states.get(key))) states.set(key,'未提交');
      if(stopped && ['待重试','等待开放'].includes(states.get(key))) states.set(key,'已停止');
    }
    if(!failed) {
      const count=val=>[...states.values()].filter(s=>s===val).length;
      const msg=(demo?'模拟':'选课')+(stopped?'已停止':'结束')+' · 新选 '+count('已选上')+' 门，跳过 '+count('已跳过')+' 门。详见操作记录。';
      log(msg);status(msg);
    }
    controller=null;prepared=false;if(!searchBusy) drawList();lock(false);syncLabel();
    if(active==='mine' && !$('signIn').open) refresh();
  }
}
document.querySelectorAll('[data-tab]').forEach(btn=>btn.onclick=()=>switchTab(btn.dataset.tab));
[...'一二三四五六日'].forEach((s,i)=>$('day').add(new Option('周'+s,String(i+1))));
$('start').onclick=()=>start();
$('prepareSwap').onclick=approveSwap;
$('revokeSwap').onclick=()=>{if(!busy){prepared=false;status('已撤销换课授权。');drawQueue();}};
$('openPlan').onclick=()=>{switchTab('mine');window.scrollTo(0,0);};
$('items').onchange=e=>{
  if(e.target.dataset.rank!==undefined) setPriority(items[+e.target.dataset.rank],+e.target.value);
};
$('filters').onsubmit=e=>{e.preventDefault();search();};
$('pools').onclick=e=>{const b=e.target.closest('button');if(b&&canBrowse()){pool=b.dataset.pool;search();}};
$('results').onclick=e=>{
  const b=e.target.closest('button');
  if(!canBrowse()||!b||b.disabled) return;
  if(b.dataset.detail!==undefined) return showDetail(+b.dataset.detail);
  if(b.dataset.add) {
    const [i,k]=b.dataset.add.split(',').map(Number), item=expanded.get(i)[k];
    try {
      Courses.validate([...items,item]);
      const course={...item};
      if(controller) {
        const level=Number(b.parentElement.querySelector('select')?.value||2);
        priorities.set(Priority.key(course),level);
        items=[...items,course];
        controller.inbox.push({course,level});
        controller.wake?.();
        states.set(Priority.key(course),'下一轮加入');
        persistPool();drawQueue();drawList();
        if(active==='mine') renderSchedule();
        log(nameOf(item)+' · 已加入当前任务，下一轮开始检查');
        toast('已加入当前任务 · '+nameOf(item));
      } else {
        resetQueue([...items,course]);toast('已加入预选池 · '+nameOf(item));
      }
    } catch(err) {toast(err.message);}
  }
};
$('items').onclick=e=>{
  const release=e.target.closest('[data-release]');
  if(release && demo && controller) {
    const c=items[+release.dataset.release];
    const row=demo.classes.find(x=>Courses.sameClass(x,c));
    if(row && Courses.seats(row)===0) {
      c.jxbrs=row.jxbrs=row.pkrs-1;drawQueue();log(c.kcmc+' · 演示释放 1 个名额');
    }
    return;
  }
  const b=e.target.closest('[data-remove]');
  if(b&&!busy) resetQueue(items.filter((_,i)=>i!==+b.dataset.remove));
};
$('clear').onclick=async()=>{if(!busy&&await ask('清空预选池','只移除待选项，已选课程不受影响。','清空预选池')) resetQueue([]);};
$('rounds').onclick=e=>{if(!busy&&e.target.dataset.n){rounds=+e.target.dataset.n;drawQueue();}};
$('pager').onclick=e=>{if(canBrowse()&&e.target.dataset.page){page+=+e.target.dataset.page;drawList();$('search').scrollIntoView();}};
