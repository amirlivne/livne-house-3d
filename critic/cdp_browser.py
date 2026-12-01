"""Minimal stdlib-only Chrome DevTools Protocol client over --remote-debugging-pipe.

Runs Google Chrome headless with WebGL2 (ANGLE/SwiftShader) inside macOS sandbox
without binding any TCP sockets. Supports serving a local static/built site via
CDP Fetch interception (or navigating to a live dev server URL).
"""

import base64
import json
import mimetypes
import os
import select
import shutil
import subprocess
import tempfile
import time
from urllib.parse import urlparse


CHROME_PATHS = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
]


def find_chrome():
    for p in CHROME_PATHS:
        if os.path.exists(p):
            return p
    raise FileNotFoundError("Google Chrome not found in /Applications")


def guess_mime(path):
    ext = os.path.splitext(path)[1].lower()
    table = {
        ".html": "text/html; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".svg": "image/svg+xml",
        ".wasm": "application/wasm",
        ".ico": "image/x-icon",
    }
    if ext in table:
        return table[ext]
    mt, _ = mimetypes.guess_type(path)
    return mt or "application/octet-stream"


class CDPBrowser:
    def __init__(self, static_roots=None, origin="http://livne.local", base_path="", timeout=30.0):
        """
        static_roots: ordered list of (url_prefix, dir_path) or plain dir_paths
                      checked in order when serving origin via CDP Fetch.
        base_path: optional URL path prefix stripped before resolving files
                   (e.g. '/livne-house-3d' to test GitHub Pages subpath hosting).
        """
        self.static_roots = static_roots or []
        self.origin = origin.rstrip("/")
        self.base_path = ("/" + base_path.strip("/")) if base_path and base_path.strip("/") else ""
        self.timeout = timeout
        self.proc = None
        self.w_in = None
        self.r_out = None
        self.buf = b""
        self.msg_id = 0
        self.session_id = None
        self.target_id = None
        self.user_data_dir = None

        self.console_logs = []
        self.console_errors = []
        self.page_exceptions = []
        self.failed_requests = []
        self._pending_load = False

    def start(self, width=1280, height=800):
        chrome = find_chrome()
        self.user_data_dir = tempfile.mkdtemp(prefix="chrome-critic-")
        r_in, w_in = os.pipe()
        r_out, w_out = os.pipe()

        def preexec():
            t_in = os.dup(r_in)
            t_out = os.dup(w_out)
            while t_in in (3, 4):
                t_in = os.dup(t_in)
            while t_out in (3, 4):
                t_out = os.dup(t_out)
            os.dup2(t_in, 3)
            os.dup2(t_out, 4)
            os.set_inheritable(3, True)
            os.set_inheritable(4, True)

        cmd = [
            chrome,
            "--headless=new",
            "--disable-gpu-compositing",
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            f"--window-size={width},{height}",
            f"--user-data-dir={self.user_data_dir}",
            "--remote-debugging-pipe",
            "about:blank",
        ]
        self.proc = subprocess.Popen(
            cmd,
            preexec_fn=preexec,
            close_fds=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        os.close(r_in)
        os.close(w_out)
        self.w_in = w_in
        self.r_out = r_out

        res = self.call("Target.createTarget", {"url": "about:blank"})
        self.target_id = res["targetId"]
        att = self.call("Target.attachToTarget", {"targetId": self.target_id, "flatten": True})
        self.session_id = att["sessionId"]

        self.call("Page.enable", sid=self.session_id)
        self.call("Runtime.enable", sid=self.session_id)
        self.call("Log.enable", sid=self.session_id)
        self.call("Network.enable", sid=self.session_id)

        if self.static_roots:
            self.call(
                "Fetch.enable",
                {"patterns": [{"urlPattern": f"{self.origin}/*"}]},
                sid=self.session_id,
            )

        self.set_viewport(width, height)
        return self

    def close(self):
        if self.proc:
            try:
                self.proc.terminate()
                self.proc.wait(timeout=5)
            except Exception:
                try:
                    self.proc.kill()
                except Exception:
                    pass
            self.proc = None
        for fd in (self.w_in, self.r_out):
            if fd is not None:
                try:
                    os.close(fd)
                except OSError:
                    pass
        self.w_in = None
        self.r_out = None
        if self.user_data_dir and os.path.exists(self.user_data_dir):
            shutil.rmtree(self.user_data_dir, ignore_errors=True)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()

    def _send(self, method, params=None, sid=None):
        self.msg_id += 1
        obj = {"id": self.msg_id, "method": method}
        if params is not None:
            obj["params"] = params
        if sid is not None:
            obj["sessionId"] = sid
        payload = json.dumps(obj).encode("utf-8") + b"\0"
        os.write(self.w_in, payload)
        return self.msg_id

    def _recv_one(self, timeout=None):
        t = self.timeout if timeout is None else timeout
        deadline = time.time() + t
        while b"\0" not in self.buf:
            rem = deadline - time.time()
            if rem <= 0:
                raise TimeoutError(f"CDP read timed out after {t}s")
            r, _, _ = select.select([self.r_out], [], [], min(rem, 0.5))
            if not r:
                continue
            chunk = os.read(self.r_out, 131072)
            if not chunk:
                raise EOFError("CDP pipe closed unexpectedly")
            self.buf += chunk
        raw, self.buf = self.buf.split(b"\0", 1)
        return json.loads(raw.decode("utf-8"))

    def _resolve_static(self, url_path):
        if self.base_path:
            if url_path == self.base_path or url_path == self.base_path + "/":
                url_path = "/index.html"
            elif url_path.startswith(self.base_path + "/"):
                url_path = url_path[len(self.base_path):]
            else:
                # Hardcoded root path outside GitHub Pages subpath -> intentionally 404!
                return None
        rel = url_path.lstrip("/")
        if not rel or rel.endswith("/"):
            rel = rel + "index.html"
        rel = os.path.normpath(rel)
        if rel.startswith(".."):
            return None
        for entry in self.static_roots:
            if isinstance(entry, tuple):
                prefix, root = entry
                norm_prefix = prefix.lstrip("/")
                if rel.startswith(norm_prefix):
                    candidate = os.path.join(root, rel)
                    if os.path.isfile(candidate):
                        return candidate
            else:
                candidate = os.path.join(entry, rel)
                if os.path.isfile(candidate):
                    return candidate
        return None

    def _handle_event(self, msg):
        method = msg.get("method")
        params = msg.get("params", {})

        if method == "Fetch.requestPaused":
            req_id = params["requestId"]
            req_url = params["request"]["url"]
            parsed = urlparse(req_url)
            file_path = self._resolve_static(parsed.path)
            if file_path:
                with open(file_path, "rb") as f:
                    data = f.read()
                mime = guess_mime(file_path)
                self._send(
                    "Fetch.fulfillRequest",
                    {
                        "requestId": req_id,
                        "responseCode": 200,
                        "responseHeaders": [
                            {"name": "Content-Type", "value": mime},
                            {"name": "Access-Control-Allow-Origin", "value": "*"},
                            {"name": "Cache-Control", "value": "no-store"},
                        ],
                        "body": base64.b64encode(data).decode("ascii"),
                    },
                    sid=self.session_id,
                )
            else:
                self.failed_requests.append({"url": req_url, "status": 404})
                self._send(
                    "Fetch.fulfillRequest",
                    {
                        "requestId": req_id,
                        "responseCode": 404,
                        "responseHeaders": [{"name": "Content-Type", "value": "text/plain"}],
                        "body": base64.b64encode(b"Not Found").decode("ascii"),
                    },
                    sid=self.session_id,
                )

        elif method == "Page.loadEventFired":
            self._pending_load = False

        elif method == "Runtime.consoleAPICalled":
            ctype = params.get("type", "log")
            args = params.get("args", [])
            parts = []
            for a in args:
                if "value" in a:
                    parts.append(str(a["value"]))
                elif "description" in a:
                    parts.append(str(a["description"]))
                else:
                    parts.append(a.get("type", ""))
            text = " ".join(parts)
            rec = {"type": ctype, "text": text}
            self.console_logs.append(rec)
            if ctype == "error":
                self.console_errors.append(text)

        elif method == "Runtime.exceptionThrown":
            details = params.get("exceptionDetails", {})
            ex = details.get("exception", {})
            desc = ex.get("description") or details.get("text") or str(details)
            self.page_exceptions.append(desc)

        elif method == "Log.entryAdded":
            entry = params.get("entry", {})
            if entry.get("level") == "error":
                self.console_errors.append(f"[{entry.get('source')}] {entry.get('text')}")

        elif method == "Network.loadingFailed":
            err = params.get("errorText", "loadingFailed")
            self.failed_requests.append({"requestId": params.get("requestId"), "error": err})

    def call(self, method, params=None, sid=None, timeout=None):
        cid = self._send(method, params, sid)
        while True:
            msg = self._recv_one(timeout=timeout)
            if msg.get("id") == cid:
                if "error" in msg:
                    raise RuntimeError(f"CDP {method} error: {msg['error']}")
                return msg.get("result", {})
            else:
                self._handle_event(msg)

    def drain_events(self, duration=0.1):
        end = time.time() + duration
        while time.time() < end:
            r, _, _ = select.select([self.r_out], [], [], 0.02)
            if not r and b"\0" not in self.buf:
                continue
            msg = self._recv_one(timeout=0.5)
            if "id" not in msg:
                self._handle_event(msg)

    def set_viewport(self, width, height, scale=1):
        self.call(
            "Emulation.setDeviceMetricsOverride",
            {
                "width": int(width),
                "height": int(height),
                "deviceScaleFactor": scale,
                "mobile": False,
            },
            sid=self.session_id,
        )

    def navigate(self, url, wait_timeout=30.0):
        self._pending_load = True
        self.call("Page.navigate", {"url": url}, sid=self.session_id)
        deadline = time.time() + wait_timeout
        while self._pending_load and time.time() < deadline:
            msg = self._recv_one(timeout=max(0.5, deadline - time.time()))
            if "id" not in msg:
                self._handle_event(msg)

    def eval_js(self, expression, await_promise=True, timeout=30.0):
        res = self.call(
            "Runtime.evaluate",
            {
                "expression": expression,
                "returnByValue": True,
                "awaitPromise": await_promise,
            },
            sid=self.session_id,
            timeout=timeout,
        )
        if "exceptionDetails" in res:
            det = res["exceptionDetails"]
            ex = det.get("exception", {})
            raise RuntimeError(f"JS exception: {ex.get('description') or det.get('text')}")
        return res.get("result", {}).get("value")

    def wait_frames(self, n=4, timeout=60.0):
        self.eval_js(
            f"new Promise(r => {{ let i = 0; const step = () => {{ if (++i >= {int(n)}) r(true); else requestAnimationFrame(step); }}; requestAnimationFrame(step); }})",
            timeout=timeout,
        )

    def screenshot(self, out_path):
        res = self.call("Page.captureScreenshot", {"format": "png"}, sid=self.session_id)
        raw = base64.b64decode(res["data"])
        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
        with open(out_path, "wb") as f:
            f.write(raw)
        return raw

    def dispatch_key(self, event_type, key, code, key_code=0):
        self.call(
            "Input.dispatchKeyEvent",
            {
                "type": event_type,
                "key": key,
                "code": code,
                "windowsVirtualKeyCode": key_code,
                "nativeVirtualKeyCode": key_code,
            },
            sid=self.session_id,
        )
