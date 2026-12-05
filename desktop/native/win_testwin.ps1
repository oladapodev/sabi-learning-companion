# A tiny Windows test window for the helper self-test (NOT TESTED: written on Linux). Windows PowerShell 5.1.
# Prints JSON lines on stdout: ready (with the mouse position), clicked (with the mouse position, the mouse
# buttons held at that moment, and the text in the box). The self-test presses its buttons through UI Automation.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Out-Event($obj) { [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
function Get-Pointer { $p = [System.Windows.Forms.Cursor]::Position; return @($p.X, $p.Y) }

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Sabi test app'
$form.Width = 440; $form.Height = 260
$form.StartPosition = 'Manual'; $form.Left = 200; $form.Top = 150

$box = New-Object System.Windows.Forms.TextBox
$box.Left = 16; $box.Top = 16; $box.Width = 380
$box.AccessibleName = 'Your name'
$form.Controls.Add($box)

$status = New-Object System.Windows.Forms.Label
$status.Left = 16; $status.Top = 100; $status.Width = 380
$status.Text = 'Nothing pressed yet'
$form.Controls.Add($status)

$script:count = 0
$x = 16
foreach ($label in @('Say hello', 'Count', 'Save')) {
  $b = New-Object System.Windows.Forms.Button
  $b.Text = $label; $b.Left = $x; $b.Top = 52; $b.Width = 100
  $b.Add_Click({
    param($sender, $e)
    $script:count++
    $status.Text = "$($sender.Text) pressed $($script:count) times"
    $buttons = "$([System.Windows.Forms.Control]::MouseButtons)"
    Out-Event ([ordered]@{ event = 'clicked'; name = $sender.Text; real_input_event = ($buttons -ne 'None'); mouse_buttons = $buttons; pointer = (Get-Pointer); entry = $box.Text; t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() / 1000.0 })
  })
  $form.Controls.Add($b)
  $x += 110
}
$form.Add_Shown({ Out-Event ([ordered]@{ event = 'ready'; backend = 'winforms'; pointer = (Get-Pointer); t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() / 1000.0 }) })
[System.Windows.Forms.Application]::Run($form)
