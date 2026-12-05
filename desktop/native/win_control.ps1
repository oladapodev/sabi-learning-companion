# NOT TESTED: written on Linux, never run (no Windows or PowerShell on the build machine). See linux_control.py
# for the protocol; this is its Windows twin. Windows PowerShell 5.1 compatible (no ?:, ??, -AsHashtable).
# Sabi's hands and eyes on Windows: one long-running helper, JSON lines on stdin and stdout.
#   ping | apps | launch {app} | open_uri {uri} | session.start | session.stop | shot {maxWidth, quality, crop?, reuse?, mask?, upscale?}
#   move {x,y} | click {x,y,button?} | double {x,y} | drag {x1,y1,x2,y2} | scroll {x?,y?,dy} | key {key} | type {text} | release_all
# Coordinates are pixels of the primary monitor picture (the process is DPI aware, so they are real pixels).
# Input goes through SendInput; pictures through a screen copy (System.Drawing). Windows needs no permission
# window for either, so session.start answers ok at once. SABI_DRY=1 logs input instead of sending it.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Web.Extensions
$json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$json.MaxJsonLength = 67108864
$Dry = ($env:SABI_DRY -eq '1')

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SabiInput {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public int mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  const uint MOVE = 0x0001, ABS = 0x8000, VIRTUALDESK = 0x4000, LDOWN = 0x0002, LUP = 0x0004, RDOWN = 0x0008, RUP = 0x0010, WHEEL = 0x0800;
  const uint KEYUP = 0x0002, UNICODE = 0x0004;
  static void Send(INPUT i) { SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT))); }
  static INPUT Mouse(int dx, int dy, int data, uint flags) { var i = new INPUT(); i.type = 0; i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.mouseData = data; i.u.mi.dwFlags = flags; return i; }
  public static void Move(double x, double y) {
    int w = GetSystemMetrics(0), h = GetSystemMetrics(1);
    Send(Mouse((int)Math.Round(x * 65535.0 / (w - 1)), (int)Math.Round(y * 65535.0 / (h - 1)), 0, MOVE | ABS));
  }
  public static void Button(string which, bool down) {
    uint f = which == "right" ? (down ? RDOWN : RUP) : (down ? LDOWN : LUP);
    Send(Mouse(0, 0, 0, f));
  }
  public static void Wheel(int steps) { Send(Mouse(0, 0, -120 * steps, WHEEL)); }
  public static void Vk(ushort vk, bool down) { var i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.dwFlags = down ? 0 : KEYUP; Send(i); }
  public static void Char(char c) {
    var d = new INPUT(); d.type = 1; d.u.ki.wScan = c; d.u.ki.dwFlags = UNICODE; Send(d);
    var u = new INPUT(); u.type = 1; u.u.ki.wScan = c; u.u.ki.dwFlags = UNICODE | KEYUP; Send(u);
  }
}
'@
[void][SabiInput]::SetProcessDPIAware()

$VK = @{ 'enter'=0x0D; 'return'=0x0D; 'tab'=0x09; 'escape'=0x1B; 'esc'=0x1B; 'backspace'=0x08; 'delete'=0x2E; 'del'=0x2E; 'home'=0x24; 'end'=0x23;
  'pageup'=0x21; 'pagedown'=0x22; 'arrowleft'=0x25; 'left'=0x25; 'arrowup'=0x26; 'up'=0x26; 'arrowright'=0x27; 'right'=0x27; 'arrowdown'=0x28; 'down'=0x28;
  'space'=0x20; 'ctrl'=0x11; 'control'=0x11; 'shift'=0x10; 'alt'=0x12; 'super'=0x5B; 'meta'=0x5B; 'insert'=0x2D }
for ($i = 1; $i -le 12; $i++) { $VK["f$i"] = 0x6F + $i }
$script:held = New-Object System.Collections.ArrayList
$script:last = $null

function Send-Line($obj) { [Console]::Out.WriteLine($json.Serialize($obj)); [Console]::Out.Flush() }
function Dry-Log($action) {
  if ($env:SABI_DRY_LOG) { $copy = @{}; foreach ($k in $action.Keys) { $copy[$k] = $action[$k] }; if ($copy.ContainsKey('text')) { $copy['chars'] = ([string]$copy['text']).Length; $copy['text'] = $null }; Add-Content -Path $env:SABI_DRY_LOG -Value ($json.Serialize($copy)) }
  Send-Line @{ event = 'dry'; action = $action }
}
function Key-Code($name) {
  $n = ([string]$name).ToLower()
  if ($VK.ContainsKey($n)) { return [uint16]$VK[$n] }
  if ($n.Length -eq 1) { $c = [char]$n.ToUpper(); if (($c -ge 'A' -and $c -le 'Z') -or ($c -ge '0' -and $c -le '9')) { return [uint16][int]$c } }
  throw "unknown key $name"
}

