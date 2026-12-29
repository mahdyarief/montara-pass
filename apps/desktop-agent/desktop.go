package main

import (
	"log"
	"os/exec"
	"sync"
)

// Only the tray process creates the UI and its private pipes. Reopening the
// launcher sends a wakeup, never credentials or a vault operation.
func desktopTray(h *hub, show bool) error {
	d := &headless{hub: h}
	if nativeDevice != nil {
		d.device = nativeDevice(h.path)
		if !show && d.device.mode() == "auto" {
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
	open := func() string {
		mu.Lock()
		defer mu.Unlock()
		if stopped || running != nil {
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
		running = gui
		go func() {
			if err := d.windowLoop(out, in); err != nil {
				_ = gui.Process.Kill()
			}
			in.Close()
			if gui.Wait() != nil {
				log.Print("Desktop interface exited unexpectedly")
			}
			d.Lock()
			if d.current != nil {
				d.reset()
			}
			d.Unlock()
			mu.Lock()
			running = nil
			mu.Unlock()
		}()
		return ""
	}
	if show {
		wake <- struct{}{}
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
	return runTray(func(cmd string) string {
		if cmd == "desktop" {
			return open()
		}
		return h.control(cmd)
	})
}
