"""Activate a running engine for the tests, if the administrator's key is
available (NPBRF_KEY = path of npbrf_private_key.json). Without the key the
tests that need an activated app are skipped -- e.g. on GitHub, where the
key must never be.   python tests/license_for_tests.py [base_url]"""
import json, os, sys, time, urllib.request as U
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "android", "app", "src", "main", "python"))
import npbrf_license as L


def activate(base="http://127.0.0.1:8765"):
    st = json.loads(U.urlopen(base + "/api/license").read())
    if st["licensed"]:
        return True
    kp = os.environ.get("NPBRF_KEY", "")
    if not kp or not os.path.isfile(kp):
        return False
    k = json.load(open(kp))
    lic = L.sign({"device": st["device_id"], "name": "tests", "expires": "2099-12-31", "pin": "",
                  "issued": time.strftime("%Y-%m-%d")}, int(k["n"], 16), int(k["d"], 16))
    req = U.Request(base + "/api/license", json.dumps({"text": json.dumps(lic)}).encode(), {"Content-Type": "application/json"})
    return json.loads(U.urlopen(req).read())["ok"]


if __name__ == "__main__":
    print("activated" if activate(*(sys.argv[1:2] or [])) else "NOT activated (no key)")