function Get-Apps {
  $rows = New-Object System.Collections.ArrayList
  $dirs = @("$env:ProgramData\Microsoft\Windows\Start Menu\Programs", "$env:APPDATA\Microsoft\Windows\Start Menu\Programs")
  foreach ($d in $dirs) {
    if (-not (Test-Path $d)) { continue }
    foreach ($f in Get-ChildItem -Path $d -Recurse -Filter *.lnk -ErrorAction SilentlyContinue) {
      $name = [IO.Path]::GetFileNameWithoutExtension($f.Name)
      if ($name -match 'uninstall|readme|help|website') { continue }
      [void]$rows.Add(@{ id = $f.FullName; name = $name; exec = $name; keywords = @() })
    }
  }
  # Store apps (Calculator, Notepad on Windows 11) are only in the Apps folder
  try { foreach ($a in Get-StartApps) { if (-not ($rows | Where-Object { $_.name -eq $a.Name })) { [void]$rows.Add(@{ id = "shell:AppsFolder\$($a.AppID)"; name = $a.Name; exec = $a.Name; keywords = @() }) } } } catch { }
  return ,($rows | Sort-Object { $_.name })
}

function Get-Frame($reuse) {
  if ($reuse -and $script:last) { return $script:last }
  $w = [SabiInput]::GetSystemMetrics(0); $h = [SabiInput]::GetSystemMetrics(1)
  if ($Dry -and $env:SABI_DRY_SHOT) { $bmp = New-Object System.Drawing.Bitmap $env:SABI_DRY_SHOT; return $bmp }
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen(0, 0, 0, 0, $bmp.Size)
  $g.Dispose()
  return $bmp
}
function Shot($req) {
  $t0 = [Diagnostics.Stopwatch]::StartNew()
  $img = Get-Frame $req.reuse
  $mw = $img.Width; $mh = $img.Height
  if ($req.mask) {
    $g = [System.Drawing.Graphics]::FromImage($img)
    foreach ($m in $req.mask) { $g.FillRectangle([System.Drawing.Brushes]::Black, [int]$m.x, [int]$m.y, [int]$m.w, [int]$m.h) }
    $g.Dispose()
  }
  $script:last = $img
  $rx = 0; $ry = 0; $rw = $mw; $rh = $mh
  if ($req.crop) { $rx = [Math]::Max(0, [int]$req.crop.x); $ry = [Math]::Max(0, [int]$req.crop.y); $rw = [Math]::Min($mw - $rx, [int]$req.crop.w); $rh = [Math]::Min($mh - $ry, [int]$req.crop.h) }
  $maxW = 1280; if ($req.maxWidth) { $maxW = [int]$req.maxWidth }
  $ow = $rw; $oh = $rh
  if ($rw -gt $maxW -or ($req.upscale -and $rw -lt $maxW)) { $ow = $maxW; $oh = [int][Math]::Round($rh * $maxW / $rw) }
  $out = New-Object System.Drawing.Bitmap $ow, $oh
  $g = [System.Drawing.Graphics]::FromImage($out)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
  $g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, $ow, $oh), (New-Object System.Drawing.Rectangle $rx, $ry, $rw, $rh), [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $q = 70; if ($req.quality) { $q = [int]$req.quality }
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $ep = New-Object System.Drawing.Imaging.EncoderParameters 1
  $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$q)
  $ms = New-Object System.IO.MemoryStream
  $out.Save($ms, $codec, $ep)
  # a 16 x 16 grey thumbnail, to tell whether the screen changed
  $thumb = New-Object System.Drawing.Bitmap $out, 16, 16
  $sig = New-Object System.Collections.ArrayList
  for ($y = 0; $y -lt 16; $y++) { for ($x = 0; $x -lt 16; $x++) { $p = $thumb.GetPixel($x, $y); [void]$sig.Add([int](0.299 * $p.R + 0.587 * $p.G + 0.114 * $p.B)) } }
  $thumb.Dispose(); $out.Dispose()
  return @{ ok = $true; jpeg = [Convert]::ToBase64String($ms.ToArray()); w = $ow; h = $oh; monitor = @{ w = $mw; h = $mh }; region = @{ x = $rx; y = $ry; w = $rw; h = $rh }; sig = $sig; ms = $t0.ElapsedMilliseconds }
}

