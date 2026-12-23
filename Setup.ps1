param(
  [switch]$Quiet,
  [string]$Destination = "",
  [ValidateSet("brave", "chrome")]
  [string]$Browser = "",
  [ValidateSet("ollama", "openai")]
  [string]$AiKind = "ollama",
  [string]$AiUrl = "http://127.0.0.1:11434",
  [string]$AiModel = "",
  [string]$AiKey = "",
  [string]$Search = "",
  [string]$HomePage = "",
  [switch]$Shortcut
)

$ErrorActionPreference = "Stop"
$Source = Join-Path $PSScriptRoot "app"

function Find-BrowserExe([string]$Name) {
  $local = $env:LOCALAPPDATA
  $candidates = @()
  if ($Name -eq "chrome") {
    $candidates = @(
      "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
      "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
      "$local\Google\Chrome\Application\chrome.exe"
    )
  } else {
    $candidates = @(
      "$local\BraveSoftware\Brave-Browser\Application\brave.exe",
      "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe"
    )
  }
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) { return $candidate }
  }
  return ""
}

function Copy-App([string]$Dest) {
  if (-not (Test-Path -LiteralPath $Source) -or -not (Test-Path -LiteralPath (Join-Path $Source "runtime\electron.exe"))) {
    throw "Setup is missing the program files. Unzip the whole folder so Setup.bat stays next to the app folder."
  }
  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  & robocopy $Source $Dest /E /NFL /NDL /NJH /NJS /nc /ns /np | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "The program files could not be copied." }
  $global:LASTEXITCODE = 0
}

function Write-CowConfig([string]$Dest, [string]$ChosenBrowser, [string]$Kind, [string]$Url, [string]$Model, [string]$Key, [string]$SearchUrl, [string]$HomeUrl) {
  $start = $HomeUrl.Trim()
  if (-not $start) { $start = "" }
  $config = [ordered]@{
    browser = $ChosenBrowser
    home = $start
    search = $SearchUrl.Trim()
    ai = [ordered]@{
      kind = $Kind
      url = $Url.Trim().TrimEnd("/")
      model = $Model.Trim()
      key = $Key
    }
  }
  $json = $config | ConvertTo-Json -Depth 5
  $path = Join-Path $Dest "config.json"
  [System.IO.File]::WriteAllText($path, $json, [System.Text.UTF8Encoding]::new($false))
}

function Add-Shortcut([string]$Dest) {
  $desktop = [Environment]::GetFolderPath("Desktop")
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut((Join-Path $desktop "Private Frame.lnk"))
  $link.TargetPath = Join-Path $Dest "runtime\electron.exe"
  $link.Arguments = "."
  $link.WorkingDirectory = $Dest
  $icon = Join-Path $Dest "cowabunga.ico"
  if (Test-Path -LiteralPath $icon) { $link.IconLocation = $icon }
  $link.Description = "Private Frame"
  $link.Save()
}

function Install-Cow([string]$Dest, [string]$ChosenBrowser, [string]$Kind, [string]$Url, [string]$Model, [string]$Key, [string]$SearchUrl, [string]$HomeUrl, [bool]$MakeShortcut) {
  if (-not $Model.Trim()) { throw "Name the model." }
  if (-not $Url.Trim()) { throw "Give the model address." }
  Copy-App $Dest
  Write-CowConfig $Dest $ChosenBrowser $Kind $Url $Model $Key $SearchUrl $HomeUrl
  if ($MakeShortcut) { Add-Shortcut $Dest }
}

