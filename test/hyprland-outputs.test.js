const { test } = require("node:test");
const assert = require("node:assert/strict");
const { linux } = require("../app/linux");
const { gridPoint } = require("../app/pointer");

// XWayland uses native pixels here; Hyprland positions the same outputs in
// logical coordinates. Electron may not supply a connector label at all.
function desk(output = "HDMI-A-1") {
  const controller = new AbortController();
  const { signal } = controller;
  const monitors = [
    {
      id: 0,
      name: "eDP-2",
      x: 0,
      y: 0,
      width: 1920,
      height: 1200,
      scale: 1.6,
      transform: 0,
      focused: false,
    },
    {
      id: 1,
      name: "HDMI-A-1",
      x: 1200,
      y: 0,
      width: 1920,
      height: 1080,
      scale: 1.25,
      transform: 0,
      focused: true,
    },
  ];
  const displays = [
    { id: 11, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } },
    { id: 12, bounds: { x: 0, y: 0, width: 1920, height: 1200 } },
  ];
  const screen = { getAllDisplays: () => displays };
  const env = {
    HYPRLAND_INSTANCE_SIGNATURE: "test",
    OPENSKY_HYPRLAND_OUTPUT: output,
  };
  const state = {
    cursor: { x: 1300, y: 100 },
    active: { xwayland: false, monitor: 1, address: "0xabc", pid: 12 },
    monitors,
    displays,
    controller,
    signal,
    calls: [],
    randr:
      "Monitors: 2\n 0: +*HDMI-A-1 1920/530x1080/290+1920+0  HDMI-A-1\n 1: +eDP-2 1920/340x1200/220+0+0  eDP-2\n",
  };
  const exec = async (file, args, stdin, token) => {
    state.calls.push([file, ...args]);
    if (args.includes("cursorpos")) return JSON.stringify(state.cursor);
    if (args.includes("activewindow")) return JSON.stringify(state.active);
    if (file === "wlrctl") {
      state.afterClick?.();
      return "";
    }
    if (file === "wtype") return "";
    if (args.includes("dispatch")) return "ok";
    if (file === "xrandr") return Buffer.from(state.randr);
    if (args.includes("monitors")) return JSON.stringify(monitors);
    if (file === "grim") {
      state.duringCapture?.();
      return Buffer.from("frame");
    }
    throw Error("Unexpected helper");
  };
  return Object.assign(state, {
    driver: linux(env, exec, screen),
    cli: linux(env, exec),
  });
}

test("Hyprland pins the named output, not the first monitor or the Electron primary", async () => {
  const { driver, signal, displays, monitors, calls } = desk();
  const bounds = await driver.monitor(signal);
  assert.deepEqual(bounds, {
    name: "HDMI-A-1",
    x: 1200,
    y: 0,
    width: 1536,
    height: 864,
  });
  assert.equal(driver.outputDisplay(signal), displays[0]);
  assert.deepEqual(gridPoint(bounds, { x: 1000, y: 1000 }), {
    x: 2735,
    y: 863,
  });
  monitors.reverse();
  assert.equal(
    (await driver.screenshot(bounds.name, signal)).toString(),
    "frame",
  );
  assert.deepEqual(
    calls.filter(([file]) => file === "grim"),
    [["grim", "-o", "HDMI-A-1", "-t", "png", "-l", "1", "-"]],
  );
});

test("without an explicit output or outside the desktop app keep the one-output restriction", async () => {
  const { driver, signal } = desk("");
  await assert.rejects(driver.monitor(signal), /single active output/);
  await assert.rejects(desk().cli.monitor(), /single active output/);
});

test("Hyprland rejects missing, mirrored, overlapping, ambiguous or mismatched outputs", async () => {
  for (const change of [
    ({ monitors: m }) => m.pop(),
    ({ monitors: m }) => (m[0].focused = true),
    ({ monitors: m }) => (m[1].focused = false),
    ({ monitors: m }) => (m[1].scale = 0),
    ({ monitors: m }) => (m[1].x = 1199),
    ({ monitors: m }) => (m[1].transform = 9),
    ({ monitors: m }) => (m[1].dpmsStatus = false),
    ({ monitors: m }) => (m[0].mirrorOf = "HDMI-A-1"),
    ({ monitors: m }) => (m[0].name = m[1].name),
    ({ displays: d }) => (d[1].bounds = d[0].bounds),
    (d) => (d.randr = d.randr.replaceAll("HDMI-A-1", "DP-4")),
    (d) => (d.randr += d.randr),
  ]) {
    const d = desk();
    change(d);
    await assert.rejects(d.driver.monitor(d.signal));
    assert.equal(
      d.calls.some(([name]) => name === "grim"),
      false,
    );
  }
});

