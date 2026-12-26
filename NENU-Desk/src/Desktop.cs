using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool SetDllDirectory(string path);
    [STAThread] static void Main(string[] args) {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        string lib = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "lib");
        SetDllDirectory(lib);
        AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e) {
            string name = new AssemblyName(e.Name).Name;
            if (name != "Microsoft.Web.WebView2.WinForms" && name != "Microsoft.Web.WebView2.Core") return null;
            return Assembly.LoadFrom(Path.Combine(lib, name + ".dll"));
        };
        bool first;
        string mutexName=@"Local\NENU_CourseDesk_A1";
        if (args.Length==1 && args[0]=="--self-test") mutexName+="_test";
#if FIXTURE
        mutexName+="_fixture";
#endif
        using (var mutex = new Mutex(true, mutexName, out first)) {
            if (!first) { MessageBox.Show("选课助手已经打开，请切换至已有窗口。"); return; }
            try { Run(args); }
            catch (Exception ex) { MessageBox.Show("请保留同目录的 lib 文件夹，并安装 Edge WebView2。\n" + ex.Message); }
        }
    }
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static void Run(string[] args) { Application.Run(new Desk(args.Length==1 && args[0]=="--self-test")); }
}

partial class Desk : Form {
#if FIXTURE
    const string Origin = "https://fixture.invalid";
#else
    const string Origin = "https://bkjx.nenu.edu.cn";
#endif
    const string Entry = Origin + "/new/welcome.page?ui=new";
    readonly WebView2 ui = new WebView2 { Dock = DockStyle.Fill };
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 8000000 };
    readonly bool testing;
    CoreWebView2Environment env;
    WebView2 school;
    Form login;
    bool busy, browsing, writing, exchanging;
    int scheduleReads;
    readonly HashSet<string> swapPermits=new HashSet<string>();
    string Permit(Request r) {
        string target;
        if(r.data==null || !r.data.TryGetValue("target",out target) || String.IsNullOrWhiteSpace(target) ||
            String.IsNullOrWhiteSpace(r.data["kcrwdm"]) || r.data["kcrwdm"]==target ||
            String.IsNullOrWhiteSpace(r.data["kcmc"])) throw new Exception("无效的教学班换课组合");
        return json.Serialize(new[]{r.pool,r.data["kcrwdm"],r.data["kcmc"],r.data["jxbdm"],target});
    }
    readonly double scale;
    public Desk(bool test) {
        testing = test;
        Text = "NENU 选课助手";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        using(var g=Graphics.FromHwnd(IntPtr.Zero)) scale=g.DpiX/96.0;
        MinimumSize = new Size((int)(900*scale), (int)(600*scale));
        ClientSize = new Size((int)(1280*scale), (int)(826*scale));
        if (!Screen.PrimaryScreen.WorkingArea.Contains(new Rectangle(Point.Empty,Size))) WindowState = FormWindowState.Maximized;
        Controls.Add(ui);
        Shown += Init;
        FormClosing += delegate(object s, FormClosingEventArgs e) {
            if ((writing || exchanging) && MessageBox.Show(exchanging ? "本次任务已发出退课请求。退出可能中断换课或恢复原课，请核对课表。仍要退出吗？" : "有选课请求正在处理。关闭无法撤销已发出的请求，仍要退出吗？",
                Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes) e.Cancel=true;
        };
        FormClosed += delegate { Disconnect(); };
    }
    async void Init(object sender, EventArgs e) {
        try {
            var profilePath = Path.Combine(AppDataRoot,"WebView");
            env = await CoreWebView2Environment.CreateAsync(null,profilePath);
            await ui.EnsureCoreWebView2Async(env);
            var core = ui.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.IsPasswordAutosaveEnabled=false;
            bool initial=true;
            core.NavigationStarting += (s,a) => { a.Cancel=!initial; initial=false; };
            core.NewWindowRequested += (s,a) => a.Handled=true;
            core.WebMessageReceived += Receive;
#if FIXTURE
            core.NavigationCompleted += TestBridge;
#endif
            if (testing) core.NavigationCompleted += SelfTest;
            using (var reader=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("desk.html")))
                core.NavigateToString(reader.ReadToEnd());
        } catch (Exception ex) { MessageBox.Show("无法初始化桌面界面，请检查 WebView2 环境。\n"+ex.Message); Close(); }
    }
    async void SelfTest(object s, CoreWebView2NavigationCompletedEventArgs a) {
        await Task.Delay(700);
        try {
            var ok = await ui.ExecuteScriptAsync("document.querySelector('#terms:modal')!==null && !document.querySelector('#signIn').open && document.querySelector('#acceptTerms').disabled");
            File.WriteAllText(Path.Combine(Path.GetTempPath(),"NENUDesk-check.txt"),a.IsSuccess+" "+a.WebErrorStatus+" "+ok+" "+ui.CoreWebView2.Source.Substring(0,Math.Min(40,ui.CoreWebView2.Source.Length)));
            using (var file=File.Create(Path.Combine(Path.GetTempPath(),"NENUDesk-check.png")))
                await ui.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file);
            Environment.ExitCode = ok=="true" ? 0 : 2;
        } catch { Environment.ExitCode=3; }
        Close();
    }
    void Disconnect() {
        exchanging=false;
        swapPermits.Clear();
        poolFile=null;
        verified=false;
        if (login!=null) login.Dispose();
        school=null; login=null;
    }
    static bool Official(string url) {
        Uri uri;
        return Uri.TryCreate(url,UriKind.Absolute,out uri) && uri.GetLeftPart(UriPartial.Authority)==Origin;
    }
    class Request {
        public int id {get;set;}
        public bool browse {get;set;}
        public string op {get;set;}
        public string pool {get;set;}
        public Dictionary<string,string> data {get;set;}
    }
    async void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
