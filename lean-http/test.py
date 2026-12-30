"""Black-box checks for the Lean binary. Uses only Python's standard library."""
from pathlib import Path
import http.client
import os
import json
import socket
import subprocess
import sys
import time
import unittest

ROOT = Path(__file__).resolve().parent.parent
ADDRESS = ("127.0.0.1", 8791)
HOST = b"Host: 127.0.0.1:8791\r\n"
BINARY = Path(sys.argv.pop(1)).resolve() if len(sys.argv)>1 else ROOT / "lean-http/relay-http"


def exchange(*parts):
    with socket.create_connection(ADDRESS, timeout=6) as sock:
        for part in parts:
            sock.sendall(part)
            if len(parts) > 1:
                time.sleep(0.015)
        return sock.makefile('rb').read()


UPGRADE = (b"GET /ssh HTTP/1.1\r\nHost: localhost:8791\r\n"
           b"Origin: http://localhost:8791\r\nConnection: keep-alive, Upgrade\r\n"
           b"Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\n"
           b"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n")


def frame(tag, body):
    mask = os.urandom(4)
    n = len(body)
    size = bytes([128+n]) if n < 126 else (
        b"\xfe"+n.to_bytes(2, "big") if n < 65536 else b"\xff"+n.to_bytes(8, "big"))
    return bytes([tag])+size+mask+bytes(b ^ mask[i%4] for i,b in enumerate(body))


def readn(sock, count):
    data = bytearray()
    while len(data) < count:
        part = sock.recv(count-len(data))
        if not part:
            raise EOFError("Unexpected close")
        data.extend(part)
    return bytes(data)


def receive(sock):
    tag, n = readn(sock, 2)
    if n == 126:
        n = int.from_bytes(readn(sock, 2), "big")
    return tag, readn(sock, n)


class Bridge(unittest.TestCase):
    extra_env = {}
    @classmethod
    def setUpClass(cls):
        cls.desktop = socket.create_server(("127.0.0.1", 0))
        cls.desktop.settimeout(4)
        cls.addClassCleanup(cls.desktop.close)
        cls.proc = subprocess.Popen([BINARY], cwd=ROOT,
            env={**({"SystemRoot": os.environ["SystemRoot"]} if os.name == "nt" else {}),
                 "PATH": "/nonexistent", "SSH_PORT": str(cls.desktop.getsockname()[1]), **cls.extra_env})
        cls.addClassCleanup(cls.stop)
        for _ in range(100):
            if cls.proc.poll() is not None:
                raise RuntimeError("Server exited at startup")
            try:
                with socket.create_connection(ADDRESS, timeout=.1):
                    return
            except (ConnectionRefusedError, socket.timeout):
                time.sleep(.02)
        raise RuntimeError("Server did not start")

    @classmethod
    def stop(cls):
        cls.proc.terminate()
        cls.proc.wait(timeout=3)

    def tunnel(self, upgrade=UPGRADE):
        ws = socket.create_connection(ADDRESS, timeout=5)
        self.addCleanup(ws.close)
        ws.sendall(upgrade)
        reply = b""
        while not reply.endswith(b"\r\n\r\n"):
            reply += readn(ws, 1)
        self.assertIn(b"101 Switching Protocols", reply)
        self.assertIn(b"Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=", reply)
        desktop, _ = self.desktop.accept()
        desktop.settimeout(4)
        self.addCleanup(desktop.close)
        return ws, desktop


class Pages(Bridge):
    extra_env = {"RELAY_HOST":"desktop.example.ts.net","RELAY_UI_HOST":"vbprojects.github.io"}

    def test_separate_origin(self):
        req = UPGRADE.replace(b"http://localhost:8791", b"https://vbprojects.github.io").replace(
            b"localhost:8791", b"desktop.example.ts.net")
        for bad in [b"vbprojects.github.io.example", b"desktop.example.ts.net", b"other.github.io"]:
            self.assertNotIn(b"101 Switching", exchange(req.replace(b"vbprojects.github.io", bad)))
        self.assertNotIn(b"101 Switching", exchange(req.replace(b"desktop.example.ts.net", b"vbprojects.github.io")))
        self.tunnel(req)


