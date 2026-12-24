'use strict';
const Timetable=(()=>{
  const names=['周一','周二','周三','周四','周五','周六','周日'];
  const clean=s=>String(s??'').normalize('NFKC').replace(/<br\s*\/?>/gi,';').replace(/<[^>]*>/g,' ')
    .replace(/&nbsp;/gi,' ').replace(/[~～—–－至]/g,'-').replace(/[，、]/g,',').trim();
  function expand(expr,max) {
    const set=new Set();
    for(const part of expr.split(',')) {
      const [a,b=a]=part.split('-').map(Number);
      if(!Number.isInteger(a)||!Number.isInteger(b)||a<1||b>max||a>b) return [];
      for(let i=a;i<=b;i++) set.add(i);
    }
    return [...set].sort((a,b)=>a-b);
  }
  function weekInfo(text) {
    const spec=clean(text).replace(/\s+/g,'').replace(/星期[一二三四五六日天1-7]/g,'');
    const weeks=new Set();
    let uncertain=false;
    for(const m of spec.matchAll(/(?:第)?(\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)周/g)) {
      const values=expand(m[1],40);
      if(!values.length) uncertain=true;
      for(const n of values) weeks.add(n);
    }
    const odd=/单周|周\(?单|单\)/.test(spec),even=/双周|周\(?双|双\)/.test(spec);
    return {weeks,parity:odd===even?null:odd?1:0,uncertain:uncertain||(odd&&even)};
  }
  function occurs(event,week) {
    return !week || ((!event.weeks.size || event.weeks.has(week)) && (event.parity===null||week%2===event.parity));
  }
  function parse(row) {
    const events=[],unknown=[];
    const raw=clean(row.xqjc);
    const base=clean(row.zcsm||row.zcmc||row.skzc||'');
    const overall=weekInfo(/^(第)?[\d,\s-]+$/.test(base)?base+'周':base);
    const parts=raw.split(/[;\n|]+/).map(s=>s.trim()).filter(Boolean);
    if(!parts.length) return {events,unknown:['时间待定']};
    for(const part of parts) {
      const days=[...part.matchAll(/(?:星期|礼拜|周)\s*([一二三四五六日天1-7])/g)];
      if(!days.length) {unknown.push(part);continue;}
      const prefix=part.slice(0,days[0].index);
      days.forEach((m,i)=>{
        const day=Number(m[1])||('一二三四五六日'.indexOf(m[1].replace('天','日'))+1);
        const tail=part.slice(m.index+m[0].length,days[i+1]?.index??part.length);
        const periods=tail.match(/^[\s,:：第【\[（(]*第?\s*(\d{1,2}(?:\s*[-,]\s*\d{1,2})*)(?!\d)/);
        if(!periods || /^\s*周/.test(tail.slice(periods[0].length))) {unknown.push(m[0]+tail);return;}
        const values=expand(periods[1].replace(/\s/g,''),20);
        if(!values.length) {unknown.push(m[0]+tail);return;}
        const suffix=tail.slice(periods[0].length);
        const spec=weekInfo([prefix,suffix].join(' '));
        if(overall.weeks.size) {
          spec.weeks=spec.weeks.size?new Set([...spec.weeks].filter(w=>overall.weeks.has(w))):overall.weeks;
          if(!spec.weeks.size) spec.uncertain=true;
        }
        if(spec.parity===null) spec.parity=overall.parity;
        else if(overall.parity!==null && overall.parity!==spec.parity) spec.uncertain=true;
        if(spec.uncertain||overall.uncertain) unknown.push(m[0]+tail);
        for(let j=0;j<values.length;j++) {
          const start=values[j];
          while(j+1<values.length && values[j]+1===values[j+1]) j++;
          events.push({day,start,end:values[j],...spec});
        }
      });
    }
    return {events,unknown};
  }
  function color(row) {
    let n=0;
    for(const ch of String(row.kcrwdm)) n=(n*31+ch.charCodeAt(0))>>>0;
    return n%7;
  }
  // Keep overlapping sessions in one clickable group, including odd/even-week alternatives.
  function groups(events) {
    const blocks=[];
    for(const e of [...events].sort((a,b)=>a.day-b.day||a.start-b.start)) {
      const prev=blocks.at(-1);
      if(prev && prev.day===e.day && prev.end>=e.start) {
        prev.end=Math.max(prev.end,e.end);
        if(!prev.entries.some(x=>x.index===e.index)) prev.entries.push(e);
      } else blocks.push({day:e.day,start:e.start,end:e.end,entries:[e]});
    }
    return blocks;
  }
  return {names,clean,parse,occurs,color,groups};
})();
if(typeof module!=='undefined') module.exports=Timetable;
