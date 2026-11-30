"""Textual TUI (the only file allowed to import textual). One control per action, every
pick applies at once; arrowing through lists never touches the device."""

import threading
import webbrowser

from textual import on, work
from textual.app import App, ComposeResult
from textual.color import Color
from textual.containers import Grid, Horizontal, Vertical
from textual.theme import Theme
from textual.widgets import Button, Input, Label, ListItem, ListView, OptionList, Static
from textual.widgets.option_list import Option
from textual.worker import get_current_worker

import drivers
from drivers.protocol import speed_byte
from modules import settings
from modules.core import apply, describe, parse_color, set_brightness, status_line

EFFECTS = {'static': '■', 'breathing': '◍', 'spectrum': '◈', 'wave': '≋',
           'reactive': '✦', 'starlight': '✧', 'off': '○'}
MULTI = {'wave', 'reactive', 'starlight'}            # need a multi-zone device
COLORED = {'static', 'breathing', 'reactive', 'starlight'}
SWATCHES = ('red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'magenta', 'white')
SPEEDS = ('slow', 'med', 'fast')
BRIGHT_STEP = 10
SPONSOR = "https://github.com/sponsors/HamzaYslmn"
_IO = threading.Lock()          # thread workers aren't serialized by exclusive=True

RAZER = Theme(name="razer", primary="#44d62c", secondary="#2fa51f", accent="#44d62c",
              foreground="#e8e8e8", background="#0c0c0c", surface="#151515",
              panel="#1f1f1f", warning="#ffb000", error="#ff4d4d", success="#44d62c", dark=True)


def _single_led(pid):
    d = drivers.get(pid)
    return bool(d) and d.method in ('custom', 'logo', 'kraken')


def limits(pid, effect):
    """(speed_ok, brightness_ok, notes): what this device/effect can't do, in plain words."""
    d = drivers.get(pid)
    name = d.name.removeprefix("Razer ") if d else f"1532:{pid:04x}"
    method = d.method if d else 'custom'
    notes = []
    if method == 'kraken':
        notes.append(f"{name} supports static, breathing, spectrum and off. "
                     "Its brightness can't be changed from here.")
    elif _single_led(pid):
        notes.append(f"{name} has a single LED, so wave, reactive and starlight "
                     "(the effects with a speed setting) need a multi-zone device.")
    if effect in ('spectrum', 'breathing'):
        notes.append(f"{effect.capitalize()} runs at the speed built into the device. "
                     "Razer's protocol has no speed setting for it, on any model.")
    elif effect == 'wave' and method == 'std_static':
        notes.append("This keyboard uses Razer's older lighting protocol, where wave has no speed setting.")
    elif effect in ('static', 'off') and not _single_led(pid):
        notes.append("Speed applies to wave, reactive and starlight.")
    speed_ok = (not _single_led(pid) and speed_byte(effect, 1) is not None
                and not (effect == 'wave' and method == 'std_static'))
    return speed_ok, method != 'kraken', notes


def _hex(rgb):
    return '#%02x%02x%02x' % rgb


def _dot(rgb):
    return f"[{_hex(rgb)}]●[/]" if rgb and any(rgb) else "[dim]○[/]"


class RazerApp(App):
    TITLE = "RazerKit"
    ENABLE_COMMAND_PALETTE = False
    BINDINGS = [("q", "quit", "Quit")]
    CSS = """
    #top, #bar { height: 1; background: $surface; }
    #brand { width: auto; padding: 0 1; color: $primary; text-style: bold; }
    #devname, #now { width: 1fr; padding: 0 1; color: $text-muted; }
    #hint { width: auto; padding: 0 1; color: $text-muted; }
    #body { height: 1fr; padding: 1 1 0 1; }
    .row { height: auto; }
    .panel { border: round $panel-lighten-2; border-title-color: $text-muted;
             padding: 0 1; height: auto; }
    .panel:focus-within { border: round $primary; border-title-color: $primary; }
    Button { min-width: 0; height: 1; border: none; padding: 0 1; }
    #sponsor { background: #ec4899; color: black; text-style: bold; padding: 0 2; }
    #sponsor:hover { background: #f472b6; }
    #save { background: $panel; color: $warning; }
    #save.-on { color: $success; }
    #side { width: 26; height: 1fr; }
    #devices { height: auto; background: transparent; }
    #devices > ListItem { padding: 0 1; }
    #info { color: $text-muted; padding: 1 1 0 1; }
    #details { margin: 1 0 0 1; width: auto; background: $panel; }
    #fx { width: 20; }
    #effect { border: none; background: transparent; padding: 0; height: auto; }
    #color { width: 1fr; }
    #swatches { grid-size: 4 2; grid-gutter: 1 1; height: 3; margin-bottom: 1; }
    .swatch { width: 100%; padding: 0; }
    #preview { width: 11; height: 3; content-align: center middle; text-style: bold; }
    #hex { width: 1fr; }
    #speedp { width: 22; }
    #brightp { width: 1fr; }
    .step { width: 5; padding: 0; background: $panel; }
    #bright { width: 1fr; height: 1; border: none; padding: 0 1; margin: 0 1; background: $panel; }
    .segs { height: 1; }
    #notes { height: auto; padding: 1 1 0 1; color: $text-muted; }
    .seg { width: 1fr; padding: 0; margin-right: 1; background: $panel; text-style: none; }
    .seg.-on { background: $primary; color: $background; text-style: bold; }
    """

    def __init__(self, devs):
        super().__init__()
        self.devs = devs
        self.saved = {p: (a, c) for p, a, c in settings.load()}   # what settings.txt says
        self.pid, self.save, self.bright = None, True, None
        self.effect, self.rgb, self.speed = 'static', (255, 0, 0), 2

    def compose(self) -> ComposeResult:
        pids = [p for p, _n, _ok in self.devs]
        start = pids.index(drivers.DEFAULT_PID) if drivers.DEFAULT_PID in pids else 0
        with Horizontal(id="top"):
            yield Static("◆ RazerKit", id="brand")
            yield Static(id="devname")
            yield Button("♥ Sponsor", id="sponsor")
        with Horizontal(id="body"):
            with Vertical(id="side", classes="panel"):
                yield ListView(*(ListItem(Label(self._dev_label(p, n), id=f"d-{p:04x}"))
                                 for p, n, _ok in self.devs), initial_index=start, id="devices")
                yield Static(id="info")
                yield Button("details", id="details")
            with Vertical():
                with Horizontal(classes="row"):
                    with Vertical(id="fx", classes="panel"):
                        yield OptionList(*(Option(f"{g} {e}", id=e) for e, g in EFFECTS.items()),
                                         id="effect")
                    with Vertical(id="color", classes="panel"):
                        with Grid(id="swatches"):
                            for name in SWATCHES:
                                yield Button("", id=f"c-{name}", classes="swatch", tooltip=name)
                        with Horizontal(classes="row"):
                            yield Static(id="preview")
                            yield Input(placeholder="#rrggbb", id="hex")
                with Horizontal(classes="row"):
                    with Vertical(id="speedp", classes="panel"):
                        with Horizontal(classes="segs"):
                            for i, s in enumerate(SPEEDS, 1):
                                yield Button(s, id=f"s-{i}", classes="seg")
                    with Vertical(id="brightp", classes="panel"):
                        with Horizontal(classes="segs"):
                            yield Button("−", id="b-down", classes="step")
                            yield Input(placeholder="0-100", type="integer", id="bright")
                            yield Button("+", id="b-up", classes="step")
                yield Static(id="notes")
        with Horizontal(id="bar"):
            yield Button(id="save")
            yield Static(id="now")
            yield Static("q quit", id="hint")

    def on_mount(self):
        self.register_theme(RAZER)
        self.theme = "razer"
        for sel, title in (("#side", "Devices"), ("#fx", "Effect"), ("#color", "Color"),
                           ("#speedp", "Speed"), ("#brightp", "Brightness %")):
            self.query_one(sel).border_title = title
        for name in SWATCHES:
            self.query_one(f"#c-{name}").styles.background = Color(*parse_color(name))
        for b in self.query(".seg, .step"):
            b.styles.line_pad = 0                    # CSS rejects 0; tight labels fit at 80 cols
        self._load(self.devs[self.query_one("#devices", ListView).index or 0][0])
        self._show_save()
        self._now("pick an effect or a color")

    # --- state -> widgets ----------------------------------------------------
    def _dev_label(self, pid, name):
        short = name.removeprefix("Razer ")          # every row is Razer; the top bar has the full name
        return f"{_dot(self.saved.get(pid, (None, None))[1])} [b]{short}[/]\n  [dim]1532:{pid:04x}[/]"

    def _load(self, pid):
        """Switch the panels to `pid`, prefilled from its settings.txt row."""
        self.pid, single = pid, _single_led(pid)
        ol = self.query_one("#effect", OptionList)
        for e in MULTI:
            (ol.disable_option if single else ol.enable_option)(e)
        action, rgb = self.saved.get(pid, ('static', None))
        self.effect = ('off' if action == 'static' and rgb == (0, 0, 0)
                       else action if action in EFFECTS and not (single and action in MULTI)
                       else 'static')
        if rgb and any(rgb):
            self.rgb = rgb
        self.bright = None
        self.query_one("#bright", Input).value = ""      # unknown until set (not readable)
        d = drivers.get(pid)
        self.query_one("#devname", Static).update(d.name if d else f"1532:{pid:04x}")
        self.query_one("#info", Static).update(
            f"method {d.method}\ntxn    0x{d.txn:02x}" if d else "unknown model")
        self._show()

    def _show(self):
        self.query_one("#effect", OptionList).highlighted = list(EFFECTS).index(self.effect)
        pv = self.query_one("#preview", Static)
        pv.styles.background = Color(*self.rgb)
        pv.styles.color = "black" if sum(self.rgb) > 380 else "white"
        pv.update(_hex(self.rgb))
        speed_ok, bright_ok, notes = limits(self.pid, self.effect)
        self.query_one("#speedp").disabled = not speed_ok
        self.query_one("#brightp").disabled = not bright_ok
        self.query_one("#notes", Static).update("\n".join(f"[$warning]ⓘ[/] {n}" for n in notes))
        for i in (1, 2, 3):
            self.query_one(f"#s-{i}").set_class(i == self.speed, "-on")

    def _show_save(self):
        b = self.query_one("#save", Button)
        b.label = "● save to device" if self.save else "○ don't save"
        b.set_class(self.save, "-on")

    def _now(self, text):
        self.query_one("#now", Static).update(text)

    # --- events --------------------------------------------------------------
    @on(ListView.Highlighted, "#devices")
    def _device(self, ev):
        pid = self.devs[ev.list_view.index][0]
        if pid != self.pid:
            self._load(pid)

    @on(OptionList.OptionSelected, "#effect")
    def _effect(self, ev):
        self.effect = ev.option.id
        self._show()
        self.fire()

    @on(Button.Pressed, ".swatch")
    def _swatch(self, ev):
        self._set_color(parse_color(ev.button.id[2:]))

    @on(Input.Submitted, "#hex")
    def _custom(self, ev):
        try:
            self._set_color(parse_color(ev.value))
            ev.input.value = ""
        except ValueError as e:
            self.notify(str(e), severity="error")

    @on(Button.Pressed, "#speedp .seg")
    def _speed(self, ev):
        level = int(ev.button.id[2:])
        if level != self.speed:
            self.speed = level
            self._show()
            self.fire()                              # live: re-fire the running effect

    @on(Button.Pressed, ".step")
    def _step(self, ev):
        base = 100 if self.bright is None else self.bright
        self._set_bright(base + (BRIGHT_STEP if ev.button.id == "b-up" else -BRIGHT_STEP))

    @on(Input.Submitted, "#bright")
    def _typed(self, ev):
        if ev.value.isdigit():
            self._set_bright(int(ev.value))

    def _set_bright(self, pct):
        self.bright = max(0, min(100, pct))
        self.query_one("#bright", Input).value = str(self.bright)
        self._brightness(self.pid, self.bright, self.save)

    @on(Button.Pressed, "#save")
    def _toggle_save(self):
        self.save = not self.save
        self._show_save()
        self._now("changes are stored on the device" if self.save
                  else "changes are temporary: not stored, not in settings.txt")

    @on(Button.Pressed, "#details")
    def _details(self):
        self._info(self.pid)

    @on(Button.Pressed, "#sponsor")
    def _sponsor(self):
        webbrowser.open(SPONSOR)
        self.notify("Thank you! ♥  " + SPONSOR.removeprefix("https://"))

    def _set_color(self, rgb):
        self.rgb = rgb
        if self.effect not in COLORED:               # colorless effect picked -> go static
            self.effect = 'static'
        self._show()
        self.fire()

    # --- device I/O (thread workers: HID calls block) ------------------------
    def fire(self):
        action = 'static' if self.effect == 'off' else self.effect      # off == solid black
        rgb = (0, 0, 0) if self.effect == 'off' else self.rgb if action in COLORED else None
        self._apply(self.pid, action, rgb, self.save, speed_byte(action, self.speed))

    @work(thread=True, exclusive=True, group="apply")
    def _apply(self, pid, action, rgb, save, speed):
        try:
            with _IO:                                # one HID writer at a time, in order
                if get_current_worker().is_cancelled:    # a newer pick superseded this one
                    return
                label, _ = apply(pid, action, rgb, save=save, speed=speed)
                if save:
                    settings.save(pid, action, rgb)  # remember for --startup apply at logon
        except (SystemExit, ValueError) as e:        # apply() failures shouldn't kill the app
            return self.call_from_thread(self.notify, str(e), severity="error")
        self.call_from_thread(self._applied, pid, action, rgb, save, label)

    def _applied(self, pid, action, rgb, save, label):
        if save:
            self.saved[pid] = (action, rgb)
            self.query_one(f"#d-{pid:04x}", Label).update(self._dev_label(pid, label))
        spd = f" · {SPEEDS[self.speed - 1]}" if speed_byte(action, 1) else ""
        self._now(f"{_dot(rgb)} {label} → {describe(action, rgb)}{spd}")

    @work(thread=True, exclusive=True, group="bright")
    def _brightness(self, pid, pct, save):
        try:
            with _IO:
                if get_current_worker().is_cancelled:    # a newer press superseded this one
                    return
                set_brightness(pid, pct, save=save)
            self.call_from_thread(self._now, f"brightness {pct}%")
        except (SystemExit, ValueError) as e:
            self.call_from_thread(self.notify, str(e), severity="error")

    @work(thread=True, group="info")
    def _info(self, pid):
        try:
            with _IO:
                line = status_line(pid).replace("  ", "\n")
        except SystemExit as e:
            line = str(e)
        self.call_from_thread(self.query_one("#info", Static).update, line)


def run(devs):
    RazerApp(devs).run()
