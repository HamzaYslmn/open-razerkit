// Device table shared with the CLI: <repo>/devices/devices.json ("pid": [name, category, method, txn, led]).
import TABLE from "../../../devices/devices.json";

export const DEFAULT_PID = 0x008a; // Razer Viper Mini

export function getDevice(pid) {
  const d = pid != null && TABLE[pid.toString(16).padStart(4, "0")];
  return d ? { pid, name: d[0], category: d[1], method: d[2], txn: d[3], led: d[4] } : null;
}
