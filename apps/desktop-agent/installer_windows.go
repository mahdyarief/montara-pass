package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/rodrigocfd/windigo/co"
	"github.com/rodrigocfd/windigo/win"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"montara-pass/desktop-agent/internal/version"
)

var targets = []struct{ label, root string }{
	{"Google Chrome", `Google\Chrome`},
	{"Chromium", "Chromium"},
	{"Microsoft Edge", `Microsoft\Edge`},
	{"Brave", `BraveSoftware\Brave-Browser`},
}

func detectedBrowsers() string {
	var found []string
	for _, b := range targets {
		for _, base := range []string{"LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"} {
			dir := os.Getenv(base)
			if !filepath.IsAbs(dir) {
				continue
			}
			if info, err := os.Stat(filepath.Join(dir, b.root)); err == nil && info.IsDir() {
				found = append(found, b.label)
				break
			}
		}
	}
	if len(found) == 0 {
		return "No browser detected. You can add a supported browser later."
	}
	return "Detected on this PC: " + strings.Join(found, ", ")
}

const uninstallKey = `Software\Microsoft\Windows\CurrentVersion\Uninstall\MontaraPass`

func dialog(title, heading, body string, actions ...string) (co.ID, error) {
	h, err := win.GetModuleHandle("")
	if err != nil {
		return 0, err
	}
	config := win.TASKDIALOGCONFIG{HInstance: h, WindowTitle: title, HMainIcon: win.TdcIconId(1), MainInstruction: heading, Content: body, CommonButtons: co.TDCBF_OK, Flags: co.TDF_ALLOW_DIALOG_CANCELLATION}
	if len(actions) > 0 {
		config.CommonButtons = co.TDCBF_CANCEL
		config.Flags |= co.TDF_USE_COMMAND_LINKS
		for i, text := range actions {
			config.Buttons = append(config.Buttons, win.TASKDIALOG_BUTTON{Id: co.ID(101 + i), Text: text})
		}
	}
	return win.TaskDialogIndirect(&config)
}

func setup() (err error) {
	defer func() { showWindowsError("Montara Pass Setup", err) }()
	path, err := installedPath()
	if err != nil {
		return err
	}
	title := "Montara Pass Setup"
	label := "Install Montara Pass"
	if _, e := os.Stat(path); e == nil {
		label = "Update or repair Montara Pass"
	}
	selected, err := dialog(title, label, "Manage your vault on this PC without a browser. Optional autofill requires an approved extension.\n\n"+detectedBrowsers()+"\n\nFor this Windows user only. Setup registers the matching desktop preview extension and replaces any custom extension IDs.",
		"Install and start at sign-in\nRecommended for everyday use", "Install without automatic startup\nOpen Montara Pass from the Start menu when needed")
	if err != nil || selected != 101 && selected != 102 {
		return err
	}
	if err = installAgent([]string{previewID()}, selected == 101); err != nil {
		return err
	}
	_, err = dialog(title, "Montara Pass is ready", "Sign in directly in the vault window. Open it again from Start or the tray. No extension is required.\n\nFor optional browser autofill, connect the matching preview extension and approve its code from the tray.")
	return err
}

func windowsShell(script, path string) (*exec.Cmd, error) {
	dir, err := windows.GetSystemDirectory()
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(filepath.Join(dir, "WindowsPowerShell", "v1.0", "powershell.exe"), "-NoProfile", "-NonInteractive", "-STA", "-Command", script)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "MONTARA_EXE="+path, fmt.Sprintf("MONTARA_PID=%d", os.Getpid()))
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NO_WINDOW}
	return cmd, nil
}

const shortcut = `
$ErrorActionPreference='Stop'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('Programs'),'Montara Pass.lnk'))
`

func registerApplication(path string) error {
	key, _, err := registry.CreateKey(registry.CURRENT_USER, uninstallKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	for k, v := range map[string]string{
		"DisplayName": "Montara Pass", "DisplayVersion": version.Current, "InstallLocation": filepath.Dir(path),
		"DisplayIcon": `"` + path + `",0`, "UninstallString": `"` + path + `" uninstall`,
	} {
		if err = key.SetStringValue(k, v); err != nil {
			return err
		}
	}
	for _, k := range []string{"NoModify", "NoRepair"} {
		if err = key.SetDWordValue(k, 1); err != nil {
			return err
		}
	}
	cmd, err := windowsShell(shortcut+`
$link.TargetPath=$env:MONTARA_EXE
$link.Arguments='desktop'
$link.IconLocation=$env:MONTARA_EXE + ',0'
$link.Save()`, path)
	if err != nil {
		return err
	}
	return cmd.Run()
}

func unregisterHost(path string) error {
	for _, b := range targets {
		sub := `Software\` + b.root + `\NativeMessagingHosts\` + name
		k, err := registry.OpenKey(registry.CURRENT_USER, sub, registry.QUERY_VALUE)
		if errors.Is(err, registry.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		current, _, err := k.GetStringValue("")
		k.Close()
		if err != nil && !errors.Is(err, registry.ErrNotExist) {
			return err
		}
		if strings.EqualFold(current, path) {
			if err = registry.DeleteKey(registry.CURRENT_USER, sub); err != nil {
				return err
			}
		}
	}
	return nil
}

func uninstall() (err error) {
	defer func() { showWindowsError("Montara Pass", err) }()
	path, err := installedPath()
	if err != nil {
		return err
	}
	self, err := os.Executable()
	if err != nil || !strings.EqualFold(path, self) {
		return errors.New("use Windows Settings to uninstall the installed agent")
	}
	choice, err := dialog("Montara Pass", "Uninstall Montara Pass?", "Quit the tray agent first. This removes local browser approvals, the Start menu shortcut and startup settings. Your online vault and browser extensions are kept.", "Uninstall Montara Pass")
	if err != nil || choice != 101 {
		return err
	}
	if _, err = prepareSetup(); err != nil {
		return err
	}
	dir := filepath.Dir(path)
	manifest := filepath.Join(dir, name+".json")
	if err = unregisterHost(manifest); err != nil {
		return err
	}
	if err = autostart(false); err != nil {
		return err
	}
	for _, p := range []string{manifest, filepath.Join(dir, "device.json"), filepath.Join(dir, "profiles.json"), path + ".previous", path + ".update-lock"} {
		if e := os.Remove(p); e != nil && !os.IsNotExist(e) {
			return e
		}
	}
	// Windows keeps the running image open. Wait for this process to exit
	// before removing only the installed binary and its empty directory.
	cmd, err := windowsShell(shortcut+`
if ($link.TargetPath -eq $env:MONTARA_EXE) { [IO.File]::Delete($link.FullName) }
Wait-Process -Id ([int]$env:MONTARA_PID) -ErrorAction SilentlyContinue
[IO.File]::Delete($env:MONTARA_EXE)
try { [IO.Directory]::Delete([IO.Path]::GetDirectoryName($env:MONTARA_EXE),$false) } catch {}
`, path)
	if err != nil {
		return err
	}
	if err = cmd.Start(); err != nil {
		return err
	}
	return registry.DeleteKey(registry.CURRENT_USER, uninstallKey)
}
