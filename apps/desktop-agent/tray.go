package main

import (
	"bufio"
	"context"

	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"regexp"

	"strings"

	"montara-pass/desktop-agent/internal/version"
)

type trayAction struct {
	Label, Command, Prompt string
}

func trayMenu(platform string) []trayAction {
	menu := []trayAction{
		{"Open vault", "desktop", ""},
		{"Quick search", "quick", ""},
		{"Montara Pass " + version.Current + " · Status", "summary", ""},
		{"Approve profile…", "approve", "Enter the code from a trusted Montara Pass extension. Approval persists and shares your signed-in session and unlocked vault with that profile."},
		{"List approved profiles", "list", ""},
		{"Revoke profile…", "revoke", "Enter the profile code to revoke. This will lock the shared vault."},
		{"Lock all profiles", "lock", ""},
		{"Unlock in browser", "unlock", ""},
	}
	if platform == "darwin" {
		menu = append(menu,
			trayAction{"Prefer Touch ID passkey", "biometric on", ""},
			trayAction{"Use standard unlock", "biometric off", ""})
	}
	menu[1].Label += "  ·  Ctrl+Shift+Space"
	if platform == "darwin" {
		menu[1].Label = "Quick search  ·  ⌘⇧Space"
	}
	return append(menu,
		trayAction{"Enable start at login", "autostart on", ""},
		trayAction{"Disable start at login", "autostart off", ""},
		trayAction{"Check for updates", "update", ""},
		trayAction{"Forget all profiles…", "forget all", "Lock the vault and remove all profile approvals? You will need to approve each profile again."},
		trayAction{"Quit Montara Pass", "quit", ""})
}

var profileCode = regexp.MustCompile("^[0-9a-f]{12}$")

// Keep user-entered codes separate from menu actions. A pasted command or
// newline in a code field must never trigger another action.
func trayRequest(action trayAction, input string) (string, error) {
	switch action.Command {
	case "approve", "revoke":
		code := strings.ToLower(strings.TrimSpace(input))
		if !profileCode.MatchString(code) {
			return "", fmt.Errorf("Please enter a 12-character hexadecimal profile code")
		}
		if action.Command == "revoke" {
			return "revoke " + code, nil
		}
		return code, nil
	case "forget all":
		if input != "confirmed" {
			return "", fmt.Errorf("Confirmation required")
		}
	}
	return action.Command, nil
}

func handleTray(ctx context.Context, gui *exec.Cmd, menu []trayAction, command func(string) string) error {
	gui.Stderr = os.Stderr
	in, err := gui.StdinPipe()
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := gui.StdoutPipe()
	if err != nil {
		return err
	}
	defer out.Close()
	if err := gui.Start(); err != nil {
		return fmt.Errorf("start tray (use serve for terminal mode): %w", err)
	}
	// The tray child owns only the menu. The vault exits independently.
	stop := context.AfterFunc(ctx, func() { _ = gui.Process.Kill() })
	defer stop()
	replies := json.NewEncoder(in)
	scanner := bufio.NewScanner(out)
	for scanner.Scan() {
		var request struct {
			Index int
			Input string
		}
		request.Index = -1
		if json.Unmarshal(scanner.Bytes(), &request) != nil || request.Index < 0 || request.Index >= len(menu) {
			err = fmt.Errorf("invalid tray request")
			break
		}
		cmd, invalid := trayRequest(menu[request.Index], request.Input)
		var result string
		if invalid != nil {
			result = invalid.Error()
		} else {
			result = command(cmd)
			if cmd == "quit" {
				break
			}
		}
		if err = replies.Encode(result); err != nil {
			break
		}
	}
	if err == nil {
		err = scanner.Err()
	}
	if err != nil {
		gui.Process.Kill()
		gui.Wait()
		return err
	}
	in.Close()
	if err := gui.Wait(); err != nil {
		return fmt.Errorf("tray unavailable (use serve for terminal mode): %w", err)
	}
	return nil
}
