"""
Cloud upload -- OFFLINE FIRST.

Every file is saved on the phone / PC first (that is the record). Each file
is then put in an OUTBOX (outbox.json, survives a restart) and a background
thread sends the outbox to the upload address whenever there is network,
oldest first, retrying with growing pauses. Nothing is lost when there is no
reception: it goes later.

Besides files the app sends:
  * a "point" row per cellular sample (site, point, time, position, bands
    found, 5G) -> one line in a live Google Sheet;
  * a "status" heartbeat every 2 minutes (device, user, version, site, plan
    progress, bladeRF connected?, GPS fix?, files waiting, last error) ->
    the "Devices" sheet shows the administrator live who is working where
    and whether something is wrong.

The receiver is a small Google Apps Script web app (cloud_receiver.gs, in
the docs): it stores files in Google Drive under <site>/<point>/ and writes
the sheets. Any server that accepts the same JSON POST works as well:
    {"token", "type": "file"|"point"|"status"|"ping", "device", "user",
     "site", "point", "name", "mime", "data" (base64), "meta": {...}}
"""
from __future__ import annotations

import base64
import json
import os
import ssl
import threading
import time
import traceback
import urllib.request

MIME = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".csv": "text/csv",
        ".txt": "text/plain", ".json": "application/json", ".webm": "video/webm", ".mp4": "video/mp4",
        ".zip": "application/zip", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}
MAX_FILE = 40 * 1024 * 1024


_CTX = []


def _ctx():
    """HTTPS context. On a PC Python uses the system's certificates. On the
    phone the app's Python has none, so it uses cacert.pem (Mozilla's list,
    from certifi) that ships next to this file -- read with pkgutil, which
    works inside the APK too."""
    if _CTX:
        return _CTX[0]
    ctx = None
    if "ANDROID_ROOT" in os.environ:
        try:
            import pkgutil
            pem = pkgutil.get_data(__name__, "cacert.pem")
            if pem:
                ctx = ssl.create_default_context(cadata=pem.decode("ascii"))
        except Exception:
            traceback.print_exc()
    if ctx is None:
        ctx = ssl.create_default_context()
    _CTX.append(ctx)
    return ctx


class Cloud:
    def __init__(self, files_dir, cfg_fn, status_fn):
        self.path = os.path.join(files_dir, "outbox.json")
        self.cfg_fn = cfg_fn            # -> {"enabled", "url", "token", ...}
        self.status_fn = status_fn      # -> dict for the heartbeat
        self.lock = threading.Lock()
        self.box = self._load()
        self.sent = 0
        self.last_ok = 0.0
        self.last_err = ""
        self.last_err_t = 0.0
        self._wake = threading.Event()
        self._next_try = 0.0
        self._fail = 0
        self._last_beat = 0.0
        self.run = True
        threading.Thread(target=self._loop, daemon=True, name="cloud").start()

    # ------------------------------------------------------------ outbox
    def _load(self):
        try:
            with open(self.path, encoding="utf-8") as fh:
                return json.load(fh)
        except Exception:
            return []

    def _save(self):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(self.box, fh, ensure_ascii=False)
        os.replace(tmp, self.path)

    def enabled(self):
        c = self.cfg_fn() or {}
        return bool(c.get("enabled") and c.get("url"))

    def add_file(self, path, site="", point="", name=""):
        if not self.enabled():
            return
        with self.lock:
            self.box.append({"type": "file", "path": path, "site": site, "point": point,
                             "name": name or os.path.basename(path), "t": time.time()})
            self._save()
        self._wake.set()

    def add_row(self, kind, site="", point="", meta=None):
        if not self.enabled():
            return
        with self.lock:
            self.box.append({"type": kind, "site": site, "point": point, "meta": meta or {}, "t": time.time()})
            self._save()
        self._wake.set()

    def status(self):
        with self.lock:
            n = len(self.box)
        return {"enabled": self.enabled(), "pending": n, "sent": self.sent, "last_ok": self.last_ok,
                "error": self.last_err if self.last_err_t > self.last_ok else "",
                "url_set": bool((self.cfg_fn() or {}).get("url"))}

    def retry_now(self):
        self._next_try = 0
        self._fail = 0
        self._wake.set()

    # -------------------------------------------------------------- send
    def _post(self, body: dict, timeout=60):
        c = self.cfg_fn() or {}
        body = dict(body, token=c.get("token", ""), device=c.get("device", ""), user=c.get("user", ""))
        data = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(c["url"], data=data, method="POST",
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout, context=_ctx()) as r:
            txt = r.read().decode("utf-8", "replace")
        try:
            ans = json.loads(txt)
        except ValueError:
            raise RuntimeError("the upload address did not answer like the receiver (" + txt[:80].strip() + ")")
        if not ans.get("ok"):
            raise RuntimeError(str(ans.get("error") or "refused"))
        return ans

    def ping(self):
        try:
            self._post({"type": "ping", "meta": {"t": time.time()}}, timeout=30)
            self.last_ok = time.time()
            return {"ok": True}
        except Exception as exc:
            self.last_err, self.last_err_t = str(exc), time.time()
            return {"ok": False, "error": str(exc)}

    def _send_one(self, it):
        if it["type"] == "file":
            p = it["path"]
            if not os.path.isfile(p):
                return                      # deleted meanwhile: nothing to send
            if os.path.getsize(p) > MAX_FILE:
                raise RuntimeError(f"{os.path.basename(p)} is too big to upload")
            with open(p, "rb") as fh:
                b64 = base64.b64encode(fh.read()).decode("ascii")
            ext = os.path.splitext(p)[1].lower()
            self._post({"type": "file", "site": it["site"], "point": it["point"], "name": it["name"],
                        "mime": MIME.get(ext, "application/octet-stream"), "data": b64})
        else:
            self._post({"type": it["type"], "site": it.get("site", ""), "point": it.get("point", ""),
                        "meta": it.get("meta", {})})

    def _loop(self):
        while self.run:
            self._wake.wait(10)
            self._wake.clear()
            try:
                if not self.enabled():
                    continue
                now = time.time()
                if now - self._last_beat > 120:
                    self._last_beat = now
                    try:
                        st = self.status_fn() or {}
                        st["outbox"] = len(self.box)
                        self._post({"type": "status", "meta": st}, timeout=30)
                        self.last_ok = time.time()
                    except Exception as exc:
                        self.last_err, self.last_err_t = f"status: {exc}", time.time()
                if now < self._next_try:
                    continue
                while self.run and self.box and self.enabled():
                    it = self.box[0]
                    try:
                        self._send_one(it)
                    except Exception as exc:
                        self._fail += 1
                        self.last_err, self.last_err_t = str(exc), time.time()
                        self._next_try = time.time() + min(300, 15 * 2 ** min(self._fail, 5))
                        break
                    with self.lock:
                        if self.box and self.box[0] is it:
                            self.box.pop(0)
                            self._save()
                    self.sent += 1
                    self._fail = 0
                    self.last_ok = time.time()
            except Exception:
                traceback.print_exc()
