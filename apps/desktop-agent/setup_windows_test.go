package main

import (
	"context"
	"os"
	"strings"
	"testing"
)

func TestSetupRejectsIDsBeforeWriting(t *testing.T) {
	home := t.TempDir()
	t.Setenv("LOCALAPPDATA", home)
	for _, ids := range [][]string{nil, {"abcdefghijklmnopabcdefghijklmnop", "untrusted"}} {
		if err := setupAgent(ids); err == nil {
			t.Fatal("accepted invalid IDs")
		}
	}
	if files, err := os.ReadDir(home); err != nil || len(files) != 0 {
		t.Fatalf("unexpected setup side effects %v %v", files, err)
	}
}

// Exercise the embedded WinForms script and redirected JSON pipes without
// showing dialogs, starting the agent, or changing the user's registry.
func TestWindowsTray(t *testing.T) {
	menu := []trayAction{{Label: "Lock…", Command: "lock"}, {Label: "Quit", Command: "quit"}}
	gui, err := windowsUI(menu)
	if err != nil {
		t.Fatal(err)
	}
	script := windowsTray
	for from, to := range map[string]string{
		"$icon.Visible = $true":                     "$icon.Visible = $false",
		"[System.Windows.Forms.Application]::Run()": "$menu.Items[0].PerformClick(); $menu.Items[1].PerformClick()",
		"[void](Show-Prompt $action.Label (ConvertFrom-Json -InputObject $reply) 'Done')": "if ((ConvertFrom-Json -InputObject $reply) -ne 'locked') { throw 'invalid reply' }",
	} {
		if strings.Count(script, from) != 1 {
			t.Fatalf("unexpected script, cannot substitute %q", from)
		}
		script = strings.Replace(script, from, to, 1)
	}
	gui.Args[len(gui.Args)-1] = script
	var commands []string
	if err := handleTray(context.Background(), gui, menu, func(command string) string {
		commands = append(commands, command)
		return "locked"
	}); err != nil {
		t.Fatal(err)
	}
	if strings.Join(commands, ",") != "lock,quit" {
		t.Fatalf("unexpected tray commands: %q", commands)
	}
}

// Exercise the packaged PowerShell command line, XAML loader, editor events
// and UTF-8 pipes on Windows without opening a real user's vault.
func TestWindowsVault(t *testing.T) {
	gui, err := vaultUI()
	if err != nil {
		t.Fatal(err)
	}
	gui.Args[len(gui.Args)-1] = strings.Replace(windowsVault, "[void]$window.ShowDialog()", `
    $timer.Stop()
    $dialog = New-Prompt
    if (!$dialog.FindName('Cancel').IsCancel) { throw 'missing safe cancel' }
    $dialog.Close()
    foreach ($picker in $ui.Kind, $ui.DeviceMode) {
        [void]$picker.ApplyTemplate()
        if (!$picker.Template.FindName('PART_Popup', $picker)) { throw 'missing dropdown' }
        $picker.SelectedIndex = 2
        if (!$picker.SelectedItem.Tag) { throw 'selection failed' }
        $picker.SelectedIndex = 0
    }
    $script:promptOpen = $true
    if (Can-Restart) { throw 'restart while confirming' }
    $script:promptOpen = $false
    $script:open = $true
    if (!(Can-Restart)) { throw 'idle vault should restart' }
    $script:dirty = $true
    if (Can-Restart) { throw 'unsafe restart during editing' }
    $script:dirty = $false
    $script:operation = 'list'
    Receive-Response @{ok=$true; unlocked=$true; items=@(
        @{id='1'; type='login'; name='Café & <Demo>'}
        @{id='2'; type='secure_note'; name='Note'}
    )}
    $row = $ui.Items.ItemTemplate.LoadContent()
    $row.DataContext = $ui.Items.Items[0]
    $window.Dispatcher.Invoke([action]{}, [Windows.Threading.DispatcherPriority]::ContextIdle)
    $text = $row.Children[2].Children
    if ($text[0].Text -cne 'Café & <Demo>' -or $text[1].Text -ne 'Login') { throw 'blank vault row' }
    $ui.Filter.SelectedIndex = 4
    if ($ui.Items.Items.Count -ne 1 -or $ui.Items.Items[0].Id -ne '2') { throw 'type filter failed' }
    $ui.Search.Text = 'missing'
    if ($ui.Empty.Visibility -ne 'Visible') { throw 'empty state failed' }
    $ui.Search.Text = 'NOTE'
    if ($ui.Items.Items.Count -ne 1) { throw 'search failed' }
    Set-Locked
    if ($ui.Items.Items.Count -ne 0) { throw 'rows retained on lock' }
    $existing = @{id='1'; type='login'; name='Demo'; editable=$true}
    Show-Editor $existing
    if (!$ui.User.IsReadOnly -or $ui.Edit.Visibility -ne 'Visible') { throw 'expected read mode' }
    Show-Editor $existing $true
    if ($ui.User.IsReadOnly -or $ui.Save.Visibility -ne 'Visible') { throw 'expected edit mode' }
    Show-Editor @{id=''; revision=0; editable=$true; type='login'; name='Demo'}
    if ($ui.ItemName.Text -ne 'Demo') { throw 'editor failed' }
    if ($ui.Copy.ToolTip -ne 'Copy password' -or $ui.CopyUser.ToolTip -ne 'Copy username' -or $ui.CopyUrl.ToolTip -ne 'Copy website' -or $ui.OpenUrl.ToolTip -ne 'Open website') { throw 'missing icon labels' }
    $original = $ui.Copy.Content
    [Windows.Automation.AutomationProperties]::SetItemStatus($ui.Copy, 'Copied')
    if ($ui.Copy.Content -eq $original) { throw 'missing copy feedback' }
    $script:checks[$ui.Copy] = [DateTime]::UtcNow.AddSeconds(-1)
    Reset-Checks ([DateTime]::UtcNow)
    if ($ui.Copy.Content -ne $original) { throw 'copy feedback persisted' }
    Set-Secret Account 'demo' $true
    if ($ui.ToggleAccount.ToolTip -ne 'Hide account password') { throw 'eye state' }
    Clear-Credentials
    if ($ui.ToggleAccount.ToolTip -ne 'Show account password') { throw 'eye reset' }
    Send-Request @{op='status'}
    $line = $script:pending.Result
    Receive-Response (ConvertFrom-Json -InputObject $line)
    if ($script:open) { throw 'expected locked' }
`, 1)
	gui.Stdin = strings.NewReader("{\"ok\":true,\"unlocked\":false}\n")
	out, err := gui.CombinedOutput()
	if err != nil || !strings.Contains(string(out), `"op":"status"`) {
		t.Fatalf("desktop launch: %v %s", err, out)
	}
}

func TestDPAPI(t *testing.T) {
	key := []byte(strings.Repeat("x", 32))
	b, err := dpapi(key, true)
	if err != nil || string(b) == string(key) {
		t.Fatal("DPAPI protect", err)
	}
	raw, err := dpapi(b, false)
	if err != nil || string(raw) != string(key) {
		t.Fatal("DPAPI recover", err)
	}
	b[0] ^= 1
	if _, err = dpapi(b, false); err == nil {
		t.Fatal("corrupt data accepted")
	}
}
