package main

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"time"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

func restrictFiles()                      {} // LocalAppData inherits the profile ACL, not a Unix umask.
func privateConfig(info os.FileInfo) bool { return info.Mode()&os.ModeSymlink == 0 }
func agentConfig() (string, error) {
	root := os.Getenv("LOCALAPPDATA")
	if !filepath.IsAbs(root) {
		return "", errors.New("LOCALAPPDATA is unavailable")
	}
	return filepath.Join(root, "MontaraPass"), nil
}
func installedPath() (string, error) {
	dir, err := agentConfig()
	return filepath.Join(dir, "montara-pass.exe"), err
}

func registerHost(body []byte) error {
	dir, err := agentConfig()
	if err != nil {
		return err
	}
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	path := filepath.Join(dir, name+".json")
	if err = os.WriteFile(path, body, 0600); err != nil {
		return err
	}
	for _, browser := range []string{`Google\Chrome`, `Chromium`, `Microsoft\Edge`, `BraveSoftware\Brave-Browser`} {
		sub := `Software\` + browser + `\NativeMessagingHosts\` + name
		k, _, err := registry.CreateKey(registry.CURRENT_USER, sub, registry.SET_VALUE)
		if err != nil {
			return err
		}
		err = k.SetStringValue("", path)
		k.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

// The session ID keeps separate logins on a multi-user machine independent.
func pipeID() (string, *windows.SID, error) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return "", nil, err
	}
	var session uint32
	if err = windows.ProcessIdToSessionId(windows.GetCurrentProcessId(), &session); err != nil {
		return "", nil, err
	}
	sid := user.User.Sid
	return fmt.Sprintf(`\\.\pipe\%s-%s-%d`, name, sid.String(), session), sid, nil
}

func listenAgent() (net.Listener, func(), error) {
	path, sid, err := pipeID()
	if err != nil {
		return nil, nil, err
	}
	// winio also rejects remote clients and requires an exclusive first instance.
	sddl := "O:" + sid.String() + "D:P(A;;GA;;;" + sid.String() + ")S:(ML;;NW;;;ME)"
	l, err := winio.ListenPipe(path, &winio.PipeConfig{SecurityDescriptor: sddl})
	if err != nil {
		return nil, nil, err
	}
	return l, func() { l.Close() }, nil
}

func connectAgent() (net.Conn, error) {
	path, sid, err := pipeID()
	if err != nil {
		return nil, err
	}
	timeout := 2 * time.Second
	c, err := winio.DialPipe(path, &timeout)
	if err != nil {
		return nil, err
	}
	// Check the actual pipe handle before sending a pairing capability. A
	// predictable pipe name alone cannot authenticate the local listener.
	handle, ok := c.(interface{ Fd() uintptr })
	if ok {
		sd, e := windows.GetSecurityInfo(windows.Handle(handle.Fd()), windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION)
		if e == nil {
			owner, _, e := sd.Owner()
			if e == nil && owner != nil && owner.Equals(sid) {
				return c, nil
			}
		}
	}
	c.Close()
	return nil, errors.New("desktop pipe owner mismatch")
}

func lockFile(f *os.File) error {
	return windows.LockFileEx(windows.Handle(f.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &windows.Overlapped{})
}
