$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName System.Drawing
$writer = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), [Text.UTF8Encoding]::new($false))
$writer.AutoFlush = $true
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)

# Load static markup only. Vault data is assigned to control properties.
[xml]$markup = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
 xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Title="Montara Pass"
 Width="980" Height="780" MinWidth="780" MinHeight="550" WindowStartupLocation="CenterScreen"
 FontFamily="Segoe UI" FontSize="14" Foreground="#182D3A" Background="#F4F7F9">
 <Window.Resources>
  <Style TargetType="Button">
   <Setter Property="Background" Value="#E3EBEF"/>
   <Setter Property="Foreground" Value="#173749"/>
   <Setter Property="Padding" Value="14,8"/>
   <Setter Property="Margin" Value="5,0,0,0"/>
   <Setter Property="Cursor" Value="Hand"/>
   <Setter Property="Template">
    <Setter.Value>
     <ControlTemplate TargetType="Button">
      <Border CornerRadius="6" Background="{TemplateBinding Background}" Padding="{TemplateBinding Padding}">
       <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
      </Border>
      <ControlTemplate.Triggers>
       <Trigger Property="IsMouseOver" Value="True"><Setter Property="Opacity" Value="0.8"/></Trigger>
       <Trigger Property="IsPressed" Value="True"><Setter Property="Opacity" Value="0.6"/></Trigger>
       <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.5"/></Trigger>
      </ControlTemplate.Triggers>
     </ControlTemplate>
    </Setter.Value>
   </Setter>
  </Style>
  <Style TargetType="TextBox">
   <Setter Property="Padding" Value="8,6"/>
   <Setter Property="BorderBrush" Value="#B6C9D2"/>
   <Setter Property="IsUndoEnabled" Value="False"/>
  </Style>
  <Style TargetType="PasswordBox">
   <Setter Property="Padding" Value="8,6"/>
   <Setter Property="BorderBrush" Value="#B6C9D2"/>
  </Style>
  <Style TargetType="Label">
   <Setter Property="Padding" Value="0,10,0,4"/>
   <Setter Property="FontWeight" Value="SemiBold"/>
   <Setter Property="Foreground" Value="#385468"/>
  </Style>
 </Window.Resources>
 <DockPanel>
  <DockPanel Background="#153245" DockPanel.Dock="Top" LastChildFill="False">
   <StackPanel Name="Actions" DockPanel.Dock="Right" Orientation="Horizontal" Margin="16,12" Visibility="Collapsed">
    <Button Name="Refresh" Content="Refresh"/>
    <Button Name="Lock" Content="Lock"/>
    <Button Name="Logout" Content="Sign out"/>
   </StackPanel>
   <TextBlock Margin="24,14" FontWeight="SemiBold" FontSize="21" Foreground="White">
    <Run Foreground="#70DDC9">Montara</Run> Pass
   </TextBlock>
  </DockPanel>
  <TextBlock DockPanel.Dock="Bottom" Name="Message" TextWrapping="Wrap" Margin="22,10" Foreground="#385468"/>
  <Grid>
   <ScrollViewer Name="UnlockView" VerticalScrollBarVisibility="Auto">
    <Border Width="464" VerticalAlignment="Center" Margin="0,15" Padding="28,18,28,24" Background="White" CornerRadius="12">
     <StackPanel>
      <TextBlock Text="Unlock your vault" FontSize="24" FontWeight="SemiBold"/>
      <DockPanel Name="Saved" Visibility="Collapsed" Margin="0,12,0,4">
       <Button Name="Forget" Content="Forget device" DockPanel.Dock="Right"/>
       <Button Name="Restore" Content="Unlock saved vault" Margin="0" Background="#08776E" Foreground="White"/>
      </DockPanel>
      <Label Content="API base URL (HTTPS)"/><TextBox Name="Api"/>
      <Label Content="App URL (optional for browser pairing)"/><TextBox Name="App"/>
      <Label Content="Email"/><TextBox Name="Email"/>
      <Label Content="Account password"/>
      <DockPanel>
       <Button DockPanel.Dock="Right" Name="ToggleAccount" Content="Show" Width="70"/>
       <Grid><PasswordBox Name="Account"/><TextBox Name="PlainAccount" Visibility="Collapsed"/></Grid>
      </DockPanel>
      <Label Content="Vault master password"/>
      <DockPanel>
       <Button DockPanel.Dock="Right" Name="ToggleMaster" Content="Show" Width="70"/>
       <Grid><PasswordBox Name="Master"/><TextBox Name="PlainMaster" Visibility="Collapsed"/></Grid>
      </DockPanel>
      <Label Content="Account OTP or recovery code (if required)"/><PasswordBox Name="Code"/>
      <Label Content="Device settings after sign-in"/>
      <ComboBox Name="DeviceMode" SelectedIndex="0" Padding="8,6">
       <ComboBoxItem Content="Manual · forget any saved session" Tag=""/>
       <ComboBoxItem Content="Remember this device · unlock at Windows sign-in" Tag="auto"/>
       <ComboBoxItem Content="Remember this device · require Windows Hello" Tag="verify"/>
      </ComboBox>
      <TextBlock Foreground="#385468" TextWrapping="Wrap" Margin="0,6,0,0" Text="Use only on a private PC. Automatic unlock needs startup enabled. Windows Hello may offer a PIN."/>
      <Button Name="Unlock" Content="Unlock vault" IsDefault="True" Background="#08776E" Foreground="White" Margin="0,22,0,0"/>
     </StackPanel>
    </Border>
   </ScrollViewer>
   <Grid Name="Vault" Visibility="Collapsed">
    <Grid.ColumnDefinitions><ColumnDefinition Width="295"/><ColumnDefinition/></Grid.ColumnDefinitions>
    <DockPanel Margin="18">
     <TextBlock Text="All items" DockPanel.Dock="Top" FontSize="22" FontWeight="SemiBold"/>
     <Label Content="Search by name" DockPanel.Dock="Top"/>
     <TextBox Name="Search" DockPanel.Dock="Top" Margin="0,0,0,12"/>
     <DockPanel DockPanel.Dock="Bottom" Margin="0,15,0,0">
      <Button Name="Add" Content="+ New" DockPanel.Dock="Right"/>
      <ComboBox Name="Kind" SelectedIndex="0" Padding="8,6">
       <ComboBoxItem Content="Login" Tag="login"/>
       <ComboBoxItem Content="Secure note" Tag="secure_note"/>
       <ComboBoxItem Content="Authenticator" Tag="authenticator"/>
      </ComboBox>
     </DockPanel>
     <ListBox Name="Items" Background="Transparent" BorderThickness="0" ScrollViewer.HorizontalScrollBarVisibility="Disabled"
       HorizontalContentAlignment="Stretch">
      <ListBox.ItemTemplate>
       <DataTemplate>
        <StackPanel Margin="6,8">
         <TextBlock Text="{Binding [name]}" TextTrimming="CharacterEllipsis" FontWeight="SemiBold"/>
         <TextBlock Text="{Binding [type]}" FontSize="12" Opacity="0.75"/>
        </StackPanel>
       </DataTemplate>
      </ListBox.ItemTemplate>
     </ListBox>
    </DockPanel>
    <Grid Grid.Column="1" Background="White">
     <TextBlock Name="Hint" Text="Choose an item or create one." Foreground="#567284"
       FontSize="18" HorizontalAlignment="Center" VerticalAlignment="Center"/>
     <ScrollViewer Name="Editor" Visibility="Collapsed" VerticalScrollBarVisibility="Auto">
      <StackPanel Margin="25,20">
       <TextBlock Name="Title" FontSize="22" FontWeight="SemiBold"/>
       <Label Content="Name"/><TextBox Name="ItemName"/>
       <StackPanel Name="LoginFields">
        <Label Content="Username"/><TextBox Name="User"/>
        <Label Content="Password"/>
        <DockPanel>
         <Button DockPanel.Dock="Right" Name="Copy" Content="Copy"/>
         <Button DockPanel.Dock="Right" Name="ToggleSecret" Content="Show" Width="70"/>
         <Grid><PasswordBox Name="Secret"/><TextBox Name="PlainSecret" Visibility="Collapsed"/></Grid>
        </DockPanel>
        <Button Name="Generate" Content="Generate password" HorizontalAlignment="Left" Margin="0,8,0,0"/>
        <Label Content="Website"/><TextBox Name="Url"/>
       </StackPanel>
       <StackPanel Name="AuthFields">
        <Label Content="Authenticator key (Base32 or otpauth URI)"/>
        <DockPanel>
         <Button DockPanel.Dock="Right" Name="ToggleSeed" Content="Show" Width="70"/>
         <Grid><PasswordBox Name="Seed"/><TextBox Name="PlainSeed" Visibility="Collapsed"/></Grid>
        </DockPanel>
        <StackPanel Orientation="Horizontal" Margin="0,10,0,0">
         <Button Name="Otp" Content="Get saved code" Margin="0,0,12,0"/>
         <TextBlock Name="Digits" FontSize="18" VerticalAlignment="Center"/>
        </StackPanel>
       </StackPanel>
       <Label Content="Notes"/>
       <TextBox Name="Notes" AcceptsReturn="True" TextWrapping="Wrap" MinHeight="140" MaxHeight="320" VerticalScrollBarVisibility="Auto"/>
       <DockPanel Margin="0,20,0,0" LastChildFill="False">
        <Button Name="Trash" DockPanel.Dock="Right" Content="Move to trash" Foreground="#AE2536" Background="#FDEBED"/>
        <Button Name="Save" Content="Save" Margin="0" Background="#08776E" Foreground="White"/>
       </DockPanel>
      </StackPanel>
     </ScrollViewer>
    </Grid>
   </Grid>
  </Grid>
 </DockPanel>