function Do-Input($cmd, $req) {
  if ($Dry) { $a = @{ type = $cmd }; foreach ($k in $req.Keys) { if ($k -ne 'id' -and $k -ne 'cmd') { $a[$k] = $req[$k] } }; Dry-Log $a; return @{ ok = $true; dry = $true } }
  switch ($cmd) {
    'move' { [SabiInput]::Move($req.x, $req.y) }
    'click' { [SabiInput]::Move($req.x, $req.y); $b = 'left'; if ($req.button) { $b = $req.button }; [SabiInput]::Button($b, $true); [SabiInput]::Button($b, $false) }
    'double' { [SabiInput]::Move($req.x, $req.y); for ($i = 0; $i -lt 2; $i++) { [SabiInput]::Button('left', $true); [SabiInput]::Button('left', $false) } }
    'drag' { [SabiInput]::Move($req.x1, $req.y1); [SabiInput]::Button('left', $true); [void]$script:held.Add('mouse')
      for ($i = 1; $i -le 8; $i++) { $t = $i / 8; [SabiInput]::Move($req.x1 + ($req.x2 - $req.x1) * $t, $req.y1 + ($req.y2 - $req.y1) * $t); Start-Sleep -Milliseconds 12 }
      [SabiInput]::Button('left', $false); $script:held.Remove('mouse') }
    'scroll' { if ($req.x -ne $null) { [SabiInput]::Move($req.x, $req.y) }; $dy = 3; if ($req.dy) { $dy = [int]$req.dy }; [SabiInput]::Wheel($dy) }
    'key' { $parts = ([string]$req.key).Replace(' ', '').Split('+'); $codes = @(); foreach ($p in $parts) { $codes += Key-Code $p }
      foreach ($c in $codes) { [SabiInput]::Vk($c, $true); [void]$script:held.Add($c) }
      [array]::Reverse($codes); foreach ($c in $codes) { [SabiInput]::Vk($c, $false); $script:held.Remove($c) } }
    'type' { foreach ($ch in ([string]$req.text).ToCharArray()) { if ($ch -eq "`n") { [SabiInput]::Vk(0x0D, $true); [SabiInput]::Vk(0x0D, $false) } else { [SabiInput]::Char($ch) } } }
    'release_all' { foreach ($h in @($script:held)) { if ($h -eq 'mouse') { [SabiInput]::Button('left', $false) } else { [SabiInput]::Vk([uint16]$h, $false) } }; $script:held.Clear() }
  }
  return @{ ok = $true }
}

function Handle($req) {
  switch ($req.cmd) {
    'ping' { return @{ ok = $true; platform = 'win32'; dry = $Dry; path = $(if ($Dry) { 'dry' } else { 'sendinput' }); portal = $true; ydotool = $false } }
    'apps' { return @{ ok = $true; apps = (Get-Apps) } }
    'launch' {
      if ($Dry) { Dry-Log @{ type = 'launch'; id = $req.app }; return @{ ok = $true; dry = $true } }
      $id = [string]$req.app
      if ($id.StartsWith('shell:AppsFolder\')) { Start-Process -FilePath 'explorer.exe' -ArgumentList $id } elseif (Test-Path -LiteralPath $id) { Start-Process -FilePath $id } else { return @{ ok = $false; error = 'no such app' } }
      return @{ ok = $true }
    }
    'open_uri' { $u = [string]$req.uri; if (-not ($u.StartsWith('http://') -or $u.StartsWith('https://'))) { return @{ ok = $false; error = 'only web addresses' } }; if ($Dry) { Dry-Log @{ type = 'open_uri'; uri = $u }; return @{ ok = $true } }; Start-Process $u; return @{ ok = $true } }
    'session.start' { return @{ ok = $true; status = 'ok'; path = $(if ($Dry) { 'dry' } else { 'sendinput' }) } }
    'session.stop' { return @{ ok = $true } }
    'shortcut.bind' { return @{ ok = $true; status = 'ok' } }
    'shot' { return (Shot $req) }
    default {
      if (@('move', 'click', 'double', 'drag', 'scroll', 'key', 'type', 'release_all') -contains $req.cmd) { return (Do-Input $req.cmd $req) }
      return @{ ok = $false; error = 'unknown command' }
    }
  }
}

Send-Line @{ ready = $true; platform = 'win32'; dry = $Dry }
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  if (-not $line.Trim()) { continue }
  $req = $null
  try { $req = $json.DeserializeObject($line) } catch { continue }
  try { $res = Handle $req } catch { $res = @{ ok = $false; error = ([string]$_.Exception.Message) } }
  $res['id'] = $req['id']
  Send-Line $res
}