if ($Quiet) {
  if (-not $Destination) { throw "Destination is required." }
  $chosen = if ($Browser) { $Browser } else { "brave" }
  Install-Cow $Destination $chosen $AiKind $AiUrl $AiModel $AiKey $Search $HomePage $Shortcut.IsPresent
  Write-Output "installed $Destination"
  exit 0
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$haveBrave = [bool](Find-BrowserExe "brave")
$haveChrome = [bool](Find-BrowserExe "chrome")
$defaultBrowser = if ($haveChrome -and -not $haveBrave) { "chrome" } else { "brave" }

$form = New-Object System.Windows.Forms.Form
$form.Text = "Private Frame setup"
$form.FormBorderStyle = "FixedDialog"
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.StartPosition = "CenterScreen"
$form.ClientSize = New-Object System.Drawing.Size(460, 460)
$form.Font = New-Object System.Drawing.Font("Segoe UI", 9)

function Add-Label([string]$Text, [int]$X, [int]$Y, [int]$W) {
  $label = New-Object System.Windows.Forms.Label
  $label.Text = $Text
  $label.Location = New-Object System.Drawing.Point($X, $Y)
  $label.Size = New-Object System.Drawing.Size($W, 18)
  $form.Controls.Add($label)
  return $label
}

Add-Label "Install folder" 16 16 200 | Out-Null
$folder = New-Object System.Windows.Forms.TextBox
$folder.Text = Join-Path $env:LOCALAPPDATA "Private Frame"
$folder.Location = New-Object System.Drawing.Point(16, 36)
$folder.Size = New-Object System.Drawing.Size(340, 24)
$form.Controls.Add($folder)
$browse = New-Object System.Windows.Forms.Button
$browse.Text = "Browse"
$browse.Location = New-Object System.Drawing.Point(364, 34)
$browse.Size = New-Object System.Drawing.Size(80, 26)
$form.Controls.Add($browse)

Add-Label "Open links in" 16 74 200 | Out-Null
$braveRadio = New-Object System.Windows.Forms.RadioButton
$braveRadio.Text = "Brave"
$braveRadio.Location = New-Object System.Drawing.Point(16, 96)
$braveRadio.Size = New-Object System.Drawing.Size(120, 22)
$braveRadio.Checked = $defaultBrowser -eq "brave"
$chromeRadio = New-Object System.Windows.Forms.RadioButton
$chromeRadio.Text = "Chrome"
$chromeRadio.Location = New-Object System.Drawing.Point(140, 96)
$chromeRadio.Size = New-Object System.Drawing.Size(120, 22)
$chromeRadio.Checked = $defaultBrowser -eq "chrome"
$form.Controls.Add($braveRadio)
$form.Controls.Add($chromeRadio)
$found = New-Object System.Windows.Forms.Label
$found.ForeColor = [System.Drawing.Color]::FromArgb(80, 70, 60)
$bits = @()
if ($haveBrave) { $bits += "Brave is installed" }
if ($haveChrome) { $bits += "Chrome is installed" }
if (-not $bits.Count) { $bits += "Neither browser was found. You can still install, then add one later." }
$found.Text = $bits -join ". "
$found.Location = New-Object System.Drawing.Point(16, 120)
$found.Size = New-Object System.Drawing.Size(428, 32)
$form.Controls.Add($found)

Add-Label "Model" 16 156 420 | Out-Null
$localRadio = New-Object System.Windows.Forms.RadioButton
$localRadio.Text = "Local (Ollama)"
$localRadio.Location = New-Object System.Drawing.Point(16, 178)
$localRadio.Size = New-Object System.Drawing.Size(160, 22)
$localRadio.Checked = $true
$cloudRadio = New-Object System.Windows.Forms.RadioButton
$cloudRadio.Text = "Cloud (OpenAI-compatible)"
$cloudRadio.Location = New-Object System.Drawing.Point(180, 178)
$cloudRadio.Size = New-Object System.Drawing.Size(220, 22)
$form.Controls.Add($localRadio)
$form.Controls.Add($cloudRadio)

Add-Label "Address" 16 210 80 | Out-Null
$address = New-Object System.Windows.Forms.TextBox
$address.Text = "http://127.0.0.1:11434"
$address.Location = New-Object System.Drawing.Point(100, 206)
$address.Size = New-Object System.Drawing.Size(344, 24)
$form.Controls.Add($address)

Add-Label "Model name" 16 240 80 | Out-Null
$modelBox = New-Object System.Windows.Forms.TextBox
$modelBox.Location = New-Object System.Drawing.Point(100, 236)
$modelBox.Size = New-Object System.Drawing.Size(344, 24)
$form.Controls.Add($modelBox)

Add-Label "API key" 16 270 80 | Out-Null
$keyBox = New-Object System.Windows.Forms.TextBox
$keyBox.Location = New-Object System.Drawing.Point(100, 266)
$keyBox.Size = New-Object System.Drawing.Size(344, 24)
$keyBox.UseSystemPasswordChar = $true
$keyBox.Enabled = $false
$form.Controls.Add($keyBox)

Add-Label "SearxNG" 16 300 80 | Out-Null
$searchBox = New-Object System.Windows.Forms.TextBox
$searchBox.Location = New-Object System.Drawing.Point(100, 296)
$searchBox.Size = New-Object System.Drawing.Size(344, 24)
$form.Controls.Add($searchBox)

Add-Label "Start page" 16 330 80 | Out-Null
$homeBox = New-Object System.Windows.Forms.TextBox
$homeBox.Text = ""
$homeBox.Location = New-Object System.Drawing.Point(100, 326)
$homeBox.Size = New-Object System.Drawing.Size(344, 24)
$form.Controls.Add($homeBox)

$hint = New-Object System.Windows.Forms.Label
$hint.ForeColor = [System.Drawing.Color]::FromArgb(80, 70, 60)
$hint.Text = "Cow opens the start page. Cloud covers OpenAI, Open WebUI, and other OpenAI-compatible services. The key is saved in config.json. Leave SearxNG blank to hide that menu."
$hint.Location = New-Object System.Drawing.Point(16, 356)
$hint.Size = New-Object System.Drawing.Size(428, 48)
$form.Controls.Add($hint)

$shortcutBox = New-Object System.Windows.Forms.CheckBox
$shortcutBox.Text = "Desktop shortcut"
$shortcutBox.Checked = $true
$shortcutBox.Location = New-Object System.Drawing.Point(16, 414)
$shortcutBox.Size = New-Object System.Drawing.Size(160, 22)
$form.Controls.Add($shortcutBox)

$install = New-Object System.Windows.Forms.Button
$install.Text = "Install"
$install.Location = New-Object System.Drawing.Point(364, 410)
$install.Size = New-Object System.Drawing.Size(80, 28)
$form.Controls.Add($install)
$form.AcceptButton = $install

$localRadio.Add_CheckedChanged({
  if ($localRadio.Checked) {
    $address.Text = "http://127.0.0.1:11434"
    $keyBox.Text = ""
    $keyBox.Enabled = $false
  }
})
$cloudRadio.Add_CheckedChanged({
  if ($cloudRadio.Checked) {
    if ($address.Text -eq "http://127.0.0.1:11434") { $address.Text = "https://api.openai.com/v1" }
    $keyBox.Enabled = $true
  }
})
$browse.Add_Click({
  $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
  $dialog.Description = "Install Private Frame"
  if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $folder.Text = $dialog.SelectedPath }
})
$install.Add_Click({
  try {
    $chosen = if ($chromeRadio.Checked) { "chrome" } else { "brave" }
    $kind = if ($cloudRadio.Checked) { "openai" } else { "ollama" }
    Install-Cow $folder.Text.Trim() $chosen $kind $address.Text $modelBox.Text $keyBox.Text $searchBox.Text $homeBox.Text $shortcutBox.Checked
    [System.Windows.Forms.MessageBox]::Show("Private Frame is installed.", "Private Frame") | Out-Null
    $form.Close()
  } catch {
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, "Private Frame") | Out-Null
  }
})

[void]$form.ShowDialog()
