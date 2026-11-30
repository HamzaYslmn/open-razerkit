import { useEffect, useRef, useState } from "react";
import { DEFAULT_PID, getDevice } from "./lib/devices.js";
import { matrixFor, zonesFor } from "./lib/matrix.js";
import { layoutFor } from "./lib/keyLayout.js";
import { buildReports, buildCustomFrame, brightnessReport, setDpiReport, setPollReport, setPoll2Report,
         setScrollModeReport, setScrollAccelReport, setSmartReelReport, setGameModeReport, setMacroModeReport,
         bladePerf, bladeCharge, PERF_MODES, buildKraken, speedByte } from "./lib/protocol.js";
import { limits } from "./lib/limits.js";
import MatrixPad from "./components/MatrixPad.jsx";
import ZoneEditor from "./components/ZoneEditor.jsx";
import DeviceControls from "./components/DeviceControls.jsx";
import LaptopControls from "./components/LaptopControls.jsx";
import ProfilesCard from "./components/ProfilesCard.jsx";
import { VID, supported, listDevices, requestDevices, indexByPid, sendReports, sendOutputReports, readHz, readDpi, readInfo } from "./lib/hid.js";
import { clamp, hex4, rgbToHex, QUICK, parseColor, describe } from "./lib/color.js";
import { store, persist } from "./lib/store.js";
import { makeT, useI18n } from "./i18n/index.jsx";
import logo from "./assets/logo.png";

const HID = supported();
const initRGB = Array.isArray(store.lastRGB) ? store.lastRGB.map(clamp) : [0, 255, 136];
// analog-optical keyboards (adjustable actuation) — mirrors ANALOG_PIDS in core.py
const ANALOG_PIDS = new Set([0x0266, 0x0282, 0x02a6, 0x02a7, 0x02b0, 0x02cf]);
// [action, i18n key, glyph, needs multi-zone]
const FX = [["static", "fxStatic", "●", false], ["breathing", "fxBreathing", "◍", false], ["spectrum", "fxSpectrum", "◈", false],
            ["reactive", "fxReactive", "✦", true], ["wave", "fxWave", "≋", true], ["starlight", "fxStarlight", "✧", true],
            ["off", "fxOff", "○", false]];
const USES_COLOR = new Set(["static", "breathing", "reactive", "starlight"]);
const SPONSOR = "https://github.com/sponsors/HamzaYslmn";

// rich (HTML) string → props for dangerouslySetInnerHTML; plain string → text.
const html = (s) => ({ dangerouslySetInnerHTML: { __html: s } });
const Heart = ({ className }) => <svg className={className} viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7-4.5-9.5-9C1 9 2.5 5.5 6 5.5c2 0 3.2 1.2 4 2.3.8-1.1 2-2.3 4-2.3 3.5 0 5 3.5 3.5 6.5C19 16.5 12 21 12 21z" /></svg>;
const Section = ({ title, help, className = "", children }) => (
  <section className={className}>
    <h2 className="eyebrow text-[11px] font-semibold uppercase tracking-wider text-neutral-400">{title}</h2>
    <p className="mt-1 mb-3 text-[11px] leading-relaxed text-neutral-500">{help}</p>
    {children}
  </section>
);
const input = "rounded-md bg-neutral-800/80 border border-neutral-700 px-2.5 py-1.5 text-sm font-mono focus:border-emerald-500 focus:outline-none";

