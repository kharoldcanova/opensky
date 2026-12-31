// Hyprland input is in logical layout units. Electron windows use XWayland's
// layout, which can have different origins as well as different dimensions.
const changed = "Display changed. Ask again.";
function requireMatch(condition) {
  if (!condition) throw Error(changed);
}
function logical({ name, x, y, width, height, scale, transform = 0 }) {
  const rotated = transform % 2 === 1;
  return {
    name,
    x,
    y,
    width: Math.round((rotated ? height : width) / scale),
    height: Math.round((rotated ? width : height) / scale),
  };
}
function contains(bounds, { x, y }) {
  return (
    x >= bounds.x &&
    x < bounds.x + bounds.width &&
    y >= bounds.y &&
    y < bounds.y + bounds.height
  );
}
function select(outputs, name) {
  const focused = outputs.filter((m) => m.focused === true);
  requireMatch(focused.length === 1 && focused[0].name === name);
  const names = new Set();
  const ids = new Set();
  const layout = outputs.map((m) => {
    const { id, name, x, y, width, height, scale, transform } = m;
    requireMatch(
      typeof name === "string" &&
        /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(name) &&
        !names.has(name) &&
        !ids.has(id) &&
        [id, x, y, width, height, transform].every(Number.isSafeInteger) &&
        id >= 0 &&
        width > 0 &&
        height > 0 &&
        Number.isFinite(scale) &&
        scale > 0 &&
        transform >= 0 &&
        transform <= 7 &&
        !m.disabled &&
        m.dpmsStatus !== false &&
        (!m.mirrorOf || m.mirrorOf === "none"),
    );
    names.add(name);
    ids.add(id);
    return JSON.stringify([id, name, x, y, width, height, scale, transform]);
  });
  const target = logical(focused[0]);
  requireMatch(
    [target.width, target.height].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    ),
  );
  for (const m of outputs) {
    if (m === focused[0]) continue;
    const other = logical(m);
    requireMatch(
      other.x >= target.x + target.width ||
        other.y >= target.y + target.height ||
        target.x >= other.x + other.width ||
        target.y >= other.y + other.height,
    );
  }
  return { target, id: focused[0].id, layout: layout.sort().join("\n") };
}
// Electron's label may be blank or a product name. Join by connector in
// RandR and demand a unique exact rectangle, never a nearest display.
function match(screen, table, name) {
  const rows = table
    .toString()
    .split("\n")
    .map((line) =>
      /^\s*\d+:\s+\S+\s+(\d+)\/\d+x(\d+)\/\d+([+-]\d+)([+-]\d+)\s+(\S+)\s*$/.exec(
        line,
      ),
    )
    .filter((row) => row?.[5] === name);
  requireMatch(rows.length === 1);
  const [, w, h, x, y] = rows[0];
  const displays = screen
    .getAllDisplays()
    .filter(
      ({ bounds: b }) =>
        b.x === Number(x) &&
        b.y === Number(y) &&
        b.width === Number(w) &&
        b.height === Number(h),
    );
  requireMatch(displays.length === 1);
  return displays[0];
}

// A guard signal lasts exactly one request. A cancelled read must never pin
// or replace the display of the next one.
function hyprlandOutput(name, screen, exec) {
  const pins = new WeakMap();
  const query = (cmd, args, signal) => exec(cmd, args, undefined, signal);
  function outputDisplay(signal) {
    const pin = pins.get(signal);
    if (!pin) return;
    signal.throwIfAborted();
    const display = match(screen, pin.table, name);
    requireMatch(display.id === pin.id);
    return display;
  }
  async function monitor(signal) {
    signal?.throwIfAborted();
    let outputs;
    const data = await query("hyprctl", ["-j", "monitors"], signal);
    try {
      outputs = JSON.parse(data);
    } catch {
      throw Error("Cannot read the Wayland session.");
    }
    if (!screen || !name) {
      if (!Array.isArray(outputs) || outputs.length !== 1 || !outputs[0]?.name)
        throw Error(
          "Hyprland control currently requires a single active output.",
        );
      return logical(outputs[0]);
    }
    requireMatch(Array.isArray(outputs));
    signal.throwIfAborted();
    const { target, layout, id } = select(outputs, name);
    if (!pins.has(signal)) {
      const table = await query("xrandr", ["--listactivemonitors"], signal);
      signal.throwIfAborted();
      const display = match(screen, table, name);
      if (!pins.has(signal))
        pins.set(signal, { table, layout, monitor: id, id: display.id });
    }
    requireMatch(pins.get(signal).layout === layout);
    outputDisplay(signal);
    return target;
  }
  async function screenshot(output, signal) {
    if (name && screen) requireMatch(output === name && pins.has(signal));
    const buffer = await query(
      "grim",
      ["-o", output, "-t", "png", "-l", "1", "-"],
      signal,
    );
    if (name && screen) await monitor(signal);
    return buffer;
  }
  const pinnedOutput = Boolean(name && screen);
  async function checkInput(signal, destination, click = false) {
    requireMatch(pins.has(signal));
    const bounds = await monitor(signal);
    if (destination) requireMatch(contains(bounds, destination));
    const position = await query("hyprctl", ["-j", "cursorpos"], signal);
    signal.throwIfAborted();
    const cursor = JSON.parse(position);
    requireMatch(contains(bounds, cursor));
    if (click)
      requireMatch(cursor.x === destination?.x && cursor.y === destination?.y);
  }
  function onOutput(signal, monitor) {
    return pins.has(signal) && pins.get(signal).monitor === monitor;
  }
  return {
    monitor,
    outputDisplay,
    screenshot,
    pinnedOutput,
    checkInput,
    onOutput,
  };
}
module.exports = { hyprlandOutput, select, contains };