class Server(Bridge):
    def test_upgrade_denials(self):
        for before, after in [(b"Origin: http://localhost:8791\r\n",b""),
                (b"Origin:", b"Tailscale-Funnel-Request: ?1\r\nOrigin:"),
                (b"Origin:", b"Origin: http://localhost:8791\r\nOrigin:"),
                (b"http://localhost", b"http://other"), (b"/ssh ",b"/ssh?x "),
                (b"Version: 13",b"Version: 12"), (b"GET ",b"HEAD "),
                (b"ZQ==", b"ZQ11"), (b"Upgrade: websocket",b"Upgrade: other")]:
            self.assertNotIn(b"101 Switching", exchange(UPGRADE.replace(before,after)))
        self.desktop.settimeout(.1)
        try:
            with self.assertRaises(socket.timeout):
                self.desktop.accept()
        finally:
            self.desktop.settimeout(4)

    def test_binary_bridge(self):
        ws, desktop = self.tunnel()
        for n in [1,125,126,65535,65536]:
            data = os.urandom(n)
            ws.sendall(frame(130, data))
            self.assertEqual(readn(desktop,n),data)
            desktop.sendall(data)
            output = bytearray()
            while len(output)<n:
                tag, chunk = receive(ws)
                self.assertEqual(tag,130)
                output.extend(chunk)
            self.assertEqual(data,output)
        ws.sendall(frame(2,b"first")+frame(137,b"ping")+frame(128,b"second"))
        self.assertEqual(receive(ws),(138,b"ping"))
        self.assertEqual(readn(desktop,11),b"firstsecond")
        ws.sendall(frame(136,b""))
        self.assertEqual(receive(ws),(136,b""))
        self.assertEqual(desktop.recv(1),b"")

    def test_frame_denials(self):
        for packet,code in [(b"\x82\x00",1002),(b"\x81\x80",1003),
                            (b"\x82\xff"+(1048577).to_bytes(8,"big"),1009),
                            (frame(128,b"orphan"),1002)]:
            ws, desktop = self.tunnel()
            ws.sendall(packet)
            self.assertEqual(receive(ws),(136,code.to_bytes(2,"big")))
            self.assertEqual(desktop.recv(1),b"")

    def test_slots(self):
        time.sleep(.1)
        pairs = [self.tunnel() for _ in range(8)]
        try:
            self.assertEqual(exchange(UPGRADE),b"")
        except (ConnectionResetError, ConnectionAbortedError):  # Winsock can report WSAECONNABORTED
            pass
        pairs[0][1].close()
        self.assertEqual(pairs[0][0].recv(1),b"")
        time.sleep(.1)
        pairs.append(self.tunnel())
        # Wait for the bridge to observe EOF on every remaining tunnel,
        # rather than racing the next test against eight asynchronous closes.
        for ws, desktop in pairs[1:]:
            desktop.close()
            self.assertEqual(ws.recv(1), b"")

    def test_public_files(self):
        for item in json.loads((ROOT / "policy.json").read_text())["assets"]:
            expected = (ROOT / "public" / item["file"]).read_bytes()
            for verb in ["GET", "HEAD"]:
                with self.subTest(path=item["path"], method=verb):
                    client = http.client.HTTPConnection(*ADDRESS, timeout=6)
                    client.request(verb, item["path"])
                    result = client.getresponse()
                    self.assertEqual(result.status, 200)
                    self.assertEqual(result.getheader("Content-Type"), item["mime"])
                    self.assertEqual(int(result.getheader("Content-Length")), len(expected))
                    self.assertEqual(result.read(), expected if verb == "GET" else b"")
                    client.close()

    def test_server_closes_idle_peer(self):
        # Keep our write side open even after EOF. A half-close alone would
        # retain a server descriptor until we also close the client socket.
        fd_dir = Path(f"/proc/{self.proc.pid}/fd")
        with socket.create_connection(ADDRESS, timeout=6) as peer:
            peer.sendall(b"GET ")
            self.assertEqual(peer.recv(1), b"")
            self.assertIn(b"200 OK", exchange(b"GET /health HTTP/1.1\r\n"+HOST+b"\r\n"))
            if fd_dir.exists():
                time.sleep(.1)
                sockets = [f for f in fd_dir.iterdir()
                           if str(f.readlink()).startswith("socket:")]
                self.assertEqual(len(sockets), 1, "Only listener should remain")

    def test_split_request(self):
        res = exchange(b"GET /hea", b"lth HTTP/1.1\r\n", HOST, b"\r", b"\n")
        self.assertTrue(res.startswith(b"HTTP/1.1 200 "))
        self.assertEqual(json.loads(res.split(b"\r\n\r\n")[1]), {"status":"ok"})

    def test_denials(self):
        for target, code in [(b"GET /policy.json",404),(b"GET /../README.md",404),
                             (b"GET /ssh",400),(b"POST /",405),(b"GET /app.js?x",404)]:
            res = exchange(target+b" HTTP/1.1\r\n"+HOST+b"\r\n")
            self.assertEqual(int(res.split()[1]),code)
        for fields in [b"",HOST+HOST,b"Host: example.org\r\n",HOST+b"Content-Length: 1\r\n",
                       HOST+b"X-Invalid: bad\nvalue\r\n", HOST+b"X-Invalid: \xff\r\n"]:
            res=exchange(b"GET / HTTP/1.1\r\n"+fields+b"\r\n")
            self.assertTrue(res.startswith(b"HTTP/1.1 400 "),res[:50])

    def test_limits(self):
        prefix=b"GET /health HTTP/1.1\r\n"+HOST+b"X-Pad: "
        full=prefix+b"a"*(8192-len(prefix)-4)+b"\r\n\r\n"
        self.assertTrue(exchange(full).startswith(b"HTTP/1.1 200 "))
        self.assertTrue(exchange(b"x"*8192).startswith(b"HTTP/1.1 431 "))
        self.assertEqual(exchange(b"GET /"),b"")
        self.assertTrue(exchange(b"GET / HTTP/1.1\r\n"+HOST+b"\r\n").startswith(b"HTTP/1.1 200 "))


if __name__ == "__main__":
    unittest.main(verbosity=2)
