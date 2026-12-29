//go:build !windows

package main

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
)

func restrictFiles() { syscall.Umask(0077) }
func installedPath() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".local", "bin", "montara-pass"), nil
}
func agentConfig() (string, error) {
	dir, err := os.UserConfigDir()
	return filepath.Join(dir, name), err
}
func privateConfig(info os.FileInfo) bool {
	return info.Mode().Perm()&0077 == 0 && int(info.Sys().(*syscall.Stat_t).Uid) == os.Getuid()
}
func lockFile(file *os.File) error {
	return syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
}
func connectAgent() (net.Conn, error) {
	path, err := socketPath(runtime.GOOS)
	if err != nil {
		return nil, err
	}
	return net.Dial("unix", path)
}

// Finder-launched browsers and shells may have different temporary
// directories. Use a stable short path within the macOS user's home.
func socketPath(platform string) (string, error) {
	dir := os.Getenv("XDG_RUNTIME_DIR")
	if platform == "darwin" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		if !filepath.IsAbs(home) {
			return "", errors.New("need an absolute home path")
		}
		dir = filepath.Join(home, ".montara-pass")
		if err := os.Mkdir(dir, 0700); err != nil && !os.IsExist(err) {
			return "", err
		}
	}
	info, err := os.Lstat(dir)
	if err != nil || !filepath.IsAbs(dir) || !info.IsDir() || info.Mode().Perm()&0077 != 0 || int(info.Sys().(*syscall.Stat_t).Uid) != os.Getuid() {
		return "", errors.New("need a private runtime directory owned by this user")
	}
	path := filepath.Join(dir, name+".sock")
	if platform == "darwin" && len(path) >= 104 {
		return "", errors.New("home path too long for the macOS agent socket")
	}
	return path, nil
}

func browsers(platform string) []string {
	if platform == "darwin" {
		return []string{"Google/Chrome", "Chromium", "BraveSoftware/Brave-Browser", "Microsoft Edge"}
	}
	return []string{"google-chrome", "chromium", "BraveSoftware/Brave-Browser", "microsoft-edge"}
}

func registerHost(body []byte) error {
	config, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	for _, browser := range browsers(runtime.GOOS) {
		dir := filepath.Join(config, browser, "NativeMessagingHosts")
		if err := os.MkdirAll(dir, 0700); err != nil {
			return err
		}
		path := filepath.Join(dir, name+".json")
		if err := os.WriteFile(path, body, 0600); err != nil {
			return err
		}
		fmt.Println(path)
	}
	return nil
}

func listenAgent() (net.Listener, func(), error) {
	path, err := socketPath(runtime.GOOS)
	if err != nil {
		return nil, nil, err
	}
	// Serialize startup before removing a stale socket left by a crash.
	f, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, nil, err
	}
	keep := false
	defer func() {
		if !keep {
			f.Close()
		}
	}()
	if lockFile(f) != nil {
		return nil, nil, errors.New("agent already running")
	}
	if info, e := os.Lstat(path); e == nil && info.Mode()&os.ModeSocket != 0 {
		if err := os.Remove(path); err != nil {
			return nil, nil, err
		}
	}
	l, err := net.Listen("unix", path)
	if err != nil {
		return nil, nil, err
	}
	keep = true
	return l, func() { l.Close(); f.Close() }, nil
}
