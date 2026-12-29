$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName Microsoft.VisualBasic
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$writer = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), [Text.UTF8Encoding]::new($false))
$writer.AutoFlush = $true

if ($env:MONTARA_MENU -eq 'null') {
    $prompt = @'
Install Montara Pass for this user and start it at login.
Enter trusted Chromium extension IDs separated by spaces.
This replaces the previous list.
'@
    $writer.WriteLine([Microsoft.VisualBasic.Interaction]::InputBox($prompt, 'Montara Pass Setup'))
    return
}

$actions = ConvertFrom-Json -InputObject $env:MONTARA_MENU
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$title = 'Montara Pass'
$menu = [System.Windows.Forms.ContextMenuStrip]::new()
$icon = [System.Windows.Forms.NotifyIcon]::new()
$parent = [Diagnostics.Process]::GetProcessById([int]$env:MONTARA_PID)
$timer = [System.Windows.Forms.Timer]::new()
$timer.Interval = 1500
$timer.add_Tick({
    if ($parent.HasExited) { [System.Windows.Forms.Application]::ExitThread() }
})

function Invoke-TrayAction([int]$index) {
    $action = $actions[$index]
    $value = ''
    if ($action.Command -eq 'forget all') {
        $result = [System.Windows.Forms.MessageBox]::Show($action.Prompt, $title, 'YesNo', 'Warning', 'Button2')
        if ($result -ne 'Yes') { return }
        $value = 'confirmed'
    } elseif ($action.Prompt) {
        $value = [Microsoft.VisualBasic.Interaction]::InputBox($action.Prompt, $title)
        if (!$value) { return }
    }

    $writer.WriteLine((ConvertTo-Json -Compress -InputObject @{Index=$index; Input=$value}))
    if ($action.Command -eq 'quit') {
        [System.Windows.Forms.Application]::ExitThread()
        return
    }
    $reply = $reader.ReadLine()
    if ($null -eq $reply) {
        [System.Windows.Forms.Application]::ExitThread()
        return
    }
    [void][System.Windows.Forms.MessageBox]::Show((ConvertFrom-Json -InputObject $reply), $title)
}

try {
    for ($i = 0; $i -lt $actions.Count; $i++) {
        $item = $menu.Items.Add($actions[$i].Label)
        $item.Tag = $i
        $item.add_Click({ Invoke-TrayAction $this.Tag })
    }
    $icon.Text = $title
    $icon.Icon = [System.Drawing.SystemIcons]::Shield
    $icon.ContextMenuStrip = $menu
    $icon.Visible = $true
    $timer.Start()
    [System.Windows.Forms.Application]::Run()
} finally {
    $timer.Dispose()
    $icon.Dispose()
    $menu.Dispose()
}
