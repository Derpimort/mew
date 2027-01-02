<#
  Windows install proof (task 291): a dry-run's Windows leg runs this after the installers
  are built. It drives MEW's setup the way a person would (a double-click is ShellExecute
  with no arguments) and fails unless every check holds. It sends no keys and no clicks
  except where a case says so, so a wizard page that waits for one shows up as a setup
  that never finished.

  Only on a throwaway machine. It shoots the whole screen, installs and uninstalls MEW (per
  user, and the per-machine MSI), closes any MEW that runs, removes MEW's folder key from the
  registry and leaves marker files in MEW's data folders. So it refuses to start (exit 2,
  before it writes anything) unless it is on a GitHub Actions runner (GITHUB_ACTIONS=true) or
  -CleanVm says it is on a clean virtual machine made for it. Never run it where anything of
  yours is open, or where a MEW you use is installed.

  Cases, in order, on one machine:
    control   a double-click on the .msi, which keeps Windows Installer's own wizard, does NOT
              finish on its own: the wait that finds "no input needed" below can fail
    fresh     a double-click on a clean machine: no page, MEW opens once, per-user, no admin
    uninstall as Windows Settings runs it, with MEW open: the page says what stays, the
              uninstaller asks about the open MEW in words that fit it (no "setup"), and
              Cancel ends it with MEW still open; then a silent uninstall leaves the data
              folders
    upgrade   an earlier per-user MEW (-OldSetup) with data, open, then a double-click: setup
              asks before closing it (OK is the one click), in a box that stays above other
              windows while setup shows none of its own, one copy, the data folders
              untouched, MEW opens once
    update    the updater's own run (/P /UPDATE /R /ARGS) starts MEW exactly once
    open      a double-click on the same version while MEW is open asks, and Cancel ends the
              run there: setup exits with no setup or uninstall window left, MEW still runs
              and is still installed, and the proof ends no window itself
    open-ok   the same, and OK: MEW closes, setup goes on (one click), MEW opens once
    msi       the per-machine MSI installed, then a double-click: the MSI is removed (its own
              msiexec question is the one click), one per-user copy, data untouched
    msi-open  the same with the MSI's MEW open: setup asks about it at the start, before
              msiexec's question and while it still runs; OK, then msiexec's question, and
              MEW opens once, per-user

  Usage (pwsh): windows-install-proof.ps1 -Setup <new -setup.exe> -Msi <new .msi>
                  -OldSetup <earlier -setup.exe> -Version <new version> [-Out <dir>] [-CleanVm]
  Writes proof.log, summary.md and the screenshots to -Out. Exit 1 on any failed check.
#>
param(
  [Parameter(Mandatory)] [string] $Setup,
  [Parameter(Mandatory)] [string] $Msi,
  [Parameter(Mandatory)] [string] $OldSetup,
  [Parameter(Mandatory)] [string] $Version,
  [string] $Out = 'install-proof',
  [switch] $CleanVm
)
# only on a machine made for it (see above), before anything is shot, written or installed
if ($env:GITHUB_ACTIONS -ne 'true' -and -not $CleanVm) {
  Write-Host ('windows-install-proof: refused. It shoots the whole screen, installs and uninstalls MEW, ' +
    'closes any MEW that runs and removes its registry key, so it runs only on a GitHub Actions runner ' +
    '(GITHUB_ACTIONS=true) or, with -CleanVm, on a clean virtual machine made for it.')
  exit 2
}
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Out = (Resolve-Path $Out).Path
$Setup = (Resolve-Path $Setup).Path
$Msi = (Resolve-Path $Msi).Path
$OldSetup = (Resolve-Path $OldSetup).Path

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Text; using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class ProofWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  // a click on the dialog's button with this label, as the button itself reports one
  // (WM_COMMAND with its own id, BN_CLICKED and its handle); BM_CLICK if that was not taken.
  // A greyed button is not clicked, as a person could not.
  public static bool Click(IntPtr dlg, string label) { return Press(dlg, label, true); }
  // the same without the BM_CLICK: for a window that stays up after the click (a wizard page)
  public static bool ClickOnce(IntPtr dlg, string label) { return Press(dlg, label, false); }
  static bool Press(IntPtr dlg, string label, bool again) {
    IntPtr c = IntPtr.Zero;
    while ((c = FindWindowEx(dlg, c, "Button", null)) != IntPtr.Zero) {
      var t = new StringBuilder(256); GetWindowText(c, t, 256);
      if (t.ToString().Replace("&", "") != label) continue;
      if (!IsWindowVisible(c)) continue;
      if (!IsWindowEnabled(c)) return false;
      SetForegroundWindow(dlg);
      int id = GetDlgCtrlID(c);
      PostMessage(dlg, 0x0111, (IntPtr) (id & 0xFFFF), c); // BN_CLICKED is 0 in the high word
      System.Threading.Thread.Sleep(2000);
      if (again && IsWindowVisible(dlg)) SendMessage(c, 0x00F5, IntPtr.Zero, IntPtr.Zero); // BM_CLICK
      return true;
    }
    return false;
  }
  // the labels of a window's own buttons, greyed ones marked
  public static string Buttons(IntPtr dlg) {
    var sb = new StringBuilder(); IntPtr c = IntPtr.Zero;
    while ((c = FindWindowEx(dlg, c, "Button", null)) != IntPtr.Zero) {
      if (!IsWindowVisible(c)) continue;
      var t = new StringBuilder(256); GetWindowText(c, t, 256);
      if (sb.Length > 0) sb.Append(", ");
      sb.Append("'" + t.ToString().Replace("&", "") + "'" + (IsWindowEnabled(c) ? "" : " (greyed)"));
    }
    return sb.ToString();
  }
  // every text a window shows, its pages' included (EnumChildWindows reaches every descendant)
  public static string AllTexts(IntPtr h) {
    var sb = new StringBuilder();
    EnumChildWindows(h, (c, l) => {
      var k = new StringBuilder(64); GetClassName(c, k, 64);
      if (k.ToString() != "Static" || !IsWindowVisible(c)) return true;
      var t = new StringBuilder(1024); GetWindowText(c, t, 1024);
      if (t.Length > 0) { if (sb.Length > 0) sb.Append(" / "); sb.Append(t.ToString()); }
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }
  public class Win { public IntPtr Handle; public uint Pid; public string Title; public string Class; public bool Owned; public bool Topmost; public string Text; }
  // the text of a dialog: its Static children, joined
  static string Texts(IntPtr h) {
    var sb = new StringBuilder(); IntPtr c = IntPtr.Zero;
    while ((c = FindWindowEx(h, c, "Static", null)) != IntPtr.Zero) {
      var t = new StringBuilder(1024); GetWindowText(c, t, 1024);
      if (t.Length > 0) { if (sb.Length > 0) sb.Append(" / "); sb.Append(t.ToString()); }
    }
    return sb.ToString();
  }
  public static List<Win> Visible() {
    var all = new List<Win>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      uint pid; GetWindowThreadProcessId(h, out pid);
      all.Add(new Win { Handle = h, Pid = pid, Title = t.ToString(), Class = c.ToString(),
                        Owned = GetWindow(h, 4) != IntPtr.Zero, // 4: GW_OWNER
                        Topmost = (GetWindowLong(h, -20) & 0x8) != 0, // GWL_EXSTYLE, WS_EX_TOPMOST
                        Text = Texts(h) });
      return true;
    }, IntPtr.Zero);
    return all;
  }
}
'@

$UninstKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall'
$Identifier = 'com.derpimort.mew'
$DataDirs = [ordered]@{
  'app data (roaming)' = Join-Path $env:APPDATA $Identifier
  'app data (local)'   = Join-Path $env:LOCALAPPDATA $Identifier
  'backups'            = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'MEW'
}
$StartMenuLink = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\MEW.lnk'

$script:results = [System.Collections.Generic.List[object]]::new()
$script:failed = $false

function Log([string] $m) {
  $line = '[{0:HH:mm:ss}] {1}' -f (Get-Date), $m
  Write-Host $line
  Add-Content -LiteralPath (Join-Path $Out 'proof.log') -Value $line
}
function Check([string] $case, [string] $what, [bool] $ok, [string] $detail = '') {
  $script:results.Add([pscustomobject]@{ Case = $case; Check = $what; Ok = $ok; Detail = $detail })
  Log ('{0} [{1}] {2} {3}' -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $case, $what, $detail)
  if (-not $ok) { $script:failed = $true }
}
function Shot([string] $name) {
  try {
    $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
    $bmp.Save((Join-Path $Out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Log "shot $name.png"
  } catch { Log "shot $name.png not taken: $($_.Exception.Message)" }
}

# MEW's window is white until the webview paints its first page, so a shot right as the
# window comes up shows nothing (an earlier run's four were blank). Wait for paint across
# the middle of the screen, where the window's page is, then a moment more for the boot
# screen to give way, and shoot.
function ShotMew([string] $name, [int] $seconds = 30) {
  $deadline = (Get-Date).AddSeconds($seconds)
  $painted = $false
  while (-not $painted -and (Get-Date) -lt $deadline) {
    try {
      $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
      $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
      for ($x = [int]($b.Width * 0.2); $x -lt [int]($b.Width * 0.8) -and -not $painted; $x += 40) {
        for ($y = [int]($b.Height * 0.2); $y -lt [int]($b.Height * 0.8) -and -not $painted; $y += 40) {
          $c = $bmp.GetPixel($x, $y)
          if ($c.R -lt 240 -or $c.G -lt 240 -or $c.B -lt 240) { $painted = $true }
        }
      }
      $g.Dispose(); $bmp.Dispose()
    } catch { }
    if (-not $painted) { Start-Sleep -Milliseconds 500 }
  }
  if ($painted) { Start-Sleep -Seconds 3 } else { Log "$($name): the page was still white after $seconds s" }
  Shot $name
}

function UserEntry {
  $k = "HKCU:\$UninstKey\MEW"
  if (Test-Path $k) { Get-ItemProperty -LiteralPath $k } else { $null }
}
function MachineEntries {
  $roots = @("HKLM:\$UninstKey", "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall")
  @(foreach ($r in $roots) {
      if (Test-Path $r) {
        Get-ChildItem -LiteralPath $r | ForEach-Object { Get-ItemProperty -LiteralPath $_.PSPath } |
          Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -eq 'MEW' }
      }
    })
}
function Prop($obj, [string] $name) {
  if ($obj -and $obj.PSObject.Properties[$name]) { [string] $obj.$name } else { '' }
}
function InstalledExe {
  $e = UserEntry
  if (-not $e) { return $null }
  $name = Prop $e 'MainBinaryName'
  if (-not $name) { return (Prop $e 'DisplayIcon').Trim('"') }
  Join-Path (Prop $e 'InstallLocation').Trim('"') $name
}

# every process start on the machine, read back by name (the runner is elevated, as WMI's
# start trace needs): a second start that a single-instance hand-off ends at once still counts
Register-CimIndicationEvent -ClassName Win32_ProcessStartTrace -SourceIdentifier proofStarts | Out-Null
function StartsOf([string] $exeName, [datetime] $since) {
  @(Get-Event -SourceIdentifier proofStarts -ErrorAction SilentlyContinue | Where-Object {
      $_.TimeGenerated -ge $since -and $_.SourceEventArgs.NewEvent.ProcessName -eq $exeName
    }).Count
}

function MewProcesses([string] $exePath) {
  $name = [IO.Path]::GetFileNameWithoutExtension($exePath)
  @(Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exePath })
}
function WaitWindow([string] $exePath, [int] $seconds = 120) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $p = MewProcesses $exePath | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if ($p) { return $p }
    Start-Sleep -Milliseconds 500
  }
  $null
}
function CloseMew([string] $exePath) {
  foreach ($p in MewProcesses $exePath) { $null = $p.CloseMainWindow() }
  $deadline = (Get-Date).AddSeconds(15)
  while ((MewProcesses $exePath).Count -gt 0 -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
  # the tray can keep MEW running with its window closed: end what is left, by PID
  foreach ($p in MewProcesses $exePath) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}
# a dialog (#32770) that a process of one of these names put up; -Owned: a message box,
# which has an owner window (setup's own main window is a #32770 with none)
function WaitDialog([string[]] $processNames, [int] $seconds, [switch] $Owned) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    foreach ($w in [ProofWin]::Visible()) {
      if ($w.Class -ne '#32770' -or ($Owned -and -not $w.Owned)) { continue }
      $p = Get-Process -Id $w.Pid -ErrorAction SilentlyContinue
      if ($p -and $processNames -contains $p.ProcessName) { return $w }
    }
    Start-Sleep -Milliseconds 500
  }
  $null
}
# the prompt about an open MEW, told apart from any other box by its own text
function IsMewPrompt($dlg) { $null -ne $dlg -and $dlg.Text -match 'MEW is (open|running)' }
# every setup or uninstall window on screen, whatever process holds it
# the prompt itself, waited for by its text rather than by which window owns it: since the
# question moved to the start, it can come up before setup's own window shows
function WaitMewPrompt([string[]] $processNames, [int] $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    foreach ($w in [ProofWin]::Visible()) {
      if ($w.Class -ne '#32770' -or -not (IsMewPrompt $w)) { continue }
      $p = Get-Process -Id $w.Pid -ErrorAction SilentlyContinue
      if ($p -and $processNames -contains $p.ProcessName) { return $w }
    }
    Start-Sleep -Milliseconds 500
  }
  $null
}
# the same, put up by one process: the uninstaller runs from a temporary copy of itself, so it
# is known by the process that holds its window, not by a name
function WaitMewPromptOf([uint32] $processId, [int] $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    foreach ($w in [ProofWin]::Visible()) {
      if ($w.Class -eq '#32770' -and $w.Pid -eq $processId -and (IsMewPrompt $w)) { return $w }
    }
    Start-Sleep -Milliseconds 500
  }
  $null
}
# the process with this id, if it still runs (none for 0)
function Alive([uint32] $processId) {
  if (-not $processId) { return @() }
  @(Get-Process -Id $processId -ErrorAction SilentlyContinue)
}
function SetupWindows {
  @([ProofWin]::Visible() | Where-Object { $_.Title -like 'MEW Setup*' -or $_.Title -like 'MEW Uninstall*' })
}
function Titles($wins) { ($wins | ForEach-Object { "'$($_.Title)'" }) -join ', ' }

