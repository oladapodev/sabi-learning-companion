# Sabi's reader for Windows desktop apps, through UI Automation (built into Windows).
# NOT TESTED: written on Linux; run `npm run helper:selftest` on a Windows PC to check it.
# Written for Windows PowerShell 5.1 (no PowerShell 7 features: no ?:, no ??, no -AsHashtable, no ForEach-Object -Parallel).
#
# Long-running. One JSON object per line on stdin, one JSON answer per line on stdout (the same protocol as linux_atspi.py):
#   {"id":1,"cmd":"ping"}
#   {"id":2,"cmd":"list"}                                   -> windows of running apps
#   {"id":3,"cmd":"snapshot","window":"<pid>:<hwnd>"}       -> pressable things of that window (default: the active one)
#   {"id":4,"cmd":"act","target":"w12","action":"press"|"focus"|"set_text","text":"..."}
# Every answer has "id" and "ok". Positions are screen pixels ("coords":"screen").
# Never moves the pointer and never sends key presses: "press" uses the control's own Invoke/Toggle/Select pattern.
# Never returns the text of password boxes.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class SabiWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
# Screen pixels, not scaled ones: the overlay draws in real pixels too.
[void][SabiWin]::SetProcessDPIAware()
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)

$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$MAX_ITEMS = 300
$script:last = @{}

$ROLES = @{}
$ROLES[$CT::Button.Id] = 'button'; $ROLES[$CT::SplitButton.Id] = 'button'; $ROLES[$CT::CheckBox.Id] = 'checkbox'
$ROLES[$CT::RadioButton.Id] = 'radio'; $ROLES[$CT::Hyperlink.Id] = 'link'; $ROLES[$CT::MenuItem.Id] = 'menuitem'
$ROLES[$CT::TabItem.Id] = 'tab'; $ROLES[$CT::Edit.Id] = 'textbox'; $ROLES[$CT::ComboBox.Id] = 'combobox'
$ROLES[$CT::ListItem.Id] = 'option'; $ROLES[$CT::TreeItem.Id] = 'option'; $ROLES[$CT::Slider.Id] = 'slider'
$ROLES[$CT::Spinner.Id] = 'spinbutton'; $ROLES[$CT::DataItem.Id] = 'cell'; $ROLES[$CT::Text.Id] = 'label'
$ROLES[$CT::Header.Id] = 'heading'; $ROLES[$CT::StatusBar.Id] = 'status'; $ROLES[$CT::Document.Id] = 'textbox'

function Send-Json($obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 6
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

function Get-Windows {
  $fg = [SabiWin]::GetForegroundWindow().ToInt64()
  $list = New-Object System.Collections.ArrayList
  $cond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Window)
  $wins = $AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
  foreach ($w in $wins) {
    try {
      $c = $w.Current
      if ($c.IsOffscreen) { continue }
      $procName = ''
      try { $procName = (Get-Process -Id $c.ProcessId -ErrorAction Stop).ProcessName } catch { $procName = '' }
      [void]$list.Add([ordered]@{ window = ('{0}:{1}' -f $c.ProcessId, $c.NativeWindowHandle); app = $procName; pid = $c.ProcessId; title = $c.Name; active = ([int64]$c.NativeWindowHandle -eq $fg) })
    } catch { }
  }
  return ,$list
}

function Find-Window($id) {
  if ($id) {
    $parts = "$id".Split(':')
    if ($parts.Length -eq 2) {
      try { return $AE::FromHandle([IntPtr][int64]$parts[1]) } catch { return $null }
    }
    return $null
  }
  $fg = [SabiWin]::GetForegroundWindow()
  if ($fg -eq [IntPtr]::Zero) { return $null }
  try { return $AE::FromHandle($fg) } catch { return $null }
}

