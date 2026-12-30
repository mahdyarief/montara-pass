package main

import (
	"runtime"
	"syscall"
	"time"
	"unsafe"

	"github.com/rodrigocfd/windigo/co"
	"github.com/rodrigocfd/windigo/win"
	"golang.org/x/sys/windows"
)

func dpapi(src []byte, protect bool) ([]byte, error) {
	if len(src) == 0 || len(src) > 65536 {
		return nil, errDevice
	}
	in := windows.DataBlob{Size: uint32(len(src)), Data: &src[0]}
	var out windows.DataBlob
	var err error
	if protect {
		err = windows.CryptProtectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptUnprotectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	if err != nil || out.Data == nil {
		return nil, errDevice
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	raw := unsafe.Slice(out.Data, out.Size)
	defer clear(raw)
	return append([]byte(nil), raw...), nil
}
func init() {
	nativeDevice = func(path string) *deviceStore {
		return &deviceStore{path: devicePath(path), protect: func(b []byte) ([]byte, error) { return dpapi(b, true) }, recoverKey: func(b []byte) ([]byte, error) { return dpapi(b, false) }, remove: func([]byte) error { return nil }, verify: windowsHello}
	}
}

var combase = windows.NewLazySystemDLL("combase.dll")

type inspectable struct{ methods *[10]uintptr }

func (o *inspectable) release() { syscall.SyscallN(o.methods[2], uintptr(unsafe.Pointer(o))) }

func hstring(s string) uintptr {
	data, err := windows.UTF16FromString(s)
	if err != nil {
		return 0
	}
	var h uintptr
	hr, _, _ := combase.NewProc("WindowsCreateString").Call(uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)-1), uintptr(unsafe.Pointer(&h)))
	if int32(hr) < 0 {
		return 0
	}
	return h
}

func windowsHello() error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	hr, _, _ := combase.NewProc("RoInitialize").Call(1)
	if int32(hr) < 0 {
		return errVerify
	}
	defer combase.NewProc("RoUninitialize").Call()
	// Own a top-level HWND on this thread. The WPF child never supplies
	// an assertion or an authorization result.
	hwnd, err := win.CreateWindowEx(co.WS_EX_TOOLWINDOW, win.ClassNameStr("STATIC"), "Montara Pass", co.WS_POPUP|co.WS_VISIBLE, win.POINT{}, win.SIZE{Cx: 1, Cy: 1}, 0, 0, 0, 0)
	if err != nil {
		return errVerify
	}
	defer hwnd.DestroyWindow()
	hwnd.SetForegroundWindow()
	class := hstring("Windows.Security.Credentials.UI.UserConsentVerifier")
	defer combase.NewProc("WindowsDeleteString").Call(class)
	message := hstring("Unlock Montara Pass")
	defer combase.NewProc("WindowsDeleteString").Call(message)
	if class == 0 || message == 0 {
		return errVerify
	}
	interop, _ := windows.GUIDFromString("{39E050C3-4E74-441A-8DC0-B81104DF949C}")
	var factory, op, info *inspectable
	hr, _, _ = combase.NewProc("RoGetActivationFactory").Call(class, uintptr(unsafe.Pointer(&interop)), uintptr(unsafe.Pointer(&factory)))
	if int32(hr) < 0 || factory == nil {
		return errVerify
	}
	defer factory.release()
	// IUserConsentVerifierInterop::RequestVerificationForWindowAsync
	// with IAsyncOperation<UserConsentVerificationResult>.
	resultIID, _ := windows.GUIDFromString("{FD596FFD-2318-558F-9DBE-D21DF43764A5}")
	hr, _, _ = syscall.SyscallN(factory.methods[6], uintptr(unsafe.Pointer(factory)), uintptr(hwnd), message, uintptr(unsafe.Pointer(&resultIID)), uintptr(unsafe.Pointer(&op)))
	if int32(hr) < 0 || op == nil {
		return errVerify
	}
	defer op.release()
	asyncIID, _ := windows.GUIDFromString("{00000036-0000-0000-C000-000000000046}")
	hr, _, _ = syscall.SyscallN(op.methods[0], uintptr(unsafe.Pointer(op)), uintptr(unsafe.Pointer(&asyncIID)), uintptr(unsafe.Pointer(&info)))
	if int32(hr) < 0 || info == nil {
		return errVerify
	}
	defer info.release()
	deadline := time.Now().Add(time.Minute)
	for hwnd.IsWindow() && time.Now().Before(deadline) {
		var msg win.MSG
		for win.PeekMessage(&msg, 0, 0, 0, co.PM_REMOVE) {
			win.DispatchMessage(&msg)
		}
		var status int32
		hr, _, _ = syscall.SyscallN(info.methods[7], uintptr(unsafe.Pointer(info)), uintptr(unsafe.Pointer(&status)))
		if int32(hr) < 0 || status > 1 {
			return errVerify
		}
		if status == 1 {
			var result int32 = -1
			hr, _, _ = syscall.SyscallN(op.methods[8], uintptr(unsafe.Pointer(op)), uintptr(unsafe.Pointer(&result)))
			if hr == 0 && result == 0 {
				return nil
			}
			return errVerify
		}
		time.Sleep(50 * time.Millisecond)
	}
	syscall.SyscallN(info.methods[9], uintptr(unsafe.Pointer(info))) // Cancel
	return errVerify
}