export default function App() {
  const { t, lang, setLang } = useI18n();
  const [devicesByPid, setDevicesByPid] = useState(new Map());
  const [currentPid, setCurrentPid] = useState(null);
  const [rgb, setRgb] = useState(initRGB);
  const [hexText, setHexText] = useState(rgbToHex(initRGB).slice(1));
  const [save, setSave] = useState(store.save ?? true);
  const [txnOv, setTxnOv] = useState(typeof store.txn === "string" ? store.txn : "");
  const [ledOv, setLedOv] = useState(typeof store.led === "string" ? store.led : "");
  const [brightness, setBrightness] = useState(typeof store.lastBrightness === "number" ? store.lastBrightness : 100);
  const [dpiText, setDpiText] = useState("");
  const [poll, setPoll] = useState("");
  const [status, setStatusState] = useState({ msg: "", kind: "" });
  const [toasts, setToasts] = useState([]);
  const [hz, setHz] = useState(null);
  const [info, setInfo] = useState(null);
  const [reading, setReading] = useState(false);
  const [sponsor, setSponsor] = useState(true);
  const [blocked, setBlocked] = useState(new Set());  // pids whose writes the OS blocks (see hid.js)
  const [tab, setTab] = useState("lighting");
  const [effect, setEffect] = useState("static");     // last applied lighting action ("off" = static black)
  const [speed, setSpeed] = useState(store.speed ?? 2);   // 1 slow / 2 medium / 3 fast

  const applyTimer = useRef(null);
  const briTimer = useRef(null);
  const toastId = useRef(0);
  // latest state for async callbacks (timers / HID events) — avoids stale closures
  const live = useRef({});
  live.current = { currentPid, devicesByPid, save, txnOv, ledOv, lang, speed, effect, blocked };

  // --- toasts / status ---
  const toast = (msg, kind = "ok") => {
    const id = ++toastId.current;
    setToasts((ts) => [...ts, { id, msg, kind }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), kind === "err" ? 6500 : 3000);
  };
  const setStatus = (msg, kind) => setStatusState({ msg, kind });
  // e.blocked (Windows locks the device's control interface): say it once, in plain words, and show the banner
  const fail = (e, msg = e.message) => {
    if (!e.blocked) { setStatus(msg, "err"); toast(msg, "err"); return; }
    const pid = live.current.currentPid;
    setStatus(t("blockedShort"), "err");
    if (live.current.blocked.has(pid)) return;
    toast(t("blockedShort"), "err");
    live.current.blocked = new Set(live.current.blocked).add(pid);
    setBlocked(live.current.blocked);
  };

  // --- method / txn / led for the selected device, with the Advanced overrides ---
  const ovTxn = () => { const v = (live.current.txnOv || "").trim(); return v ? parseInt(v, 16) : null; };
  const ovLed = () => { const v = (live.current.ledOv || "").trim(); return v ? parseInt(v, 16) : null; };
  const methodTxnLed = () => {
    const dev = getDevice(live.current.currentPid);
    return {
      method: dev ? dev.method : "custom",
      txn: ovTxn() ?? (dev ? dev.txn : 0x3f),
      led: ovLed() ?? (dev ? dev.led : 0x00),
    };
  };
  const txnCandidates = () => {
    const dev = getDevice(live.current.currentPid);
    return [...new Set([...(dev ? [dev.txn] : [0x3f]), 0xFF, 0x1F, 0x3F])];
  };
  // run fn(pid) for the selected device, or warn when nothing is connected
  const withPid = (fn) => {
    const pid = live.current.currentPid;
    if (pid == null) { toast(t("connectFirst"), "warn"); return; }
    return fn(pid);
  };

  // Pick the wire path: Kraken headsets speak an output-report protocol, all
  // other devices ride feature reports. (mirrors core.apply's kraken branch)
  const lightingSend = (pid, method, action, color, txn, led) => {
    const cands = live.current.devicesByPid.get(pid);
    if (method === "kraken") return sendOutputReports(cands, buildKraken(pid, action, color));
    return sendReports(cands, buildReports(method, action, color, txn, led, live.current.save,
                                           { speed: speedByte(action, live.current.speed) }));
  };

  // --- apply (port of core.apply) ---
  const applyAction = (action, color) => withPid(async (pid) => {
    const { method, txn, led } = methodTxnLed();
    const label = getDevice(pid)?.name || `unknown 1532:${hex4(pid)}`;
    try {
      await lightingSend(pid, method, action, color, txn, led);
      setStatus(t("okApply", { label, desc: describe(action, color) }), "ok");
      setEffect(action === "static" && color && !color.some(Boolean) ? "off" : action);
      const key = hex4(pid);
      store.perDevice[key] = { rgb: color ? color.map(clamp) : store.perDevice[key]?.rgb, action };
      if (color?.some(Boolean)) store.lastRGB = color.map(clamp);   // Off never blackens the picker
      store.lastPid = pid; persist();
    } catch (e) { fail(e, `${label}: ${e.message}`); }
  });
  const applyDebounced = (action, color) => { clearTimeout(applyTimer.current); applyTimer.current = setTimeout(() => applyAction(action, color), 500); };
  const applyNow = (action, color) => { clearTimeout(applyTimer.current); applyAction(action, color); };
  // a new color keeps the running effect when that effect uses a color, else goes static
  const colorAction = () => (USES_COLOR.has(live.current.effect) ? live.current.effect : "static");

  // --- profiles: snapshot of per-device state; apply hits every connected device in it ---
  const profileSnapshot = () => {
    const snap = {};
    for (const [key, ent] of Object.entries(store.perDevice)) {
      if (ent && (Array.isArray(ent.rgb) || ent.action)) snap[key] = { rgb: ent.rgb, action: ent.action || "static" };
    }
    // capture the active device's live picker color too, in case its apply is
    // still debounced — so a save right after picking still records it
    if (live.current.currentPid != null) {
      const key = hex4(live.current.currentPid);
      if (!snap[key]) snap[key] = { rgb: rgb.map(clamp), action: "static" };
    }
    return Object.keys(snap).length ? snap : null;
  };
  async function applyProfile(name) {
    const prof = (store.profiles || {})[name];
    if (!prof) return;
    // fire every device at once so keyboard + mouse change color simultaneously
    const tasks = [];
    for (const [key, ent] of Object.entries(prof)) {
      const pid = parseInt(key, 16);
      if (!live.current.devicesByPid.has(pid) || !ent) continue;
      const d = getDevice(pid);
      const method = d ? d.method : "custom", txn = d ? d.txn : 0x3f, led = d ? d.led : 0x00;
      const action = ent.action || "static";
      const color = Array.isArray(ent.rgb) ? ent.rgb.map(clamp) : null;
      if (action === "static" && !color) continue;
      tasks.push(
        lightingSend(pid, method, action, color, txn, led)
          .then(() => { store.perDevice[key] = { rgb: color ?? store.perDevice[key]?.rgb, action }; }),
      );
    }
    const results = await Promise.allSettled(tasks);
    const n = results.filter((r) => r.status === "fulfilled").length;
    const firstErr = results.find((r) => r.status === "rejected")?.reason || null;
    persist();
    if (n) {
      setStatus(t("okProfile", { name, n }), "ok"); toast(t("okProfile", { name, n }), "ok");
      if (live.current.currentPid != null) reflect(live.current.currentPid);
    } else {
      toast(firstErr ? (firstErr.blocked ? t("blockedShort") : firstErr.message) : t("profNoDev"), firstErr ? "err" : "warn");
    }
  }

  // --- color sync: fromText=true means the hex input is the source (don't clobber it) ---
  function setColor(next, { fromText = false, apply = false } = {}) {
    next = next.map(clamp);
    setRgb(next);
    if (!fromText) setHexText(rgbToHex(next).slice(1));
    if (apply) applyDebounced(colorAction(), next);
  }
  const pickColor = (c) => { setColor(c); applyNow(colorAction(), c); };

  const setBrightnessDevice = (pct) => withPid(async (pid) => {
    const { method, txn, led } = methodTxnLed();
    const level = Math.round(Math.max(0, Math.min(100, pct)) * 255 / 100);
    try {
      await sendReports(live.current.devicesByPid.get(pid), brightnessReport(method, level, txn, led, live.current.save));
      setStatus(t("okBrightness", { pct }), "ok"); store.lastBrightness = pct; persist();
    } catch (e) { fail(e); }
  });

  // re-read the live values (Hz + DPI) and update the display for the given device
  const refreshLive = async (pid) => {
    const cands = live.current.devicesByPid.get(pid), d = getDevice(pid);
    const hz = await readHz(cands, pid, d);
    if (live.current.currentPid === pid && hz != null) setHz(hz);
    const dpi = await readDpi(cands, pid, d);
    if (live.current.currentPid === pid && dpi) setInfo((prev) => (prev ? { ...prev, dpi } : { battery: null, charging: null, fw: null, serial: null, dpi }));
  };

  const setDpiWeb = (spec) => withPid(async (pid) => {
    const m = String(spec).toLowerCase().split("x");                 // "1600" or "1600x800"
    const x = +m[0], y = m[1] ? +m[1] : x;
    if (!(x >= 100 && x <= 30000 && y >= 100 && y <= 30000)) { toast(t("dpiRange"), "err"); return; }
    const reports = [];
    for (const tx of txnCandidates()) reports.push(...setDpiReport(x, y, tx));
    try {
      await sendReports(live.current.devicesByPid.get(pid), reports);
      setStatus(t("okDpi", { x: x === y ? x : `${x}×${y}` }), "ok");
      setTimeout(() => refreshLive(pid), 300);                       // confirm the change from the device
    } catch (e) { fail(e); }
  });
  const setPollWeb = (rate) => withPid(async (pid) => {
    const build = [1000, 500, 125].includes(rate) ? setPollReport : setPoll2Report;  // HyperPolling for the rest
    const reports = [];
    try { for (const tx of txnCandidates()) reports.push(...build(rate, tx)); }
    catch (e) { toast(e.message, "err"); return; }
    try {
      await sendReports(live.current.devicesByPid.get(pid), reports);
      setStatus(t("okPoll", { hz: rate }), "ok");
      setTimeout(() => refreshLive(pid), 300);                       // confirm the change from the device
    } catch (e) { fail(e); }
  });
  // onboard toggles + Blade controls — fire-and-forget, no readback
  const sendSimple = (reports, what, val, errMsg) => withPid(async (pid) => {
    try { await sendReports(live.current.devicesByPid.get(pid), reports); setStatus(t("okSet", { what, val }), "ok"); }
    catch (e) { fail(e, errMsg || e.message); }
  });
  const onOff = (on) => (on ? "on" : "off");
  const featTxn = () => methodTxnLed().txn;
  const onScrollMode = (mode) => sendSimple(setScrollModeReport(mode, featTxn()), t("scrollLabel"), mode ? t("scrollTactile") : t("scrollFree"));
  const onScrollAccel = (on) => sendSimple(setScrollAccelReport(on, featTxn()), t("accelLabel"), onOff(on));
  const onSmartReel = (on) => sendSimple(setSmartReelReport(on, featTxn()), t("smartReelLabel"), onOff(on));
  const onGameMode = (on) => sendSimple(setGameModeReport(on), t("gameModeLabel"), onOff(on));
  const onMacroMode = (on) => sendSimple(setMacroModeReport(on), t("macroModeLabel"), onOff(on));
  const onBladePerf = (mode) => sendSimple(bladePerf(PERF_MODES[mode]), t("bladePerf"), mode, t("bladeReach"));
  const onBladeCharge = (spec) => {
    const off = String(spec).toLowerCase() === "off";
    const pct = off ? 0 : +spec;
    if (!off && !(pct >= 50 && pct <= 95)) { toast("50-95% or off", "err"); return; }
    sendSimple(bladeCharge(pct), t("bladeCharge"), off ? "off" : pct + "%", t("bladeReach"));
  };

  // --- per-key frame + per-zone (custom lighting) ---
  const applyFrame = (frameRows) => withPid(async (pid) => {
    const { method, txn, led } = methodTxnLed();
    try {
      await sendReports(live.current.devicesByPid.get(pid), buildCustomFrame(method, frameRows, txn, led, live.current.save));
      setStatus(t("okFrame", { n: frameRows.reduce((s, r) => s + r.colors.length, 0) }), "ok");
    } catch (e) { fail(e); }
  });
  const applyZone = (zoneLed, color) => withPid(async (pid) => {
    const { method, txn } = methodTxnLed();
    try {
      await sendReports(live.current.devicesByPid.get(pid), buildReports(method, "static", color, txn, zoneLed, live.current.save));
      setStatus(t("okZone", { zone: "0x" + zoneLed.toString(16).padStart(2, "0"), hex: rgbToHex(color) }), "ok");
    } catch (e) { fail(e); }
  });

  // --- device discovery ---
  const refresh = async () => {
    try { setDevicesByPid(indexByPid(await listDevices())); }
    catch (e) { toast("device scan failed: " + e.message, "err"); }
  };
  const reflect = (pid) => {   // show a device's last-known color + effect (preview only)
    const d = store.perDevice[hex4(pid)];
    if (Array.isArray(d?.rgb) && d.rgb.some(Boolean)) setColor(d.rgb.map(clamp));
    const a = d?.action || "static";
    setEffect(a === "static" && Array.isArray(d?.rgb) && !d.rgb.some(Boolean) ? "off" : a);
  };
  async function connect() {
    let granted;
    try { granted = await requestDevices(); } catch (e) { toast(e.message, "err"); return; }
    if (!granted.length) { toast(t("noDeviceSelected"), "warn"); return; }
    // merge granted with already-permitted so a just-granted device is never lost
    const known = await listDevices();
    const map = indexByPid([...new Set([...known, ...granted])]);
    setDevicesByPid(map);
    const pid = granted[0].productId;
    if (map.has(pid)) {
      setCurrentPid(pid);
      toast(t("connected", { name: getDevice(pid)?.name || granted[0].productName || hex4(pid) }), "ok");
    } else {
      toast(t("noUsable", { name: granted[0].productName || `1532:${hex4(pid)}` }), "err");
    }
  }

  // mount: initial scan + HID connect/disconnect listeners
  useEffect(() => {
    if (!HID) return;
    refresh();
    const name = (d) => getDevice(d.productId)?.name || d.productName || "Razer";
    const onConnect = (e) => { refresh(); if (e.device?.vendorId === VID) toast(makeT(live.current.lang)("connected", { name: name(e.device) }), "ok"); };
    const onDisconnect = (e) => { refresh(); if (e.device?.vendorId === VID) toast(makeT(live.current.lang)("disconnected", { name: name(e.device) }), "warn"); };
    navigator.hid.addEventListener("connect", onConnect);
    navigator.hid.addEventListener("disconnect", onDisconnect);
    return () => { navigator.hid.removeEventListener("connect", onConnect); navigator.hid.removeEventListener("disconnect", onDisconnect); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // keep a valid selection as the device set changes
  useEffect(() => {
    setCurrentPid((prev) => {
      if (prev != null && devicesByPid.has(prev)) return prev;
      const pids = [...devicesByPid.keys()];
      if (!pids.length) return null;
      if (store.lastPid && devicesByPid.has(store.lastPid)) return store.lastPid;
      if (devicesByPid.has(DEFAULT_PID)) return DEFAULT_PID;
      return pids.sort((a, b) => a - b)[0];
    });
  }, [devicesByPid]);

  // selected device changed: show its last color/effect, then read Hz + battery/dpi/fw/serial
  useEffect(() => {
    const pid = currentPid;
    if (pid == null) { setHz(null); setInfo(null); setReading(false); return; }
    reflect(pid);
    let alive = true;
    setInfo(null); setReading(true); setDpiText(""); setPoll("");
    const cands = live.current.devicesByPid.get(pid), dev = getDevice(pid);
    (async () => {
      const h = await readHz(cands, pid, dev);
      if (alive) setHz(h);
      const inf = await readInfo(cands, pid, dev);
      if (!alive) return;
      setInfo(inf); setReading(false);
      if (inf.dpi) setDpiText(String(inf.dpi[0]));
    })();
    return () => { alive = false; };
  }, [currentPid]); // eslint-disable-line react-hooks/exhaustive-deps

  // live poll: re-read Hz + DPI every 3s for mice, so external changes show up.
  // Self-scheduling (no overlap) and paused while the tab is hidden.
  useEffect(() => {
    const pid = currentPid;
    if (pid == null || getDevice(pid)?.category !== "mouse") return;
    let alive = true, timer;
    const tick = async () => {
      if (!document.hidden) await refreshLive(pid);
      if (alive) timer = setTimeout(tick, 3000);
    };
    timer = setTimeout(tick, 3000);
    return () => { alive = false; clearTimeout(timer); };
  }, [currentPid]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- derived view data ---
  const pids = [...devicesByPid.keys()].sort((a, b) => a - b);
  const dev = currentPid != null ? getDevice(currentPid) : null;
  const cat = dev?.category;
  const lim = limits(dev, effect);                     // what this device/effect can't do, and why
  const FX_KEY = { spectrum: "fxSpectrum", breathing: "fxBreathing" };
  const notes = lim.notes.map(([k, v]) => t(k, v?.effect ? { ...v, effect: t(FX_KEY[v.effect]) } : v));
  const changeSpeed = (l) => {
    setSpeed(l); store.speed = l; persist();
    live.current.speed = l;                            // applyNow below runs before the re-render
    if (lim.speedOk) applyNow(effect, effect === "wave" ? null : rgb);
  };
  const pickEffect = (act) => applyNow(act === "off" ? "static" : act, act === "off" ? [0, 0, 0] : USES_COLOR.has(act) ? rgb : null);
  const matrix = currentPid != null ? matrixFor(currentPid) : null;
  const zones = zonesFor(currentPid);
  const isKb = cat === "keyboard";
  const isBlade = !!(dev && dev.name.includes("Blade"));       // laptop: fan/perf/charge
  const isAnalog = ANALOG_PIDS.has(currentPid);
  const hasDeviceTab = cat === "mouse" || isKb;                 // headsets/accessories: lighting only

  const badges = [];
  if (reading) badges.push(t("reading"));
  else {
    if (info?.battery != null) badges.push(`🔋 ${info.battery}%${info.charging ? " ⚡" : ""}`);
    if (info?.dpi) badges.push(`${info.dpi[0]}×${info.dpi[1]} dpi`);
    if (hz) badges.push(`${hz} Hz`);
    if (info?.fw) badges.push(`fw ${info.fw}`);
  }
  const meta = currentPid == null ? "" : [
    dev ? `method ${dev.method} · txn 0x${dev.txn.toString(16)} · led 0x${dev.led.toString(16)}` : "unknown model · falls back to custom / txn 3f",
    `1532:${hex4(currentPid)}`, info?.serial,
  ].filter(Boolean).join("  ·  ");

  const tabs = [["lighting", t("tabLighting")], ...(hasDeviceTab ? [["device", t("tabDevice")]] : []), ["profiles", t("tabProfiles")]];
  const activeTab = tabs.some(([k]) => k === tab) ? tab : "lighting";

  const commitHex = (raw) => { try { pickColor(parseColor(raw)); } catch (e) { fail(e); } };

  return (
    <>
      <div className="pointer-events-none fixed bottom-4 right-4 z-40 flex w-80 max-w-[90vw] flex-col gap-2">
        {toasts.map((tt) => (
          <div key={tt.id} className={"toast-in pointer-events-auto rounded-lg border px-4 py-3 text-sm shadow-xl " + (
            tt.kind === "err" ? "border-red-500/40 bg-red-950/80 text-red-100"
            : tt.kind === "warn" ? "border-amber-500/40 bg-amber-950/80 text-amber-100"
            : "border-emerald-500/40 bg-emerald-950/80 text-emerald-100")}>{tt.msg}</div>
        ))}
      </div>

      <main className="mx-auto w-full max-w-4xl">
        <header className="mb-6 flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-black ring-1 ring-white/10">
            <img src={logo} alt="RazerKit" className="h-full w-full object-cover" />
          </span>
          <div className="flex-1 min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-neutral-100">RazerKit</h1>
            <p className="text-xs text-neutral-500">{t("headerSub")}</p>
          </div>
          <a href={SPONSOR} target="_blank" rel="noopener"
             className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-pink-500 hover:bg-pink-400 px-3 py-1.5 text-xs font-bold text-black transition">
            <Heart className="h-3.5 w-3.5" /><span className="hidden sm:inline">{t("sponsorShort")}</span>
          </a>
          <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language" className="shrink-0 rounded-lg bg-neutral-800/80 border border-neutral-700 px-2 py-1.5 text-xs font-semibold focus:border-emerald-500 focus:outline-none">
            <option value="en">EN</option>
            <option value="tr">TR</option>
          </select>
        </header>

        {sponsor && (
        <div id="sponsor" className="relative mb-6 flex flex-col gap-3 rounded-xl border border-pink-500/20 bg-pink-500/[0.06] p-4 pr-10 sm:flex-row sm:items-center">
          <button onClick={() => setSponsor(false)} aria-label="Close" className="absolute top-2.5 right-2.5 grid h-6 w-6 place-items-center rounded-md text-neutral-500 hover:bg-white/10 hover:text-neutral-200 transition">
            <svg className="h-4 w-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l8 8M14 6l-8 8" /></svg>
          </button>
          <span className="hidden h-9 w-9 shrink-0 place-items-center rounded-full bg-pink-500/15 text-pink-400 ring-1 ring-pink-500/30 sm:grid"><Heart className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-neutral-100">{t("sponsorTitle")}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-neutral-400">{t("sponsorBody")}</p>
          </div>
          <a href={SPONSOR} target="_blank" rel="noopener"
             className="flex shrink-0 items-center justify-center gap-2 rounded-lg bg-pink-500 hover:bg-pink-400 px-4 py-2 text-sm font-bold text-black transition">
            <Heart className="h-4 w-4" /><span>{t("sponsorBtn")}</span>
          </a>
        </div>
        )}

        {!HID && <div {...html(t("unsupported"))} className="mb-6 rounded-xl border border-red-800/60 bg-red-950/40 p-4 text-sm text-red-300" />}

        {/* nothing connected: one clear call to action */}
        {HID && !pids.length && (
        <div className="panel rounded-xl border border-white/5 bg-neutral-900/85 px-5 py-10 text-center shadow-lg shadow-black/20">
          <h2 className="text-lg font-bold text-neutral-100">{t("connectTitle")}</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-neutral-400">{t("connectHelp")}</p>
          <button onClick={connect} className="mt-5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-7 py-3 text-sm font-bold text-black transition">{t("connect")}</button>
          <ol className="mx-auto mt-8 grid max-w-lg grid-cols-3 gap-2.5 text-left">
            {[["step1", "step1d"], ["step2", "step2d"], ["step3", "step3d"]].map(([s, d], i) => (
              <li key={s} className="step rounded-lg border border-white/5 bg-neutral-950/40 px-3 py-2.5">
                <p className="text-xs font-semibold text-neutral-200"><span className="mr-1.5 font-mono text-emerald-500">{i + 1}.</span>{t(s)}</p>
                <p className="hidden text-[11px] text-neutral-500 sm:block">{t(d)}</p>
              </li>
            ))}
          </ol>
        </div>
        )}

        {pids.length > 0 && (<>
        {/* device bar: which device you're editing, at a glance */}
        <div className="panel rounded-xl border border-white/5 bg-neutral-900/85 p-3 sm:p-4 shadow-lg shadow-black/20">
          <div className="flex flex-wrap items-center gap-2">
            {pids.map((p) => {
              const d = getDevice(p), on = p === currentPid;
              return (
                <button key={p} onClick={() => setCurrentPid(p)} aria-pressed={on}
                        className={"flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition " +
                          (on ? "border-emerald-500/60 bg-emerald-500/10" : "border-neutral-700 bg-neutral-800/50 hover:border-neutral-500")}>
                  <span className={"h-2 w-2 shrink-0 rounded-full " + (on ? "bg-emerald-400 pulse-dot" : "bg-neutral-600")} />
                  <span className="leading-tight">
                    <span className={"block text-sm font-semibold " + (on ? "text-neutral-100" : "text-neutral-300")}>{d ? d.name.replace(/^Razer /, "") : `1532:${hex4(p)}`}</span>
                    <span className="block text-[10px] text-neutral-500">{d ? t("cat_" + d.category) : t("catUnknown")}</span>
                  </span>
                </button>
              );
            })}
            <button onClick={connect} className="rounded-lg border border-dashed border-neutral-600 hover:border-emerald-500 hover:text-emerald-300 px-3 py-2 text-sm font-semibold text-neutral-400 transition">+ {t("connect")}</button>
            <label className="tip ml-auto flex items-center gap-2 text-xs text-neutral-400 cursor-pointer select-none">
              <input type="checkbox" checked={save} onChange={(e) => { setSave(e.target.checked); store.save = e.target.checked; persist(); }} className="h-3.5 w-3.5 accent-emerald-500" />
              <span>{t("saveToggle")}</span>
              <span {...html(t("saveTip"))} className="tip-body text-left" />
            </label>
          </div>
          {badges.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {badges.map((b) => <span key={b} className="rounded-md bg-black/30 px-2 py-0.5 font-mono text-[11px] text-emerald-300/80">{b}</span>)}
            </div>
          )}
        </div>

        <nav role="tablist" className="mt-5 flex border-b border-white/10">
          {tabs.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={activeTab === k} onClick={() => setTab(k)}
                    className={"-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition " +
                      (activeTab === k ? "border-emerald-500 text-neutral-100" : "border-transparent text-neutral-500 hover:text-neutral-200")}>
              {label}
            </button>
          ))}
        </nav>

        <div className="panel mt-4 rounded-xl border border-white/5 bg-neutral-900/85 p-5 sm:p-6 shadow-lg shadow-black/20">
          {blocked.has(currentPid) && (
          <div role="alert" className="mb-6 flex gap-3 rounded-lg border border-red-500/30 bg-red-500/[0.07] px-4 py-3">
            <svg className="mt-0.5 h-4 w-4 shrink-0 text-red-400" viewBox="0 0 20 20" fill="currentColor"><path d="M10 2a8 8 0 100 16 8 8 0 000-16zm.9 12H9.1v-1.8h1.8V14zm0-3H9.1V6h1.8v5z" /></svg>
            <div>
              <p className="text-sm font-semibold text-red-100">{t("blockedTitle")}</p>
              <p {...html(t("blockedBody"))} className="mt-1 text-xs leading-relaxed text-red-100/70" />
            </div>
          </div>
          )}
          {activeTab === "lighting" && (<>
          <div className="grid gap-7 lg:grid-cols-[1.3fr_1fr] lg:gap-8">
            <Section title={t("colorTitle")} help={t("colorHelp")}>
              {/* the swatch IS the picker: an invisible native color input covers it */}
              <div className="relative grid min-h-28 place-items-center rounded-xl ring-1 ring-white/10 focus-within:ring-2 focus-within:ring-emerald-400" style={{ background: rgbToHex(rgb) }}>
                <input type="color" aria-label={t("colorTitle")} value={rgbToHex(rgb)} onChange={(e) => setColor(parseColor(e.target.value), { apply: true })}
                       className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                <span className="pointer-events-none rounded-md bg-black/55 px-2 py-1 text-xs font-semibold text-white">{t("pickHint")}</span>
              </div>

              <div className="mt-3 flex items-center gap-3">
                <label className="flex w-36 items-center rounded-lg bg-neutral-800/80 border border-neutral-700 focus-within:border-emerald-500">
                  <span className="pl-2.5 text-neutral-500 font-mono text-sm">#</span>
                  <input type="text" maxLength={6} value={hexText} placeholder="00ff88" aria-label={t("hexLabel")}
                         onChange={(e) => { setHexText(e.target.value); try { setColor(parseColor(e.target.value), { fromText: true, apply: true }); } catch { /* partial */ } }}
                         onBlur={(e) => commitHex(e.target.value)}
                         onKeyDown={(e) => { if (e.key === "Enter") commitHex(e.target.value); }}
                         className="w-full bg-transparent px-1.5 py-2 text-sm font-mono uppercase focus:outline-none" />
                </label>
                <div className="flex flex-1 flex-wrap gap-1.5">
                  {QUICK.map(([name, c]) => (
                    <button key={name} title={t("preset_" + name)} aria-label={t("preset_" + name)} onClick={() => pickColor(c)}
                            className={"swatch h-7 w-7 rounded-full ring-1 ring-inset ring-black/30 " + (rgbToHex(rgb) === rgbToHex(c) ? "outline outline-2 outline-offset-2 outline-white/70" : "hover:ring-white/50")}
                            style={{ background: rgbToHex(c) }} />
                  ))}
                </div>
              </div>

              <div className={"mt-5 transition " + (lim.brightOk ? "" : "opacity-35")}>
                <div className="mb-1 flex items-center justify-between text-[11px] text-neutral-500">
                  <span>{t("brightnessLabel")}</span><span className="font-mono">{brightness}%</span>
                </div>
                <input type="range" min={0} max={100} value={brightness} disabled={!lim.brightOk} aria-label={t("brightnessLabel")}
                       onChange={(e) => { const v = +e.target.value; setBrightness(v); clearTimeout(briTimer.current); briTimer.current = setTimeout(() => setBrightnessDevice(v), 500); }}
                       className="w-full" style={{ background: "linear-gradient(90deg,#171717,#fafafa)" }} />
              </div>
            </Section>

            <Section title={t("effectTitle")} help={t("effectsHelp")} className="lg:border-l lg:border-white/5 lg:pl-8">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">
                {FX.map(([act, key, glyph, multi]) => {
                  const on = !multi || lim.multiOk;
                  return (
                    <button key={act} onClick={() => pickEffect(act)} disabled={!on} title={t(key + "Tip")} aria-pressed={effect === act}
                            className={"fx rounded-md border border-neutral-700 bg-neutral-800/60 px-2.5 py-2 text-left text-xs font-semibold enabled:hover:border-emerald-500/50 enabled:hover:bg-neutral-700/80 disabled:cursor-not-allowed disabled:opacity-30 lg:last:col-span-2"
                              + (effect === act ? " fx-on" : "")}>
                      <span className="flex items-center gap-1.5"><span className="text-emerald-400/80">{glyph}</span>{t(key)}</span>
                      <span className="block text-[10px] font-normal text-neutral-500">{t(key + "Sub")}</span>
                    </button>
                  );
                })}
              </div>

              <p className="mt-5 mb-1.5 text-[11px] text-neutral-500">{t("speedLabel")}</p>
              <div role="radiogroup" aria-label={t("speedLabel")}
                   className={"grid grid-cols-3 gap-1 rounded-lg border border-neutral-700 bg-neutral-800/50 p-1 transition " + (lim.speedOk ? "" : "opacity-35")}>
                {[1, 2, 3].map((l) => (
                  <button key={l} role="radio" aria-checked={speed === l} disabled={!lim.speedOk} onClick={() => changeSpeed(l)}
                          className={"rounded-md py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed " +
                            (speed === l ? "bg-emerald-500 text-black shadow-sm" : "text-neutral-400 enabled:hover:bg-white/5 enabled:hover:text-neutral-100")}>
                    {t("speed" + l)}
                  </button>
                ))}
              </div>

              {notes.length > 0 && (
                <ul className="mt-4 space-y-2 rounded-lg border border-amber-400/15 bg-amber-400/[0.04] px-3 py-2.5" aria-live="polite">
                  {notes.map((n) => (
                    <li key={n} className="flex gap-2 text-[11px] leading-relaxed text-amber-100/75">
                      <svg className="mt-[3px] h-3.5 w-3.5 shrink-0 text-amber-400/90" viewBox="0 0 20 20" fill="currentColor"><path d="M10 2a8 8 0 100 16 8 8 0 000-16zm.9 12H9.1V9h1.8v5zm0-6.5H9.1V5.7h1.8v1.8z" /></svg>
                      <span>{n}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          {(matrix || zones) && (
          <Section title={t(isKb ? "kbTitle" : "mouseTitle")} help={t(isKb ? "kbHelp" : "mouseHelp")} className="mt-8 border-t border-white/5 pt-6">
            {zones && <ZoneEditor key={currentPid} zones={zones} currentPid={currentPid} accent={rgb} applyZone={applyZone} />}
            {matrix && <div className={zones ? "mt-5" : ""}><MatrixPad key={currentPid} matrix={matrix} layout={isKb ? layoutFor(matrix) : null} accent={rgb} applyFrame={applyFrame} /></div>}
          </Section>
          )}
          </>)}

          {activeTab === "device" && (
          <div className="max-w-xl space-y-8">
            {cat === "mouse" && (
            <Section title={t("perfTitle")} help={t("perfHelp")}>
              <div className="flex items-end gap-2">
                <label className="flex-1 text-[11px] text-neutral-500"><span>{t("dpiLabel")}</span>
                  <input type="text" placeholder="1600 or 1600x800" value={dpiText}
                         onChange={(e) => setDpiText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") setDpiWeb(dpiText); }}
                         className={"mt-1 w-full " + input} />
                </label>
                <button onClick={() => setDpiWeb(dpiText)} className="rounded-md bg-neutral-700 hover:bg-neutral-600 px-3 py-1.5 text-sm font-semibold">{t("setBtn")}</button>
                <label className="flex-1 text-[11px] text-neutral-500"><span>{t("pollLabel")}</span>
                  <select value={poll} onChange={(e) => { setPoll(e.target.value); if (e.target.value) setPollWeb(+e.target.value); }}
                          className={"mt-1 w-full " + input}>
                    <option value="">{hz ? `${hz} Hz` : "—"}</option>
                    {[8000, 4000, 2000, 1000, 500, 250, 125].map((r) => <option key={r} value={r}>{r} Hz</option>)}
                  </select>
                </label>
              </div>
            </Section>
            )}
            <Section title={t("featTitle")} help={t("featHelp")}>
              <DeviceControls key={currentPid} category={cat} onScrollMode={onScrollMode} onScrollAccel={onScrollAccel}
                              onSmartReel={onSmartReel} onGameMode={onGameMode} onMacroMode={onMacroMode} />
            </Section>
            {isAnalog && (
            <Section title={t("actTitle")} help={t("actHelp")}>
              <p className="rounded-md border border-amber-500/20 bg-amber-500/5 px-3 py-2.5 text-[11px] leading-relaxed text-amber-200/70">{t("actBlocked")}</p>
            </Section>
            )}
            {isBlade && (
            <Section title={t("bladeTitle")} help={t("bladeHelp")}>
              <LaptopControls key={currentPid} verified={currentPid === 0x02b7} onPerf={onBladePerf} onCharge={onBladeCharge} />
            </Section>
            )}
          </div>
          )}

          {activeTab === "profiles" && (
          <div className="max-w-xl">
            <ProfilesCard onApply={applyProfile} getSnapshot={profileSnapshot} toast={toast} />
          </div>
          )}

          <p className={"mt-6 border-t border-white/5 pt-3 min-h-[1.25rem] text-xs font-mono break-words " + (status.kind === "ok" ? "text-emerald-400/90" : status.kind === "err" ? "text-red-400" : "text-neutral-500")}>{status.msg}</p>
        </div>
        </>)}

        {/* help: FAQ always visible; the technical bits collapse (closed by default) */}
        <div className="panel mt-5 rounded-xl border border-white/5 bg-neutral-900/50 px-5 py-4 sm:px-6">
          <h2 className="eyebrow text-[11px] font-semibold uppercase tracking-wider text-neutral-400">{t("faqTitle")}</h2>
          <div className="mt-4 grid gap-4 text-[13px] leading-relaxed text-neutral-400 sm:grid-cols-2">
            {[["faqQ1", "faqA1"], ["faqQ2", "faqA2"], ["faqQ3", "faqA3"], ["faqQ4", "faqA4"]].map(([q, a]) => (
              <div key={q}>
                <p className="font-semibold text-neutral-200">{t(q)}</p>
                <p {...html(t(a))} />
              </div>
            ))}
          </div>
          {HID && (
          <details className="group mt-6 border-t border-white/5 pt-4">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-400 select-none hover:text-neutral-200">
              <svg className="h-3.5 w-3.5 text-neutral-500 transition group-open:rotate-90" viewBox="0 0 20 20" fill="currentColor"><path d="M7.5 5.5 12 10l-4.5 4.5" /></svg>
              <span>{t("advTitle")}</span>
            </summary>
            <div className="mt-3 max-w-xl">
              <p {...html(t("advHelp"))} className="text-[11px] leading-relaxed text-neutral-500" />
              {meta && <p className="mt-2 font-mono text-[11px] text-neutral-500">{meta}</p>}
              <div className="mt-3 flex gap-3">
                <label className="flex-1 text-[11px] text-neutral-500"><span>{t("txnLabel")}</span>
                  <input type="text" placeholder="3f" value={txnOv} onChange={(e) => setTxnOv(e.target.value)} onBlur={() => { store.txn = txnOv.trim(); persist(); }}
                         className={"mt-1 w-full " + input} />
                </label>
                <label className="flex-1 text-[11px] text-neutral-500"><span>{t("ledLabel")}</span>
                  <input type="text" placeholder="04" value={ledOv} onChange={(e) => setLedOv(e.target.value)} onBlur={() => { store.led = ledOv.trim(); persist(); }}
                         className={"mt-1 w-full " + input} />
                </label>
              </div>
            </div>
          </details>
          )}
        </div>

        <p className="mt-4 flex flex-wrap gap-4 text-xs">
          <a href="https://github.com/HamzaYslmn/open-razerkit" className="text-neutral-500 hover:text-emerald-400 transition underline-offset-2 hover:underline">{t("linkRepo")}</a>
          <a href="https://hamzayslmn.github.io/open-razerkit/" className="text-neutral-500 hover:text-emerald-400 transition underline-offset-2 hover:underline">{t("linkLive")}</a>
          <a href={SPONSOR} className="text-pink-400/80 hover:text-pink-400 transition underline-offset-2 hover:underline">{t("linkSponsor")}</a>
        </p>
      </main>
    </>
  );
}
