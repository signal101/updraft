#!/usr/bin/env python3.11
"""Headless SHARPpy SPC-window renderer.

Reads a JSON observed-sounding profile on --input and renders the authentic
SHARPpy SPCWindow (Skew-T + hodograph + storm slinky + theta-e + indices)
to --out via offscreen Qt. No display required.

Input JSON: {
  "station": "KOUN", "valid": "2026-08-07T00:00:00Z", "latitude": 35.23,
  "profile": [{"pres":..,"hght":..,"tmpc":..,"dwpc":..,"drct":..,"sknt":..}, ...]
}  (sknt in knots, hght in meters; null tmpc/dwpc rows are dropped)

Exit 0 + PNG on stdout path; nonzero with a message on stderr otherwise.

Worker mode (--worker): imports everything ONCE, then loops reading JSON
lines from stdin of shape
  {"input": "<json path>", "out": "<png path>", "width": opt, "height": opt}
and answers each with one flushed JSON line on stdout:
  {"ok": true}  or  {"ok": false, "error": "..."}
EOF on stdin ends the worker cleanly.
"""
import argparse
import json
import os
import sys

# ---------------------------------------------------------------- runtime shim
# SHARPpy upstream targets PySide2 (auto-coerces numpy scalars); PyQt5 is
# strict about int/float and modern numpy removed np.float/np.int. Shims:
import numpy as np

if not hasattr(np, "float"):
    np.float = float  # type: ignore[attr-defined]
if not hasattr(np, "int"):
    np.int = int  # type: ignore[attr-defined]

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PyQt5.QtCore import QRect, QRectF  # noqa: E402
from PyQt5.QtGui import QFont, QPainter  # noqa: E402
from PyQt5.QtWidgets import QActionGroup  # noqa: E402


def _coerce_ints(args):
    out = []
    for a in args:
        if isinstance(a, (np.integer,)):
            out.append(int(a))
        elif isinstance(a, (np.floating,)):
            out.append(float(a))
        else:
            out.append(a)
    return tuple(out)


_orig_rect_init = QRect.__init__
def _rect_init(self, *args):
    coerced = _coerce_ints(args)
    try:
        _orig_rect_init(self, *coerced)
    except TypeError:
        _orig_rect_init(self, *tuple(
            int(round(a)) if isinstance(a, float) else a for a in coerced))
QRect.__init__ = _rect_init

_orig_rectf_init = QRectF.__init__
def _rectf_init(self, *args):
    _orig_rectf_init(self, *_coerce_ints(args))
QRectF.__init__ = _rectf_init

_orig_font_init = QFont.__init__
def _font_init(self, *args, **kw):
    # PySide2 truncated floats for int params; PyQt5 refuses — round them.
    fixed = tuple(
        int(round(a)) if isinstance(a, float) else a
        for a in _coerce_ints(args)
    )
    _orig_font_init(self, *fixed, **kw)
QFont.__init__ = _font_init

# QFont numeric setters get the same PySide2→PyQt5 strictness treatment.
def _wrap_int_setter(cls, name):
    orig = getattr(cls, name, None)
    if orig is None:
        return
    def wrapped(self, a, *rest, **kw):
        if isinstance(a, (np.integer, np.floating, float)):
            a = int(round(float(a)))
        return orig(self, a, *rest, **kw)
    setattr(cls, name, wrapped)

for _m in ("setPixelSize", "setPointSize", "setWeight", "setStretch", "setFixedPitch"):
    _wrap_int_setter(QFont, _m)

# QPainter numeric methods (drawRect/drawText/setPen widths etc.)
def _wrap_qpainter(name):
    orig = getattr(QPainter, name, None)
    if orig is None:
        return
    def wrapped(self, *args, **kw):
        coerced = _coerce_ints(args)
        # PySide2 truncated float→int for the int overloads; PyQt5 refuses.
        try:
            return orig(self, *coerced, **kw)
        except TypeError:
            rounded = tuple(
                int(round(a)) if isinstance(a, float) else a for a in coerced
            )
            return orig(self, *rounded, **kw)
    setattr(QPainter, name, wrapped)

for _m in ("drawRect", "drawRects", "drawLine", "drawLines", "drawText",
           "drawEllipse", "drawPolygon", "drawPolyline", "drawArc",
           "drawChord", "drawPie", "fillRect", "setViewport", "setWindow"):
    _wrap_qpainter(_m)

_orig_ag_init = QActionGroup.__init__
def _ag_init(self, parent, **kw):
    _orig_ag_init(self, parent)
QActionGroup.__init__ = _ag_init

# ------------------------------------------------------------------ rendering
class _TooFewLevels(Exception):
    """Profile has <5 thermodynamic levels — SHARPpy cannot render it."""


_SHARPPY = None