function Get-Snapshot($id) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $win = Find-Window $id
  if ($null -eq $win) { return [ordered]@{ ok = $false; error = 'no window' } }
  # Ask for every property in one go (a cache request), instead of one cross-process call per property.
  $cr = New-Object System.Windows.Automation.CacheRequest
  foreach ($p in @($AE::NameProperty, $AE::ControlTypeProperty, $AE::BoundingRectangleProperty, $AE::IsEnabledProperty, $AE::HasKeyboardFocusProperty, $AE::IsOffscreenProperty, $AE::IsPasswordProperty, $AE::AutomationIdProperty, $AE::IsValuePatternAvailableProperty, $AE::IsTogglePatternAvailableProperty)) { $cr.Add($p) }
  $cr.Add([System.Windows.Automation.ValuePattern]::Pattern)
  $cr.Add([System.Windows.Automation.TogglePattern]::Pattern)
  $cr.TreeScope = [System.Windows.Automation.TreeScope]::Element
  $items = New-Object System.Collections.ArrayList
  $script:last = @{}
  $wc = $win.Current
  $frame = $wc.BoundingRectangle
  $handle = $cr.Activate()
  try {
    $all = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  } finally { $handle.Dispose() }
  $visited = 0
  foreach ($el in $all) {
    $visited++
    if ($items.Count -ge $MAX_ITEMS) { break }
    try {
      $c = $el.Cached
      if ($c.IsOffscreen) { continue }
      $role = $ROLES[$c.ControlType.Id]
      if (-not $role) { continue }
      $r = $c.BoundingRectangle
      if ($r.IsEmpty -or $r.Width -lt 2 -or $r.Height -lt 2) { continue }
      $name = "$($c.Name)".Trim()
      if ($c.IsPassword) { $role = 'password' }
      if (-not $name -and ($role -eq 'label' -or $role -eq 'heading' -or $role -eq 'status')) { continue }
      if ($name.Length -gt 80) { $name = $name.Substring(0, 80) }
      $key = 'w' + $items.Count
      $item = [ordered]@{ id = $key; role = $role; name = $name; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height }
      if (-not $c.IsEnabled) { $item.enabled = $false }
      if ($c.HasKeyboardFocus) { $item.focused = $true }
      if ($role -eq 'password') {
        # only whether it is filled, never what is in it
        try { $vp = $el.GetCachedPattern([System.Windows.Automation.ValuePattern]::Pattern); if ("$($vp.Cached.Value)".Length -gt 0) { $item.value = 'filled' } else { $item.value = 'empty' } } catch { }
      } elseif ($c.IsValuePatternAvailable) {
        try { $vp = $el.GetCachedPattern([System.Windows.Automation.ValuePattern]::Pattern); $v = "$($vp.Cached.Value)"; if ($v) { if ($v.Length -gt 120) { $v = $v.Substring(0, 120) }; $item.value = $v } } catch { }
      }
      if ($c.IsTogglePatternAvailable) {
        try { $tp = $el.GetCachedPattern([System.Windows.Automation.TogglePattern]::Pattern); if ($tp.Cached.ToggleState -eq [System.Windows.Automation.ToggleState]::On) { $item.value = 'checked' } else { $item.value = 'not checked' } } catch { }
      }
      $script:last[$key] = $el
      [void]$items.Add($item)
    } catch { }
  }
  $procName = ''
  try { $procName = (Get-Process -Id $wc.ProcessId -ErrorAction Stop).ProcessName } catch { }
  return [ordered]@{ ok = $true; window = ('{0}:{1}' -f $wc.ProcessId, $wc.NativeWindowHandle); app = $procName; pid = $wc.ProcessId; title = $wc.Name; coords = 'screen';
    frame = @([int]$frame.X, [int]$frame.Y, [int]$frame.Width, [int]$frame.Height); elements = $items; visited = $visited; ms = [int]$sw.ElapsedMilliseconds }
}

function Invoke-Act($target, $action, $text) {
  if (-not $script:last.ContainsKey("$target")) { return [ordered]@{ ok = $false; error = 'stale' } }
  $el = $script:last["$target"]
  try { $cur = $el.Current } catch { return [ordered]@{ ok = $false; error = 'stale' } }
  if ($action -eq 'set_text') {
    if ($cur.IsPassword) { return [ordered]@{ ok = $false; error = 'password' } }
    $p = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
      if ($p.Current.IsReadOnly) { return [ordered]@{ ok = $false; error = 'read only' } }
      $t = "$text"; if ($t.Length -gt 500) { $t = $t.Substring(0, 500) }
      $p.SetValue($t); return [ordered]@{ ok = $true }
    }
    return [ordered]@{ ok = $false; error = 'not a text box' }
  }
  if ($action -eq 'focus') { $el.SetFocus(); return [ordered]@{ ok = $true } }
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return [ordered]@{ ok = $true; did = 'invoke' } }
  if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { $p.Toggle(); return [ordered]@{ ok = $true; did = 'toggle' } }
  if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select(); return [ordered]@{ ok = $true; did = 'select' } }
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) { $p.Expand(); return [ordered]@{ ok = $true; did = 'expand' } }
  return [ordered]@{ ok = $false; error = 'no action' }
}

Send-Json ([ordered]@{ ready = $true; platform = 'windows' })
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $req = $line | ConvertFrom-Json
    $id = $req.id
    switch ("$($req.cmd)") {
      'ping' { $res = [ordered]@{ ok = $true; platform = 'windows'; pid = $PID; ps = "$($PSVersionTable.PSVersion)" } }
      'list' { $sw = [System.Diagnostics.Stopwatch]::StartNew(); $ws = Get-Windows; $res = [ordered]@{ ok = $true; windows = $ws; ms = [int]$sw.ElapsedMilliseconds } }
      'snapshot' { $res = Get-Snapshot $req.window }
      'act' { $a = 'press'; if ($req.action) { $a = "$($req.action)" }; $res = Invoke-Act $req.target $a $req.text }
      default { $res = [ordered]@{ ok = $false; error = 'unknown command' } }
    }
  } catch {
    $msg = "$($_.Exception.Message)"; if ($msg.Length -gt 200) { $msg = $msg.Substring(0, 200) }
    $res = [ordered]@{ ok = $false; error = $msg }
  }
  $res.id = $id
  Send-Json $res
}
