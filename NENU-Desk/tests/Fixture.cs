using System;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

// Only compiled by tests/bridge.ps1. The fixture host uses the reserved .invalid domain.
partial class Desk {
    readonly string trace=Path.Combine(Path.GetTempPath(),"NENUDesk-bridge.txt");
    int adds, attempts, configs, drops, fills;
    bool expireNext;
    readonly bool resume=Array.IndexOf(Environment.GetCommandLineArgs(),"--resume")>=0;
    void SetFixture(CoreWebView2 web, Button done) {
        int attempt=++attempts;
        bool returned=false;
        web.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
        web.WebResourceRequested+=(s,a)=>{
            var uri=new Uri(a.Request.Uri);
            string path=uri.AbsolutePath;
            File.AppendAllText(trace,path+"\n");
            string course=@"{""kcmc"":""测试课"",""kcrwdm"":""Q"",""kcptdm"":""P"",""pkrs"":3,""jxbrs"":0,""xqjc"":""周三7-8节""}";
            string data="{\"rows\":[]}";
            string type="application/json";
            if(path=="/new/welcome.page" && uri.Query=="?ui=new") {
                type="text/html";
                data="<!doctype html><title>Offline fixture</title>";
                if(!returned) {
                    a.Response=env.CreateWebResourceResponse(null,302,"Found","Location: http://fixture.invalid/\r\n");
                    return;
                }
            } else if(path=="/") {
                a.Response=env.CreateWebResourceResponse(null,302,"Found","Location: https://auth.fixture.invalid/login\r\n");
                return;
            } else if(path=="/login") {
                type="text/html";
                data=@"<!doctype html><title>Mock SSO</title>
                    <form hidden><input name=username><input id=password type=password name=passwordText></form>
                    <form id=pwdFromId><input type=text name=username>
                    <input type=password name=passwordText id=password readonly
                        onfocus='setTimeout(()=>this.readOnly=false,280)'
                        oninput='window.passwordInput=true' onchange='window.passwordChange=true'></form>";
            } else if(path.EndsWith("/config")) {
                configs++;
                if(attempt==4) data=@"{""code"":0,""data"":{""xnxqmc"":""TEST"",""xsxx"":{""xh"":""other-student""}}}";
                else data=configs==1?"{\"code\":-401}":"{\"code\":0,\"data\":{\"xnxqmc\":\"TEST\"}}";
            }
            else if(path.EndsWith("/hzkc") && expireNext) {
                expireNext=false; data="{\"code\":-401,\"message\":\"登录失效\"}";
            }
            else if(path.EndsWith("/02/yxkc") && drops==0)
                data=@"{""rows"":[{""kcmc"":""原课"",""kcrwdm"":""R"",""jxbdm"":""J"",""xqjc"":""周三7-8节""}]}";
            else if(path.EndsWith("/kxkc")) data="{\"rows\":["+course+","+course.Replace("\"Q\"","\"S\"")+"]}";
            else if(path.EndsWith("/hzkc") || (adds>0 && path.EndsWith("/08/yxkc"))) data="{\"rows\":["+course+"]}";
            else if(path.EndsWith("/02/cancel")) {
                using(var reader=new StreamReader(a.Request.Content)) {
                    string form=reader.ReadToEnd();
                    File.AppendAllText(trace,form+"\n");
                    if(form.Contains("kcrwdm=R") && form.Contains("jxbdm=J") && !form.Contains("target=")) drops++;
                }
                data="{\"code\":0}";
            }
            else if(path.EndsWith("/add")) {
                using(var reader=new StreamReader(a.Request.Content)) {
                    string form=reader.ReadToEnd();
                    File.AppendAllText(trace,form+"\n");
                    if(form.Contains("hlct=0") && form.Contains("kcrwdm=Q") && form.Contains("qz=-1")) adds++;
                }
                data="{\"code\":0}";
            }
            a.Response=env.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(data)),200,"OK","Content-Type: "+type+"; charset=utf-8");
        };
        web.NavigationCompleted+=async (s,a)=>{
            if(a.IsSuccess && web.Source=="https://auth.fixture.invalid/login") {
                if(attempt>1) {
                    if(!web.Profile.IsInPrivateModeEnabled && !web.Settings.IsPasswordAutosaveEnabled) {
                        for(int n=0;n<30;n++) {
                            await Task.Delay(100);
                            var ok=await web.ExecuteScriptAsync(@"document.querySelector('#pwdFromId input').value==='demo-student' &&
                                document.querySelector('#pwdFromId [type=password]:not([readonly])')?.value==='test-only-123' &&
                                !document.querySelector('form[hidden] [type=password]').value && window.passwordInput && window.passwordChange");
                            if(ok=="true") {
                                var guards=await web.ExecuteScriptAsync(@"(()=>{
                                    const fill="+FillScript+@";
                                    const name=document.querySelector('#pwdFromId input'), box=document.querySelector('#pwdFromId [type=password]');
                                    const run=()=>fill('https://auth.fixture.invalid/login','demo-student',true,'fixture-replacement');
                                    box.value='manual-entry';
                                    if(run()!=='occupied'||box.value!=='manual-entry')return false;
                                    box.value='';name.value='another-account';
                                    if(run()!=='different'||box.value)return false;
                                    name.value='demo-student';name.form.action='https://fixture.invalid/elsewhere';
                                    return run()==='stop' && !box.value;
                                })()");
                                if(guards=="true") fills++;
                                break;
                            }
                        }
                    } else await Task.Delay(200);
                }
                BeginInvoke((Action)(()=>{
                    if(attempt==1) login.Close();
                    else {returned=true;web.Navigate(Entry);}
                }));
            }
        };
        done.EnabledChanged+=(s,a)=>{
            if(done.Enabled && attempt==2 && configs==1) BeginInvoke((Action)(()=>done.PerformClick()));
        };
    }
    async Task Check(string step,string condition,string action) {
        File.AppendAllText(trace,step+"\n");
        for(int i=0;i<100;i++) {
            if(await ui.ExecuteScriptAsync(condition)=="true") {
                await ui.ExecuteScriptAsync(action);return;
            }
            await Task.Delay(100);
        }
        throw new Exception(step+" "+await ui.ExecuteScriptAsync("document.body.innerText"));
    }
    async void TestBridge(object sender,CoreWebView2NavigationCompletedEventArgs args) {
        if(resume) {attempts=2;configs=2;File.AppendAllText(trace,"Restarted\n");}
        else {
            File.WriteAllText(trace,"Starting\n");
            Directory.CreateDirectory(Path.Combine(AppDataRoot,"Pools"));
            File.Delete(PoolPath("demo-student","TEST"));
            File.Delete(PoolPath("other-student","TEST"));
            File.Delete(AccountFile);
        }
        try {
            await Check("Cannot log in before terms","terms.open && !signIn.open && $('acceptTerms').disabled","remote('login').catch(()=>window.noLogin=true)");
            await Check("Accept terms","window.noLogin && !signIn.open","$('readTerms').click();$('acceptTerms').click()");
            if(resume) {
                await Check("Read local preferences on restart","signIn.open && !busy && $('remember').checked && $('account').value==='demo-student' && !$('password').value && $('password').placeholder.includes('已保存')","$('sso').click()");
                await Check("Read pool and priority on restart","!demo && !busy && items.length===2 && items[0].kcrwdm==='Q' && levelOf(items[0])===3 && items[1].kcrwdm==='S' && levelOf(items[1])===1 && !prepared && !controller","$('connect').click()");
                await Check("Logout restored account","$('modal').open","$('yes').click()");
                await Check("Other account","signIn.open && !busy","$('remember').click();$('account').value='demo-student';$('sso').click()");
                await Check("Other account has own pool","!demo && !busy && !items.length && !priorities.size && $('toast').textContent.includes('教务学号')","$('connect').click()");
                await Check("Logout other account","$('modal').open","$('yes').click()");
                await Check("Forget account","signIn.open && !busy && !$('forget').hidden","$('forget').click();$('yes').click()");
                await Check("Check cleared data","!busy && $('forget').hidden && !$('remember').checked && !$('account').value","void 0");
                if(fills!=1 || adds!=0 || drops!=0 || File.Exists(AccountFile)) throw new Exception("Persistence error");
                File.AppendAllText(trace,"PASS\n");
                return;
            }
            await Check("Cancel private login","signIn.open && !busy","$('remember').checked=false;$('account').value='temporary';$('sso').click()");
            await Check("Retry and opt in","signIn.open && !busy && $('authNotice').textContent==='已取消登录'","$('remember').click();$('account').value='demo-student';$('password').value='test-only-123';$('sso').click()");
            await Check("Recover from config failure","!demo && !busy && !signIn.open && $('intro').textContent.includes('TEST')","void 0");
            if(configs!=2 || adds!=0 || fills!=1 || !File.Exists(AccountFile) ||
               Encoding.UTF8.GetString(File.ReadAllBytes(AccountFile)).Contains("demo-student")) throw new Exception("Login state error");
            if(Encoding.UTF8.GetString(File.ReadAllBytes(AccountFile)).Contains("test-only-123")) throw new Exception("Plaintext");
            await Check("Independent catalogue read","!busy","Promise.all([call('yxkc','02',{page:'1',rows:'50'}),browse('hzkc','08',{page:'1',rows:'60',nd:'',zydm:'',kcxx:'',xq:'',hasme:'0'})]).then(([a,b])=>window.parallel=a.rows[0].kcrwdm==='R' && b.rows[0].kcrwdm==='Q')");
            await Check("Concurrent responses routed correctly","window.parallel","void 0");
            expireNext=true;
            await Check("Session expires","!demo && !busy","document.querySelector('[data-pool=\"08\"]').click()");
            await Check("Restore saved ID","signIn.open && !busy && $('authNotice').textContent.includes('失效')","$('account').value='';$('remember').checked=false;loadAccount()");
            await Check("Reauthenticate","$('remember').checked && $('account').value==='demo-student'","$('sso').click()");
            await Check("Search","!demo && !busy && !signIn.open","document.querySelector('[data-pool=\"08\"]').click()");
            await Check("Detail","!!document.querySelector('.expand') && !busy","document.querySelector('.expand').click()");
            var probe="window.rejected=false; remote('cancel','02',{kcrwdm:'R',kcmc:'原课',jxbdm:'J',target:'Q'}).catch(()=>window.rejected=true)";
            await Check("Reject unauthorized drop","!!document.querySelector('[data-add]') && !busy",probe);
            await Check("Prepare only","window.rejected","document.querySelector('[data-add]').click();document.querySelectorAll('[data-add]')[1].click();setPriority(items[0],3);setPriority(items[1],1);$('prepareSwap').click()");
            await Check("Approve once","$('modal').open && !$('modal').querySelector('input') && $('message').textContent.includes('无法恢复')","$('yes').click()");
            await Check("No writes before start","!!prepared && !busy","void 0");
            if(adds!=0 || drops!=0) throw new Exception("Premature write");
            await ui.ExecuteScriptAsync("$('start').click()");
            await Check("Remain active when all done","controller?.idle && states.get('Q')==='已选上' && $('logs').textContent.includes('退课响应至新申请用时')","$('start').click()");
            await Check("Verify","!busy && states.get('Q')==='已选上'",probe);
            await Check("Reject reused permission","window.rejected","$('connect').click()");
            await Check("Exit","$('modal').open","$('yes').click()");
            await Check("Disconnect","!!demo && signIn.open && !busy && document.querySelectorAll('.course').length===10 && !$('results').innerText.includes('测试课')","void 0");
            if(adds!=1 || drops!=1 || fills!=2 || !File.Exists(AccountFile)) throw new Exception("Unexpected submission or saved state");
            File.AppendAllText(trace,"Restart required\n");
        } catch(Exception ex) {File.AppendAllText(trace,ex.ToString());Environment.ExitCode=1;}
        finally {Close();}
    }
}