def _load_sharppy():
    """Import the heavy SHARPpy/Qt render stack exactly once per process."""
    global _SHARPPY
    if _SHARPPY is None:
        import datetime as dt
        from dateutil import parser as dateparser
        from qtpy.QtWidgets import QApplication
        from sharppy.sharptab.profile import create_profile
        from sharppy.sharptab.prof_collection import ProfCollection
        from sharppy.viz.SPCWindow import SPCWidget
        from sharppy._sharppy_version import __version__  # noqa: F401
        from sutils.config import Config  # type: ignore
        from sharppy.viz.preferences import PrefDialog  # type: ignore
        _SHARPPY = {
            "dt": dt,
            "dateparser": dateparser,
            "QApplication": QApplication,
            "create_profile": create_profile,
            "ProfCollection": ProfCollection,
            "SPCWidget": SPCWidget,
            "Config": Config,
            "PrefDialog": PrefDialog,
        }
    return _SHARPPY


def render_one(input_path: str, out_path: str, width: int = 1180, height: int = 800) -> None:
    """Render one sounding JSON doc to a PNG. Raises _TooFewLevels (exit-2
    semantics in one-shot mode); any other exception propagates."""
    with open(input_path, "r", encoding="utf-8") as fh:
        doc = json.load(fh)

    MISSING = -9999.0  # SHARPpy's missing sentinel — masked, never plotted.

    def keep(r):
        if not r.get("pres"):
            return False
        return any(r.get(k) is not None for k in ("tmpc", "dwpc", "drct", "sknt"))

    # Keep EVERY level with any data: wind-only levels feed the hodograph,
    # thermo-only levels feed the traces. Missing components get the missing
    # sentinel so SHARPpy masks them (never invent 0-kt calms — they smash
    # the hodograph against the origin).
    rows = [r for r in doc["profile"] if keep(r)]
    rows.sort(key=lambda r: -r["pres"])  # surface (highest pres) first
    if sum(1 for r in rows if r.get("tmpc") is not None) < 5:
        raise _TooFewLevels("profile has <5 thermodynamic levels")

    # Cap levels — BUFR dense profiles explode compute time. Text RAOBs are
    # ~150-300 levels; only decimate pathological sizes, and never so hard
    # that the hodograph loses its shape.
    stride = max(1, len(rows) // 700)
    if stride > 1:
        rows = rows[::stride]

    def col(key):
        return np.array(
            [MISSING if r.get(key) is None else float(r[key]) for r in rows],
            dtype=float,
        )

    pres = col("pres")
    hght = col("hght")
    tmpc = col("tmpc")
    dwpc = col("dwpc")
    wdir = col("drct")
    wspd = col("sknt")  # knots

    g = _load_sharppy()

    valid = g["dateparser"].isoparse(doc["valid"])
    if valid.tzinfo is not None:
        valid = valid.astimezone(g["dt"].timezone.utc).replace(tzinfo=None)

    app = g["QApplication"].instance() or g["QApplication"]([])

    # Seed sharppy.ini so prefs don't explode on first run.
    cfg_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sharppy.ini")
    cfg = g["Config"](cfg_path)
    try:
        g["PrefDialog"].initConfig(cfg)
    except Exception:
        pass

    prof = g["create_profile"](
        profile="convective",
        pres=pres, hght=hght, tmpc=tmpc, dwpc=dwpc,
        wdir=wdir, wspd=wspd,
        location=str(doc.get("station") or ""),
        date=valid,
        latitude=float(doc.get("latitude") or 35.0),
        missing=-9999.0,
        strictQC=False,
    )

    pc = g["ProfCollection"]({"": [prof]}, [valid])
    pc.setMeta("observed", True)
    pc.setMeta("base_time", valid)
    pc.setMeta("model", "OBSERVED")
    pc.setMeta("run", valid)
    pc.setMeta("fhour", "F000")
    pc.setMeta("loc", str(doc.get("station") or ""))

    win = g["SPCWidget"](parent=None, cfg=cfg)
    win.addProfileCollection(pc, str(doc.get("station") or "OBS"))
    win.resize(width, height)
    win.grab().save(out_path)
    try:
        # A long-lived worker must not leak a widget per render.
        win.destroy()
    except Exception:
        pass


def worker_main() -> int:
    """Persistent warm renderer: pay the interpreter+import cost ONCE, then
    serve JSON-line render requests from stdin until EOF. A bad request never
    kills the worker — it answers {"ok": false, "error": ...} and continues."""
    _load_sharppy()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            render_one(
                req["input"],
                req["out"],
                int(req.get("width") or 1180),
                int(req.get("height") or 800),
            )
        except _TooFewLevels as exc:
            resp = {"ok": False, "error": f"too-few-levels: {exc}"}
        except Exception as exc:  # noqa: BLE001 — report, don't die
            resp = {"ok": False, "error": str(exc) or type(exc).__name__}
        else:
            resp = {"ok": True}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--worker", action="store_true",
                    help="stay alive: read JSON-line render requests on stdin, "
                         "answer each on stdout")
    ap.add_argument("--input")
    ap.add_argument("--out")
    ap.add_argument("--width", type=int, default=1180)
    ap.add_argument("--height", type=int, default=800)
    args = ap.parse_args()

    if args.worker:
        return worker_main()
    if not args.input or not args.out:
        ap.error("--input and --out are required (or pass --worker)")

    try:
        render_one(args.input, args.out, args.width, args.height)
    except _TooFewLevels as exc:
        print(str(exc), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
