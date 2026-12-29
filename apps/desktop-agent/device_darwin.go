package main

import (
	"runtime"
	"time"
	"unsafe"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"
)

// Use the login Keychain for non-sandboxed, locally built desktop binaries.
// Each enrollment has its own random account name. The encrypted session
// itself stays in the profile so token rotation is a single atomic rename.
const keyService = "com.montara.pass.device.v1"

type keychainAPI struct {
	add        func(uintptr, uint32, string, uint32, string, uint32, *byte, uintptr) int32
	find       func(uintptr, uint32, string, uint32, string, *uint32, *unsafe.Pointer, *uintptr) int32
	free       func(uintptr, unsafe.Pointer) int32
	deleteItem func(uintptr) int32
	release    func(uintptr)
}

func openKeychain() (*keychainAPI, error) {
	lib, err := purego.Dlopen("/System/Library/Frameworks/Security.framework/Security", purego.RTLD_NOW)
	if err != nil {
		return nil, errDevice
	}
	api := &keychainAPI{}
	for sym, target := range map[string]any{"SecKeychainAddGenericPassword": &api.add, "SecKeychainFindGenericPassword": &api.find, "SecKeychainItemFreeContent": &api.free, "SecKeychainItemDelete": &api.deleteItem, "CFRelease": &api.release} {
		address, e := purego.Dlsym(lib, sym)
		if e != nil {
			return nil, errDevice
		}
		purego.RegisterFunc(target, address)
	}
	return api, nil
}
func (k *keychainAPI) protect(key []byte) ([]byte, error) {
	id := newID()
	if k == nil || len(key) != 32 || k.add(0, uint32(len(keyService)), keyService, uint32(len(id)), id, 32, &key[0], 0) != 0 {
		return nil, errDevice
	}
	return []byte(id), nil
}
func (k *keychainAPI) lookup(handle []byte, remove bool) ([]byte, error) {
	if k == nil || !itemID.Match(handle) {
		return nil, errDevice
	}
	var n uint32
	var raw unsafe.Pointer
	var item uintptr
	var length *uint32
	var value *unsafe.Pointer
	if !remove {
		length = &n
		value = &raw
	}
	status := k.find(0, uint32(len(keyService)), keyService, uint32(len(handle)), string(handle), length, value, &item)
	if remove && status == -25300 {
		return nil, nil
	} // errSecItemNotFound
	if status != 0 || item == 0 {
		return nil, errDevice
	}
	defer k.release(item)
	if remove {
		if k.deleteItem(item) != 0 {
			return nil, errDevice
		}
		return nil, nil
	}
	defer k.free(0, raw)
	if n != 32 || raw == nil {
		return nil, errDevice
	}
	return append([]byte(nil), unsafe.Slice((*byte)(raw), 32)...), nil
}
func touchID() error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	lib, err := purego.Dlopen("/System/Library/Frameworks/LocalAuthentication.framework/LocalAuthentication", purego.RTLD_NOW)
	if err != nil {
		return errVerify
	}
	defer purego.Dlclose(lib)
	sel := objc.RegisterName
	pool := objc.ID(objc.GetClass("NSAutoreleasePool")).Send(sel("new"))
	defer pool.Send(sel("drain"))
	ctx := objc.ID(objc.GetClass("LAContext")).Send(sel("new"))
	if ctx == 0 {
		return errVerify
	}
	defer ctx.Send(sel("release"))
	defer ctx.Send(sel("invalidate"))
	// LAPolicyDeviceOwnerAuthenticationWithBiometrics. No password fallback.
	if !objc.Send[bool](ctx, sel("canEvaluatePolicy:error:"), 1, uintptr(0)) {
		return errVerify
	}
	str := func(s string) objc.ID {
		return objc.ID(objc.GetClass("NSString")).Send(sel("stringWithUTF8String:"), s)
	}
	ctx.Send(sel("setLocalizedFallbackTitle:"), str(""))
	result := make(chan bool, 1)
	reply := objc.NewBlock(func(_ objc.Block, ok bool, _ objc.ID) { result <- ok })
	defer reply.Release()
	ctx.Send(sel("evaluatePolicy:localizedReason:reply:"), 1, str("Unlock Montara Pass"), reply)
	select {
	case ok := <-result:
		if ok {
			return nil
		}
	case <-time.After(time.Minute):
	}
	return errVerify
}
func init() {
	nativeDevice = func(path string) *deviceStore {
		k, _ := openKeychain()
		return &deviceStore{path: devicePath(path), protect: k.protect, recoverKey: func(h []byte) ([]byte, error) { return k.lookup(h, false) }, remove: func(h []byte) error { _, err := k.lookup(h, true); return err }, verify: touchID}
	}
}
