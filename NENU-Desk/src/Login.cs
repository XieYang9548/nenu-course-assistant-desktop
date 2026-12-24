using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

partial class Desk {
    bool verified,termsAccepted;
#if FIXTURE
    readonly string AppDataRoot=Path.Combine(Path.GetTempPath(),"NENUDesk-BridgeFixture");
    const string AuthPage="https://auth.fixture.invalid/login";
#else
    readonly string AppDataRoot=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"NENUDesk");
    const string AuthPage="https://authserver.nenu.edu.cn/authserver/login";
#endif
    const string SavedProfile="SchoolRemembered";
    string AccountFile { get {return Path.Combine(AppDataRoot,"account.dat");} }
    // Store only the optional account identifier entered in our UI, never a password.
    string StoredAccount() {
        var bytes=ProtectedData.Unprotect(File.ReadAllBytes(AccountFile),null,DataProtectionScope.CurrentUser);
        return Encoding.UTF8.GetString(bytes).TrimStart('\n');
    }
    object ReadAccount() {
        if(!File.Exists(AccountFile)) return new {remember=false,account=""};
        try {
            return new {remember=true,account=StoredAccount()};
        } catch(Exception) {throw new Exception("无法读取本机保存的账号，请先忘记账号后再试");}
    }
    void SaveAccount(string account) {
        Directory.CreateDirectory(AppDataRoot);
        var bytes=ProtectedData.Protect(Encoding.UTF8.GetBytes("\n"+account),null,DataProtectionScope.CurrentUser);
        File.WriteAllBytes(AccountFile,bytes);
    }
    CoreWebView2ControllerOptions SchoolOptions(bool remember) {
        var options=env.CreateCoreWebView2ControllerOptions();
        options.IsInPrivateModeEnabled=!remember;
        options.ProfileName=remember?SavedProfile:"School"+Guid.NewGuid().ToString("N");
        return options;
    }
    async Task ForgetAccount() {
        using(var cleaner=new WebView2 {Visible=false,Width=1,Height=1}) {
            Controls.Add(cleaner);
            try {
                await cleaner.EnsureCoreWebView2Async(env,SchoolOptions(true));
                var profile=cleaner.CoreWebView2.Profile;
                await profile.ClearBrowsingDataAsync();
                if(File.Exists(AccountFile)) File.Delete(AccountFile);
            } finally {Controls.Remove(cleaner);}
        }
    }
    async Task PrefillAccount(CoreWebView2 browser,string account) {
        if(String.IsNullOrEmpty(account)) return;
        Uri current;
        if(!Uri.TryCreate(browser.Source,UriKind.Absolute,out current) || current.GetLeftPart(UriPartial.Path)!=AuthPage) return;
        // Fill only an empty, visible username field on the school authentication page.
        var script=@"((url,account)=>{
          if(location.origin+location.pathname!==url)return;
          const field=[...document.querySelectorAll('input[type=text][name=username]')]
            .find(el=>el.getClientRects().length && !el.readOnly && !el.disabled);
          if(!field||field.value)return;
          field.value=account;
          field.dispatchEvent(new Event('input',{bubbles:true}));
          field.dispatchEvent(new Event('change',{bubbles:true}));
        })("+json.Serialize(AuthPage)+","+json.Serialize(account)+");";
        await browser.ExecuteScriptAsync(script);
    }
    class SessionExpired : Exception { }
    static string Field(Dictionary<string,object> obj,string key) {
        object value;
        return obj!=null && obj.TryGetValue(key,out value) ? Convert.ToString(value) : "";
    }
    static bool ExpiredResponse(object response) {
        var d=response as Dictionary<string,object>;
        string msg=Field(d,"message");
        return Field(d,"code")=="-401" || msg.Contains("未登录") || msg.Contains("重新登录") ||
            msg.Contains("会话过期") || msg.Contains("登录过期") || msg.Contains("登录失效");
    }
    // Only the school hosts are allowed in the top-level sign-in window.
    static bool Campus(Uri uri) {
        if(!uri.IsDefaultPort || !String.IsNullOrEmpty(uri.UserInfo)) return false;
#if FIXTURE
        return uri.Host=="fixture.invalid" || uri.Host=="auth.fixture.invalid";
#else
        return uri.Host=="nenu.edu.cn" || uri.Host.EndsWith(".nenu.edu.cn",StringComparison.OrdinalIgnoreCase);
#endif
    }
    static bool IsLanding(string url) {
        if(!Official(url)) return false;
        string path=new Uri(url).AbsolutePath;
        return path=="/new/welcome.page" || path=="/xsxk.html" || path=="/" || path=="/new/";
    }
    async Task<object> OpenLogin(bool remember,string account) {
        Disconnect();
        var window=new Form {
            Text="东北师范大学  ·  教务登录", Width=(int)(1060*scale), Height=(int)(760*scale),
            StartPosition=FormStartPosition.CenterParent, Icon=Icon, BackColor=Color.White,
            Font=new Font("Microsoft YaHei UI",9F)
        };
        login=window;
        if(Screen.FromControl(this).WorkingArea.Height<window.Height) window.WindowState=FormWindowState.Maximized;
        var bar=new Panel {Dock=DockStyle.Top,Height=(int)(72*scale),Padding=new Padding(16,9,16,9)};
        var address=new Label {Dock=DockStyle.Top,Height=(int)(25*scale),ForeColor=Color.FromArgb(28,37,66),
            TextAlign=ContentAlignment.MiddleLeft, AutoEllipsis=true, Text=Origin};
        var hint=new Label {Dock=DockStyle.Fill,ForeColor=Color.FromArgb(77,89,128),
            TextAlign=ContentAlignment.MiddleLeft, AutoEllipsis=true,Text="正在打开学校教务系统…"};
        var done=new Button {Text="验证登录", Dock=DockStyle.Right, Width=(int)(116*scale),Enabled=false,
            FlatStyle=FlatStyle.Flat, BackColor=Color.FromArgb(80,85,232),ForeColor=Color.White};
        var home=new Button {Text="重开首页",Dock=DockStyle.Right,Width=(int)(110*scale),FlatStyle=FlatStyle.Flat};
        done.FlatAppearance.BorderSize=home.FlatAppearance.BorderSize=0;
        var info=new Panel {Dock=DockStyle.Fill};
        info.Controls.Add(hint);info.Controls.Add(address);
        bar.Controls.Add(info);bar.Controls.Add(home);bar.Controls.Add(done);
        school=new WebView2 { Dock=DockStyle.Fill };
        window.Controls.Add(school);window.Controls.Add(bar);
        await school.EnsureCoreWebView2Async(env,SchoolOptions(remember));
        var web=school.CoreWebView2;
        web.Settings.IsPasswordAutosaveEnabled=remember;
        web.Settings.IsGeneralAutofillEnabled=false;
        if(remember && (!File.Exists(AccountFile) || account!=StoredAccount()))
            await web.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.AllSite);
        web.Settings.AreDevToolsEnabled=false;
        web.Settings.AreDefaultContextMenusEnabled=false;
        var result=new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
        int revision=0, upgrades=0;
        bool checking=false;
        // A page redirect alone does not establish an authenticated course session.
        Func<Task> check=async ()=>{
            if(checking || result.Task.IsCompleted || !Official(web.Source)) return;
            checking=true;
            int current=revision;
            done.Enabled=home.Enabled=false;
            hint.Text="正在验证选课权限，请稍候…";
            try {
                var cfg=await Query(new Request {op="config",pool="08"}) as Dictionary<string,object>;
                if(result.Task.IsCompleted || current!=revision || !Official(web.Source)) return;
                int code;
                object data;
                if(!Int32.TryParse(Field(cfg,"code"),out code) || code<0 ||
                    !cfg.TryGetValue("data",out data) || !(data is Dictionary<string,object>) || ExpiredResponse(cfg)) {
                    hint.Text="未能确认选课权限。请先完成登录，或进入校方选课页后再点「验证登录」。";
                    return;
                }
                // Only pass the term label to the workbench.
                var config=(Dictionary<string,object>)data;
                object control;
                config.TryGetValue("xkkz",out control);
                string term=Field(control as Dictionary<string,object>,"xnxqmc");
                if(String.IsNullOrEmpty(term)) term=Field(config,"xnxqmc");
                bool saved=false;
                if(remember) {
                    try { SaveAccount(account); saved=true; }
                    catch(IOException) {}
                    catch(UnauthorizedAccessException) {}
                    catch(CryptographicException) {}
                }
                window.Hide();
                result.TrySetResult(new {term,saved});
            } catch(SessionExpired) {
                if(!result.Task.IsCompleted && current==revision) hint.Text="尚未登录，请在校方页面完成认证。";
            } catch(Exception) {
                if(!result.Task.IsCompleted && current==revision) hint.Text="教务验证暂不可用，请检查网络或选课开放时间后重试。";
            } finally {
                checking=false;
                if(!result.Task.IsCompleted && !window.IsDisposed) {
                    home.Enabled=true;
                    done.Enabled=Official(web.Source);
                    if(current!=revision && done.Enabled) hint.Text="页面已更新，请点击「验证登录」。";
                }
            }
        };
        web.NavigationStarting+=(s,a)=>{
            revision++;
            done.Enabled=false;
            Uri uri;
            if(!Uri.TryCreate(a.Uri,UriKind.Absolute,out uri) || !Campus(uri)) {
                a.Cancel=true;
                hint.Text="已拦截校外地址，请点「重开首页」返回学校。";
                return;
            }
            if(uri.Scheme!="https") {
                a.Cancel=true;
                // The welcome page may redirect guests to the HTTP root before CAS.
                if(uri.Scheme=="http" && uri.Host==new Uri(Origin).Host && ++upgrades<=3) {
                    string secure=new UriBuilder(uri){Scheme="https",Port=-1}.Uri.AbsoluteUri;
                    window.BeginInvoke((Action)(()=>{if(!result.Task.IsCompleted) web.Navigate(secure);}));
                } else hint.Text="此跳转无法安全打开，请点「重开首页」。";
                return;
            }
            address.Text=uri.GetLeftPart(UriPartial.Authority);
            hint.Text=Official(a.Uri) ? "正在打开教务系统…" : "请在下方校方页面完成认证。助手不会读取密码或验证码。";
        };
        web.NavigationCompleted+=async (s,a)=>{
            if(result.Task.IsCompleted) return;
            if(!a.IsSuccess) {
                if(a.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled)
                    hint.Text="网页加载失败，请检查校园网或网络连接，点击「重开首页」。";
                return;
            }
            done.Enabled=Official(web.Source) && !checking;
            if(remember && !Official(web.Source)) {
                try {await PrefillAccount(web,account);}
                catch(Exception) {if(!result.Task.IsCompleted) hint.Text="自动填入账号失败，请在校方页面手动填写。";}
                return;
            }
            if(!done.Enabled) return;
            hint.Text="已返回教务系统。若未自动进入工作台，请点击「验证登录」。";
            if(IsLanding(web.Source)) await check();
        };
        web.NewWindowRequested+=(s,a)=>{
            a.Handled=true;
            Uri dest;
            if(Uri.TryCreate(a.Uri,UriKind.Absolute,out dest) && Campus(dest) && dest.Scheme=="https")
                web.Navigate(a.Uri);
        };
        home.Click+=(s,a)=>{upgrades=0;web.Navigate(Entry);};
        done.Click+=async(s,a)=>await check();
        window.FormClosing+=(s,a)=>{
            if(!result.Task.IsCompleted && a.CloseReason==CloseReason.UserClosing) {
                a.Cancel=true;
                window.Hide();
                result.TrySetCanceled();
            }
        };
#if FIXTURE
        SetFixture(web,done);
#endif
        window.Shown+=(s,a)=>web.Navigate(Entry);
        window.Show(this);
        try { return await result.Task; }
        catch(TaskCanceledException) { throw new Exception("已取消登录"); }
    }
}
