using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
[assembly:System.Reflection.AssemblyProduct("Desktop Comfort")]
[assembly:System.Reflection.AssemblyVersion("1.0.0.0")]
[ComVisible(true),ClassInterface(ClassInterfaceType.AutoDual)]
public class Display {
 [DllImport("Magnification.dll")] static extern bool MagInitialize();
 [DllImport("Magnification.dll")] static extern bool MagUninitialize();
 [DllImport("Magnification.dll")] static extern bool MagGetFullscreenColorEffect([Out]float[] a);
 [DllImport("Magnification.dll")] static extern bool MagSetFullscreenColorEffect(float[] a);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h,int m,IntPtr w,string s,int f,int t,out IntPtr result);
 [DllImport("kernel32.dll")] static extern int WTSGetActiveConsoleSessionId();
 public bool Waiting(){
  if(!File.Exists("handoff"))return false;
  try{
   using(var p=Process.GetProcessById(int.Parse(File.ReadAllText("handoff")))){
    if(p.ProcessName=="node" && p.StartTime.ToUniversalTime()<File.GetLastWriteTimeUtc("handoff"))return true;
   }
  }catch(ArgumentException){}
  File.Delete("handoff");return false;
 }
 public bool Active(){return WTSGetActiveConsoleSessionId()==Process.GetCurrentProcess().SessionId;}
 public string Read(){return File.Exists("settings.json") ? File.ReadAllText("settings.json") : "{}";}
 public void Save(string json){
  File.WriteAllText("settings.tmp",json);
  if(File.Exists("settings.json"))File.Replace("settings.tmp","settings.json","previous.json");
  else File.Move("settings.tmp","settings.json");
 }
 public void Report(string status){File.WriteAllText("status.json",status);}
 [StructLayout(LayoutKind.Sequential)]
 struct InputInfo { internal uint size, last; }
 [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref InputInfo info);
 public bool RecentlyActive(){
  var info=new InputInfo{size=(uint)Marshal.SizeOf(typeof(InputInfo))};
  return Active() && GetLastInputInfo(ref info) && unchecked((uint)Environment.TickCount-info.last)<120000;
 }
 // A screen demo never takes over the theme. The native timer restores the
 // previous tint even if JavaScript is suspended or the page is reloaded.
 int restore=-1, previewLimit;
 const int TestMilliseconds=3000;
 readonly Stopwatch preview=new Stopwatch();
 public bool Previewing(){return restore>=0;}
 public void BeginDemo(int value){StartPreview(value,30000);}
 public void TestWarmth(int value){StartPreview(value,TestMilliseconds);}
 void StartPreview(int value,int milliseconds){
  if(Waiting() || !Active() || Previewing())throw new InvalidOperationException("Display unavailable.");
  restore=Warmth();
  previewLimit=milliseconds;
  preview.Restart();
  try{Warm(value);}catch{EndDemo();throw;}
 }
 public void Demo(int value){
  if(!Previewing())return;
  if(!Active() || Expired()){EndDemo();return;}
  if(previewLimit!=TestMilliseconds && value!=owned)Warm(value);
 }
 internal bool Expired(){return Previewing() && preview.ElapsedMilliseconds>=previewLimit;}
 public void EndDemo(){
  if(!Previewing())return;
  // Leave an intervening external filter alone.
  if(owned!=restore){
   if(Match(owned))Warm(restore);
   else owned=0;
  }
  restore=-1;
  preview.Reset();
 }
 bool init; int owned;
 static float[] Matrix(int v){
  float[] m=new float[25]; for(int i=0;i<25;i+=6)m[i]=1;
  int[] x={0,70,100,150,300,500};
  float[] g={1,.79f,.55f,.30f,.10f,0},b={1,.58f,.20f,.05f,.01f,0};
  int j=1;while(v>x[j])j++;
  float p=(float)(v-x[j-1])/(x[j]-x[j-1]);
  m[6]=g[j-1]*(1-p)+g[j]*p;m[12]=b[j-1]*(1-p)+b[j]*p;return m;
 }
 bool Match(int v){
  float[] a=new float[25],m=Matrix(v);
  if(!MagGetFullscreenColorEffect(a))return false;
  for(int i=0;i<25;i++)if(Math.Abs(a[i]-m[i])>.0001)return false;
  return true;
 }
 public int Warmth(){return owned>0 && Match(owned)?owned:0;}
 public void Warm(int v){
  if(v<0||v>500)throw new ArgumentException();
  if(v==0&&owned==0)return;
  if(!init)init=MagInitialize();
  if(!init)throw new Exception("Windows color filters unavailable.");
  if(!Match(owned)&&!Match(0)){
   if(v==0){owned=0;return;}
   throw new Exception("Another screen filter is active. Waiting for it to release.");
  }
  if(!MagSetFullscreenColorEffect(Matrix(v)))throw new Exception("Windows declined the tint.");
  owned=v;if(!Match(v))throw new Exception("Could not verify the tint.");
 }

 public void Theme(string mode){
  int v=mode=="light"?1:mode=="dark"?0:-1;
  if(v>=0)foreach(string p in new[]{"AutoDarkModeSvc","AutoDarkModeService"})
   if(Process.GetProcessesByName(p).Length>0)throw new Exception("Pause Auto Dark Mode first.");
  using(var k=Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
  using(var s=Registry.CurrentUser.CreateSubKey(@"Software\DesktopComfort\Restore")){
   int last=(int)s.GetValue("Last",-2);
   if(v<0&&last<0)return;
   foreach(string name in new[]{"AppsUseLightTheme","SystemUsesLightTheme"}){
    int now=(int)k.GetValue(name,-1);
    if(v<0&&now!=last)continue;
    if(v>=0&&now!=last)s.SetValue(name,now);
    int target=v<0?(int)s.GetValue(name,now):v;
    if(target<0)k.DeleteValue(name,false);else k.SetValue(name,target);
    if((int)k.GetValue(name,-1)!=target)throw new Exception("Theme could not be verified.");
   }
   s.SetValue("Last",v);
   IntPtr res;SendMessageTimeout((IntPtr)65535,26,IntPtr.Zero,"ImmersiveColorSet",2,100,out res);
  }
 }
 internal void Release(){
  try{Warm(0);}finally{if(init)MagUninitialize();Theme("");}
 }
}
class Comfort:Form{
 WebView2 web=new WebView2(); NotifyIcon tray=new NotifyIcon();
 Display display=new Display();Timer timer=new Timer();
 readonly ToolStripMenuItem pauseTint=new ToolStripMenuItem("Pause tint");
 readonly ToolStripMenuItem resumeTint=new ToolStripMenuItem("Resume tint");
 long pauseUntil;
 bool quitting,ready;
 const string url="https://comfort.local/comfort.html";
 static System.Threading.EventWaitHandle wake;
 [DllImport("user32.dll")]static extern bool SetProcessDPIAware();
 [STAThread]static void Main(string[] args){
  Directory.SetCurrentDirectory(AppDomain.CurrentDomain.BaseDirectory);
  if(Array.IndexOf(args,"--shortcuts")>=0){
   try{Shortcuts.Create();}
   catch(Exception e){MessageBox.Show(e.Message);Environment.ExitCode=1;}
   return;
  }
  bool first;
  wake=new System.Threading.EventWaitHandle(false,System.Threading.EventResetMode.AutoReset,@"Local\DesktopComfortWake01",out first);
  bool silent=Array.IndexOf(args,"--tray")>=0;
  if(!first){if(!silent)wake.Set();return;}
  SetProcessDPIAware();Application.EnableVisualStyles();
  Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
  Application.ThreadException+=(s,e)=>Log(e.Exception);
  using(var f=new Comfort()){
   var handle=f.Handle;
   f.StartWeb();
   if(!silent)f.Open();
   Application.Run();
  }
 }
 static void Log(Exception ex){File.WriteAllText("error.log",ex.ToString());}
 void Open(){Show();WindowState=FormWindowState.Normal;Activate();}

