$ErrorActionPreference = 'Stop'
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
    [object]$Icon
    [bool]$Favorite
    [string]$User
    [string]$CopyVisibility
    [string]$Glyph
}

[xml]$markup = Get-Layout $env:MONTARA_LAYOUT
Remove-Item Env:MONTARA_LAYOUT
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
    $ui.LoginBrand.Source = $window.Icon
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
function Set-Eye($button, [bool]$visible) {
    $path = 'M1,10 Q10,-3 19,10 Q10,23 1,10 Z M13,10 A3,3 0 1 1 7,10 A3,3 0 1 1 13,10'
    $action = 'Show '
    if ($visible) { $path += ' M2,2 L18,18'; $action = 'Hide ' }
    $eye = [Windows.Shapes.Path]::new()
    $eye.Width = $eye.Height = 20
    $eye.StrokeThickness = 1.6
    $eye.Stroke = $button.Foreground
    $eye.Data = [Windows.Media.Geometry]::Parse($path)
    $button.Content = $eye
    $button.ToolTip = $action + $button.Tag
    [Windows.Automation.AutomationProperties]::SetName($button, $button.ToolTip)
}
function Set-Secret($key, $value, $show = $false) {
    $masked = $ui[$key]
    $plain = $ui["Plain$key"]
    $masked.Clear()
    $plain.Clear()
    if ($show) { $plain.Text = $value } else { $masked.Password = [string]$value }
    Show-Control $masked (!$show)
    Show-Control $plain $show
    Set-Eye $ui["Toggle$key"] $show
}
foreach ($key in 'Account','Master','Secret','Seed') {
    Set-Eye $ui["Toggle$key"] $false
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
    Reset-Checks ([DateTime]::MaxValue)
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
    $script:editNext = $false
    $ui.Search.Clear()
    $ui.CountLabel.Text = '0'
    $ui.Advanced.IsExpanded = !$ui.Api.Text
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
    $row.Favorite = [bool]$source.favorite
    if ($row.Favorite) { $row.Name = '★  ' + $row.Name }
    $row.User = $source.username
    $row.CopyVisibility = if ($row.User) { 'Visible' } else { 'Collapsed' }
    if ($row.User) { $row.Label = $row.User }
    if ($source.icon) {
        $stream = [IO.MemoryStream]::new([Convert]::FromBase64String($source.icon))
        try {
            $image = [Windows.Media.Imaging.BitmapImage]::new()
            $image.BeginInit()
            $image.CacheOption = 'OnLoad'
            $image.StreamSource = $stream
            $image.EndInit()
            $image.Freeze()
            $row.Icon = $image
            $row.Glyph = ''
        } finally { $stream.Dispose() }
    }
    return $row
}
function Update-List {
    $query = $ui.Search.Text.Trim()
    $kind = $ui.Filter.SelectedItem.Tag
    $ui.Items.ItemsSource = [VaultRow[]]@($script:rows | Where-Object {
        (!$kind -or $_.Kind -eq $kind -or ($kind -eq 'favorite' -and $_.Favorite)) -and ($_.Name + ' ' + $_.User).IndexOf($query, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })
    $ui.Section.Text = $ui.Filter.SelectedItem.Content
    $ui.CountLabel.Text = [string]$ui.Items.Items.Count
    $ui.Empty.Text = if ($query -or $kind) { 'No matching items' } else { 'Your vault is empty' }
    Show-Control $ui.Empty ($ui.Items.Items.Count -eq 0)
}
function Show-Editor($item, $editing=$false) {
    Clear-Editor
    $type = $item.type
    $login = $type -eq 'login'
    $auth = $type -eq 'authenticator'
    $canEdit = $item.editable -and ($login -or $auth -or $type -eq 'secure_note')
    $editable = $canEdit -and ($editing -or !$item.id)
    $ui.Edit.Content = if ($editing) { 'Cancel' } else { 'Edit' }
    Show-Control $ui.Edit ($canEdit -and $item.id)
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
    Show-Control $ui.NameField $editable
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
    $ui.Editor.BeginAnimation([Windows.UIElement]::OpacityProperty, [Windows.Media.Animation.DoubleAnimation]::new(0.7, 1.0, [Windows.Duration]::new([TimeSpan]::FromMilliseconds(140))))
    if ($editable) { [void]$ui.ItemName.Focus() }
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
    if ($script:promptOpen -or $script:dirty -or $script:queued -or $script:pending) { return $false }
    if ($script:open) { return $true }
    return !($ui.Api.Text -cne [string]$script:defaults.api -or $ui.App.Text -cne [string]$script:defaults.app -or $ui.Email.Text -cne [string]$script:defaults.email -or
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
    if ($reply.defaults -and !$ui.Api.Text -and !$ui.App.Text -and !$ui.Email.Text) {
        $script:defaults = $reply.defaults
        $ui.Api.Text = $reply.defaults.api
        $ui.App.Text = $reply.defaults.app
        $ui.Email.Text = $reply.defaults.email
        $ui.Advanced.IsExpanded = !$ui.Api.Text
    }
    if ($reply.quick -and !$script:promptOpen) {
        if ($window.WindowState -eq 'Minimized') { $window.WindowState = 'Normal' }
        [void]$window.Activate()
        if ($script:open -and $reply.unlocked) {
            [void]$ui.Search.Focus()
            $ui.Search.SelectAll()
        }
    }
    if ($reply.warning) { Set-Message $reply.warning $true }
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
            $script:defaults = $null
            $ui.DeviceMode.SelectedIndex = 0
            $ui.Email.Clear()
            $ui.Api.Clear()
            $ui.Advanced.IsExpanded = $true
            $ui.App.Clear()
        }
        if (!$reply.ok) { Set-Message $reply.error $true }
        return
    }
    if (!$script:open) {
        if ($op -eq 'unlock') {
            $script:defaults = @{api=$ui.Api.Text; app=$ui.App.Text; email=$ui.Email.Text}
        }
        $script:open = $true
        Clear-Credentials
        Show-Control $ui.UnlockView $false
        Show-Control $ui.Actions $true
        Show-Control $ui.Vault $true
        [void]$ui.Search.Focus()
        Send-Request @{op='list'}
        return
    }
    if (!$reply.ok) {
        if ($op -eq 'get') { $script:editNext = $false; $ui.Items.SelectedIndex = -1 }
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
            Set-Message "$script:feedback$($script:rows.Count) items"
            $script:feedback = ''
        }
        'get' { Show-Editor $reply.item $script:editNext; $script:editNext = $false }
        'generate' { Set-Secret Secret $reply.password }
        'otp' {
            $script:otpUntil = [DateTime]::UtcNow.AddSeconds($reply.seconds)
            $ui.Digits.Text = $reply.code
            Set-Message "Code valid for $($reply.seconds) seconds"
        }
        { $_ -in 'save','trash' } {
            $script:feedback = if ($op -eq 'save') { 'Saved  ·  ' } else { 'Moved to trash  ·  ' }
            Clear-Editor
            $ui.Filter.SelectedIndex = 0
            $ui.Search.Clear()
            Send-Request @{op='list'}
        }
    }
}
function Confirm-Discard {
    if (!$script:dirty) { return $true }
    $answer = Show-Prompt 'Discard changes?' 'Your edits to this item have not been saved.' 'Discard' -Owner $window -Destructive
    return ($answer -and $script:open)
}
$changed = { if ($script:current) { $script:dirty = $true } }
foreach ($key in 'ItemName','User','Url','Notes','PlainSecret','PlainSeed') {
    $ui[$key].Add_TextChanged($changed)
}
$ui.Secret.Add_PasswordChanged($changed)
$ui.Seed.Add_PasswordChanged($changed)
$ui.Restore.Add_Click({ Send-Request @{op='restore'} })
$ui.Forget.Add_Click({
    if (Show-Prompt 'Forget this device?' 'You will need to sign in again to unlock your vault on this device.' 'Forget device' -Owner $window -Destructive) {
        Send-Request @{op='forget-device'}
    }
})
$ui.Api.Add_TextChanged({
    $ui.Advanced.Header = 'Advanced settings · ' + $ui.Api.Text
})
$ui.Edit.Add_Click({
    $script:editNext = $ui.Edit.Content -eq 'Edit'
    Send-Request @{op='get'; id=$script:current.id}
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
$script:checks = @{}
function Reset-Checks($now) {
    foreach ($button in @($script:checks.Keys)) {
        if ($now -ge $script:checks[$button]) {
            [Windows.Automation.AutomationProperties]::SetItemStatus($button, '')
            $script:checks.Remove($button)
        }
    }
}
function Copy-Value($value, $button) {
    if (!$value) { return }
    try {
        [Windows.Clipboard]::SetText($value)
        $script:checks[$button] = [DateTime]::UtcNow.AddSeconds(2)
        [Windows.Automation.AutomationProperties]::SetItemStatus($button, 'Copied')
        $script:copied = $value
        $script:expiry = [DateTime]::UtcNow.AddSeconds(30)
        Set-Message 'Copied. Clipboard clears in 30 seconds.'
    } catch { Set-Message 'Cannot access clipboard. Try again.' $true }
}
$ui.Copy.Add_Click({ Copy-Value (Read-Secret Secret) $this })
$ui.CopyUser.Add_Click({ Copy-Value $ui.User.Text $this })
$ui.CopyUrl.Add_Click({ Copy-Value $ui.Url.Text $this })
$ui.OpenUrl.Add_Click({
    try {
        $url = [Uri]::new($ui.Url.Text.Trim(), [UriKind]::Absolute)
        if ($url.Scheme -notin 'http','https' -or !$url.Host -or $url.UserInfo) { throw 'Invalid website' }
        [void][Diagnostics.Process]::Start($url.AbsoluteUri)
    } catch { Set-Message 'Use a valid HTTP or HTTPS website address.' $true }
})
$ui.Items.AddHandler([Windows.Controls.Button]::ClickEvent, [Windows.RoutedEventHandler]{
    param($sender, $eventArgs)
    if ($eventArgs.OriginalSource.Tag -eq 'copy-user') {
        Copy-Value $eventArgs.OriginalSource.DataContext.User $eventArgs.OriginalSource
        $eventArgs.Handled = $true
    }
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
    $confirmed = Show-Prompt 'Move item to trash?' 'This item will leave your vault list.' 'Move to trash' -Owner $window -Destructive
    if ($confirmed -and $script:current -eq $target) {
        Send-Request @{op='trash'; id=$target.id; revision=$target.revision}
    }
})
$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromMilliseconds(100)
$timer.Add_Tick({
    try {
        $now = [DateTime]::UtcNow
        if ($script:checks.Count) { Reset-Checks $now }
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
            $script:pollAt = $now.AddMilliseconds(750)
            Send-Request @{op='status'; defaults=(!$script:loaded)}
            $script:loaded = $true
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
