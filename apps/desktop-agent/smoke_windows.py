"""Exercise the Windows GUI binary with redirected stdio and synthetic pairings."""
from contextlib import contextmanager, ExitStack, suppress
import json
import os
from pathlib import Path
import secrets
import struct
import subprocess
import tempfile
from threading import Timer
import time


binary = Path("montara-pass.exe").resolve()
extension = "abcdefghijklmnop" * 2
origin = f"chrome-extension://{extension}/"


def check_install(env):
    # LOCALAPPDATA isolates files, but HKCU is shared. Only install on disposable CI.
    import winreg

    def remove_host(key):
        with suppress(FileNotFoundError):
            winreg.DeleteKey(winreg.HKEY_CURRENT_USER, key)

    manifest = Path(env["LOCALAPPDATA"], "MontaraPass", "com.montara.pass.json")
    browsers = (r"Google\Chrome", "Chromium", r"Microsoft\Edge", r"BraveSoftware\Brave-Browser")
    keys = [rf"Software\{browser}\NativeMessagingHosts\com.montara.pass" for browser in browsers]
    with ExitStack() as cleanup:
        for key in keys:
            try:
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key):
                    raise RuntimeError("Refusing to overwrite a registered native host")
            except FileNotFoundError:
                cleanup.callback(remove_host, key)
        subprocess.run([binary, "install", extension], env=env, check=True,
                       stdout=subprocess.DEVNULL, timeout=15)
        for key in keys:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as handle:
                value, kind = winreg.QueryValueEx(handle, "")
                assert kind == winreg.REG_SZ and Path(value) == manifest
        host = json.loads(manifest.read_text(encoding="utf-8"))
        assert host["name"] == "com.montara.pass" and host["type"] == "stdio"
        assert host["allowed_origins"] == [origin]
        assert Path(host["path"]) == binary


@contextmanager
def process(env, *args):
    with subprocess.Popen([binary, *args], env=env, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE) as child:
        # Bound blocking pipe reads even when the host never sends a frame.
        timeout = Timer(30, child.kill)
        timeout.start()
        try:
            yield child
            child.stdin.close()
            assert child.wait(timeout=5) == 0
        finally:
            timeout.cancel()
            if child.poll() is None:
                child.kill()


def send(peer, **message):
    data = json.dumps(message).encode()
    peer.stdin.write(struct.pack("<I", len(data)) + data)
    peer.stdin.flush()


def receive(peer, expected):
    size, = struct.unpack("<I", peer.stdout.read(4))
    assert 0 < size <= 65536
    message = json.loads(peer.stdout.read(size))
    assert message["type"] == expected
    return message


def approve(agent, peer, ticket):
    send(peer, type="join", scope="test", ticket=ticket)
    code = receive(peer, "pending")["code"]
    agent.stdin.write(code.encode() + b"\n")
    agent.stdin.flush()
    assert agent.stdout.readline().strip() == b"Approved"
    return receive(peer, "ready")["epoch"]


def check_bridge(env):
    args = (origin, "--parent-window=0")
    tickets = [secrets.token_hex(32) for _ in range(2)]
    with process(env, "serve") as agent:
        assert agent.stdout.readline().startswith(b"Enter")
        with process(env, *args) as first, process(env, *args) as second:
            epoch = approve(agent, first, tickets[0])
            assert approve(agent, second, tickets[1]) == epoch
            # An idle bridge must survive the one-second handshake write deadline.
            time.sleep(1.1)
            send(first, type="lock", epoch=epoch)
            for peer in (first, second):
                assert receive(peer, "lock")["epoch"] == epoch + 1

    # Restart to verify the pairing was persisted and needs no second approval.
    with process(env, "serve") as agent:
        assert agent.stdout.readline().startswith(b"Enter")
        with process(env, *args) as peer:
            send(peer, type="join", scope="test", ticket=tickets[0])
            receive(peer, "ready")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as home:
        env = dict(os.environ, LOCALAPPDATA=home, APPDATA=home, USERPROFILE=home, HOME=home)
        if env.get("GITHUB_ACTIONS") == "true" and env.get("RUNNER_ENVIRONMENT") == "github-hosted":
            check_install(env)
        check_bridge(env)