 Comfort(){
  Text="Desktop Comfort";Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
  StartPosition=FormStartPosition.CenterScreen;Size=new Size(970,850);
  Size=new Size(Math.Min(Width,Screen.PrimaryScreen.WorkingArea.Width),Math.Min(Height,Screen.PrimaryScreen.WorkingArea.Height));
  MinimumSize=new Size(420,440);web.Dock=DockStyle.Fill;Controls.Add(web);
  tray.Icon=Icon;tray.Text=Text;tray.ContextMenuStrip=new ContextMenuStrip();
  var menu=tray.ContextMenuStrip.Items;
  menu.Add("Open Desktop Comfort",null,(s,e)=>Open());
  menu.Add(new ToolStripSeparator());
  pauseTint.Enabled=false;
  pauseTint.DropDownItems.Add("15 minutes",null,(s,e)=>Run("window.pauseTint(15)"));
  pauseTint.DropDownItems.Add("1 hour",null,(s,e)=>Run("window.pauseTint(60)"));
  pauseTint.DropDownItems.Add("Until day start",null,(s,e)=>Run("window.pauseTint('day')"));
  resumeTint.Available=false;
  resumeTint.Click+=(s,e)=>Run("window.pauseTint()");
  menu.Add(pauseTint);
  menu.Add(resumeTint);
  menu.Add(new ToolStripSeparator());
  foreach(string a in new[]{"resume","light","dark","off"}){
   menu.Add(a=="resume"?"Automatic":a=="light"?"Day":a=="dark"?"Evening":"Turn off",null,(s,e)=>Run("window.choose('"+a+"')")).Name=a;
  }
  menu.Add(new ToolStripSeparator());
  menu.Add("Quit Desktop Comfort",null,(s,e)=>{quitting=true;Close();});
  tray.MouseClick+=(s,e)=>{if(e.Button==MouseButtons.Left)Open();};
  tray.Visible=true;
  Deactivate+=(s,e)=>display.EndDemo();
  VisibleChanged+=(s,e)=>{if(!Visible)display.EndDemo();};
  FormClosing+=(s,e)=>{if(!quitting&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;Hide();}};
  FormClosed+=(s,e)=>{timer.Stop();tray.Dispose();try{display.Release();}catch(Exception x){Log(x);}Application.ExitThread();};
  int count=0;
  timer.Interval=500;timer.Tick+=(s,e)=>{
   if(display.Previewing() && (display.Expired() || !display.Active()))display.EndDemo();
   if(wake.WaitOne(0))Open();
   bool expired=pauseUntil>0 && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()>=pauseUntil;
   if(expired)pauseUntil=0;
   if(++count%30==0 || expired)Run("window.tick()");
  };timer.Start();
 }
 async void Run(string js){if(ready)try{await web.ExecuteScriptAsync(js);}catch(Exception e){Log(e);}}
 void UpdateTray(string message){
  // The web view sends the status, active mode, pause deadline and daylight label.
  string[] fields=message.Split('\n');
  string tip=Text+" • "+fields[0];
  tray.Text=tip.Substring(0,Math.Min(63,tip.Length));
  if(fields.Length!=4)return;
  bool paused=long.TryParse(fields[2],out pauseUntil) && pauseUntil>0;
  resumeTint.Available=paused;
  pauseTint.Available=!paused;
  pauseTint.Enabled=fields[1]!="off";
  pauseTint.DropDownItems[2].Text=fields[3];
  foreach(ToolStripItem item in tray.ContextMenuStrip.Items){
   if(item is ToolStripMenuItem mode && mode.Name!="")mode.Checked=mode.Name==fields[1];
  }
 }
 async internal void StartWeb(){
  try{
   var env=await CoreWebView2Environment.CreateAsync(null,Path.GetFullPath("profile"));
   await web.EnsureCoreWebView2Async(env);
   var c=web.CoreWebView2;
   c.SetVirtualHostNameToFolderMapping("comfort.local",Path.GetFullPath("web"),CoreWebView2HostResourceAccessKind.Deny);
   // Canceled links also emit NavigationCompleted. Only the app page owns readiness.
   ulong? pageNavigation=null;
   c.NavigationStarting+=(s,e)=>{
    e.Cancel=e.Uri!=url;
    if(!e.Cancel){
     pageNavigation=e.NavigationId;
     ready=false;
     display.EndDemo();
    }
    if(e.Uri=="ms-settings:nightlight"&&e.IsUserInitiated)Process.Start("ms-settings:nightlight");
   };
   c.NewWindowRequested+=(s,e)=>e.Handled=true;
   c.Settings.AreDefaultContextMenusEnabled=false;
   c.AddHostObjectToScript("display",display);
   c.NavigationCompleted+=(s,e)=>{if(e.NavigationId==pageNavigation)ready=e.IsSuccess;};
   c.WebMessageReceived+=(s,e)=>UpdateTray(e.TryGetWebMessageAsString());
   c.Navigate(url);
  }catch(Exception e){Log(e);tray.Text="Desktop Comfort • WebView2 unavailable";}
 }
}