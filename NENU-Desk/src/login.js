'use strict';
const signIn=$('signIn'), campus=document.querySelector('main .campus');
const terms=$('terms');
let accepted=false;
let savedPasswordFor='';
function showAccountBox() {
  $('passwordBox').hidden=!$('remember').checked;
  if(!$('remember').checked) $('password').value='';
  $('password').placeholder=savedPasswordFor && savedPasswordFor===$('account').value.trim()
    ?'已保存密码 · 留空沿用，输入可更新':'密码（可选，留空仅记账号）';
}
$('account').oninput=()=>{$('password').value='';showAccountBox();};
$('remember').onchange=showAccountBox;
async function loadAccount() {
  if(!host) return;
  try {
    const prefs=await remote('account');
    savedPasswordFor=prefs.hasPassword?prefs.account:'';
    $('account').value=prefs.account||'';
    $('remember').checked=!!prefs.remember;
    $('forget').hidden=!prefs.remember;
    showAccountBox();
  } catch(e) {
    $('forget').hidden=false;notice(e.message);
  }
}
$('forget').onclick=async()=>{
  if(busy||!host) return;
  if(!await ask('忘记本机账号','清除本助手保存的账号、密码和登录状态。各账号的预选池会保留。','确认清除')) return;
  setSigning(true);
  try {
    await remote('forget');savedPasswordFor='';
    $('remember').checked=false;$('account').value='';$('forget').hidden=true;
    showAccountBox();notice('已清除本机记住的账号和登录信息。');
  } catch(e) {notice('清除失败，请重试。'+e.message);}
  finally {setSigning(false);}
};
function setSigning(value) {
  lock(value);
  for(const id of ['remember','account','password','forget','offline','sso']) $(id).disabled=value;
}
terms.oncancel=e=>e.preventDefault();
$('readTerms').onchange=()=>{$('acceptTerms').disabled=!$('readTerms').checked;};
$('acceptTerms').onclick=async()=>{
  if(!$('readTerms').checked||accepted) return;
  $('acceptTerms').disabled=$('readTerms').disabled=true;
  try {
    if(host) await remote('acceptTerms');
    accepted=true;terms.close();openSignIn();
    setSigning(true);await loadAccount();setSigning(false);
  } catch(e) {
    $('acceptTerms').disabled=$('readTerms').disabled=false;
    document.querySelector('.noticeFoot').textContent=e.message;
  }
};
$('declineTerms').onclick=()=>{
  if(host) remote('exit').catch(()=>window.close());
  else { $('readTerms').checked=false;$('acceptTerms').disabled=true;window.close(); }
};
$('signBrand').append(...Array.from(document.querySelector('header .brand').childNodes,n=>n.cloneNode(true)));
function notice(message='') {
  $('authNotice').textContent=message;
  $('authNotice').hidden=!message;
}
function openSignIn(message='') {
  if(!accepted) return;
  $('signCampus').append(campus);
  notice(message);
  if(!signIn.open) signIn.showModal();
}
function enterDesk() {
  document.querySelector('main .hero').prepend(campus);
  signIn.close();
  $('keyword').focus({preventScroll:true});
}
function sessionEnded() {
  expired=false;
  const pending=[...states.values()].includes('待核对');
  resetMode(demoSession());
  openSignIn(pending?'登录失效，已停止提交。上次申请结果未知，请重新登录后先核对课表。':'教务登录已失效，已停止操作。请重新登录，待选清单不会自动提交。');
}
async function signInToSchool() {
  if(!accepted||busy) return;
  const account=$('account').value.trim();
  if(host&&!account) {notice('请输入学号，用于保存和恢复对应的预选池。');$('account').focus();return;}
  setSigning(true);
  const remember=$('remember').checked;
  notice('请在学校窗口完成认证。关闭该窗口可取消登录。');
  try {
    const login=remote('login','',{remember:remember?'1':'0',account,password:remember?$('password').value:''});
    $('password').value='';
    const result=await login;
    if(typeof result?.term!=='string') throw Error('未收到有效的登录结果，请重试。');
    resetMode(null,result.term,result);
    if(result.saved) savedPasswordFor=result.hasPassword?account:'';
    if(!remember || result.mismatch) $('account').value='';
    showAccountBox();
    enterDesk();
    if(result.saved) $('forget').hidden=false;
    toast(result.mismatch?'学号与填写的账号不同，已按教务学号加载，未保存新密码':remember&&!result.saved?'已登录，登录配置保存失败':items.length?'已恢复 '+items.length+' 个预选教学班':'教务登录成功');
  } catch(e) {
    if(remember && host) $('forget').hidden=false;
    notice(e.message);
  } finally {
    setSigning(false);
    if(!demo && items.length && !signIn.open) refresh();
  }
}
$('offline').onclick=()=>{$('password').value='';enterDesk();};
$('sso').onclick=signInToSchool;
signIn.oncancel=e=>e.preventDefault();
$('connect').onclick=async()=>{
  if(busy||searchBusy) return;
  if(demo) {openSignIn('登录成功后将清空演示数据。');return;}
  await poolSave;
  if(!await ask('退出教务登录',!$('storageNote').hidden?'本次预选池可能尚未保存，退出后可能丢失变更。':'本机预选池会保留。退出将清除操作记录和换课授权，已选课程不受影响。','退出登录')) return;
  lock(true);
  try {
    await remote('logout');
    resetMode(demoSession());
    openSignIn('已退出本次教务登录。');
  } catch(e) {toast(e.message);}
  finally {lock(false);}
};
terms.showModal();
