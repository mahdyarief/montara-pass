"""Exercise the actual installer in a disposable GitHub-hosted Windows user."""
import ctypes
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time


def click(proc, caption, button, previous=None):
    ui = ctypes.windll.user32
    ui.FindWindowW.restype = ctypes.c_void_p
    for _ in range(300):
        if proc.poll() is not None:
            raise RuntimeError(f"Setup ended early ({proc.returncode})")
        hwnd = ui.FindWindowW("#32770", caption)
        if hwnd and hwnd != previous:
            pid = ctypes.c_ulong()
            ui.GetWindowThreadProcessId(ctypes.c_void_p(hwnd), ctypes.byref(pid))
            if pid.value == proc.pid:
                time.sleep(0.3)
                # TDM_CLICK_BUTTON
                assert ui.PostMessageW(ctypes.c_void_p(hwnd), 0x0400 + 102, button, 0)
                return hwnd
        time.sleep(0.1)
    raise RuntimeError("Missing dialog " + caption)


def run(home):
    import winreg
    root = winreg.HKEY_CURRENT_USER
    uninstall = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\MontaraPass"
    startup = r"Software\Microsoft\Windows\CurrentVersion\Run"
    env = dict(os.environ, LOCALAPPDATA=home)
    folder = Path(home, "MontaraPass")
    exe = folder / "montara-pass.exe"
    with subprocess.Popen([Path("montara-pass.exe").resolve()], env=env) as proc:
        first = click(proc, "Montara Pass Setup", 101)
        click(proc, "Montara Pass Setup", 1, first)
        assert proc.wait(timeout=10) == 0
    assert exe.is_file()
    manifest = json.loads((folder / "com.montara.pass.json").read_text())
    assert manifest["allowed_origins"] == ["chrome-extension://homhaaihiipdhiajfodojkenmincopfm/"]
    with winreg.OpenKey(root, uninstall) as key:
        assert winreg.QueryValueEx(key, "UninstallString")[0] == f'"{exe}" uninstall'
    with winreg.OpenKey(root, startup) as key:
        assert winreg.QueryValueEx(key, "Montara Pass")[0] == f'"{exe}" tray'
    subprocess.run(["powershell.exe", "-NoProfile", "-Command", """
        $link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Montara Pass.lnk'
        if (!(Test-Path -LiteralPath $link)) { exit 1 }
        $tray = Get-Process montara-pass | Where-Object { $_.Path -eq $env:TEST_AGENT }
        if (!$tray) { exit 2 }
        $tray | Stop-Process -Force
    """], env=dict(env, TEST_AGENT=str(exe)), check=True, timeout=20)
    with subprocess.Popen([exe, "uninstall"], env=env) as proc:
        click(proc, "Montara Pass", 101)
        assert proc.wait(timeout=10) == 0
    for _ in range(150):
        if not exe.exists():
            break
        time.sleep(0.1)
    assert not exe.exists()
    try:
        winreg.OpenKey(root, uninstall)
    except FileNotFoundError:
        return
    raise RuntimeError("Uninstall entry remains")


if __name__ == "__main__":
    if os.getenv("RUNNER_ENVIRONMENT") != "github-hosted" or os.getenv("GITHUB_ACTIONS") != "true":
        raise SystemExit("Use only on disposable GitHub runners")
    with tempfile.TemporaryDirectory() as home:
        run(home)
