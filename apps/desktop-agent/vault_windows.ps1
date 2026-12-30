$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName System.Drawing
$writer = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), [Text.UTF8Encoding]::new($false))
$writer.AutoFlush = $true
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)

# Load static markup only. Vault data is assigned to control properties.
# WPF binds CLR properties directly, including when PowerShell wraps pipeline objects.
class VaultRow {
    [string]$Id
    [string]$Name
    [string]$Kind
    [string]$Label
    [string]$Glyph
}

# Match web-ui/src/styles.css and follow Windows app mode at launch.
$dark = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -Name AppsUseLightTheme -ErrorAction SilentlyContinue).AppsUseLightTheme -eq 0
$colors = @{
    Bg=@('#EEF2FB','#070D1C'); Panel=@('#FFFFFF','#101D3A'); Card=@('#F1F5FD','#1A2B52')
    Field=@('#FFFFFF','#0B152C'); Edge=@('#7483A8','#667AAB'); Line=@('#D3DCEF','#2B3D68')
    Ink=@('#101D3A','#FFFFFF'); Muted=@('#51607F','#A9B6D3'); Hover=@('#E4EBFA','#1E3160')
    Accent=@('#145CFF','#42C8FF'); Danger=@('#B42318','#FF9A91')
}
$template = $env:MONTARA_LAYOUT
Remove-Item Env:MONTARA_LAYOUT
foreach ($role in $colors.Keys) {
    $template = $template.Replace("@$role", $colors[$role][[int]$dark])
}
[xml]$markup = $template
$window = [Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($markup))
$ui = @{}
foreach ($node in $markup.SelectNodes('//*[@Name]')) {
    $key = $node.GetAttribute('Name')
    $ui[$key] = $window.FindName($key)
}
try {
    $icon = [Drawing.Icon]::ExtractAssociatedIcon($env:MONTARA_EXE)
    $window.Icon = [Windows.Interop.Imaging]::CreateBitmapSourceFromHIcon(
        $icon.Handle, [Windows.Int32Rect]::Empty, [Windows.Media.Imaging.BitmapSizeOptions]::FromEmptyOptions())
    $ui.Version.Text = "Montara Pass  ·  $env:MONTARA_VERSION"
    $ui.Brand.Source = $window.Icon
    $icon.Dispose()
} catch {}

