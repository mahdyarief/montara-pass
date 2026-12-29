package main

import (
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

func controlPath() (string, error) {
	path, err := socketPath("linux")
	return path + ".ctl", err
}
func sameUser(c *net.UnixConn) bool {
	rc, err := c.SyscallConn()
	if err != nil {
		return false
	}
	ok := false
	err = rc.Control(func(fd uintptr) {
		u, e := unix.GetsockoptUcred(int(fd), unix.SOL_SOCKET, unix.SO_PEERCRED)
		ok = e == nil && int(u.Uid) == os.Getuid()
	})
	return err == nil && ok
}

func daemon(h *hub) error {
	d := &headless{hub: h}
	return serveControls(d.dispatch)
}

func serveControls(dispatch func(controlRequest) (controlResult, error)) error {
	path, err := controlPath()
	if err != nil {
		return err
	}
	// The caller holds the instance lock.
	if info, e := os.Lstat(path); e == nil && info.Mode()&os.ModeSocket != 0 {
		if err = os.Remove(path); err != nil {
			return err
		}
	}
	l, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		return err
	}
	defer l.Close()

	slots := make(chan struct{}, 16)
	for {
		c, e := l.AcceptUnix()
		if e != nil {
			return e
		}
		select {
		case slots <- struct{}{}:
			go func() {
				defer func() { <-slots }()
				defer c.Close()
				if !sameUser(c) {
					return
				}
				c.SetDeadline(time.Now().Add(90 * time.Second))
				var q controlRequest
				if json.NewDecoder(io.LimitReader(c, 128<<10)).Decode(&q) != nil {
					return
				}
				result, e := dispatch(q)
				if e != nil {
					result = controlResult{Error: e.Error()}
				}
				_ = json.NewEncoder(c).Encode(result)
			}()
		default:
			c.Close()
		}
	}
}

func callDaemon(q controlRequest) (controlResult, error) {
	var r controlResult
	path, e := controlPath()
	if e != nil {
		return r, e
	}
	c, e := net.DialTimeout("unix", path, time.Second)
	if e != nil {
		return r, errors.New("agent unavailable; start montara-pass daemon or the user service")
	}
	defer c.Close()
	if !sameUser(c.(*net.UnixConn)) {
		return r, errors.New("agent owner mismatch")
	}
	c.SetDeadline(time.Now().Add(90 * time.Second))
	if e = json.NewEncoder(c).Encode(q); e != nil {
		return r, e
	}
	if e = json.NewDecoder(io.LimitReader(c, 32<<20)).Decode(&r); e != nil {
		return r, errors.New("agent disconnected")
	}
	if r.Error != "" {
		return r, errors.New(strings.TrimSpace(r.Error))
	}
	return r, nil
}
