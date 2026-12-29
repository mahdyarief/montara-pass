// Command montara-pass runs as either a foreground approval console or a
// Chromium stdio bridge. Only the console owns the shared, in-memory session.
package main

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"syscall"
	"time"
)

const name = "com.montara.pass"

var origin = regexp.MustCompile("^chrome-extension://[a-p]{32}/$")

func main() {
	syscall.Umask(0077)
	if err := run(os.Args[1:]); err != nil {
		log.Fatal(err)
	}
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

func run(args []string) error {
	if len(args) == 0 || (len(args) == 1 && args[0] == "setup") {
		return setup()
	}
	if len(args) >= 2 && args[0] == "install" {
		return install(args[1:])
	}
	if len(args) != 1 || (args[0] != "serve" && args[0] != "tray" && !origin.MatchString(args[0])) {
		return errors.New("usage: montara-pass install EXTENSION_ID [ID...] | setup | tray | serve")
	}
	path, err := socketPath(runtime.GOOS)
	if err != nil {
		return err
	}
	if args[0] == "serve" || args[0] == "tray" {
		return serve(path, args[0] == "tray")
	}
	conn, err := net.Dial("unix", path)
	if err != nil {
		return err
	}
	defer conn.Close()
	// Bind the persisted approval to the browser-supplied extension origin.
	hello, err := read(os.Stdin)
	if err != nil {
		return err
	}
	hello.Origin = args[0]
	if err = write(conn, hello); err != nil {
		return err
	}
	// The handshake uses a bounded write. The bridge may be idle for hours.
	if err := conn.SetWriteDeadline(time.Time{}); err != nil {
		return err
	}
	done := make(chan struct{}, 2)
	go func() { io.Copy(conn, os.Stdin); done <- struct{}{} }()
	go func() { io.Copy(os.Stdout, conn); done <- struct{}{} }()
	<-done
	return nil
}

func install(ids []string) error {
	origins := []string{}
	for _, id := range ids {
		s := "chrome-extension://" + id + "/"
		if !origin.MatchString(s) {
			return errors.New("invalid extension ID")
		}
		origins = append(origins, s)
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	config, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	body, err := json.MarshalIndent(map[string]any{"name": name, "description": "Montara Pass Desktop Agent", "type": "stdio", "path": exe, "allowed_origins": origins}, "", "  ")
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

func serve(path string, tray bool) error {
	// Serialize startup before removing a stale socket left by a crash.
	f, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	if syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		return errors.New("agent already running")
	}
	if info, e := os.Lstat(path); e == nil && info.Mode()&os.ModeSocket != 0 {
		if err := os.Remove(path); err != nil {
			return err
		}
	}
	l, err := net.Listen("unix", path)
	if err != nil {
		return err
	}
	defer l.Close()
	h, err := openHub()
	if err != nil {
		return err
	}
	go func() {
		for {
			c, e := l.Accept()
			if e != nil {
				return
			}
			go h.handle(c)
		}
	}()
	go func() {
		for range time.Tick(time.Second) {
			h.expire()
		}
	}()
	if tray {
		if releaseNumber(buildVersion) > 0 {
			go func() {
				for {
					if _, err := checkUpdate(); err != nil {
						log.Print(err)
					}
					time.Sleep(24 * time.Hour)
				}
			}()
		}
		return runTray(h.control)
	}
	fmt.Println("Enter the code shown in a trusted extension to approve it. Commands: list, lock, revoke CODE, quit")
	s := bufio.NewScanner(os.Stdin)
	for s.Scan() {
		cmd := strings.TrimSpace(s.Text())
		if cmd == "quit" {
			break
		}
		fmt.Println(h.control(cmd))
	}
	return s.Err()
}

func read(r io.Reader) (message, error) {
	var n uint32
	var m message
	if err := binary.Read(r, binary.NativeEndian, &n); err != nil {
		return m, err
	}
	if n == 0 || n > 65536 {
		return m, errors.New("invalid message length")
	}
	data := make([]byte, n)
	if _, err := io.ReadFull(r, data); err != nil {
		return m, err
	}
	err := json.Unmarshal(data, &m)
	return m, err
}

func write(c net.Conn, m message) error {
	data, err := json.Marshal(m)
	if err != nil {
		return err
	}
	c.SetWriteDeadline(time.Now().Add(time.Second))
	if err := binary.Write(c, binary.NativeEndian, uint32(len(data))); err != nil {
		return err
	}
	_, err = c.Write(data)
	return err
}

func (h *hub) control(cmd string) string {
	switch cmd {
	case "autostart on", "autostart off":
		if err := autostart(cmd == "autostart on"); err != nil {
			return err.Error()
		}
		return "Start at login: " + strings.TrimPrefix(cmd, "autostart ")
	case "update":
		msg, err := checkUpdate()
		if err != nil {
			return err.Error()
		}
		return msg
	default:
		return h.command(cmd)
	}
}
