# CLAUDE.md

Stdlib-only Python (>=3.14) that drives Razer devices over raw USB-HID on Windows/Linux. Textual is the one optional dep (`uv sync --extra tui`) — import it only in `modules/tui.py`. Verified on Viper Mini (1532:008a).

## Commands
- `uv run python src/main.py -h` — all flags. No args: TUI on a tty, device list when piped.
- `uv run python src/main.py --selftest` — the only regression check; run after touching `drivers/protocol.py` or `devices/devices.json`.

## Layout
- `src/modules/`: `cli` (argparse, `list_connected`, `_selftest`) → `tui`, `settings` (docs/*.txt + logon launcher), `watcher` (game → profile), `gpu` → `core` (parsing, `apply`, reads, Blade/EQ/analog).
- `src/drivers/`: `protocol.py` report builders; `__init__` registry.
- `devices/devices.json`: the one device table (`"pid": [name, category, method, txn, led]`) for both CLI and web. To update it, use other open-source Razer device lists freely while working (download/parse them outside the repo), then add rows for new pids only; existing rows are hand-verified and never overwritten.
- `src/transport/`: `windows.py` (hid.dll/setupapi) | `linux.py` (hidraw ioctl), same API.
- `src/mcp_server.py`: stdlib JSON-RPC MCP server (`.mcp.json`). Never `print()` there.
- `frontend/`: WebHID app (React/Vite). `lib/protocol.js` must build the same bytes as `drivers/protocol.py` for shared actions, plus web-only per-key/zone, scroll and game/macro builders; `lib/limits.js` mirrors `tui.limits()`.

## Rules
- Other open-source projects may be used as references and data sources, but never committed: no names, links, URLs, credits or fetch code for them in any tracked file (code, comments, docs, scripts). Keep helper scripts that download from them out of the repo. Razer's own product names (e.g. Synapse) are fine.

## Gotchas
- Report = 90 bytes: `[1]` txn, `[5]` size, `[6]` class, `[7]` id, `[8..87]` args, `[88]` = XOR of `[2..87]`. Wrong offsets are silently ignored.
- `method` decides the lighting path: `ext_static` (0x0F/0x02), `std_static` (0x03/0x0A), `custom` (single-LED, ext family on led 0x04, txn 0x3f, breathing txn 0xff), `logo`, `kraken` (37-byte output report to RAM addresses in `core.KRAKEN_LIGHTING`, not `build`).
- Windows: control collection = the one with a 91-byte feature report; it's a mouse collection, so open with zero access.
- Linux: try every hidraw node for the pid; needs a `1532` udev rule or root.
- `off` = static black. Effect speed only exists for wave/reactive/starlight (`protocol.speed_byte`) and isn't saved to `settings.txt`.
- Startup on Windows is a bare `RazerRGB.vbs` in the Startup folder (not a `.lnk`) so Task Manager shows "RazerRGB". Keep `--startup apply` in sync with the launcher string.
- Blade perf/charge and headset EQ are verified on 02b7 / 0555 only; others need `--force`. A display MUX switch is impossible from userland — keep that wording honest.
