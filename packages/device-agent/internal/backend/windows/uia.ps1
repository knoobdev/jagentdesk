# Walks the UI Automation control view and prints JSON for the device agent.
# Coordinates are physical screen pixels (UIA reports physical coordinates).
param([int]$MaxNodes = 2000, [int]$FocusedOnly = 0)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$script:budget = $MaxNodes
function Node($el, $depth, $app) {
  if ($script:budget -le 0 -or $depth -gt 40) { return $null }
  $script:budget--
  $c = $el.Current
  $n = [ordered]@{ role = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''; name = $c.Name; app = $app }
  $r = $c.BoundingRectangle
  if (-not $r.IsEmpty -and -not [double]::IsInfinity($r.X)) { $n.x = $r.X; $n.y = $r.Y; $n.w = $r.Width; $n.h = $r.Height }
  if ($c.HasKeyboardFocus) { $n.focused = $true }
  $n.enabled = $c.IsEnabled
  if (-not $c.IsPassword) {
    try { $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $v = $vp.Current.Value; if ($v) { $n.value = $v.Substring(0, [Math]::Min(2000, $v.Length)) } } catch {}
  } else { $n.value = '****' }
  $kids = @()
  $child = $walker.GetFirstChild($el)
  while ($child -ne $null -and $script:budget -gt 0) {
    $k = Node $child ($depth + 1) $app
    if ($k) { $kids += $k }
    $child = $walker.GetNextSibling($child)
  }
  if ($kids.Count) { $n.children = $kids }
  return $n
}
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = @()
if ($FocusedOnly) {
  $f = [System.Windows.Automation.AutomationElement]::FocusedElement
  while ($f -ne $null -and $walker.GetParent($f) -ne $null -and -not $walker.GetParent($f).Equals($root)) { $f = $walker.GetParent($f) }
  if ($f) { $wins = @($f) }
} else {
  $w = $walker.GetFirstChild($root)
  while ($w -ne $null) { $wins += $w; $w = $walker.GetNextSibling($w) }
}
$apps = @()
foreach ($w in $wins) {
  if ($script:budget -le 0) { break }
  $app = ''
  try { $app = (Get-Process -Id $w.Current.ProcessId).ProcessName } catch {}
  $n = Node $w 1 $app
  if ($n) { $apps += $n }
}
ConvertTo-Json -InputObject @($apps) -Depth 64 -Compress
