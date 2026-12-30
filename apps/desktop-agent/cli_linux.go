package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"

	"golang.org/x/term"
)

const usage = `montara-pass daemon [--auto-unlock]
montara-pass service seal HTTPS_API_URL EMAIL [HTTPS_APP_URL]
montara-pass vault resume
montara-pass service install | remove
montara-pass vault unlock HTTPS_API_URL EMAIL [HTTPS_APP_URL]
montara-pass vault status | lock | logout | update | profiles | forget --yes
montara-pass vault approve CODE | revoke CODE
montara-pass vault list [NAME_FILTER]
montara-pass vault get UUID name|username|url|notes|password
montara-pass vault add NAME USERNAME [URL]
montara-pass vault passwd UUID
montara-pass vault trash UUID --yes`

func init() { platformCommand = linuxCommand }

func prompt(label string) ([]byte, error) {
	tty, err := os.OpenFile("/dev/tty", os.O_RDWR, 0)
	if err != nil {
		return nil, errors.New("a private terminal is required; use ssh -t")
	}
	defer tty.Close()
	fmt.Fprint(tty, label, ": ")
	value, err := term.ReadPassword(int(tty.Fd()))
	fmt.Fprintln(tty)
	if err != nil || len(value) == 0 || len(value) > 8192 {
		return nil, errors.New("invalid secret input")
	}
	return value, nil
}

func linuxCommand(args []string) error {
	if args[0] == "--help" {
		fmt.Println(usage)
		return nil
	}
	if len(args) == 2 && args[0] == "daemon" && args[1] == "--auto-unlock" {
		return automaticDaemon()
	}
	if (len(args) == 4 || len(args) == 5) && args[0] == "service" && args[1] == "seal" {
		return sealCredentials(args[2:])
	}
	if len(args) == 1 && args[0] == "daemon" {
		return runAgent(daemon)
	}
	if len(args) == 2 && args[0] == "service" {
		return service(args[1])
	}
	bad := errors.New(usage)
	if len(args) < 2 || args[0] != "vault" {
		return bad
	}
	q := controlRequest{Op: args[1]}
	a := args[2:]
	if len(a) > 0 {
		q.Value = a[0]
	}
	switch q.Op {
	case "unlock":
		if len(a) != 2 && len(a) != 3 {
			return bad
		}
		status, err := callDaemon(controlRequest{Op: "status"})
		if err != nil {
			return err
		}
		if status.Output != "locked" {
			return errors.New("already unlocked; lock first")
		}
		api := strings.TrimRight(a[0], "/")
		s := &loginSession{API: api, App: api}
		if len(a) == 3 {
			s.App = strings.TrimRight(a[2], "/")
		}
		if err = s.signIn(a[1], prompt); err != nil {
			if s.Access != "" {
				_ = s.signOut()
			}
			return err
		}
		q.Session = s
		q.Epoch = status.Epoch
	case "update":
		if len(a) != 0 {
			return bad
		}
		msg, err := checkUpdate()
		if err == nil {
			fmt.Println(msg)
		}
		return err
	case "status", "profiles", "lock", "logout", "resume":
		if len(a) != 0 {
			return bad
		}
	case "list":
		if len(a) > 1 {
			return bad
		}
	case "approve", "revoke":
		if len(a) != 1 {
			return bad
		}
	case "forget":
		if len(a) != 1 || a[0] != "--yes" {
			return bad
		}
	case "trash":
		if len(a) != 2 || a[1] != "--yes" {
			return bad
		}
	case "get":
		if len(a) != 2 {
			return bad
		}
		q.Field = a[1]
	case "add", "passwd":
		if q.Op == "add" {
			if len(a) < 2 || len(a) > 3 || strings.TrimSpace(a[0]) == "" {
				return bad
			}
			q.Username = a[1]
			if len(a) == 3 {
				q.URL = a[2]
			}
		} else if len(a) != 1 || !itemID.MatchString(a[0]) {
			return bad
		}
		password, err := prompt("New item password")
		if err != nil {
			return err
		}
		q.Password = string(password)
		clear(password)
	default:
		return bad
	}
	result, err := callDaemon(q)
	if err != nil {
		if q.Session != nil {
			_ = q.Session.signOut()
		}
		return err
	}
	if q.Op == "get" {
		if term.IsTerminal(int(os.Stdout.Fd())) {
			fmt.Println(strconv.Quote(result.Output))
		} else {
			fmt.Print(result.Output)
		}
	} else if q.Op == "list" {
		fmt.Print(result.Output)
	} else {
		fmt.Println(result.Output)
	}
	return nil
}

const unit = `[Unit]
Description=Montara Pass headless agent

[Service]
ExecStart="%h/.local/bin/montara-pass" daemon
Restart=on-failure
RestartSec=5
UMask=0077
LimitCORE=0
NoNewPrivileges=yes

[Install]
WantedBy=default.target
`

func service(action string) error {
	dir, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	path := filepath.Join(dir, "systemd", "user", "montara-pass.service")
	run := func(args ...string) error {
		cmd := exec.Command("systemctl", append([]string{"--user"}, args...)...)
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		return cmd.Run()
	}
	current, e := os.ReadFile(path)
	if e != nil && !os.IsNotExist(e) {
		return e
	}
	if e == nil && string(current) != unit {
		return errors.New("existing service is managed separately")
	}
	switch action {
	case "install":
		if c, e := connectAgent(); e == nil {
			c.Close()
			return errors.New("quit the existing agent before installation")
		}
		dest, e := installedPath()
		if e != nil {
			return e
		}
		self, e := os.Executable()
		if e != nil {
			return e
		}
		if self != dest {
			f, e := os.Open(self)
			if e != nil {
				return e
			}
			defer f.Close()
			if e = setupWrite(dest, f, 0700); e != nil {
				return e
			}
		}
		if e = setupWrite(path, strings.NewReader(unit), 0600); e != nil {
			return e
		}
		if e = run("daemon-reload"); e != nil {
			return e
		}
		return run("enable", "--now", "montara-pass.service")
	case "remove":
		if os.IsNotExist(e) {
			return nil
		}
		if e = run("disable", "--now", "montara-pass.service"); e != nil {
			return e
		}
		if e = os.Remove(path); e != nil {
			return e
		}
		return run("daemon-reload")
	}
	return errors.New(usage)
}
