<p align="center"><a href="https://hamzayslmn.github.io/open-razerkit/"><img src="docs/logo.png" alt="open-razerkit logo, opens the browser version" width="140" /></a></p>

<h1 align="center">open-razerkit</h1>

> Razer RGB, effects and device settings over raw USB-HID — no Synapse, no drivers, no background process. Windows & Linux, pure Python stdlib.

No install at all? Use the **[browser version](https://hamzayslmn.github.io/open-razerkit/)** (Chrome/Edge, WebHID) — it also has per-key and per-zone editors.

![WebUI](docs/webUI.png)

## Setup

Install uv, then `uv sync` (add `--extra tui` for the terminal UI).

Linux needs write access to `/dev/hidraw*` (or `sudo`):
```bash
echo 'SUBSYSTEM=="hidraw", ATTRS{idVendor}=="1532", MODE="0660", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/99-razer.rules
sudo udevadm control --reload && sudo udevadm trigger
```

## Usage

```bash
uv run python src/main.py                    # TUI (or device list when piped)
uv run python src/main.py red                # static color: name, ff0000 or '255,0,0'
uv run python src/main.py breathing 00ff88   # spectrum | breathing | wave | reactive | starlight | off
uv run python src/main.py red -d all         # -d: list number, pid (008a) or all; --temp = don't save
uv run python src/main.py --brightness 60 --dpi 1600 --poll 1000
uv run python src/main.py --info             # battery, firmware, serial, DPI, Hz
uv run python src/main.py --startup install  # re-apply saved colors at logon (no admin)
uv run python src/main.py --profile save fps && uv run python src/main.py --game add cs2.exe fps
uv run python src/main.py --watch            # switch profiles when a mapped game is in front
```

Device-specific: `--eq game` (BlackShark V2 Pro on-device EQ), `--perf gaming` / `--charge 80` (Blade laptops), `--gpu eco|on|status` (power the dGPU off — not a MUX switch, which no userland tool can do), `--analog on|off` (Huntsman analog driver mode). Untested models need `--force`. `-h` lists everything.

**MCP:** `uv run python src/mcp_server.py` exposes `list_devices`, `set_color`, `set_effect`, `get_polling_rate`; Claude Code picks it up from `.mcp.json`.

## Notes

Verified on the Viper Mini; 300+ models are in [`devices/devices.json`](devices/devices.json) (edit it to add or fix a model), and `--txn` / `--led` let you tune one that doesn't respond. Wave, reactive and starlight need a multi-zone device. Close other RGB software, or it may overwrite your color.

## ❤️ Sponsor

If this saved you from running Synapse, consider [sponsoring](https://github.com/sponsors/HamzaYslmn).
