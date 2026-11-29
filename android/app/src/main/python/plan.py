"""
Survey PLAN: the points an administrator wants measured at a site.

Why coordinates (and not only a picture with coloured dots):
  * a coordinate is the truth that every part of the app understands: the
    map draws it, the phone's GPS says how far the user is from it, the
    report and the cloud store it, the engineer can open it in Google Earth;
  * a picture (satellite photo, floor plan) is still welcome -- as the
    BACKGROUND, calibrated to coordinates like any survey image, so the
    user sees the dots on the building he is walking in;
  * indoors GPS can be 20-50 m off. Then the user confirms "I am at point
    3" and the plan's coordinate is used for that sample (marked as such
    in the report), instead of a wrong GPS position.

A plan file (.npbplan) is one JSON file: site name, band plan country,
notes, the numbered targets (name, lat, lon, radius), the background image
(base64) with its calibration, and optionally the cloud upload address so
the field user has nothing to configure.

Targets can be made on the PC (tap the map) or imported from Google Earth
(KML placemarks) or a spreadsheet (CSV: name, lat, lon).
"""
from __future__ import annotations

import base64
import csv
import io
import json
import math
import os
import re
import time

R_DEFAULT = 15.0          # metres: "you are at the point" radius


def clean_targets(lst):
    out = []
    for i, t in enumerate(lst or []):
        try:
            lat, lon = float(t["lat"]), float(t["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            continue
        out.append({"id": str(t.get("id") or f"t{int(time.time() * 1000)}_{i}"),
                    "n": len(out) + 1,
                    "name": str(t.get("name") or "").strip()[:60],
                    "lat": lat, "lon": lon,
                    "r": float(min(max(float(t.get("r") or R_DEFAULT), 3.0), 200.0))})
    return out


def parse_targets(text: str):
    """KML placemarks or CSV (name,lat,lon / lat,lon,name ...)."""
    text = text or ""
    out = []
    if "<kml" in text[:2000].lower() or "<placemark" in text.lower():
        for pm in re.findall(r"<Placemark\b.*?</Placemark>", text, re.S | re.I):
            name = re.search(r"<name>(.*?)</name>", pm, re.S | re.I)
            co = re.search(r"<Point\b.*?<coordinates>\s*([-\d.]+)\s*,\s*([-\d.]+)", pm, re.S | re.I)
            if co:
                out.append({"name": re.sub(r"<!\[CDATA\[|\]\]>", "", name.group(1)).strip() if name else "",
                            "lon": float(co.group(1)), "lat": float(co.group(2))})
        return out
    for row in csv.reader(io.StringIO(text)):
        nums, words = [], []
        for c in row:
            c = c.strip()
            try:
                nums.append(float(c))
            except ValueError:
                if c:
                    words.append(c)
        if len(nums) >= 2:
            lat, lon = nums[0], nums[1]
            if abs(lat) > 90 >= abs(lon):          # "lon,lat" order
                lat, lon = lon, lat
            out.append({"name": " ".join(words), "lat": lat, "lon": lon})
    return out


def distance_m(lat1, lon1, lat2, lon2):
    k = math.pi / 180
    a = math.sin((lat2 - lat1) * k / 2) ** 2 + math.cos(lat1 * k) * math.cos(lat2 * k) * math.sin((lon2 - lon1) * k / 2) ** 2
    return 2 * 6371000 * math.asin(min(1.0, math.sqrt(a)))


def export_plan(survey: dict, base_bytes: bytes | None, country: str, notes: str = "",
                cloud: dict | None = None) -> dict:
    p = {"product": "NPBRF", "type": "plan", "format": 1,
         "id": survey.get("plan_id") or f"plan{int(time.time())}",
         "name": survey["name"], "created": time.strftime("%Y-%m-%d %H:%M"),
         "country": country, "notes": notes or survey.get("plan_notes", ""),
         "targets": clean_targets(survey.get("targets"))}
    b = survey.get("base")
    if b and base_bytes:
        p["base"] = {"name": b.get("name") or b["file"], "w": b["w"], "h": b["h"], "ctrl": b.get("ctrl", []),
                     "data": base64.b64encode(base_bytes).decode("ascii")}
    if cloud and cloud.get("url"):
        p["cloud"] = {"url": cloud["url"], "token": cloud.get("token", "")}
    return p


def read_plan(text: str) -> dict:
    p = json.loads(text)
    if p.get("product") != "NPBRF" or p.get("type") != "plan":
        raise ValueError("not an NPBRF plan file")
    p["targets"] = clean_targets(p.get("targets"))
    if not p["targets"]:
        raise ValueError("the plan has no points")
    return p


def progress(survey: dict) -> dict:
    """Which targets have a sample (a survey point with that target id)."""
    done = {}
    for pt in survey.get("points", []):
        tid = pt.get("target")
        if tid:
            done.setdefault(tid, []).append({"id": pt["id"], "label": pt.get("name", ""),
                                             "t": pt.get("t"), "dir": pt.get("cell_dir", "")})
    ts = []
    for t in survey.get("targets", []):
        ts.append({**t, "done": t["id"] in done, "samples": done.get(t["id"], [])})
    nd = sum(1 for t in ts if t["done"])
    nxt = next((t for t in ts if not t["done"]), None)
    return {"sid": survey["id"], "name": survey["name"], "targets": ts, "done": nd, "total": len(ts),
            "next": nxt["id"] if nxt else None, "notes": survey.get("plan_notes", ""),
            "plan_id": survey.get("plan_id", "")}
