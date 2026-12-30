// Command montara-pass provides a local session hub, Chromium stdio bridge
// and Linux headless controls. Only the hub retains an unlocked session.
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
	"regexp"
	"runtime"
	"strings"
	"time"
)

const name = "com.montara.pass"

var parentWindow = regexp.MustCompile("^--parent-window=[0-9]+$")
var origin = regexp.MustCompile("^chrome-extension://[a-p]{32}/$")

func main() {
	restrictFiles()
	err := run(os.Args[1:])
	// runAgent has released the exclusive listener before the new process starts.
	if err == errRestartTray || err == errRestartWindow {
		err = launchUpdate(err == errRestartWindow)
	}
	if err != nil {
		log.Fatal(err)
	}
}

var platformCommand func([]string) error

func run(args []string) error {
	if platformCommand != nil && len(args) > 0 && ((runtime.GOOS == "windows" && args[0] == "uninstall") || args[0] == "daemon" || args[0] == "service" || args[0] == "vault" || args[0] == "--help") {
		return platformCommand(args)
	}
	if len(args) == 0 || (len(args) == 1 && args[0] == "setup") {
		return setup()
	}
	if len(args) >= 2 && args[0] == "install" {
		return install(args[1:])
	}
	if runtime.GOOS == "windows" && len(args) == 2 && origin.MatchString(args[0]) && parentWindow.MatchString(args[1]) {
		args = args[:1]
	}
	if len(args) == 1 && args[0] == "updated-tray" {
		return runAgent(func(h *hub) error { return desktopTray(h, false, false) })
	}
	if len(args) == 1 && args[0] == "desktop" {
		if c, e := connectAgent(); e == nil {
			defer c.Close()
			c.SetReadDeadline(time.Now().Add(3 * time.Second))
			if err := write(c, message{Type: "desktop"}); err != nil {
				return err
			}
			if reply, err := read(c); err != nil || reply.Type != "ok" {
				return errors.New("stop the existing non-desktop agent first")
			}
			return nil
		}
		return runAgent(func(h *hub) error { return desktopTray(h, true, false) })
	}
	if len(args) != 1 || (args[0] != "serve" && args[0] != "tray" && !origin.MatchString(args[0])) {
		return errors.New("usage: montara-pass install EXTENSION_ID [ID...] | setup | desktop | tray | serve")
	}
	if args[0] == "serve" || args[0] == "tray" {
		return serve(args[0] == "tray")
	}
	conn, err := connectAgent()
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
	body, err := json.MarshalIndent(map[string]any{"name": name, "description": "Montara Pass Desktop Agent", "type": "stdio", "path": exe, "allowed_origins": origins}, "", "  ")
	if err != nil {
		return err
	}
	return registerHost(body)
}

func serve(tray bool) error {
	return runAgent(func(h *hub) error { return console(h, tray) })
}

func runAgent(frontend func(*hub) error) error {
	l, closeAgent, err := listenAgent()
	if err != nil {
		return err
	}
	defer closeAgent()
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
	return frontend(h)
}

func console(h *hub, tray bool) error {
	if tray {
		return desktopTray(h, false, true)
	}
	return terminal(h)
}
func terminal(h *hub) error {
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