# A double-click: ShellExecute with no arguments. Returns the setup's process, finished or not.
function DoubleClick([string] $path, [string] $shotName) {
  $p = Start-Process -FilePath $path -PassThru
  if (-not $p) { throw "no process to follow for $path" }
  Start-Sleep -Seconds 3
  Shot $shotName
  $p
}
function WaitExit($p, [int] $seconds) {
  if (-not $p.WaitForExit($seconds * 1000)) { return $false }
  $true
}

function Sentinels {
  $map = @{}
  foreach ($k in $DataDirs.Keys) {
    $d = $DataDirs[$k]
    New-Item -ItemType Directory -Force -Path $d | Out-Null
    $f = Join-Path $d 'install-proof-sentinel.txt'
    Set-Content -LiteralPath $f -Value ([guid]::NewGuid().ToString()) -NoNewline
    $map[$k] = (Get-FileHash -LiteralPath $f).Hash
  }
  $map
}
function CheckData([string] $case, $sentinels) {
  foreach ($k in $DataDirs.Keys) {
    $f = Join-Path $DataDirs[$k] 'install-proof-sentinel.txt'
    $ok = (Test-Path -LiteralPath $f) -and ((Get-FileHash -LiteralPath $f).Hash -eq $sentinels[$k])
    Check $case "$k folder untouched" $ok $DataDirs[$k]
  }
  $web = Join-Path $DataDirs['app data (local)'] 'EBWebView'
  Check $case 'the webview profile (the week and settings) is still there' (Test-Path -LiteralPath $web) $web
}

