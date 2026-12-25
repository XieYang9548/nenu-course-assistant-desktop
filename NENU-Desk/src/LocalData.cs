using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;

partial class Desk {
    class Credentials {
        public string account {get;set;}
        public string password {get;set;}
    }
    string AccountFile { get {return Path.Combine(AppDataRoot,"account.dat");} }
    string poolFile;
    static string ReadProtected(string path) {
        var bytes=ProtectedData.Unprotect(File.ReadAllBytes(path),null,DataProtectionScope.CurrentUser);
        try {return Encoding.UTF8.GetString(bytes);}
        finally {Array.Clear(bytes,0,bytes.Length);}
    }
    static void WriteProtected(string path,string content) {
        var plain=Encoding.UTF8.GetBytes(content);
        var temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllBytes(temp,ProtectedData.Protect(plain,null,DataProtectionScope.CurrentUser));
            if(File.Exists(path)) File.Replace(temp,path,null);
            else File.Move(temp,path);
        } finally {
            Array.Clear(plain,0,plain.Length);
            if(File.Exists(temp)) File.Delete(temp);
        }
    }
    Credentials StoredAccount() {
        if(!File.Exists(AccountFile)) return new Credentials();
        var raw=ReadProtected(AccountFile);
        // Older clients protected a newline followed by the username.
        if(raw.StartsWith("\n")) return new Credentials {account=raw.Substring(1)};
        return json.Deserialize<Credentials>(raw);
    }
    object ReadAccount() {
        try {
            var saved=StoredAccount();
            return new {remember=File.Exists(AccountFile),account=saved.account??"",hasPassword=!String.IsNullOrEmpty(saved.password)};
        } catch(Exception) {throw new Exception("无法读取本机登录配置，请先忘记账号后再试");}
    }
    string PoolPath(string account,string term) {
        using(var hash=SHA256.Create()) {
            var token=hash.ComputeHash(Encoding.UTF8.GetBytes(json.Serialize(new[]{account,term})));
            return Path.Combine(AppDataRoot,"Pools",BitConverter.ToString(token).Replace("-","")+".dat");
        }
    }
    object RestoreSession(Dictionary<string,object> config, string term, Credentials credentials,bool remember) {
        object student;
        config.TryGetValue("xsxx",out student);
        string number=Field(config,"xh").Trim();
        if(number=="") number=Field(student as Dictionary<string,object>,"xh").Trim();
        string owner=number!=""?number:credentials.account;
        bool mismatch=number!="" && number!=credentials.account;
        bool saved=false;
        if(remember && !mismatch) {
            try {WriteProtected(AccountFile,json.Serialize(credentials)); saved=true;}
            catch(Exception) { /* Still allow the verified school session. */ }
        }
        poolFile=String.IsNullOrEmpty(owner)?null:PoolPath(owner,term);
        string snapshot="",warning="";
        if(poolFile==null) warning="未识别学号，本次预选池仅在内存中保留。";
        else if(File.Exists(poolFile)) {
            try {snapshot=ReadProtected(poolFile);}
            catch(Exception) {
                poolFile=null;
                warning="无法读取本地预选池，已保留原文件，本次变更不会保存。";
            }
        }
        return new {term,saved,snapshot,warning,mismatch,manualOwner=number=="",hasPassword=saved&&!String.IsNullOrEmpty(credentials.password)};
    }
    void SavePool(Request r) {
        if(!verified || poolFile==null) throw new Exception("当前账号无法保存预选池");
        string snapshot;
        if(r.data==null || !r.data.TryGetValue("snapshot",out snapshot) || String.IsNullOrEmpty(snapshot) || snapshot.Length>2000000)
            throw new Exception("预选池数据无效或过大");
        try { WriteProtected(poolFile,snapshot); }
        catch(Exception) {throw new Exception("预选池写入失败，请检查本机存储空间和权限");}
    }
}
