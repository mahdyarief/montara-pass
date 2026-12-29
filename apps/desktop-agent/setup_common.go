package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

func setupAgent(ids []string) error { return installAgent(ids, true) }
func installAgent(ids []string, start bool) error {
	if len(ids) == 0 {
		return errors.New("enter a trusted extension ID")
	}
	for _, id := range ids {
		if !origin.MatchString("chrome-extension://" + id + "/") {
			return errors.New("each extension ID must contain exactly 32 letters from a to p")
		}
	}
	binary, err := prepareSetup()
	if err != nil {
		return err
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	src, err := os.Open(self)
	if err != nil {
		return err
	}
	defer src.Close()
	// Windows cannot replace an executable while it is running.
	if runtime.GOOS != "windows" || !strings.EqualFold(self, binary) {
		if err := setupWrite(binary, src, 0700); err != nil {
			return err
		}
	}
	if out, err := exec.Command(binary, append([]string{"install"}, ids...)...).CombinedOutput(); err != nil {
		return fmt.Errorf("browser setup failed (%w) %s", err, out)
	}
	if err := registerApplication(binary); err != nil {
		return err
	}
	if err := autostart(start); err != nil {
		return err
	}
	cmd := exec.Command(binary, "desktop")
	cmd.SysProcAttr = trayProcAttr
	if err := cmd.Start(); err != nil {
		return err
	}
	// Catch startup failures before closing the setup UI.
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			return fmt.Errorf("installed but could not start tray (%w)", err)
		}
	case <-time.After(time.Second):
	}
	return nil
}

// Replace by rename so an existing executable may still be running.
func setupWrite(path string, src io.Reader, mode os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".montara-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = io.Copy(f, src)
	if closeErr := f.Close(); err != nil {
		return err
	} else if closeErr != nil {
		return closeErr
	}
	if err := os.Chmod(f.Name(), mode); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}
