package main

import (
	"context"
	"encoding/hex"
	"errors"
	"log"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var startShortcut func(context.Context, func())

// Only the tray process creates the UI and its private pipes. Reopening the
// launcher sends a wakeup, never credentials or a vault operation.
func desktopTray(h *hub, show, restore bool) error {
	d := &headless{hub: h}
	if nativeDevice != nil {
		d.device = nativeDevice(h.path)
		if restore && d.device.mode() == "auto" {
			// Only the startup tray restores automatically. Reopening a locked
			// window always requires an explicit action.
			if err := d.restoreDevice(true); err != nil {
				log.Print("Saved sign-in unavailable; open the vault to sign in")
			}
		}
	}
	wake := make(chan struct{}, 1)
	h.Lock()
	h.launch = wake
	h.Unlock()
	var mu sync.Mutex
	var running *exec.Cmd
	stopped := false
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	restart := errRestartTray
	installed := func() {
		mu.Lock()
		defer mu.Unlock()
		if stopped {
			return
		}
		d.restartPending.Store(true)
		if running == nil {
			stopped = true
			cancel()
		}
	}
	var progress atomic.Value
	var checking atomic.Bool
	progress.Store("Not checked")
	check := func() string {
		if !checking.CompareAndSwap(false, true) {
			return "Update already in progress"
		}
		defer checking.Store(false)
		if d.restartPending.Load() {
			return "Update ready. Save any edits and close the vault to restart."
		}
		progress.Store("Checking for updates…")
		key, _ := hex.DecodeString(updatePublicKey)
		msg, err := updateWithProgress(key, installed, func(s string) { progress.Store(s) })
		if err != nil {
			progress.Store("Update failed: " + err.Error())
			return err.Error()
		}
		if d.restartPending.Load() {
			progress.Store("Ready · close vault to restart")
		} else {
			progress.Store("Up to date")
		}
		return msg
	}
	open := func() string {
		mu.Lock()
		defer mu.Unlock()
		if !stopped && running != nil {
			d.quick.Store(true)
			return ""
		}
		if stopped {
			return "The vault window is already open."
		}
		gui, err := vaultUI()
		if err != nil {
			return "Desktop interface unavailable."
		}
		in, err := gui.StdinPipe()
		if err != nil {
			return "Cannot open desktop input."
		}
		out, err := gui.StdoutPipe()
		if err != nil {
			in.Close()
			return "Cannot open desktop output."
		}
		if err = gui.Start(); err != nil {
			in.Close()
			out.Close()
			return "Cannot start the desktop interface."
		}
		d.quick.Store(true)
		running = gui
		go func() {
			if err := d.windowLoop(out, in); err != nil {
				_ = gui.Process.Kill()
			}
			in.Close()
			waitErr := gui.Wait()
			reopen := gui.ProcessState != nil && gui.ProcessState.ExitCode() == 42
			if waitErr != nil && !reopen {
				log.Print("Desktop interface exited unexpectedly")
			}
			d.Lock()
			if d.current != nil {
				d.reset()
			}
			d.Unlock()
			mu.Lock()
			running = nil
			if d.restartPending.Load() && !stopped {
				if reopen {
					restart = errRestartWindow
				}
				stopped = true
				cancel()
			}
			mu.Unlock()
		}()
		return ""
	}
	if startShortcut != nil {
		go startShortcut(ctx, func() { open() })
	}
	if show {
		if msg := open(); msg != "" {
			log.Print(msg)
		}
	}
	done := make(chan struct{})
	go func() {
		for {
			select {
			case <-done:
				return
			case <-wake:
				if msg := open(); msg != "" {
					log.Print(msg)
				}
			}
		}
	}()
	defer func() {
		close(done)
		mu.Lock()
		defer mu.Unlock()
		stopped = true
		if running != nil {
			_ = running.Process.Kill()
		}
	}()
	if releaseNumber(buildVersion) > 0 {
		go func() {
			for {
				log.Print(check())
				select {
				case <-ctx.Done():
					return
				case <-done:
					return
				case <-time.After(24 * time.Hour):
				}
			}
		}()
	}
	err := runTray(ctx, func(cmd string) string {
		if cmd == "summary" {
			status, _ := d.dispatch(controlRequest{Op: "status"})
			info := status.Output
			if info == "unlocked" {
				if s, ok := d.syncState.Load().(string); ok {
					info += " · " + s
				}
			}
			return strings.Join([]string{info, progress.Load().(string)}, "\n")
		}
		if cmd == "quick" {
			return open()
		}
		if cmd == "update" {
			if d.restartPending.Load() {
				return "Update ready. Close the vault to restart."
			}
			go check()
			return "Checking in the background. Open Status for progress."
		}
		if cmd == "desktop" {
			return open()
		}
		return h.control(cmd)
	})
	mu.Lock()
	defer mu.Unlock()
	if ctx.Err() != nil {
		return restart
	}
	stopped = true
	return err
}

var errRestartTray = errors.New("restart updated tray")
var errRestartWindow = errors.New("restart updated desktop")

func launchUpdate(show bool) error {
	path, err := installedPath()
	if err != nil {
		return err
	}
	// A software update must never act as a new OS sign-in.
	mode := "updated-tray"
	if show {
		mode = "desktop"
	}
	cmd := exec.Command(path, mode)
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}
