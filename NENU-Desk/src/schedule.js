'use strict';
let planned=[],syncTime=null,view='grid',syncError=false;
const periodText=e=>e.start+(e.start===e.end?'':'–'+e.end)+' 节';
const roomOf=c=>Timetable.clean(c.jxcdmcs||c.jxcdmc||c.jsmc||'');
const timeOf=c=>Timetable.clean(c.xqjc)||'时间待定';
function resetSchedule() {
  planned=[];$('showPool').checked=true;
  syncTime=null;syncError=false;view='grid';
  $('week').value='0';$('credits').replaceChildren();$('courseBody').replaceChildren();
  if($('courseDetails').open) $('courseDetails').close();
}
function syncLabel() {
  const last=syncTime?.toLocaleTimeString('zh-CN',{hour12:false});
  $('syncState').textContent=syncError?(last?'同步失败，保留 '+last+' 的课表':'课表读取失败，请稍后刷新'):
    (last?'上次同步 '+last:'正在同步课表…');
  $('syncState').classList.toggle('stale',syncError);
  $('syncMode').textContent=(demo?'模拟数据  ·  ':'')+(controller?.idle?'持续运行，等待新课':controller?'抢课中，选上即更新':'每 30 秒自动刷新');
}
function acceptSchedule(rows) {
  selected=rows;
  syncTime=new Date();syncError=false;nextSync=Date.now()+30000;
  if(active==='mine') renderSchedule();
}
async function refresh() {
  if(busy||$('signIn').open) return;
  nextSync=Date.now()+30000;
  lock(true);$('syncState').textContent='正在同步课表…';
  try {acceptSchedule(await Courses.selected(call));}
  catch(e) {syncError=true;syncLabel();log('课表同步失败 · '+e.message);}
  finally {lock(false);}
}
function backgroundSync() {
  if(active==='mine'&&!busy&&!document.hidden&&!document.querySelector('dialog[open]')&&
     (!syncTime||Date.now()-syncTime.getTime()>=30000)) refresh();
}
let nextSync=0;
setInterval(()=>{
  if(Date.now()>=nextSync && !busy && active==='mine' && !document.hidden && !document.querySelector('dialog[open]')) {
    nextSync=Date.now()+30000;
    refresh();
  }
},1000);
document.addEventListener('visibilitychange',backgroundSync);
function stateText(c) {return c.preselected?'预选':'已选';}
function courseLabel(c) {
  return planned.some(x=>isAlternative(x,c))?c.kcmc+' · '+(c.jxbmc||c.kcrwdm):c.kcmc;
}
function rankText(c) {return Priority.names[levelOf(c)]+'优先';}
function cardType(c){return c.preselected?'waiting':'enrolled';}
function courseRow(c,i,note='') {
  return '<button class="entry scheduled" data-course="'+i+'"><span class="tag '+cardType(c)+'">'+stateText(c)+'</span><div><strong>'+esc(courseLabel(c))+'</strong>'+
    '<div class="sub">'+esc([c.jxbmc,c.teaxms,timeOf(c),roomOf(c)].filter(Boolean).join(' · '))+'</div>'+
    (note?'<div class="note">'+esc(note)+'</div>':'')+'</div><span>'+rankText(c)+'</span><span class="seats">'+esc(c.xf??'—')+' 学分</span></button>';
}
function blockHTML(block) {
  const entries=block.entries,indices=entries.map(e=>e.index);
  const height=block.end-block.start+1;
  const conflict=entries.some((a,i)=>entries.slice(i+1).some(b=>Priority.overlaps(a,b)));
  const cards=indices.map(i=>{
    const c=planned[i];
    return '<span class="lessonPart '+cardType(c)+'">'+
      '<span class="courseMeta">'+stateText(c)+' · '+Priority.names[levelOf(c)]+(indices.length>1?' · '+periodText(entries.find(e=>e.index===i)):'')+'</span>'+
      '<strong>'+esc(courseLabel(c))+'</strong>'+(height>1 && indices.length===1?'<span class="teacher">'+esc([c.teaxms,roomOf(c)].filter(Boolean).join(' · ')||periodText(block))+'</span>':'')+'</span>';
  }).join('');
  const label=indices.map(i=>stateText(planned[i])+' '+courseLabel(planned[i])+' '+rankText(planned[i])).join(' / ');
  return '<button class="lesson'+(entries.length>1?' combined':'')+(conflict?' clash':'')+'" style="grid-row:'+(block.start+1)+' / span '+height+
    ';grid-column:'+(block.day+1)+'" data-course="'+indices.join(',')+'" title="'+esc(label)+'">'+cards+'</button>';
}
function renderSchedule() {
  syncLabel();
  const isGrid=view==='grid';
  $('gridView').classList.toggle('on',isGrid);$('listView').classList.toggle('on',!isGrid);
  $('week').hidden=!isGrid;
  const unselected=items.filter(c=>!selected.some(x=>Courses.sameClass(x,c)));
  planned=selected.map(c=>({...c,preselected:false}));
  if($('showPool').checked) planned.push(...unselected.map(c=>({...c,preselected:true})));
  const conflicts=unselected.filter(c=>[...selected,...unselected].some(x=>Priority.conflict(c,x)));
  $('conflictCount').textContent=(syncTime?unselected.length+' 个预选班'+(conflicts.length?' · '+conflicts.length+' 个班有冲突':''):'');
  $('conflictCount').classList.toggle('warn',!!conflicts.length);
  const credits=selected.map(c=>c.xf==null||c.xf===''?NaN:Number(c.xf));
  $('credits').textContent=syncTime?'已选 '+selected.length+' 门'+(credits.every(Number.isFinite)?' · '+Number(credits.reduce((a,b)=>a+b,0).toFixed(2))+' 学分':''):'';
  if(!syncTime) {$('schedule').innerHTML=empty(syncError?'课表读取失败，请手动刷新':'正在核对已选课表…','calendar');return;}
  if(!isGrid) {
    $('schedule').innerHTML=planned.map((c,i)=>courseRow(c,i)).join('')||empty('暂无已选课程','calendar');return;
  }
  const week=Number($('week').value),events=[],extras=[];
  planned.forEach((c,index)=>{
    const parsed=Timetable.parse(c);
    for(const e of parsed.events) if(Timetable.occurs(e,week)) events.push({...e,index});
    if(parsed.unknown.length) extras.push(courseRow(c,index,'部分时间待核对 · '+parsed.unknown.join('；')));
  });
  const periods=Math.max(12,...events.map(e=>e.end)),today=new Date().getDay()||7;
  let html='<div class="sheetScroll"><div class="weekGrid" style="--periods:'+periods+'"><div class="weekday">节次</div>';
  html+=Timetable.names.map((name,i)=>'<div class="weekday '+(today===i+1?'today':'')+'">'+name+'</div>').join('');
  for(let n=1;n<=periods;n++) {
    html+='<div class="period" style="grid-column:1;grid-row:'+(n+1)+'">'+n+'</div>';
    for(let d=1;d<=7;d++) html+='<div aria-hidden="true" class="cell '+(d===today?'today':'')+'" style="grid-column:'+(d+1)+';grid-row:'+(n+1)+'"></div>';
  }
  const blocks=Timetable.groups(events);
  html+=blocks.map(blockHTML).join('')+'</div></div>';
  if(!events.length) html+='<div class="sheetTip">'+(selected.length?'本周暂无可排入网格的课程':'暂无已选课程')+'</div>';
  if(extras.length) html+='<div class="sheetTip">未完整排入课表的课程</div>'+extras.join('');
  html+='<div class="sheetTip">点击色块设置优先级。预选不计入学分，未注明周次的课在每周显示。</div>';
  const scroll=$('schedule').querySelector('.sheetScroll')?.scrollLeft||0;
  $('schedule').innerHTML=html;
  $('schedule').querySelector('.sheetScroll').scrollLeft=scroll;
}
$('schedule').onclick=e=>{
  const button=e.target.closest('[data-course]');
  if(!button) return;
  const indices=button.dataset.course.split(',').map(Number);
  const records=indices.map(i=>planned[i]);
  const related=planned.filter((c,i)=>!indices.includes(i)&&records.some(r=>Priority.conflict(r,c)||isAlternative(r,c)));
  const courses=[...records,...related];
  const clash=courses.some((a,i)=>courses.slice(i+1).some(b=>Priority.conflict(a,b)));
  const alternatives=records.some(r=>courses.some(x=>isAlternative(x,r)));
  $('courseBody').innerHTML=(alternatives?'<div class="clashHelp">同一门课可以预选多个班。首选班满员时会尝试下一班。授权后，仅更高优先级班可替换已选班。</div>':'')+(clash?'<div class="clashHelp">上课时间重叠。为目标预选课设置更高优先级，再点击「同意自动换课」。</div>':'')+
    courses.map((c,i)=>'<div class="detailHead"><span class="tag '+cardType(c)+'">'+stateText(c)+'</span><h2>'+esc(courseLabel(c))+'</h2>'+prioritySelect(c,'data-level="'+i+'"')+'</div><dl>'+
    [['教学班',c.jxbmc],['教师',c.teaxms],['上课时间',timeOf(c)],['周次',c.zcsm||c.zcmc||c.skzc],['上课地点',roomOf(c)],['课程编号',c.kcbh],['学分',c.xf],['任务码',c.kcrwdm]]
      .filter(([,v])=>v!==undefined&&v!==null&&v!=='').map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>').join('')+'</dl>').join('')+
    '<p class="detailNote">'+(busy?'当前正在运行，结束后可调整优先级。':'设置立即生效，随预选池保存。调优先级本身不会退课。')+'</p>';
  $('courseBody').onchange=e=>{
    if(e.target.dataset.level!==undefined) setPriority(courses[+e.target.dataset.level],+e.target.value);
  };
  $('courseDetails').showModal();
};
for(let i=1;i<=24;i++) $('week').add(new Option('第 '+i+' 周',String(i)));
$('showPool').onchange=renderSchedule;
$('week').onchange=renderSchedule;
$('gridView').onclick=()=>{view='grid';renderSchedule();};
$('listView').onclick=()=>{view='list';renderSchedule();};
$('refresh').onclick=refresh;
resetMode(demo);