function Show-Control($control, $visible) {
    $control.Visibility = if ($visible) { 'Visible' } else { 'Collapsed' }
}
function Set-Message($message, $failed = $false) {
    $ui.Message.Foreground = if ($failed) { $colors.Danger[[int]$dark] } else { $colors.Muted[[int]$dark] }
    $ui.Message.Text = $message
}
function Read-Secret($key) {
    if ($ui[$key].Visibility -eq 'Visible') { return $ui[$key].Password }
    return $ui["Plain$key"].Text
}
function Set-Secret($key, $value, $show = $false) {
    $masked = $ui[$key]
    $plain = $ui["Plain$key"]
    $masked.Clear()
    $plain.Clear()
    if ($show) { $plain.Text = $value } else { $masked.Password = [string]$value }
    Show-Control $masked (!$show)
    Show-Control $plain $show
    $ui["Toggle$key"].Content = if ($show) { 'Hide' } else { 'Show' }
}
foreach ($key in 'Account','Master','Secret','Seed') {
    $ui["Toggle$key"].Add_Click({
        $field = $this.Name.Substring(6)
        $wasDirty = $script:dirty
        Set-Secret $field (Read-Secret $field) ($ui[$field].Visibility -eq 'Visible')
        $script:dirty = $wasDirty
    })
}
function Clear-ClipboardCopy {
    if (!$script:copied) { return }
    try {
        if ([Windows.Clipboard]::GetText() -ceq $script:copied) { [Windows.Clipboard]::Clear() }
        $script:copied = $null
    } catch {}
}
function Clear-Editor {
    Show-Control $ui.Editor $false
    Show-Control $ui.Hint $true
    $script:current = $null
    $script:dirty = $false
    foreach ($key in 'ItemName','User','Url','Notes') { $ui[$key].Clear() }
    Set-Secret Secret ''
    Set-Secret Seed ''
    $ui.Digits.Text = ''
}
function Clear-Credentials {
    Set-Secret Account ''
    Set-Secret Master ''
    $ui.Code.Clear()
}
function Set-Locked {
    $script:open = $false
    Show-Control $ui.Vault $false
    Show-Control $ui.Actions $false
    Clear-Editor
    Clear-Credentials
    Clear-ClipboardCopy
    $script:rows = @()
    $ui.Items.ItemsSource = $null
    $ui.Filter.SelectedIndex = 0
    $ui.Search.Clear()
    $ui.CountLabel.Text = '0'
    Show-Control $ui.UnlockView $true
}
$itemIcons = @{login=0xE8D7; secure_note=0xE8A5; authenticator=0xE72E; card=0xE8C7; contact=0xE77B; passkey=0xE928}
function New-VaultRow($source) {
    $row = [VaultRow]::new()
    $row.Id = $source.id
    $row.Kind = $source.type
    $row.Name = if ([string]::IsNullOrWhiteSpace($source.name)) { 'Untitled' } else { $source.name }
    $row.Label = (Get-Culture).TextInfo.ToTitleCase(($row.Kind -replace '_',' '))
    $row.Glyph = if ($itemIcons.ContainsKey($row.Kind)) { [char]$itemIcons[$row.Kind] } else { [char]0xE8A5 }
    return $row
}
function Update-List {
    $query = $ui.Search.Text.Trim()
    $kind = $ui.Filter.SelectedItem.Tag
    $ui.Items.ItemsSource = [VaultRow[]]@($script:rows | Where-Object {
        (!$kind -or $_.Kind -eq $kind) -and $_.Name.IndexOf($query, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })
    $ui.Section.Text = $ui.Filter.SelectedItem.Content
    $ui.CountLabel.Text = [string]$ui.Items.Items.Count
    $ui.Empty.Text = if ($query -or $kind) { 'No matching items' } else { 'Your vault is empty' }
    Show-Control $ui.Empty ($ui.Items.Items.Count -eq 0)
}
function Show-Editor($item) {
    Clear-Editor
    $type = $item.type
    $login = $type -eq 'login'
    $auth = $type -eq 'authenticator'
    $editable = $item.editable -and ($login -or $auth -or $type -eq 'secure_note')
    $script:current = @{id=$item.id; type=$type; revision=$item.revision}
    $ui.Title.Text = $(if ($item.id) { '' } else { 'New ' }) + (Get-Culture).TextInfo.ToTitleCase(($type -replace '_',' '))
    if (!$editable) { $ui.Title.Text += ' (read only)' }
    $ui.ItemGlyph.Text = if ($itemIcons.ContainsKey($type)) { [char]$itemIcons[$type] } else { [char]0xE8A5 }
    $ui.ItemName.Text = $item.name
    $ui.User.Text = $item.username
    $ui.Url.Text = $item.url
    $ui.Notes.Text = $item.notes
    Set-Secret Secret $item.password
    Set-Secret Seed $item.totp
    foreach ($key in 'ItemName','User','Url','Notes','PlainSecret','PlainSeed') {
        $ui[$key].IsReadOnly = !$editable
    }
    $ui.Secret.IsEnabled = $editable
    $ui.Seed.IsEnabled = $editable
    Show-Control $ui.LoginFields $login
    Show-Control $ui.AuthFields $auth
    Show-Control $ui.Otp ($auth -and $item.id)
    Show-Control $ui.Generate $editable
    Show-Control $ui.Save $editable
    Show-Control $ui.Trash ($item.id -and $item.owner)
    Show-Control $ui.Hint $false
    Show-Control $ui.Editor $true
    $ui.Editor.ScrollToTop()
    $script:dirty = $false
    if (!$item.id) { [void]$ui.ItemName.Focus() }
}

# One outstanding request. Read off the UI thread so the window repaints
# during sync and the clipboard expiry timer can run during network calls.
function Send-Request($request) {
    if ($script:pending) {
        # A click may arrive while an automatic status check is in flight.
        if ($script:operation -eq 'status') {
            $script:queued = $request
            $window.IsEnabled = $false
        }
        return
    }
    $script:operation = $request.op
    if ($request.op -ne 'status') {
        $window.IsEnabled = $false
        Set-Message 'Working...'
    }
    try {
        $writer.WriteLine((ConvertTo-Json -InputObject $request -Compress))
        $script:pending = $reader.ReadLineAsync()
    } catch { $window.Close() }
}
# Never close over a pending action, unsaved edit or sign-in in progress.
function Can-Restart {
    if ($script:dirty -or $script:queued -or $script:pending) { return $false }
    if ($script:open) { return $true }
    return !($ui.Api.Text -or $ui.App.Text -or $ui.Email.Text -or
        $ui.Account.Password.Length -or $ui.Master.Password.Length -or
        $ui.PlainAccount.Text -or $ui.PlainMaster.Text -or $ui.Code.Password.Length)
}
function Receive-Response($reply) {
    $op = $script:operation
    if ($script:queued) {
        $next = $script:queued
        $script:queued = $null
        if ($script:open -eq $reply.unlocked) {
            Send-Request $next
            return
        }
    }
    $window.IsEnabled = $true
    if ($op -eq 'status' -and $reply.restart) {
        if (Can-Restart) {
            $script:reopen = $true
            $timer.Stop()
            $window.Close()
            return
        }
        Set-Message 'Update ready. Save your changes or close this window to restart.'
    }
    Show-Control $ui.Saved ([bool]$reply.device)
    $ui.Restore.Content = if ($reply.device -eq 'verify') { 'Use Windows Hello' } else { 'Unlock saved vault' }
    if (!$reply.unlocked) {
        if ($script:open -or $op -ne 'status') {
            Set-Locked
            Set-Message 'Vault locked'
        }
        if ($op -eq 'forget-device' -and $reply.ok) { Set-Message 'Saved sign-in removed' }
        if ($op -in 'logout','forget-device') {
            $ui.DeviceMode.SelectedIndex = 0
            $ui.Email.Clear()
            $ui.Api.Clear()
            $ui.App.Clear()
        }
        if (!$reply.ok) { Set-Message $reply.error $true }
        return
    }
    if (!$script:open) {
        $script:open = $true
        Clear-Credentials
        Show-Control $ui.UnlockView $false
        Show-Control $ui.Actions $true
        Show-Control $ui.Vault $true
        Send-Request @{op='list'}
        return
    }
    if (!$reply.ok) {
        if ($op -eq 'get') { $ui.Items.SelectedIndex = -1 }
        Set-Message $reply.error $true
        return
    }
    if ($op -eq 'status') { return }
    Set-Message ''
    switch ($op) {
        'list' {
            Clear-Editor
            $script:rows = @(foreach ($row in $reply.items) {
                New-VaultRow $row
            })
            Update-List
            Set-Message "$($script:rows.Count) items"
        }
        'get' { Show-Editor $reply.item }
        'generate' { Set-Secret Secret $reply.password }
        'otp' {
            $script:otpUntil = [DateTime]::UtcNow.AddSeconds($reply.seconds)
            $ui.Digits.Text = $reply.code
            Set-Message "Code valid for $($reply.seconds) seconds"
        }
        { $_ -in 'save','trash' } {
            Clear-Editor
            $ui.Filter.SelectedIndex = 0
            $ui.Search.Clear()
            Send-Request @{op='list'}
        }
    }
}
function Confirm-Discard {
    if (!$script:dirty) { return $true }
    $answer = [Windows.MessageBox]::Show($window, 'Discard unsaved changes?', 'Montara Pass', 'YesNo', 'Warning', 'No')
    return ($answer -eq 'Yes' -and $script:open)
}
$changed = { if ($script:current) { $script:dirty = $true } }
foreach ($key in 'ItemName','User','Url','Notes','PlainSecret','PlainSeed') {
    $ui[$key].Add_TextChanged($changed)
}
$ui.Secret.Add_PasswordChanged($changed)
$ui.Seed.Add_PasswordChanged($changed)
$ui.Restore.Add_Click({ Send-Request @{op='restore'} })
$ui.Forget.Add_Click({
    if ([Windows.MessageBox]::Show($window, 'Remove saved sign-in from this device?', 'Montara Pass', 'YesNo', 'Question', 'No') -eq 'Yes') {
        Send-Request @{op='forget-device'}
    }
})
$ui.Unlock.Add_Click({
    Send-Request @{op='unlock'; mode=[string]$ui.DeviceMode.SelectedItem.Tag; api=$ui.Api.Text.Trim(); app=$ui.App.Text.Trim()
        email=$ui.Email.Text.Trim(); password=(Read-Secret Account)
        master=(Read-Secret Master); code=$ui.Code.Password.Trim()}
})
$ui.Lock.Add_Click({ Send-Request @{op='lock'} })
$ui.Logout.Add_Click({ Send-Request @{op='logout'} })
$ui.Refresh.Add_Click({ if (Confirm-Discard) { Send-Request @{op='list'} } })
$window.Add_SizeChanged({
    $ui.Rail.Width = if ($window.ActualWidth -lt 1020) { 62 } else { 180 }
})
$ui.Filter.Add_SelectionChanged({ Update-List })
$ui.Search.Add_TextChanged({ Update-List })
$ui.Items.Add_SelectionChanged({
    if ($ui.Items.SelectedItem) {
        if (!(Confirm-Discard)) { $ui.Items.SelectedIndex = -1; return }
        Clear-Editor
        Send-Request @{op='get'; id=$ui.Items.SelectedItem.id}
    }
})
$ui.Add.Add_Click({
    if (!(Confirm-Discard)) { return }
    $ui.Items.SelectedIndex = -1
    Show-Editor @{id=''; revision=0; editable=$true; type=$ui.Kind.SelectedItem.Tag}
})
$ui.Copy.Add_Click({
    $value = Read-Secret Secret
    if (!$value) { return }
    try {
        [Windows.Clipboard]::SetText($value)
        $script:copied = $value
        $script:expiry = [DateTime]::UtcNow.AddSeconds(30)
        Set-Message 'Password copied. Clipboard clears in 30 seconds.'
    } catch { Set-Message 'Cannot access clipboard. Try again.' $true }
})
$ui.Generate.Add_Click({ Send-Request @{op='generate'} })
$ui.Otp.Add_Click({ Send-Request @{op='otp'; id=$script:current.id} })
$ui.Save.Add_Click({
    $data = $script:current.Clone()
    $data.op = 'save'
    $data.name = $ui.ItemName.Text
    $data.notes = $ui.Notes.Text
    if ($data.type -eq 'login') {
        $data.username = $ui.User.Text
        $data.password = Read-Secret Secret
        $data.url = $ui.Url.Text
    } elseif ($data.type -eq 'authenticator') {
        $data.totp = Read-Secret Seed
    }
    Send-Request $data
})
$ui.Trash.Add_Click({
    $target = $script:current
    $confirmed = [Windows.MessageBox]::Show($window, 'Move this item to trash?', 'Montara Pass', 'YesNo', 'Warning', 'No')
    if ($confirmed -eq 'Yes' -and $script:current -eq $target) {
        Send-Request @{op='trash'; id=$target.id; revision=$target.revision}
    }
})
$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromMilliseconds(100)
$timer.Add_Tick({
    try {
        $now = [DateTime]::UtcNow
        if ($script:copied -and $now -ge $script:expiry) { Clear-ClipboardCopy }
        if ($ui.Digits.Text -and $now -ge $script:otpUntil) {
            $ui.Digits.Text = ''
            Set-Message 'Code expired'
        }
        if ($script:pending -and $script:pending.IsCompleted) {
            $line = $script:pending.Result
            $script:pending = $null
            if ($null -eq $line) { $window.Close(); return }
            Receive-Response (ConvertFrom-Json -InputObject $line)
            if ($script:reopen) { return }
        }
        if (!$script:pending -and $now -ge $script:pollAt) {
            $script:pollAt = $now.AddSeconds(3)
            Send-Request @{op='status'}
        }
    } catch { $window.Close() }
})
try {
    $script:open = $false
    $script:pollAt = [DateTime]::UtcNow
    $timer.Start()
    [void]$window.ShowDialog()
    if ($script:reopen) { exit 42 }
} finally {
    $timer.Stop()
    Clear-ClipboardCopy
    $reader.Dispose()
    $writer.Dispose()
}
