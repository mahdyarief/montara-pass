"""Run with Bun and OpenSSL on Linux. No real browser, API or user profile."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import pty
import signal
import subprocess
import tempfile
import time

signal.alarm(120)
binary = str(Path("dist/montara-pass").resolve())


def command(*args, inputs=(), success=True):
    pid, fd = pty.fork()
    if pid == 0:
        os.execve(binary, [binary, "vault", *args], env)
    output = b""
    values = iter(inputs)
    try:
        while True:
            chunk = os.read(fd, 4096)
            if not chunk:
                break
            output += chunk
            if output.endswith(b": "):
                os.write(fd, next(values) + b"\n")
    except OSError as exc:
        if exc.errno != 5:
            raise
    finally:
        os.close(fd)
    assert (os.waitpid(pid, 0)[1] == 0) == success, output
    for value in inputs:
        assert value not in output
    return output.decode().strip()


with tempfile.TemporaryDirectory(dir="/tmp") as home, ExitStack() as stack:
    cert = home + "/cert.pem"
    key = home + "/key.pem"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                    "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
                    "-keyout", key, "-out", cert, "-days", "1"], check=True, stderr=subprocess.DEVNULL)
    env = dict(os.environ, HOME=home, XDG_CONFIG_HOME=home, XDG_RUNTIME_DIR=home,
               SSL_CERT_FILE=cert)
    fixture = stack.enter_context(subprocess.Popen(["bun", "fixture.ts", key, cert],
                                                   stdout=subprocess.PIPE))
    stack.callback(fixture.kill)
    url = "https://127.0.0.1:" + str(int(fixture.stdout.readline()))
    subprocess.run(["go", "test", "-run", "^TestDesktopFixture$", "-count=1", "."],
                   env=dict(os.environ, TEST_DESKTOP_FIXTURE=url, SSL_CERT_FILE=cert), check=True)
    agent = stack.enter_context(subprocess.Popen([binary, "daemon"], env=env, stdin=subprocess.DEVNULL))
    stack.callback(agent.kill)
    for _ in range(100):
        if Path(home, "com.montara.pass.sock.ctl").exists():
            break
        time.sleep(.05)
    assert command("status") == "locked"
    command("list", success=False)
    login = ("unlock", url, "demo@example.test")
    creds = (b"account", b"123456", b"test-master")
    command(*login, inputs=(*creds[:2], b"wrong"), success=False)
    assert command("status") == "locked"
    command(*login, inputs=creds)
    original = json.loads(command("list", "example"))
    assert set(original) == {"id", "name", "type"}
    assert command("get", original["id"], "password") == '"changed"'
    command("add", "New", "demo", inputs=(b"initial",))
    item = json.loads(command("list"))["id"]
    command("passwd", item, inputs=(b"changed",))
    assert command("get", item, "password") == '"changed"'
    command("trash", item, success=False)
    command("trash", item, "--yes")
    command("logout")
    assert command("status") == "locked"
    command(*login, inputs=creds)
    command("lock")
    command("get", item, "password", success=False)
    print("Headless CLI and web crypto interoperate")
