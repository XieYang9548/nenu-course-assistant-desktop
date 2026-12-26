function demoSession() {
  const records=[
    ['CS101','Python 程序设计','信息科学与技术学院','02',3,'李明','周一 3-4 节',30,42],
    ['ART210','电影艺术赏析','传媒科学学院','08',2,'陈晓','周三 7-8 节',58,60],
    ['MTH102','高等数学 A（下）','数学与统计学院','02',4,'孙文','周二 1-2 节',45,45],
    ['ENG206','英语演讲与辩论','外国语学院','06',2,'吴桐','周四 5-6 节',23,40],
    ['PSY107','心理学与生活','心理学院','06',2,'赵宁','周五 3-4 节',51,60],
    ['PE032','羽毛球基础','体育学院','08',1,'周林','周一 7-8 节',25,30],
    ['GEO103','自然地理学','地理科学学院','07',3,'徐清','周四 1-2 节',32,40],
    ['HIS206','中国古代史','历史文化学院','02',3,'林然','周五 1-2 节',30,40],
    ['EDU105','教育学原理','教育学部','02',3,'刘安','周三 7-8 节',40,55],
    ['PH201','大学物理','物理学院','02',3,'金平','周三 1-2 节',28,50],
    ['PE004','体育4','体育学院','08',1,'张老师','周二 7-8 节',29,30],
  ];
  const courses=records.map(([kcbh,kcmc,kkyxmc,pool,xf])=>({pool,kcbh,kcmc,kkyxmc,xf,kcptdm:kcbh+'-demo'}));
  const classes=records.map((r,i)=>({...courses[i],kcrwdm:'demo'+i,jxbmc:'01 班',teaxms:r[5],xqjc:r[6],jxbrs:r[7],pkrs:r[8]}));
  classes.push({...classes[0],jxbmc:'02 班',teaxms:'王悦',kcrwdm:'python-02',jxbrs:42,xqjc:'周二 5-6 节'});
  const sports=classes.find(c=>c.kcbh==='PE004');
  sports.jxbmc='羽毛球 01 班';
  classes.push({...sports,jxbmc:'网球 02 班',teaxms:'李老师',kcrwdm:'pe4-02',jxbrs:30,xqjc:'周四 7-8 节'},
    {...sports,jxbmc:'排球 03 班',teaxms:'王老师',kcrwdm:'pe4-03',jxbrs:26,xqjc:'周一 5-6 节'});
  const rooms=['信息楼 302','传媒楼 101','数学楼 203','外语楼 405','逸夫楼 206','体育馆','地理楼 305','文科楼 307','田家炳楼 102','物理楼 201','体育馆','信息楼 305','网球场','排球馆'];
  classes.forEach((c,i)=>{c.jxcdmcs=rooms[i];c.zcsm='1-16周';});
  const selected=[classes[8],classes[9],
    {...classes[9],kcmc:'中国近现代史纲要',kcbh:'HIS102',kcptdm:'h2',kcrwdm:'h2',teaxms:'魏宁',xqjc:'周一 1-2 节',jxcdmcs:'文科楼 302',xf:2},
    {...classes[9],kcmc:'大学英语',kcbh:'ENG101',kcptdm:'e1',kcrwdm:'e1',teaxms:'林悦',xqjc:'周二 3-4 节；周四 3-4 节',jxcdmcs:'外语楼 208'},
    {...classes[9],kcmc:'体育与健康',kcbh:'PE109',kcptdm:'p1',kcrwdm:'p1',teaxms:'赵晨',xqjc:'周五 5-6 节',jxcdmcs:'田径场',xf:1},
    {...classes[9],kcmc:'教师口语',kcbh:'EDU116',kcptdm:'t1',kcrwdm:'t1',teaxms:'方晴',xqjc:'周二 9-10 节',jxcdmcs:'逸夫楼 201',zcsm:'1-16周(单)',xf:1}
  ];
  async function call(op,pool,data) {
    await new Promise(r=>setTimeout(r,op==='add'?450:85));
    if(op==='yxkc') return {rows:selected.filter(c=>c.pool===pool)};
    if(op==='kxkc') return {rows:classes.filter(c=>c.kcptdm===data.kcptdm && c.pool===pool)};
    if(op==='cancel') {
      const i=selected.findIndex(c=>c.pool===pool && c.kcrwdm===data.kcrwdm && c.kcmc===data.kcmc);
      if(i<0) return {code:-1,message:'未找到原课'};
      selected[i].jxbrs--;selected.splice(i,1);return {code:0};
    }
    if(op==='add') {
      const item=classes.find(c=>c.pool===pool && c.kcrwdm===data.kcrwdm);
      if(!item) throw Error('模拟教学班不存在');
      if(selected.some(c=>Priority.conflict(c,item)))
        return {code:-2,message:'与已选课上课时间冲突，保留原课'};
      if(!Courses.seats(item)) return {code:-1,message:'名额已满'};
      item.jxbrs++;
      selected.push(item);
      return {code:0};
    }
    throw Error('演示不支持此操作');
  }
  function search(pool,params) {
    return courses.filter(c=>(!pool||c.pool===pool) && (c.kcmc+c.kcbh).toLowerCase().includes(params.kcxx.toLowerCase()) &&
      classes.some(x=>x.kcptdm===c.kcptdm && (!params.xq||x.xqjc.includes('周'+' 一二三四五六日'[params.xq])) &&
      (params.hasme==='0'||Courses.seats(x)>0)));
  }
  return {call,search,items:[{...classes[1]},{...classes[4]}],classes};
}
