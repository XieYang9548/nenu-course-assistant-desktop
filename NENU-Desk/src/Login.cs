using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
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
    // The SSO page unlocks its password field asynchronously after focus.
    // Probe first, then recheck the page, form and username before passing a password.
    const string FillScript=@"((url,account,hasPassword,password)=>{
      if(window!==top || location.origin+location.pathname!==url)return 'stop';
      const visible=el=>el.getClientRects().length && getComputedStyle(el).visibility==='visible' && !el.disabled;
      const names=[...document.querySelectorAll('input[name=username],input#username')]
        .filter(el=>el.type==='text' && visible(el));
      if(!names.length)return 'wait';
      if(names.length!==1)return 'stop';
      const field=names[0], form=field.form;
      if(!form || new URL(form.action).origin!==location.origin)return 'stop';
      if(field.value && field.value!==account)return 'different';
      const fill=(el,value)=>{
        el.value=value;
        for(const type of ['input','change']) el.dispatchEvent(new Event(type,{bubbles:true}));
      };
      if(!field.value){
        if(field.readOnly || password)return 'stop';
        fill(field,account);
      }
      if(field.value!==account)return 'different';
      if(!hasPassword)return 'username';
      const fields=[...form.querySelectorAll('input[type=password]')]
        .filter(el=>el.form===form && (el.id==='password'||el.name==='password'||el.name==='passwordText') && visible(el));
      if(!fields.length)return 'wait';
      if(fields.length!==1)return 'stop';
      const box=fields[0];
      if(box.value)return 'occupied';
      if(box.readOnly){
        if(document.activeElement!==box)box.focus({preventScroll:true});
        return 'wait';
      }
      if(!password)return 'ready';
      fill(box,password);
      return box.value?'filled':'stop';
    })";
    async Task<string> PrefillAccount(CoreWebView2 browser,Credentials credentials,Func<bool> active) {
        if(String.IsNullOrEmpty(credentials.account)) return null;
        bool hasPassword=!String.IsNullOrEmpty(credentials.password);
        string prefix=FillScript+"("+json.Serialize(AuthPage)+","+json.Serialize(credentials.account)+","+json.Serialize(hasPassword)+",";
        bool ready=false;
        for(int attempt=0;attempt<32 && active();attempt++) {
            Uri current;
            if(!Uri.TryCreate(browser.Source,UriKind.Absolute,out current) || current.GetLeftPart(UriPartial.Path)!=AuthPage) return null;
            string script=prefix+(ready?json.Serialize(credentials.password):"null")+");";
            string state=json.Deserialize<string>(await browser.ExecuteScriptAsync(script));
            if(!active()) return null;
            if(state=="filled") return "已填入账号和密码，请在校方页面完成验证并登录。";
            if(state=="username") return "已填入账号。要保存密码，请在助手登录页勾选保存并填写密码。";
            if(state=="different") return "页面账号与助手账号不同，未填入密码。请核对登录账号。";
            if(state=="occupied") return "密码框已有内容，已保留。请核对后登录。";
            if(state=="ready") {ready=true;continue;}
            if(state!="wait") break;
            ready=false;
            await Task.Delay(125);
        }
        return "未能自动填写，请切换到账号密码登录并手动输入。";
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
    async Task<object> OpenLogin(bool remember,string account,string password) {
        Disconnect();
        var previous=remember?StoredAccount():new Credentials();
        var credentials=new Credentials {account=account,password=remember?
            (password!=""?password:previous.account==account?previous.password:null):null};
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
        web.Settings.IsPasswordAutosaveEnabled=false;
        web.Settings.IsGeneralAutofillEnabled=false;
        if(remember && (password!="" || account!=previous.account))
            await web.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.AllSite);
        previous=null;password=null;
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
                var config=(Dictionary<string,object>)data;
                object control;
                config.TryGetValue("xkkz",out control);
                string term=Field(control as Dictionary<string,object>,"xnxqmc");
                if(String.IsNullOrEmpty(term)) term=Field(config,"xnxqmc");
                var session=RestoreSession(config,term,credentials,remember);
                credentials.password=null;
                window.Hide();
                result.TrySetResult(session);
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
            hint.Text=Official(a.Uri) ? "正在打开教务系统…" : "请核对统一认证账号，在校方页面完成登录和验证码验证。";
        };
        web.NavigationCompleted+=async (s,a)=>{
            if(result.Task.IsCompleted) return;
            if(!a.IsSuccess) {
                if(a.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled)
                    hint.Text="网页加载失败，请检查校园网或网络连接，点击「重开首页」。";
                return;
            }
            done.Enabled=Official(web.Source) && !checking;
            if(!Official(web.Source)) {
                int pageRevision=revision;
                Func<bool> active=()=>!result.Task.IsCompleted && revision==pageRevision && login==window && !window.IsDisposed;
                try {
                    var message=await PrefillAccount(web,credentials,active);
                    if(active() && message!=null) hint.Text=message;
                } catch(Exception) {if(active()) hint.Text="自动填入失败，请在校方页面手动填写。";}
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
