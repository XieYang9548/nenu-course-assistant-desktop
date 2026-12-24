// Replay audited v2.0.3 frontend logic with entirely local stubs. Never launch the original executable.
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const original=fs.readFileSync(require('node:path').join(__dirname,'../.review/grab-core.js'));
assert.equal(require('node:crypto').createHash('sha256').update(original).digest('hex'),
  '374f32ea65ebbfbc43de23ac0482e210b1ae1ca7e1ced1d0d0c2e7dd5156def9');
const target={kcmc:'新课',kcrwdm:'new',kcptdm:'course',xklxdm:'08',autoReplace:true};
const conflict={code:-1,message:'与 您的《同名课》上课时间有冲突'};
function replay(skip=false) {
  const enrolled=[{kcmc:'同名课',kcrwdm:'first'},{kcmc:'同名课',kcrwdm:'second'}];
  const calls=[];
  const ctx=vm.createContext({
    grabSucceeded:[],grabSkipped:[],grabStop:false,grabAttempt:1,addLog(){},
    document:{getElementById:()=>({checked:skip})},
    apiQueryDetail:async()=>({rows:[{...target,pkrs:20,jxbrs:19}]}),
    apiQuerySelected:async()=>({rows:enrolled}),
    apiCancelCourse:async id=>{
      calls.push('drop '+id);enrolled.splice(enrolled.findIndex(x=>x.kcrwdm===id),1);return {code:0};
    },
    apiAddCourse:async id=>{
      calls.push('add '+id);return calls.length===1?conflict:{code:-1,message:'名额已满'};
    }
  });
  vm.runInContext(original.toString(),ctx);
  return {ctx,calls,enrolled};
}
test('旧版复现：先退同名第一条，后续申请失败，原课未恢复',async()=>{
  const {ctx,calls,enrolled}=replay();
  assert.equal(await ctx.attemptEnroll(target,0),'retry');
  assert.deepEqual(calls,['add new','drop first','add new']);
  assert.deepEqual(enrolled.map(x=>x.kcrwdm),['second']);
});
test('旧版复现：余量检查时点击停止，仍继续退选',async()=>{
  const {ctx,calls}=replay();
  const check=ctx.apiQueryDetail;
  ctx.apiQueryDetail=async()=>{ctx.stopGrab();return check();};
  await ctx.attemptEnroll(target,0);assert.ok(ctx.grabStop);assert.ok(calls.includes('drop first'));
});
test('旧版复现：勾选跳过冲突仍发确认请求',async()=>{
  const {ctx,calls}=replay(true);
  ctx.apiAddCourse=async(id,name,pool,confirm=false)=>{
    calls.push(confirm);return confirm?{code:0}:{...conflict,code:-2};
  };
  await ctx.attemptEnroll(target,0);assert.deepEqual(calls,[false,true]);assert.equal(ctx.grabSkipped.length,0);
});
test('旧版对照：关闭自动替换时不触发退选',async()=>{
  const {ctx,calls}=replay();
  await ctx.attemptEnroll({...target,autoReplace:false},0);assert.deepEqual(calls,['add new']);
});
