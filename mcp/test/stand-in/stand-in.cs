// Stands in for the game, and for a game of the player's: a small Windows program with one window, which lies outside
// the screen and never takes the keyboard. Started as the game is, it writes the game's log and answers on its port as
// Live Link does. The variable STAND_IN_DOES names one thing it does wrong.
using System;
using System.Collections;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

class Unseen : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get { var made = base.CreateParams; made.ExStyle |= 0x08000000 | 0x80; return made; } // takes no keyboard, is on no taskbar
  }
  public Unseen() {
    Text = "Stands in for a game";
    StartPosition = FormStartPosition.Manual;
    SetBounds(-30000, -30000, 200, 100);
  }
}

static class StandIn {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibraryW(string file);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint which);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int length);

  static IntPtr window;
  static string[] arguments;

  [STAThread]
  static void Main(string[] args) {
    arguments = args;
    var form = new Unseen();
    // Whoever started it may be gone: it does not stay for good.
    new System.Threading.Timer(unused => Environment.Exit(3), null, 90000, Timeout.Infinite);
    form.Shown += (sender, e) => {
      window = form.Handle;
      if (After("--config") != null) { new Thread(Play) { IsBackground = true }.Start(); }
    };
    Application.Run(form);
  }

  static string After(string name) {
    var at = Array.IndexOf(arguments, name);
    return at < 0 ? null : arguments[at + 1];
  }

  static void Play() {
    var does = Environment.GetEnvironmentVariable("STAND_IN_DOES");
    var config = After("--config");
    var data = Regex.Match(File.ReadAllText(config), "(?m)^write-data=(.*?)\r?$").Groups[1].Value;
    File.WriteAllText(Path.Combine(data, "factorio-current.log"),
      (does == "steam" ? "Steam Storage Quota: 1/2\n" : "Error SteamContextInterface.cpp:60: Steam API could not be initialized: \n") + "Audio is disabled\n");
    if (does == "settings") { File.WriteAllText(config, File.ReadAllText(config).Replace("proxy=", "; proxy=")); }
    // An address that is nobody's, kept for examples.
    if (does == "reach") { new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp).BeginConnect("192.0.2.1", 9, null, null); }
    if (does == "library") { LoadLibraryW(Environment.GetEnvironmentVariable("STAND_IN_LIBRARY")); }

    // Its window answers nobody any more, a while after it has started well.
    if (does == "hang") { new System.Threading.Timer(unused => Application.OpenForms[0].BeginInvoke(new Action(() => Thread.Sleep(60000))), null, 6000, Timeout.Infinite); }

    var port = int.Parse(After("--enable-lua-udp"));
    var socket = new UdpClient(new IPEndPoint(IPAddress.Loopback, port));
    while (true) {
      var from = new IPEndPoint(IPAddress.Any, 0);
      var request = Encoding.UTF8.GetString(socket.Receive(ref from));
      var id = Regex.Match(request, "\"id\":\"(.*?)\"").Groups[1].Value;
      var op = Regex.Match(request, "\"op\":\"(.*?)\"").Groups[1].Value;
      if (op == "screenshot") { Draw(data, Regex.Match(request, "\"name\":\"(.*?)\"").Groups[1].Value); }
      var answer = Encoding.UTF8.GetBytes("LL1 " + id + " 1 1\n{\"ok\":true,\"result\":" + (op == "about" ? About() : "{\"tick\":1}") + "}");
      socket.Send(answer, answer.Length, from);
    }
  }

  static void Draw(string data, string name) {
    var folder = Path.Combine(data, "script-output", "live-link");
    Directory.CreateDirectory(folder);
    using (var picture = new System.Drawing.Bitmap(16, 9)) { picture.Save(Path.Combine(folder, name + ".png"), System.Drawing.Imaging.ImageFormat.Png); }
  }

  // How it was started and where it stands, for a test to look at.
  static string About() {
    var variables = new StringBuilder();
    foreach (DictionaryEntry one in Environment.GetEnvironmentVariables()) { variables.Append(variables.Length == 0 ? "" : ",").Append(Json((string)one.Key)).Append(":").Append(Json((string)one.Value)); }
    var started = "started";
    try { Process.Start(new ProcessStartInfo("cmd.exe", "/c exit") { UseShellExecute = false, CreateNoWindow = true }); } catch (System.ComponentModel.Win32Exception) { started = "refused"; }
    return "{\"arguments\":" + Json(string.Join("\n", arguments)) + ",\"variables\":{" + variables + "},\"priority\":" + Json(Process.GetCurrentProcess().PriorityClass.ToString())
      + ",\"another_program\":" + Json(started) + ",\"windows_below\":" + Json(Below()) + "}";
  }

  // The visible windows below its own, but for the desktop.
  static string Below() {
    var found = new StringBuilder();
    for (var next = GetWindow(window, 2); next != IntPtr.Zero; next = GetWindow(next, 2)) {
      var name = new StringBuilder(200);
      GetClassNameW(next, name, name.Capacity);
      if (IsWindowVisible(next) && name.ToString() != "Progman" && name.ToString() != "WorkerW") { found.Append(name).Append(" "); }
    }
    return found.ToString();
  }

  static string Json(string text) {
    return "\"" + Regex.Replace(text, "[\\\\\"\\x00-\\x1f]", c => "\\u" + ((int)c.Value[0]).ToString("x4")) + "\"";
  }
}