</Window>
'@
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
    $icon.Dispose()
} catch {}

function Show-Control($control, $visible) {
    $control.Visibility = if ($visible) { 'Visible' } else { 'Collapsed' }
}
function Set-Message($message, $failed = $false) {
    $ui.Message.Foreground = if ($failed) { '#AE2536' } else { '#385468' }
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
    $ui.Search.Clear()
    Show-Control $ui.UnlockView $true
}
function Update-List {
    $query = $ui.Search.Text.Trim()
    $ui.Items.ItemsSource = @($script:rows | Where-Object {
        $_.name.IndexOf($query, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })
}
function Show-Editor($item) {
    Clear-Editor
    $type = $item.type
    $login = $type -eq 'login'
    $auth = $type -eq 'authenticator'
    $editable = $item.editable -and ($login -or $auth -or $type -eq 'secure_note')
    $script:current = @{id=$item.id; type=$type; revision=$item.revision}
    $ui.Title.Text = $(if ($item.id) { '' } else { 'New ' }) + ($type -replace '_',' ')
    if (!$editable) { $ui.Title.Text += ' (read only)' }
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
                @{id=$row.id; name=[string]$row.name; type=($row.type -replace '_',' ')}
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
} finally {
    $timer.Stop()
    Clear-ClipboardCopy
    $reader.Dispose()
    $writer.Dispose()
}
