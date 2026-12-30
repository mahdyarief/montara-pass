package main

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"os/exec"
	"runtime"

	"github.com/ebitengine/purego"
)

// Carbon needs the process main thread. Keep it isolated from the AppKit
// tray and exit on EOF when the parent goes away.
func init() {
	if len(os.Args) == 2 && os.Args[1] == "search-hotkey" {
		runtime.LockOSThread()
		listenForSearch()
		os.Exit(0)
	}
	startShortcut = func(ctx context.Context, open func()) {
		path, err := os.Executable()
		if err != nil {
			return
		}
		child := exec.CommandContext(ctx, path, "search-hotkey")
		hold, err := child.StdinPipe()
		if err != nil {
			return
		}
		defer hold.Close()
		out, err := child.StdoutPipe()
		if err != nil {
			return
		}
		if child.Start() != nil {
			return
		}
		scan := bufio.NewScanner(out)
		for scan.Scan() {
			if scan.Text() == "search" {
				open()
			}
		}
		_ = child.Wait()
	}
}

func listenForSearch() {
	go func() { var b [1]byte; _, _ = os.Stdin.Read(b[:]); os.Exit(0) }()
	lib, err := purego.Dlopen("/System/Library/Frameworks/Carbon.framework/Carbon", purego.RTLD_NOW)
	if err != nil {
		return
	}
	var target func() uintptr
	var register func(uint32, uint32, uint64, uintptr, uint32, *uintptr) int32
	var receive func(uint32, *[2]uint32, float64, bool, *uintptr) int32
	var release func(uintptr)
	for name, fn := range map[string]any{"GetApplicationEventTarget": &target, "RegisterEventHotKey": &register, "ReceiveNextEvent": &receive, "ReleaseEvent": &release} {
		addr, e := purego.Dlsym(lib, name)
		if e != nil {
			return
		}
		purego.RegisterFunc(fn, addr)
	}
	// Command+Shift+Space. EventHotKeyID is two packed UInt32s.
	var ref uintptr
	if register(49, 0x300, 0x14d504153, target(), 0, &ref) != 0 {
		return
	}
	filter := [2]uint32{0x6b657962, 5} // kEventClassKeyboard, kEventHotKeyPressed
	for {
		var event uintptr
		if receive(1, &filter, -1, true, &event) != 0 {
			return
		}
		release(event)
		fmt.Println("search")
	}
}
