// What a device/effect can't do, as i18n note keys -- mirrors limits() in src/modules/tui.py.
import { speedByte } from "./protocol.js";

export const SINGLE_LED = ["custom", "logo", "kraken"];

// -> { speedOk, brightOk, multiOk, notes: [[key, vars], ...] }
export function limits(dev, effect) {
  const name = dev ? dev.name.replace(/^Razer /, "") : "";
  const method = dev ? dev.method : null;
  const single = !!dev && SINGLE_LED.includes(method);
  const notes = [];
  if (method === "kraken") notes.push(["noteKraken", { name }]);
  else if (single) notes.push(["noteSingle", { name }]);
  if (effect === "spectrum" || effect === "breathing") notes.push(["noteFixed", { effect }]);
  else if (effect === "wave" && method === "std_static") notes.push(["noteStdWave"]);
  else if ((effect === "static" || effect === "off") && dev && !single) notes.push(["noteScope"]);
  const speedOk = !single && speedByte(effect, 1) != null && !(effect === "wave" && method === "std_static");
  return { speedOk, brightOk: method !== "kraken", multiOk: !single, notes };
}
