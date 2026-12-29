"""Black-box checks for the Lean binary. Uses only Python's standard library."""
from pathlib import Path
import http.client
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


class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.proc = subprocess.Popen([BINARY], cwd=ROOT)
        cls.addClassCleanup(cls.stop)
        for _ in range(100):
            if cls.proc.poll() is not None:
                raise RuntimeError("Server exited at startup")
            try:
                with socket.create_connection(ADDRESS, timeout=.1):
                    return
            except ConnectionRefusedError:
                time.sleep(.02)
        raise RuntimeError("Server did not start")

    @classmethod
    def stop(cls):
        cls.proc.terminate()
        cls.proc.wait(timeout=3)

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
                             (b"GET /ssh",501),(b"POST /",405),(b"GET /app.js?x",404)]:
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