function WriteSummary {
  $lines = @('| case | check | | detail |', '|---|---|---|---|')
  foreach ($r in $script:results) {
    $lines += '| {0} | {1} | {2} | {3} |' -f $r.Case, $r.Check, $(if ($r.Ok) { 'pass' } else { '**FAIL**' }), ($r.Detail -replace '\|', '/' -replace '\r?\n', ' / ')
  }
  $lines += ''
  $lines += 'Not shown here: the runner is elevated with UAC off, so the admin prompt an MSI user meets ' +
    'when the setup removes the MSI is not on screen; the setup is unsigned, so on a normal machine ' +
    'SmartScreen can ask before it runs.'
  Set-Content -LiteralPath (Join-Path $Out 'summary.md') -Value $lines
  if ($env:GITHUB_STEP_SUMMARY) { Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value (@('## Windows install proof', '') + $lines) }
}
# a case that cannot go on stops the proof, with what it found so far
trap {
  Log "stopped: $($_.Exception.Message)"
  WriteSummary
  exit 1
}

Log "setup $Setup"
Log "msi $Msi"
Log "earlier setup $OldSetup"
Check 'start' 'no MEW installed before the proof' (-not (UserEntry) -and (MachineEntries).Count -eq 0)

# -- control -----------------------------------------------------------------------------
$p = DoubleClick $Msi 'control-1-msi-wizard'
$finished = WaitExit $p 60
$wizard = @([ProofWin]::Visible() | Where-Object {
    $_.Title -like '*MEW*' -and (Get-Process -Id $_.Pid -ErrorAction SilentlyContinue).ProcessName -eq 'msiexec' })
Shot 'control-2-at-60s'
Check 'control' "the MSI's wizard is still on screen at 60 s (so a page that waits is caught)" (-not $finished -and $wizard.Count -gt 0) "$($wizard.Count) window(s): $(Titles $wizard)"
if (-not $finished) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 5
Check 'control' 'and it installed nothing' (-not (UserEntry) -and (MachineEntries).Count -eq 0)

# -- fresh --------------------------------------------------------------------------------
# the manifest sits in the stub's resources, at the start of the file
$fs = [IO.File]::OpenRead($Setup)
$buf = New-Object byte[] (4MB)
$n = $fs.Read($buf, 0, $buf.Length)
$fs.Dispose()
$manifest = [Text.Encoding]::ASCII.GetString($buf, 0, $n)
Check 'fresh' 'the setup asks for no admin rights (manifest: asInvoker)' (
  $manifest -match 'requestedExecutionLevel[^>]*level="asInvoker"')