#if FIXTURE
        File.AppendAllText(trace,"Message "+e.Source+"\n");
#endif
        if (testing || e.Source!="about:blank") return;
        Request r;
        try { r=json.Deserialize<Request>(e.WebMessageAsJson); } catch { return; }
        if(r==null) return;
        if(r.op=="savePool") {
            try {SavePool(r); Reply(r.id,true,null);}
            catch(Exception ex) {Reply(r.id,null,ex.Message);}
            return;
        }
        // Two read-only schedule requests may overlap. Writes wait for all reviews to finish.
        bool catalogue=r.browse && (r.op=="hzkc" || r.op=="kxkc");
        bool schedule=r.op=="yxkc" && verified;
        bool blocked=catalogue ? (browsing || !verified) :
            schedule ? (busy || scheduleReads>=2) :
            (busy || scheduleReads!=0 || (browsing && (r.op=="logout" || r.op=="login")));
        if(blocked) {Reply(r.id,null,"上一项操作尚未完成");return;}
        if(catalogue) browsing=true;
        else if(schedule) scheduleReads++;
        else busy=true;
        try {
            if (r.op=="exit") { BeginInvoke((Action)Close);return; }
            if (r.op=="acceptTerms") { termsAccepted=true;Reply(r.id,true,null);return; }
            if (!termsAccepted) throw new Exception("请先阅读并同意使用声明");
            if (r.op=="account" && !verified) { Reply(r.id,ReadAccount(),null);return; }
            if (r.op=="forget" && !verified) { await ForgetAccount();Reply(r.id,true,null);return; }
            if (r.op=="logout") {
                if(school!=null && !school.CoreWebView2.Profile.IsInPrivateModeEnabled)
                    await school.CoreWebView2.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.AllSite);
                Disconnect(); Reply(r.id,true,null);
            }
            else if (r.op=="login") {
                if(verified) throw new Exception("请先退出当前账号");
                string remember,account,password;
                bool save=r.data!=null && r.data.TryGetValue("remember",out remember) && remember=="1";
                if(r.data==null || !r.data.TryGetValue("account",out account)) account="";
                if(!save || !r.data.TryGetValue("password",out password) || password==null) password="";
                if(r.data!=null) r.data.Remove("password");
                account=(account??"").Trim();
                if(account.Length>80 || account.IndexOfAny(new[]{'\r','\n','\0'})>=0) throw new Exception("账号格式不正确");
                if((save && account=="") || password.Length>512) throw new Exception("请检查账号和密码长度");
                var loginTask=OpenLogin(save,account,password);
                password=null;
                var session=await loginTask;
                verified=true;
                Reply(r.id,session,null);
            }
            else {
                if (!verified || school==null || !Official(school.CoreWebView2.Source)) throw new SessionExpired();
                if(r.op=="clearSwaps") {swapPermits.Clear();exchanging=false;Reply(r.id,true,null);return;}
                if(r.op=="allowSwap") {swapPermits.Add(Permit(r));Reply(r.id,true,null);return;}
                if(r.op=="cancel" && !swapPermits.Remove(Permit(r))) throw new Exception("此换课组合未授权或已使用");
                if(r.op=="cancel") exchanging=true;
                if(!catalogue && !schedule) writing = r.op=="add" || r.op=="cancel";
                var result = await Query(r);
                if (ExpiredResponse(result)) throw new SessionExpired();
                Reply(r.id,result,null);
            }
        } catch (SessionExpired) {
            verified=false;
            Reply(r.id,null,"登录已失效，请重新登录并核对课表",true);
        } catch (Exception ex) {
            if(r.op=="login") Disconnect();
#if FIXTURE
            File.AppendAllText(trace,ex.ToString()+"\n");
#endif
            Reply(r.id,null,ex.Message);
        }
        finally {
            if(catalogue) browsing=false;
            else if(schedule) scheduleReads--;
            else {writing=false;busy=false;}
            if(!busy && !browsing && scheduleReads==0 && !verified && school!=null) Disconnect();
        }
    }
    void Reply(int id,object value,string error,bool expired=false) {
        if(!IsDisposed && ui.CoreWebView2!=null) ui.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {id,value,error,expired}));
    }
    async Task<object> Query(Request r) {
        if (school==null || !Official(school.CoreWebView2.Source)) throw new Exception("请重新连接教务系统");
        if (r.pool!="02" && r.pool!="06" && r.pool!="07" && r.pool!="08") throw new Exception("无效课程池");
        var data = new Dictionary<string,string>();
        string[] keys;
        switch(r.op) {
            case "config": keys=new string[0]; break;
            case "hzkc": keys=new[]{"page","rows","nd","zydm","kcxx","xq","hasme"}; break;
            case "kxkc": keys=new[]{"page","rows","kcptdm","hasme"}; break;
            case "yxkc": keys=new[]{"page","rows"}; break;
            case "add": keys=new[]{"kcrwdm","kcmc"}; data["hlct"]="0"; data["qz"]="-1"; break;
            case "cancel": keys=new[]{"kcrwdm","kcmc","jxbdm"}; break;
            default: throw new Exception("不支持此操作");
        }
        foreach(var key in keys) {
            string value;
            if (r.data==null || !r.data.TryGetValue(key,out value) || value==null ||
                ((key=="kcrwdm" || key=="kcmc" || key=="kcptdm") && String.IsNullOrWhiteSpace(value)))
                throw new Exception("缺少必要参数");
            data[key]=value;
        }
        // Keep the authenticated session in the school's private browser. Never read cookies.
        var web=school.CoreWebView2;
        string token=Guid.NewGuid().ToString("N");
        var pending=new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
        EventHandler<CoreWebView2WebMessageReceivedEventArgs> handler=delegate(object s, CoreWebView2WebMessageReceivedEventArgs args) {
            if (!Official(args.Source)) return;
            try {
                var msg=json.Deserialize<Dictionary<string,object>>(args.WebMessageAsJson);
                if (!msg.ContainsKey("token") || (string)msg["token"]!=token) return;
                if (msg.ContainsKey("expired")) pending.TrySetException(new SessionExpired());
                else if (msg.ContainsKey("error")) pending.TrySetException(new Exception((string)msg["error"]));
                else pending.TrySetResult(msg["value"]);
            } catch { /* Ignore unrelated site messages. */ }
        };
        web.WebMessageReceived+=handler;
        try {
            string url=Origin+"/new/student/xsxk/xklx/"+r.pool+"/"+r.op;
            var script=@"(async (token,url,data,ref) => {
              if(location.origin!==new URL(url).origin) return;
              const send=payload=>window.chrome.webview.postMessage({token,...payload});
              try {
                const res=await fetch(url,{method:'POST',redirect:'manual',mode:'same-origin',
                  headers:{'X-Requested-With':'XMLHttpRequest'},body:new URLSearchParams(data),
                  referrer:ref,signal:AbortSignal.timeout(12000)});
                if(res.status===401 || res.type==='opaqueredirect') return send({expired:true});
                if(!res.ok) return send({error:'教务系统返回 HTTP '+res.status+'，请检查登录状态'});
                if((res.headers.get('content-type')||'').includes('text/html')) {
                  const body=await res.text();
                  if(/authserver\/login|统一身份认证|请重新登录/.test(body)) return send({expired:true});
                  return send({value:JSON.parse(body)});
                }
                send({value:await res.json()});
              } catch {send({error:'请求超时、登录失效或教务响应异常，请核对课表'});}
            })("+json.Serialize(token)+","+json.Serialize(url)+","+json.Serialize(data)+","+json.Serialize(Origin+"/xsxk.html?xklxdm="+r.pool)+");";
            await web.ExecuteScriptAsync(script);
            if(await Task.WhenAny(pending.Task,Task.Delay(16000))!=pending.Task) throw new Exception("响应超时，请核对课表并重新连接");
            return await pending.Task;
        } finally { if(school!=null && !school.IsDisposed && school.CoreWebView2==web) web.WebMessageReceived-=handler; }
    }
}
