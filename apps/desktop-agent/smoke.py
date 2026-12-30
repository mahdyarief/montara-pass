"""Exercise the packaged console and native bridge without a browser or real vault."""
import json
import os
from pathlib import Path
import signal
import struct
import subprocess
import sys
import tempfile
import time

signal.alarm(20)
binary = Path("dist/montara-pass").resolve()
extension = "abcdefghijklmnop" * 2
origin = f"chrome-extension://{extension}/"


def receive(stream):
    size, = struct.unpack("=I", stream.read(4))
    return json.loads(stream.read(size))


with tempfile.TemporaryDirectory(dir="/tmp") as home:
    env = dict(os.environ, HOME=home, XDG_RUNTIME_DIR=home, XDG_CONFIG_HOME="")
    subprocess.run([binary, "install", extension], env=env, check=True)
    chrome = ("Library/Application Support/Google/Chrome" if sys.platform == "darwin"
              else ".config/google-chrome")
    manifest = Path(home, chrome, "NativeMessagingHosts/com.montara.pass.json")
    host = json.loads(manifest.read_text())
    assert host["allowed_origins"] == [origin]
    pipes = dict(env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    with subprocess.Popen([binary, "serve"], **pipes) as agent:
        assert agent.stdout.readline().startswith(b"Enter")
        with subprocess.Popen([host["path"], origin], **pipes) as bridge:
            data = b'{"type":"join","scope":"test"}'
            bridge.stdin.write(struct.pack("=I", len(data)) + data)
            bridge.stdin.flush()
            pending = receive(bridge.stdout)
            assert pending["type"] == "pending"
            agent.stdin.write(pending["code"].encode() + b"\nlock\n")
            agent.stdin.flush()
            assert receive(bridge.stdout)["type"] == "ready"
            assert receive(bridge.stdout)["type"] == "lock"
            # No handshake timeout may remain on an idle native port.
            time.sleep(1.1)
            data = b'{"type":"lock"}'
            bridge.stdin.write(struct.pack("=I", len(data)) + data)
            bridge.stdin.flush()
            assert receive(bridge.stdout)["type"] == "lock"
        assert bridge.returncode == 0
    assert agent.returncode == 0
