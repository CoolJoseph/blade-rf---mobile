"""
NPBRF activation.

A copy of the app only works on a device that has a LICENSE FILE made for
that device. The steps:

  1. The app opens on a lock screen showing this device's ID.
  2. The user sends the ID to the administrator.
  3. The administrator makes a license file for that ID with the License
     Tool (it holds the PRIVATE key; it never ships with the app). Optional:
     an expiry date and an activation PIN, sent separately.
  4. The user loads the license file (and types the PIN, if one was set).

The license is an RSA-2048 signature (full-domain hash, SHA-256) over
"NPBRF|device|name|expires|pin_hash|issued". The app holds only the PUBLIC
key, so a license cannot be made from the app, and a license made for one
device does not open another. Pure Python, no extra packages.
"""
from __future__ import annotations

import hashlib
import json
import time

PRODUCT = "NPBRF"
PUB_N = int("0x93512155ced5e3f87df70de770c1748658c319de6b87213f32e480420d0a9c350701389de30578e395335a578cf354f4a60cff5a17b3d61ebceeb7ecd1fdbca4216ff101b75cca10cd1545b95e25748311c167ccb587a68fc504c4e8dda03edb4438bba6359160d53b83975b147957d40f0d59b000648bb07acbb49612cafd0b28c9cf3bb986d7b956d941b6f29bdbd3d21807f0bc72b780072ff99dacdea0e8ec5d1e5fe303daf68c054a82e6e78f5dbd9227874269af7c02edf5367ffc5758e75f21e1868990c2c8df69fc8fc45ba6a81406ebe1029f88d4f7da42ede68669738482b4818baf246897888733d2f9907047ac66762b8ae8d8a288be89800047", 16)
PUB_E = 65537


def _fdh(msg: bytes, n: int) -> int:
    """Full-domain hash: SHA-256 expanded to the modulus size."""
    k = (n.bit_length() + 7) // 8
    out = b""
    i = 0
    while len(out) < k:
        out += hashlib.sha256(i.to_bytes(4, "big") + msg).digest()
        i += 1
    return int.from_bytes(out[:k], "big") % n


def norm_id(dev: str) -> str:
    return "".join(ch for ch in str(dev).upper() if ch.isalnum())


def pretty_id(dev: str) -> str:
    """Device ID as the user reads it: XXXX-XXXX-XXXX-XXXX."""
    d = hashlib.sha256(("NPBRF-DEV|" + str(dev)).encode()).hexdigest().upper()[:16]
    return "-".join(d[i:i + 4] for i in range(0, 16, 4))


def pin_hash(pin: str, dev: str) -> str:
    return hashlib.sha256(f"NPBRF-PIN|{norm_id(dev)}|{str(pin).strip()}".encode()).hexdigest()[:24] if pin else ""


def _message(lic: dict) -> bytes:
    return "|".join([PRODUCT, norm_id(lic.get("device", "")), str(lic.get("name", "")),
                     str(lic.get("expires", "")), str(lic.get("pin", "")),
                     str(lic.get("issued", ""))]).encode("utf-8")


def sign(lic: dict, n: int, d: int) -> dict:
    """Administrator side (needs the private exponent d)."""
    lic = dict(lic)
    lic["product"] = PRODUCT
    lic["sig"] = hex(pow(_fdh(_message(lic), n), d, n))
    return lic


def check(text: str, device_id: str, pin: str = "", today: str = "") -> dict:
    """{'ok': True, name, expires, days_left} or {'ok': False, 'error': ...}.
    Every license must carry an expiry date (set by the administrator).
    `today` lets the caller pass a date that cannot go backwards."""
    try:
        lic = json.loads(text)
    except Exception:
        return {"ok": False, "error": "not a license file"}
    if lic.get("product") != PRODUCT:
        return {"ok": False, "error": "not an NPBRF license"}
    try:
        sig = int(str(lic.get("sig", "")), 16)
    except ValueError:
        return {"ok": False, "error": "damaged license"}
    if pow(sig, PUB_E, PUB_N) != _fdh(_message(lic), PUB_N):
        return {"ok": False, "error": "the license signature is not valid"}
    if norm_id(lic.get("device", "")) != norm_id(device_id):
        return {"ok": False, "error": "this license belongs to another device"}
    exp = str(lic.get("expires") or "")
    if not exp:
        return {"ok": False, "error": "this license has no expiry date - ask for a new one"}
    today = today or time.strftime("%Y-%m-%d")
    if today > exp:
        return {"ok": False, "error": f"the license expired on {exp}", "expired": True, "expires": exp}
    if lic.get("pin"):
        if not pin:
            return {"ok": False, "error": "this license needs an activation PIN", "need_pin": True}
        if pin_hash(pin, device_id) != lic["pin"]:
            return {"ok": False, "error": "wrong PIN", "need_pin": True}
    try:
        days = (time.mktime(time.strptime(exp, "%Y-%m-%d")) - time.mktime(time.strptime(today, "%Y-%m-%d"))) // 86400
    except ValueError:
        days = None
    return {"ok": True, "name": lic.get("name", ""), "expires": exp, "issued": lic.get("issued", ""),
            "days_left": None if days is None else int(days)}