test("never return a frame after cancellation, loss of focus or a layout change during grim", async () => {
  for (const change of [
    (d) => d.controller.abort(),
    (d) => d.monitors[1].id++,
    (d) => (d.monitors[1].scale = 1.5),
    (d) => (d.monitors[1].focused = false),
    (d) => d.displays[0].id++,
    (d) => d.monitors.splice(0, 1),
  ]) {
    const d = desk();
    const output = await d.driver.monitor(d.signal);
    d.duringCapture = () => change(d);
    await assert.rejects(d.driver.screenshot(output.name, d.signal));
  }
});

test("a changed transform with identical bounds invalidates only the current request", async () => {
  const { driver, monitors, signal } = desk();
  await driver.monitor(signal);
  monitors[1].transform = 2;
  await assert.rejects(driver.monitor(signal), /Display changed/);
  assert.equal(
    (await driver.monitor(new AbortController().signal)).name,
    "HDMI-A-1",
  );
});

test("recheck focus, pointer, cancellation and destination at the input boundary", async () => {
  for (const method of ["move", "click", "type", "press", "scroll"]) {
    const d = desk();
    const { signal, driver, monitors, calls } = d;
    await driver.monitor(signal);
    monitors[1].focused = false;
    const point = { x: 1300, y: 50 };
    const args = {
      move: [point],
      click: [point, "left", 1],
      type: ["abc"],
      press: ["enter"],
      scroll: [60],
    };
    await assert.rejects(driver[method](...args[method], signal));
    assert.equal(
      calls.some(([name]) => ["wtype", "wlrctl"].includes(name)),
      false,
    );
    assert.equal(
      calls.some((call) => call.includes("dispatch")),
      false,
    );
  }
  const d = desk();
  await d.driver.monitor(d.signal);
  await assert.rejects(d.driver.move({ x: 1199, y: 50 }, d.signal));
  d.cursor.x = 100;
  await assert.rejects(d.driver.scroll(40, d.signal));
  d.controller.abort();
  await assert.rejects(d.driver.press("enter", d.signal));
  assert.equal(
    d.calls.some(
      (call) =>
        call.includes("dispatch") || ["wtype", "wlrctl"].includes(call[0]),
    ),
    false,
  );
});

test("recheck both clicks and the window receiving keyboard input", async () => {
  const d = desk();
  const { driver, signal, monitors, calls } = d;
  await driver.monitor(signal);
  const id = await driver.keyboardTarget(signal);
  assert.ok(id);
  d.active.monitor = 0;
  assert.equal(await driver.keyboardTarget(signal), null);
  d.active.monitor = 1;
  d.active.pid++;
  assert.notEqual(await driver.keyboardTarget(signal), id);
  d.afterClick = () => (monitors[1].focused = false);
  await assert.rejects(driver.click(d.cursor, "left", 2, signal));
  assert.equal(calls.filter(([name]) => name === "wlrctl").length, 1);
});

test("a window change during the last input checks cannot redirect approved keys", async () => {
  const d = desk();
  const { driver, signal, calls } = d;
  await driver.monitor(signal);
  const expected = await driver.keyboardTarget(signal);
  await driver.type("a", signal, expected);
  d.active.address = "0x123";
  await assert.rejects(driver.type("b", signal, expected), /target changed/);
  await assert.rejects(
    driver.press("enter", signal, expected),
    /target changed/,
  );
  assert.equal(calls.filter(([name]) => name === "wtype").length, 1);
});

test("an in-bounds pointer move also invalidates a pending click", async () => {
  const { driver, signal, calls } = desk();
  await driver.monitor(signal);
  await assert.rejects(driver.click({ x: 1400, y: 100 }, "left", 1, signal));
  assert.equal(
    calls.some(([name]) => name === "wlrctl"),
    false,
  );
});

test("the optional RandR check does not add a dependency on single-output systems", () => {
  const { permissions } = require("../app/permissions");
  const inspect = (env) =>
    permissions("linux", null, true, env, (bin) => bin !== "xrandr");
  assert.equal(inspect({}).input, "ready");
  const check = inspect({ OPENSKY_HYPRLAND_OUTPUT: "HDMI-A-1" });
  assert.equal(check.input, "help");
  assert.match(check.detail, /xrandr/);
});

test("a pinned output preserves the Wayland-only typing guard and rechecks the final focus", async () => {
  const d = desk();
  const { driver, signal, calls } = d;
  await driver.monitor(signal);
  const expected = await driver.keyboardTarget(signal);
  d.active.xwayland = true;
  await assert.rejects(driver.type("a", signal, expected), /Wayland mode/);
  d.active.xwayland = false;
  await assert.rejects(
    driver.type("b", signal, expected, async () => {
      d.active.monitor = 0;
    }),
    /target changed/,
  );
  assert.equal(
    calls.some(([name]) => name === "wtype"),
    false,
  );
});
