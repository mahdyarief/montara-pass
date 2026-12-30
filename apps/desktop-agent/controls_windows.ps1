$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
# Match web-ui/src/styles.css and follow Windows app mode at launch.
$dark = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -Name AppsUseLightTheme -ErrorAction SilentlyContinue).AppsUseLightTheme -eq 0
$colors = @{
    Success=@('#087A44','#58DC97')
    Bg=@('#EEF2FB','#070D1C'); Panel=@('#FFFFFF','#101D3A'); Card=@('#F1F5FD','#1A2B52')
    Field=@('#FFFFFF','#0B152C'); Edge=@('#7483A8','#667AAB'); Line=@('#D3DCEF','#2B3D68')
    Ink=@('#101D3A','#FFFFFF'); Muted=@('#51607F','#A9B6D3'); Hover=@('#E4EBFA','#1E3160')
    WarningFill=@('#FFF0EF','#471E2E')
    Accent=@('#145CFF','#42C8FF'); Danger=@('#B42318','#FF9A91')
}
$controls = $env:MONTARA_CONTROLS
Remove-Item Env:MONTARA_CONTROLS

# Only embedded markup is parsed. Set prompts, responses and inputs on controls.
function Get-Layout([string]$layout) {
    $text = $layout.Replace('<!--controls-->', $controls)
    foreach ($role in $colors.Keys) {
        $text = $text.Replace("@$role", $colors[$role][[int]$dark])
    }
    return $text
}

function New-Prompt {
    $layout = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
 xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Title="Montara Pass"
 ShowInTaskbar="False" WindowStartupLocation="CenterScreen" ResizeMode="NoResize"
 SizeToContent="Height" Width="428" FontFamily="Segoe UI" FontSize="14"
 Background="@Panel" Foreground="@Ink" UseLayoutRounding="True">
 <Window.Resources><!--controls--></Window.Resources>
 <StackPanel Margin="22">
  <TextBlock Name="Heading" FontSize="20" FontWeight="SemiBold" TextWrapping="Wrap"/>
  <ScrollViewer MaxHeight="260" VerticalScrollBarVisibility="Auto" Margin="0,10,0,0">
   <TextBlock Name="Body" Foreground="@Muted" TextWrapping="Wrap"/>
  </ScrollViewer>
  <TextBox Name="Value" AutomationProperties.Name="Profile code" Margin="0,14,0,0" Visibility="Collapsed"/>
  <StackPanel Orientation="Horizontal" HorizontalAlignment="Right" Margin="0,20,0,0">
   <Button Name="Cancel" Content="Cancel" IsCancel="True"/>
   <Button Name="Accept" Style="{StaticResource Primary}"/>
  </StackPanel>
 </StackPanel>
</Window>
'@
    return [Windows.Markup.XamlReader]::Parse((Get-Layout $layout))
}

function Show-Prompt([string]$heading, [string]$body, [string]$action,
                     [Windows.Window]$owner, [switch]$destructive, [switch]$code) {
    $dialog = New-Prompt
    if ($owner) {
        $dialog.Owner = $owner
        $dialog.Icon = $owner.Icon
        $dialog.WindowStartupLocation = 'CenterOwner'
    } else {
        $dialog.ShowInTaskbar = $true
    }
    $dialog.FindName('Heading').Text = $heading
    $dialog.FindName('Body').Text = $body
    $accept = $dialog.FindName('Accept')
    $cancel = $dialog.FindName('Cancel')
    $entry = $dialog.FindName('Value')
    $accept.Content = $action
    $accept.Add_Click({ $parentWindow = [Windows.Window]::GetWindow($this); $parentWindow.DialogResult = $true })
    if ($destructive) {
        $accept.Style = $dialog.FindResource('Destructive')
        $cancel.IsDefault = $true
        $dialog.Add_ContentRendered({ [void]$this.FindName('Cancel').Focus() })
    } else {
        $accept.IsDefault = $true
        if ($code) {
            $entry.Visibility = 'Visible'
            $dialog.Add_ContentRendered({ [void]$this.FindName('Value').Focus() })
        } else {
            $cancel.Visibility = 'Collapsed'
        }
    }
    $script:promptOpen = $true
    try {
        $ok = $dialog.ShowDialog() -eq $true
        if (!$code) { return $ok }
        if ($ok) { return $entry.Text.Trim() }
    } finally {
        $script:promptOpen = $false
        $entry.Clear()
    }
}
