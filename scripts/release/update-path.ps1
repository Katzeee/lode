# Purpose: Adds or removes a directory from the current user's Windows PATH while preserving REG_EXPAND_SZ entries.

param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("add", "remove")]
  [string]$Action,

  [Parameter(Mandatory = $true)]
  [string]$Directory
)

$ErrorActionPreference = "Stop"

function Normalize-PathEntry([string]$Value) {
  $trimmed = $Value.Trim()
  if ($trimmed.Length -gt 3) {
    $trimmed = $trimmed.TrimEnd("\")
  }
  return $trimmed
}

$target = Normalize-PathEntry $Directory
if ([string]::IsNullOrWhiteSpace($target)) {
  exit 0
}

$envKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment", $true)
if ($null -eq $envKey) {
  throw "Unable to open HKCU:\Environment registry key."
}

try {
  $raw = [string]$envKey.GetValue(
    "Path",
    "",
    [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames
  )
  $entries = @()
  if (-not [string]::IsNullOrWhiteSpace($raw)) {
    $entries = @(
      $raw.Split(";") |
        ForEach-Object { $_.Trim() } |
        Where-Object { $_ -ne "" }
    )
  }

  $changed = $false
  if ($Action -eq "add") {
    $exists = $false
    foreach ($entry in $entries) {
      if ((Normalize-PathEntry $entry).Equals($target, [System.StringComparison]::OrdinalIgnoreCase)) {
        $exists = $true
        break
      }
    }
    if (-not $exists) {
      $entries += $target
      $changed = $true
    }
  } else {
    $filtered = @(
      $entries | Where-Object {
        -not (Normalize-PathEntry $_).Equals($target, [System.StringComparison]::OrdinalIgnoreCase)
      }
    )
    if ($filtered.Count -ne $entries.Count) {
      $entries = $filtered
      $changed = $true
    }
  }

  if (-not $changed) {
    exit 0
  }

  $newValue = $entries -join ";"
  $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
  try {
    $existingKind = $envKey.GetValueKind("Path")
    if ($existingKind -eq [Microsoft.Win32.RegistryValueKind]::String -and $newValue -notmatch "%[^%]+%") {
      $kind = [Microsoft.Win32.RegistryValueKind]::String
    }
  } catch {
    # Value did not exist yet; ExpandString is the safe default.
  }

  $envKey.SetValue("Path", $newValue, $kind)
} finally {
  $envKey.Dispose()
}

Add-Type -Namespace LodeInstaller -Name NativeMethods -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("user32.dll", SetLastError = true, CharSet = System.Runtime.InteropServices.CharSet.Auto)]
public static extern System.IntPtr SendMessageTimeout(
  System.IntPtr hWnd,
  uint Msg,
  System.UIntPtr wParam,
  string lParam,
  uint fuFlags,
  uint uTimeout,
  out System.UIntPtr lpdwResult
);
"@

$result = [System.UIntPtr]::Zero
[void][LodeInstaller.NativeMethods]::SendMessageTimeout(
  [System.IntPtr]0xffff,
  0x001A,
  [System.UIntPtr]::Zero,
  "Environment",
  0x0002,
  5000,
  [ref]$result
)
