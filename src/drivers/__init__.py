"""Device registry from <repo>/devices/devices.json ("pid": [name, category, method, txn, led]),
the one table shared with the web app. Edit it by hand to add or fix a model."""
import json
import os
from collections import namedtuple

from .protocol import build

Device = namedtuple("Device", "pid name category method txn led")

DEFAULT_PID = 0x008A   # Razer Viper Mini (wired) -- the verified default target

_JSON = os.path.join(os.path.dirname(__file__), "..", "..", "devices", "devices.json")
with open(_JSON, encoding="utf-8") as _f:
    _BY_PID = {int(k, 16): Device(int(k, 16), *v) for k, v in json.load(_f).items()}


def get(pid):
    return _BY_PID.get(pid)


def all_devices():
    """Every known Device, sorted by category then pid."""
    return sorted(_BY_PID.values(), key=lambda d: (d.category, d.pid))


__all__ = ["Device", "DEFAULT_PID", "get", "all_devices", "build"]
