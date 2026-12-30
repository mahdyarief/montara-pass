$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$writer = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), [Text.UTF8Encoding]::new($false))
$writer.AutoFlush = $true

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
        $result = Show-Prompt 'Forget all profiles?' $action.Prompt 'Forget all' -Destructive
        if (!$result) { return }
        $value = 'confirmed'
    } elseif ($action.Prompt) {
        $value = Show-Prompt $action.Label $action.Prompt 'Continue' -Code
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
    if ($reply -eq '""') { return }
    [void](Show-Prompt $action.Label (ConvertFrom-Json -InputObject $reply) 'Done')
}

try {
    for ($i = 0; $i -lt $actions.Count; $i++) {
        $item = $menu.Items.Add($actions[$i].Label)
        $item.Tag = $i
        $item.add_Click({ Invoke-TrayAction $this.Tag })
    }
    $icon.Text = $title
    $icon.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon($env:MONTARA_EXE)
    $icon.ContextMenuStrip = $menu
    $icon.Visible = $true
    $timer.Start()
    [System.Windows.Forms.Application]::Run()
} finally {
    $timer.Dispose()
    $icon.Dispose()
    $menu.Dispose()
}
