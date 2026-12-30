package main

import (
	"context"
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"
)

func init() { startShortcut = windowsSearch }

func windowsSearch(ctx context.Context, open func()) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	user := windows.NewLazySystemDLL("user32.dll")
	// MOD_NOREPEAT | MOD_CONTROL | MOD_SHIFT, VK_SPACE
	if ok, _, _ := user.NewProc("RegisterHotKey").Call(0, 1, 0x4006, 0x20); ok == 0 {
		return
	}
	defer user.NewProc("UnregisterHotKey").Call(0, 1)
	thread := windows.GetCurrentThreadId()
	stop := context.AfterFunc(ctx, func() { user.NewProc("PostThreadMessageW").Call(uintptr(thread), 0x12, 0, 0) })
	defer stop()
	var msg struct {
		window              uintptr
		message             uint32
		wparam, lparam      uintptr
		time, x, y, private uint32
	}
	get := user.NewProc("GetMessageW")
	for ctx.Err() == nil {
		r, _, _ := get.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(r) <= 0 {
			return
		}
		if msg.message == 0x312 && msg.wparam == 1 {
			open()
		}
	}
}
