# Watches the AI's own game while it has a window, and ends it at once when a game of the player's starts, which always
# goes first, when it reaches beyond this computer, when a library of Steam's is in it, or when memory gets short. A watch
# that keeps failing ends it too, and Windows ends the game when the watch itself is gone. It keeps the window below all others.
#
# It is started before the game: writes guard.json once it is awake, waits for started.json, which names the game, and
# writes guard.json again once it holds it, once it has looked at everything and found nothing wrong, and once it has seen
# the window below all others. Why it ended the game is in stopped.json. With -Look it only answers which
# game of the player's runs now, or nothing.
param([Parameter(Mandatory)][string]$Folder, [Parameter(Mandatory)][string]$Library, [int]$LeastFreeMb, [switch]$Look)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class Windows {
  delegate bool Each(IntPtr window, IntPtr unused);
  [DllImport("user32.dll", SetLastError = true)] static extern bool EnumWindows(Each each, IntPtr unused);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int length);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int process);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder name, ref int length);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObjectW(IntPtr security, IntPtr name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] limits, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

  // The visible windows from the top down, each with the process it belongs to.
  public static List<KeyValuePair<IntPtr, int>> All() {
    var found = new List<KeyValuePair<IntPtr, int>>();
    if (!EnumWindows((window, unused) => {
      int process;
      if (IsWindowVisible(window) && GetWindowThreadProcessId(window, out process) != 0) found.Add(new KeyValuePair<IntPtr, int>(window, process));
      return true;
    }, IntPtr.Zero)) throw new Win32Exception();
    return found;
  }

  // The program of a process. Asked this way, Windows also names one that runs as administrator or behind an anti-cheat.
  public static string Program(int process) {
    var handle = OpenProcess(0x1000, false, process);
    if (handle == IntPtr.Zero) return "";
    try {
      var name = new StringBuilder(32768);
      var length = name.Capacity;
      return QueryFullProcessImageNameW(handle, 0, name, ref length) ? name.ToString() : "";
    } finally { CloseHandle(handle); }
  }

  // Puts a process's windows below all others, leaving their size, their place and the keyboard alone. Answers whether
  // one of them had the keyboard. It only asks for it and does not wait, as a window that hangs would keep it waiting.
  public static bool PutBelow(int process) {
    var front = false;
    foreach (var window in All()) {
      if (window.Value != process) continue;
      front |= GetForegroundWindow() == window.Key;
      SetWindowPos(window.Key, new IntPtr(1), 0, 0, 0, 0, 0x4013);
    }
    return front;
  }

  // Whether a process has a window, and none of another program's is below it but the desktop.
  public static bool IsBelow(int process) {
    var seen = false;
    foreach (var window in All()) {
      if (window.Value == process) { seen = true; continue; }
      if (!seen) continue;
      var name = new StringBuilder(256);
      GetClassNameW(window.Key, name, name.Capacity);
      if (name.ToString() != "Progman" && name.ToString() != "WorkerW") return false;
    }
    return seen;
  }

  // Ties a process to this one: it ends when this one does, however that ends, because Windows then closes the job's
  // only handle. In the job it can start no other program, and stays below normal priority.
  public static void Tie(IntPtr process) {
    var limits = new byte[144]; // JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    BitConverter.GetBytes(0x2000 | 0x8 | 0x20).CopyTo(limits, 16); // ends with the handle, so many processes, this priority
    BitConverter.GetBytes(1).CopyTo(limits, 40);
    BitConverter.GetBytes(0x4000).CopyTo(limits, 56);
    var job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
    if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, limits, limits.Length) || !AssignProcessToJobObject(job, process)) throw new Win32Exception();
  }
}
'@
$here = [IO.Path]::GetFullPath($Folder).TrimEnd('\') + '\'

# Any program with a window that runs from a Steam library folder, but for what lies in the AI's own folder.
function Find-PlayersGame {
  foreach ($id in [Windows]::All() | ForEach-Object { $_.Value } | Sort-Object -Unique) {
    $path = [Windows]::Program($id)
    $process = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($path -eq '') {
      # Windows' own window manager is closed to everyone, and it draws a window for a program that hangs.
      if ($null -eq $process -or $process.Name -eq 'dwm') { continue }
      return "a program that can't be looked into has a window ($($process.Name), pid $id), and it may be a game of the player's"
    }
    if ($path.StartsWith($here, 'OrdinalIgnoreCase')) { continue }
    # The second is the path it was started by: in a library whose folder is a link, only that one leads through the library.
    if ("$path|$($process.Path)".IndexOf("$Library\", [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      return "a game of the player's runs ($([IO.Path]::GetFileNameWithoutExtension($path)), pid $id), and it goes first"
    }
  }
}

if ($Look) { Find-PlayersGame; exit }

function Write-Json([string]$File, $Value) {
  $new = Join-Path $Folder "$File.new"
  [IO.File]::WriteAllText($new, ($Value | ConvertTo-Json -Compress))
  Move-Item -LiteralPath $new (Join-Path $Folder $File) -Force
}

function Find-WayOut {
  foreach ($line in netstat.exe -ano) {
    $part = $line.Trim() -split '\s+'
    if ($part[0] -notin 'TCP', 'UDP' -or $part[-1] -ne $game.Id) { continue }
    # What only listens has no other end, so its own address says who can reach it.
    $end = if ($part[0] -eq 'UDP' -or $part[2] -match '^(0\.0\.0\.0|\[::\]):0$') { $part[1] } else { $part[2] }
    if ($end -notmatch '^(127\.|\[::1\])') { return "it reached beyond this computer: $($part[0]) $($part[1]) $($part[2])" }
  }
  $modules = @($game.Modules)
  if ($modules.Count -eq 0) { throw 'its libraries can''t be read' }
  foreach ($module in $modules) {
    if ($module.ModuleName -match '^(steam|gameoverlay)' -and -not $module.FileName.StartsWith($here, 'OrdinalIgnoreCase')) { return "a library of Steam's is in it: $($module.FileName)" }
  }
}

$reason = Find-PlayersGame
if ($reason) {
  Write-Json 'stopped.json' @{ pid = 0; at = [DateTime]::UtcNow.ToString('o'); reason = $reason }
  exit
}
$says = @{ pid = $PID; game = 0; looked = $false; below = $false }
Write-Json 'guard.json' $says

$until = [DateTime]::UtcNow.AddSeconds(30)
$id = 0
while ($id -eq 0) {
  if ([DateTime]::UtcNow -gt $until) { exit }
  try { $id = [int]([IO.File]::ReadAllText((Join-Path $Folder 'started.json')) | ConvertFrom-Json).pid } catch { Start-Sleep -Milliseconds 20 }
}
$game = Get-Process -Id $id
# Held from here on, so the number can't come to mean another process.
$null = $game.Handle
if (-not [Windows]::Program($id).StartsWith($here, 'OrdinalIgnoreCase')) { throw "process $id is not the AI's own game" }
[Windows]::Tie($game.Handle)
$says.game = $id
Write-Json 'guard.json' $says

$failures = 0
$leastFree = [double]::MaxValue
$most = 0
$front = 0
$nextLook = [DateTime]::MinValue
$eager = [DateTime]::UtcNow.AddSeconds(60)
$reason = $null
while (-not $game.HasExited) {
  try {
    # Often while the game starts, when its window appears.
    if ([Windows]::PutBelow($id)) { $front++ }
    if (-not $says.below -and [Windows]::IsBelow($id)) {
      $says.below = $true
      Write-Json 'guard.json' $says
    }
    if ([DateTime]::UtcNow -ge $nextLook) {
      $nextLook = [DateTime]::UtcNow.AddSeconds(1)
      $reason = Find-PlayersGame
      $game.Refresh()
      $free = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1KB
      $leastFree = [Math]::Min($leastFree, $free)
      $most = [Math]::Max($most, $game.PrivateMemorySize64 / 1MB)
      if (-not $reason) { $reason = Find-WayOut }
      if (-not $reason -and $free -lt $LeastFreeMb) { $reason = "only $([int]$free) MB of memory was free" }
      $failures = 0
      if (-not $reason -and -not $says.looked) {
        $says.looked = $true
        Write-Json 'guard.json' $says
      }
    }
  } catch {
    # A process that is just starting or ending can't always be looked into, so one failure is not the end of it.
    $failures++
    if (-not $reason -and $failures -ge 5) { $reason = "the watch over it failed: $_" }
  }
  if ($reason -and -not $game.HasExited) {
    # Written first, so that whoever finds the game gone finds the reason too.
    try { Write-Json 'stopped.json' @{ pid = $id; at = [DateTime]::UtcNow.ToString('o'); reason = $reason } } finally { $game.Kill() }
    break
  }
  Start-Sleep -Milliseconds $(if ([DateTime]::UtcNow -lt $eager) { 50 } else { 1000 })
}
Write-Json 'watched.json' @{ game = $id; least_free_mb = [int]$leastFree; most_used_mb = [int]$most; times_seen_in_front = $front }