$t0 = Get-Date
$p = DoubleClick $Setup 'fresh-1-progress'
$done = WaitExit $p 300
if (-not $done) { Shot 'fresh-1b-waiting'; Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
Check 'fresh' 'setup finished with no input (0 clicks after the double-click)' $done
$exe = InstalledExe
Check 'fresh' 'installed for this user (HKCU entry)' ($null -ne $exe) "$exe"
if (-not $exe) { throw 'no per-user install to go on with' }
$exeName = Split-Path $exe -Leaf
Check 'fresh' 'in the per-user folder' ($exe -like "$env:LOCALAPPDATA\MEW\*") $exe
Check 'fresh' 'the version is the one built' ((Prop (UserEntry) 'DisplayVersion') -eq $Version) (Prop (UserEntry) 'DisplayVersion')
Check 'fresh' 'no per-machine entry' ((MachineEntries).Count -eq 0)
Check 'fresh' 'a Start-menu entry' (Test-Path -LiteralPath $StartMenuLink) $StartMenuLink
$w = WaitWindow $exe
ShotMew 'fresh-2-mew'
Check 'fresh' "MEW's window opened" ($null -ne $w) $(if ($w) { "pid $($w.Id), '$($w.MainWindowTitle)'" })
Start-Sleep -Seconds 5
Check 'fresh' 'MEW started exactly once' ((StartsOf $exeName $t0) -eq 1) "starts: $(StartsOf $exeName $t0)"
Start-Sleep -Seconds 10 # the webview writes its profile on first start
CloseMew $exe
$sent = Sentinels

# -- uninstall ---------------------------------------------------------------------------
# As Windows Settings runs it (the uninstaller, no arguments), with MEW open. The page says
# what stays; on Uninstall the template's own check asks about the open MEW, in the words
# setup uses too (English.nsh), so they must read true here; Cancel there leaves the page
# aborted, and its Cancel ends the uninstaller with MEW still open. The proof ends nothing
# on that path. Then MEW is quit and the uninstall runs silently, to see what it leaves.
$null = Start-Process -FilePath $exe
$mewWin = WaitWindow $exe
Start-Sleep -Seconds 8
$running = @(MewProcesses $exe | ForEach-Object Id)
$uninstaller = Join-Path (Split-Path $exe) 'uninstall.exe'
$null = Start-Process -FilePath $uninstaller -PassThru
$page = $null
$deadline = (Get-Date).AddSeconds(30)
while (-not $page -and (Get-Date) -lt $deadline) {
  $page = [ProofWin]::Visible() | Where-Object { $_.Title -like 'MEW*Uninstall*' } | Select-Object -First 1
  Start-Sleep -Milliseconds 500
}
Start-Sleep -Seconds 1
Shot 'uninstall-1-page'
Check 'uninstall' 'the uninstall page opened (its text names what stays: see the shot)' ($null -ne $page)
$unPid = if ($page) { $page.Pid } else { 0 }
Log "the uninstaller runs as '$((Alive $unPid | ForEach-Object ProcessName) -join ',')' (pid $unPid)"
$clicks = 0
if ($page -and [ProofWin]::ClickOnce($page.Handle, 'Uninstall')) { $clicks++ }
$ask = WaitMewPromptOf $unPid 60
if ($ask) { Shot 'uninstall-2-asks' }
Check 'uninstall' 'with MEW open, the uninstaller asks before closing it' ($null -ne $mewWin -and (IsMewPrompt $ask)) $(if ($ask) { "'$($ask.Text)'" })
# the uninstaller reads the same strings as setup: nothing in them may speak of setup
Check 'uninstall' 'its words fit the uninstaller: no "setup", and Cancel then try again' ($null -ne $ask -and $ask.Text -notmatch 'setup' -and $ask.Text -match 'try again')
if ((IsMewPrompt $ask) -and [ProofWin]::Click($ask.Handle, 'Cancel')) { $clicks++ }
Start-Sleep -Seconds 2
$aborted = if ($page) { [ProofWin]::AllTexts($page.Handle) } else { '' }
Shot 'uninstall-3-after-cancel'
Log "the uninstaller after Cancel: '$aborted'; buttons: $(if ($page) { [ProofWin]::Buttons($page.Handle) })"
Check 'uninstall' 'after Cancel, its page says MEW is open and to try again, with no "setup"' (
  $aborted -match 'MEW is open' -and $aborted -match 'try again' -and $aborted -notmatch 'setup') "'$aborted'"
# the aborted page's one live button is Cancel: the template leaves Close greyed there
if ($page -and [ProofWin]::Click($page.Handle, 'Cancel')) { $clicks++ }
$deadline = (Get-Date).AddSeconds(30)
while ((@(Alive $unPid).Count -gt 0 -or (SetupWindows).Count -gt 0) -and (Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 500
}
$unLeft = @(Alive $unPid)
$left = SetupWindows
Check 'uninstall' "the page's Cancel ends the uninstaller ($clicks clicks: Uninstall, Cancel, Cancel), nothing left" (
  $clicks -eq 3 -and $unLeft.Count -eq 0 -and $left.Count -eq 0) "left: $(Titles $left); processes: $(($unLeft | ForEach-Object ProcessName) -join ', ')"
$still = @(MewProcesses $exe | ForEach-Object Id)
Check 'uninstall' 'after Cancel, MEW is still running and still installed' (
  $running.Count -gt 0 -and @($still | Where-Object { $running -contains $_ }).Count -gt 0 -and $null -ne (UserEntry) -and (Test-Path -LiteralPath $exe)) "before: $($running -join ','), after: $($still -join ',')"
if ($unLeft.Count -gt 0 -or $left.Count -gt 0) {
  # only after the check above failed: what Cancel left is ended, so the cases after it run
  Log 'cleanup after the failed check above: ending the uninstaller, by PID'
  foreach ($q in $unLeft) { Stop-Process -Id $q.Id -Force -ErrorAction SilentlyContinue }
  foreach ($w in $left) { Stop-Process -Id $w.Pid -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}
CloseMew $exe
$q = Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru
$null = WaitExit $q 120
$deadline = (Get-Date).AddSeconds(120)
while ((UserEntry) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }
Check 'uninstall' 'MEW is gone (no entry, no program folder, no Start-menu entry)' (
  -not (UserEntry) -and -not (Test-Path -LiteralPath $exe) -and -not (Test-Path -LiteralPath $StartMenuLink))
CheckData 'uninstall' $sent

# -- upgrade -----------------------------------------------------------------------------
$o = Start-Process -FilePath $OldSetup -ArgumentList '/S' -PassThru
Check 'upgrade' 'the earlier MEW installed (silently, as set-up for this case)' ((WaitExit $o 300) -and $null -ne (UserEntry))
$oldVersion = Prop (UserEntry) 'DisplayVersion'
$oldExe = InstalledExe
Log "earlier MEW $oldVersion at $oldExe"
$null = Start-Process -FilePath $oldExe -PassThru
$oldWin = WaitWindow $oldExe
Start-Sleep -Seconds 10
$sent = Sentinels
# the earlier MEW stays open: setup must ask before it closes it, and OK goes on
$t0 = Get-Date
$p = DoubleClick $Setup 'upgrade-1-progress'
$clicks = 0
$ask = WaitMewPrompt @([IO.Path]::GetFileNameWithoutExtension($Setup)) 120
if ($ask) { Shot 'upgrade-2-asks' }
Check 'upgrade' 'with the earlier MEW open, setup asks before closing it' ($null -ne $oldWin -and (IsMewPrompt $ask)) $(if ($ask) { "'$($ask.Text)'" })
# setup asks before its own window shows, so the box has no taskbar button: it has to stay
# above every other window, MEW's included, or a click on MEW hides it
Check 'upgrade' 'the question stays above other windows (topmost), as setup shows no window of its own yet' ($null -ne $ask -and $ask.Topmost)
# the words an owner reads: what OK does, what it skips, and how to get the backup first
Check 'upgrade' 'the prompt says OK closes MEW, that it skips the backup, and how to quit from the tray first' (
  $null -ne $ask -and $ask.Text -match 'OK (closes|to close) it' -and $ask.Text -match 'skips the backup' -and $ask.Text -match 'tray icon' -and $ask.Text -notmatch 'kill')
if ((IsMewPrompt $ask) -and [ProofWin]::Click($ask.Handle, 'OK')) { $clicks++ }
$done = WaitExit $p 300
if (-not $done) { Shot 'upgrade-1b-waiting'; Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
Check 'upgrade' "setup finished ($clicks click: OK to close the open MEW)" ($done -and $clicks -eq 1)
$exe = InstalledExe
Check 'upgrade' "one copy: the same folder, now $Version" (
  $exe -eq $oldExe -and (Prop (UserEntry) 'DisplayVersion') -eq $Version -and (MachineEntries).Count -eq 0) "$oldVersion -> $(Prop (UserEntry) 'DisplayVersion') at $exe"
$others = @(Get-ChildItem -LiteralPath $env:LOCALAPPDATA -Directory -Filter 'MEW*' | Where-Object { $_.Name -ne 'MEW' })
Check 'upgrade' 'no second program folder beside it' ($others.Count -eq 0) (($others | ForEach-Object Name) -join ', ')
$w = WaitWindow $exe
ShotMew 'upgrade-3-mew'
Check 'upgrade' "MEW's window opened" ($null -ne $w)
Start-Sleep -Seconds 5
Check 'upgrade' 'MEW started exactly once' ((StartsOf $exeName $t0) -eq 1) "starts: $(StartsOf $exeName $t0)"
CheckData 'upgrade' $sent

# -- update ------------------------------------------------------------------------------
# as the updater runs it (tauri-plugin-updater 2.11.0, passive): MEW has closed itself first
CloseMew $exe
$t0 = Get-Date
$p = Start-Process -FilePath $Setup -ArgumentList '/P', '/UPDATE', '/R', '/ARGS' -PassThru
Check 'update' 'the passive update finished on its own' (WaitExit $p 300)
$w = WaitWindow $exe
Start-Sleep -Seconds 8
ShotMew 'update-1-mew'
Check 'update' 'MEW restarted exactly once' ((StartsOf $exeName $t0) -eq 1 -and $null -ne $w) "starts: $(StartsOf $exeName $t0)"
CheckData 'update' $sent

# -- open --------------------------------------------------------------------------------
# MEW is open (from the update). A double-click on the same setup asks, and Cancel must end
# the run there, as an owner would meet it: setup exits, no setup or uninstall window is
# left, MEW still runs, and nothing is removed. The proof ends no window on that path.
$sent = Sentinels
$running = @(MewProcesses $exe | ForEach-Object Id)
$setupName = [IO.Path]::GetFileNameWithoutExtension($Setup)
$askers = @($setupName, 'uninstall', 'Au_', 'Un_A')
$p = Start-Process -FilePath $Setup -PassThru
$ask = WaitMewPrompt $askers 120
Shot 'open-1-asks'
Check 'open' 'an open MEW is asked about, not closed' (IsMewPrompt $ask) $(if ($ask) { "'$($ask.Text)'" })
$clicks = 0
if ((IsMewPrompt $ask) -and [ProofWin]::Click($ask.Handle, 'Cancel')) { $clicks++ }
$ended = WaitExit $p 30
Start-Sleep -Seconds 2
$left = SetupWindows
Shot 'open-2-after-cancel'
Check 'open' "after Cancel ($clicks click), setup ends with no setup or uninstall window left" ($ended -and $clicks -eq 1 -and $left.Count -eq 0) "setup ended: $ended; left: $(Titles $left)"
$still = @(MewProcesses $exe | ForEach-Object Id)
Check 'open' 'after Cancel, MEW is still running' ($running.Count -gt 0 -and @($still | Where-Object { $running -contains $_ }).Count -gt 0) "before: $($running -join ','), after: $($still -join ',')"
if (-not $ended -or $left.Count -gt 0) {
  # only after the check above failed: what Cancel left is ended, so the cases after it run
  Log 'cleanup after the failed check above: ending what Cancel left, by PID'
  foreach ($q in @(Get-Process -Name $askers -ErrorAction SilentlyContinue)) { Stop-Process -Id $q.Id -Force -ErrorAction SilentlyContinue }
  foreach ($w in $left) { Stop-Process -Id $w.Pid -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}
Check 'open' 'still installed after Cancel' ((Prop (UserEntry) 'DisplayVersion') -eq $Version -and (Test-Path -LiteralPath $exe))
CheckData 'open' $sent

# -- open-ok -----------------------------------------------------------------------------
# the same, and OK: MEW closes, setup goes on over the same version, and MEW opens once
if (-not (MewProcesses $exe)) { $null = Start-Process -FilePath $exe; $null = WaitWindow $exe; Start-Sleep -Seconds 8 }
$t0 = Get-Date
$p = Start-Process -FilePath $Setup -PassThru
$ask = WaitMewPrompt $askers 120
if ($ask) { Shot 'open-3-asks' }
Check 'open-ok' 'an open MEW is asked about' (IsMewPrompt $ask) $(if ($ask) { "'$($ask.Text)'" })
$clicks = 0
if ((IsMewPrompt $ask) -and [ProofWin]::Click($ask.Handle, 'OK')) { $clicks++ }
# a second question is not answered: it shows as a setup that never finished
$done = WaitExit $p 180
$left = SetupWindows
Check 'open-ok' "setup finished ($clicks click: OK), no setup or uninstall window left" ($done -and $clicks -eq 1 -and $left.Count -eq 0) "left: $(Titles $left)"
if (-not $done -or $left.Count -gt 0) {
  Shot 'open-3b-waiting'
  Log 'cleanup after the failed check above: ending the setup, by PID'
  foreach ($q in @(Get-Process -Name $askers -ErrorAction SilentlyContinue)) { Stop-Process -Id $q.Id -Force -ErrorAction SilentlyContinue }
  foreach ($w in $left) { Stop-Process -Id $w.Pid -Force -ErrorAction SilentlyContinue }
}
Check 'open-ok' 'still one copy, the same version' ((InstalledExe) -eq $exe -and (Prop (UserEntry) 'DisplayVersion') -eq $Version -and (MachineEntries).Count -eq 0) "$(InstalledExe)"
$w = WaitWindow $exe
ShotMew 'open-4-mew'
Check 'open-ok' "MEW's window opened" ($null -ne $w)
Start-Sleep -Seconds 5
Check 'open-ok' 'MEW started exactly once' ((StartsOf $exeName $t0) -eq 1) "starts: $(StartsOf $exeName $t0)"
CheckData 'open-ok' $sent
CloseMew $exe

# -- msi ---------------------------------------------------------------------------------
# Someone who only ever had the MSI. The per-user setup records its folder in
# HKCU\Software\<manufacturer>\MEW, and its uninstaller keeps that key unless the data box is
# ticked; the WiX template's INSTALLDIR search reads it and wins even over INSTALLDIR on the
# command line (an earlier run put the MSI in the per-user folder that way). So the key the
# cases above left is removed first, and the MSI goes to Program Files, its own default.
# Returns the MSI's folder.
function MsiSetUp([string] $case, [string] $userExe) {
  CloseMew $userExe
  $q = Start-Process -FilePath (Join-Path (Split-Path $userExe) 'uninstall.exe') -ArgumentList '/S' -PassThru
  $null = WaitExit $q 120
  $deadline = (Get-Date).AddSeconds(120)
  while ((UserEntry) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }
  $leftKey = 'HKCU:\Software\derpimort\MEW'
  if (Test-Path -LiteralPath $leftKey) {
    Log "set-up: removing the folder key the per-user setup left ($leftKey)"
    Remove-Item -LiteralPath $leftKey -Recurse -Force
  }
  $msiTarget = Join-Path $env:ProgramFiles 'MEW'
  $m = Start-Process -FilePath 'msiexec.exe' -ArgumentList '/i', "`"$Msi`"", "INSTALLDIR=`"$msiTarget`"", '/qn', '/l*v', "`"$(Join-Path $Out "$case-install.log")`"" -PassThru
  $null = WaitExit $m 300
  $machine = @(MachineEntries)
  # where the MSI really went, from the value it writes (HKMU, so HKLM per machine: the WiX
  # template's InstallDir), so the checks after the switch look there
  $dir = "$(Prop (Get-ItemProperty -LiteralPath 'HKLM:\Software\derpimort\MEW' -ErrorAction SilentlyContinue) 'InstallDir')".TrimEnd('\')
  Check $case 'the MSI installed per machine, in Program Files (set-up for this case)' ($machine.Count -eq 1 -and -not (UserEntry) -and $dir -eq $msiTarget -and (Test-Path -LiteralPath (Join-Path $msiTarget $exeName))) "$($machine.Count) entry at '$dir', uninstall: $(Prop ($machine | Select-Object -First 1) 'UninstallString')"
  if (-not $dir) { $dir = $msiTarget }
  $dir
}
$msiDir = MsiSetUp 'msi' $exe
$t0 = Get-Date
$p = DoubleClick $Setup 'msi-1-progress'
$clicks = 0
$q = WaitDialog @('msiexec') 120
if ($q) {
  Shot 'msi-2-msiexec-asks'
  Log "msiexec asks: '$($q.Text)'"
  if ([ProofWin]::Click($q.Handle, 'Yes')) { $clicks++ } else { Log 'no Yes button found' }
}
$done = WaitExit $p 300
if (-not $done) { Shot 'msi-3-waiting'; Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
Check 'msi' "setup finished ($clicks click: msiexec's own question)" ($done -and $clicks -le 1)
$exe = InstalledExe
Check 'msi' 'the MSI copy is gone' ((MachineEntries).Count -eq 0 -and (-not $msiDir -or -not (Test-Path -LiteralPath (Join-Path $msiDir $exeName)))) $msiDir
Check 'msi' 'one per-user copy instead' ($null -ne $exe -and (Prop (UserEntry) 'DisplayVersion') -eq $Version) "$exe"
$w = if ($exe) { WaitWindow $exe } else { $null }
ShotMew 'msi-4-mew'
Check 'msi' "MEW's window opened" ($null -ne $w)
CheckData 'msi' $sent

# -- msi-open ----------------------------------------------------------------------------
# The same switch with the MSI's MEW open, from Program Files. Setup's question at the start
# has to see that copy too: it is asked about while it still runs, before msiexec's own
# question, and OK closes it. The proof answers nothing else.
$msiDir = MsiSetUp 'msi-open' $exe
$msiExe = Join-Path $msiDir $exeName
$null = Start-Process -FilePath $msiExe
$msiWin = WaitWindow $msiExe
Start-Sleep -Seconds 8
$running = @(MewProcesses $msiExe | ForEach-Object Id)
$sent = Sentinels
$t0 = Get-Date
$p = DoubleClick $Setup 'msi-open-1-progress'
# whichever comes first: setup's question about the open MEW, or msiexec's
$ask = $null; $msiQ = $null
$deadline = (Get-Date).AddSeconds(120)
while (-not $ask -and -not $msiQ -and (Get-Date) -lt $deadline) {
  $ask = WaitMewPrompt $askers 1
  if (-not $ask) { $msiQ = WaitDialog @('msiexec') 1 }
}
if ($ask) { Shot 'msi-open-2-asks' }
$still = @(MewProcesses $msiExe | ForEach-Object Id)
Check 'msi-open' "the MSI's open MEW is asked about at the start, before msiexec's question, while it still runs" (
  $null -ne $msiWin -and (IsMewPrompt $ask) -and @($still | Where-Object { $running -contains $_ }).Count -gt 0) $(
  if ($ask) { "'$($ask.Text)'" } elseif ($msiQ) { "msiexec asked first: '$($msiQ.Text)'; the MSI's MEW: before $($running -join ','), then $($still -join ',')" } else { 'no question in 120 s' })
$clicks = 0
if ((IsMewPrompt $ask) -and [ProofWin]::Click($ask.Handle, 'OK')) { $clicks++ }
if (-not $msiQ) { $msiQ = WaitDialog @('msiexec') 120 }
if ($msiQ) {
  Shot 'msi-open-3-msiexec-asks'
  Log "msiexec asks: '$($msiQ.Text)'"
  if ([ProofWin]::Click($msiQ.Handle, 'Yes')) { $clicks++ } else { Log 'no Yes button found' }
}
$done = WaitExit $p 180
if (-not $done) {
  Shot 'msi-open-4-waiting'
  foreach ($w in @([ProofWin]::Visible() | Where-Object { (Get-Process -Id $_.Pid -ErrorAction SilentlyContinue).ProcessName -eq 'msiexec' })) {
    Log "msiexec shows: '$($w.Title)' '$($w.Text)' buttons: $([ProofWin]::Buttons($w.Handle))"
  }
}
Log "the MSI's MEW after the switch: $(@(MewProcesses $msiExe | ForEach-Object Id) -join ',')"
Check 'msi-open' "setup finished ($clicks clicks: OK, then msiexec's own question)" ($done -and $clicks -eq 2)
if (-not $done) {
  Log 'cleanup after the failed check above: ending the setup, by PID'
  Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
}
$exe = InstalledExe
Check 'msi-open' 'the MSI copy is gone, one per-user copy instead' (
  (MachineEntries).Count -eq 0 -and -not (Test-Path -LiteralPath $msiExe) -and $null -ne $exe -and (Prop (UserEntry) 'DisplayVersion') -eq $Version) "$exe"
$w = if ($exe) { WaitWindow $exe } else { $null }
ShotMew 'msi-open-5-mew'
Check 'msi-open' "MEW's window opened" ($null -ne $w)
Start-Sleep -Seconds 5
Check 'msi-open' 'MEW started exactly once' ((StartsOf $exeName $t0) -eq 1) "starts: $(StartsOf $exeName $t0)"
CheckData 'msi-open' $sent

# -- summary -----------------------------------------------------------------------------
WriteSummary
Unregister-Event -SourceIdentifier proofStarts -ErrorAction SilentlyContinue
if ($script:failed) { Log 'install proof: FAILED'; exit 1 }
Log 'install proof: every check passed'
exit 0
