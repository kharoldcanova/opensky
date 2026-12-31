// One request, one Wayland seat. Never infer another output from the cursor.
const { linux, run } = require("../linux");
const { select, contains } = require("../hyprland-output");
const { hyprland, region } = require("./capture");
const { createSession, selectProvider } = require("./cli");
const { createRunner } = require("./runner");
const { printable } = require("./approve");
const { createOpen } = require("./open");

/** Fail closed on incomplete compositor replies, e.g. requireTarget(win.pid > 0). */
function requireTarget(ok) {
  if (!ok)
    throw Error("Paused · Check the focused window, workspace and pointer.");
}

/** Bind the panel's original window and layout, e.g. await desktop(selection). */
async function desktop({
  output,
  workspace,
  address,
  signal,
  exec = run,
  env = process.env,
  emit,
  launch,
}) {
  requireTarget(env.HYPRLAND_INSTANCE_SIGNATURE && env.WAYLAND_DISPLAY);
  let pin, expected, destination, application;
  /** Read only JSON from a fixed hyprctl query, e.g. read("monitors"). */
  async function read(query) {
    signal.throwIfAborted();
    const raw = await exec("hyprctl", ["-j", query], undefined, signal);
    signal.throwIfAborted();
    try {
      return JSON.parse(raw);
    } catch {
      throw Error("Cannot read the Wayland session.");
    }
  }

  /** Recheck the seat after waits and at dispatch, e.g. check(true) for a wheel event. */
  async function check(pointer = false, point) {
    const monitors = await read("monitors");
    requireTarget(
      Array.isArray(monitors) &&
        monitors.every((m) => m && typeof m === "object"),
    );
    const { target, layout, id } = select(monitors, output);
    const monitor = monitors.find((m) => m.name === output);
    requireTarget(
      Number.isSafeInteger(workspace) &&
        workspace > 0 &&
        monitor.activeWorkspace?.id === workspace &&
        !monitor.specialWorkspace?.id,
    );
    const cursor = await read("cursorpos");
    requireTarget(
      cursor &&
        Number.isFinite(cursor.x) &&
        Number.isFinite(cursor.y) &&
        contains(target, cursor),
    );
    if (point) requireTarget(contains(target, point));
    const win = await read("activewindow");
    requireTarget(
      win &&
        win.monitor === id &&
        win.workspace?.id === workspace &&
        /^0x[1-9a-f][0-9a-f]{0,15}$/i.test(win.address) &&
        win.address === "0x" + address.replace(/^0x/, "") &&
        Number.isSafeInteger(win.pid) &&
        win.pid > 0 &&
        typeof win.xwayland === "boolean" &&
        !win.hidden &&
        win.mapped !== false,
    );
    application = printable(
      String(win.class || "Wayland").replace(/[\r\n\t]/g, " "),
    ).slice(0, 100);
    const key = win.pid + ":" + win.address;
    const current = JSON.stringify([
      layout,
      key,
      application,
      win.at,
      win.size,
      win.xwayland,
    ]);
    pin ??= current;
    requireTarget(pin === current);
    expected = key;
    if (pointer) {
      const [x, y] = win.at ?? [],
        [width, height] = win.size ?? [];
      requireTarget(
        [x, y, width, height].every(Number.isSafeInteger) &&
          contains({ x, y, width, height }, cursor) &&
          destination &&
          cursor.x === destination.x &&
          cursor.y === destination.y,
      );
    }
    return { target, cursor };
  }
  await check();
  /** Guard every helper, including the second click, e.g. guarded("wtype", ["-"], text). */
  async function guarded(file, args, input) {
    if (file === "wlrctl") await check(true);
    else if (file === "wtype" || args[0] === "dispatch") await check();
    signal.throwIfAborted();
    return exec(file, args, input, signal);
  }
  const base = linux(env, guarded);
  requireTarget(base.hypr);
  const driver = {
    ...base,
    ...(launch ? { launch } : {}),
    monitor: async () => (await check()).target,
    cursor: async () => (await check()).cursor,
    // Reject a move across an edge, e.g. move({x:1200,y:0}).
    async move(point) {
      await check(false, point);
      destination = point;
      return base.move(point, signal);
    },
    // Bind even unpositioned clicks, e.g. click(cursor,"left",1).
    async click(point, button, count) {
      destination = point;
      return base.click(point, button, count, signal);
    },
    scroll: (dy) => base.scroll(dy, signal),
    press: (value) => base.press(value, signal, expected),
    type: (text) => base.type(text, signal, expected),
  };
  /** Discard an image if the seat changed while grim ran, e.g. capture("grim", args). */
  async function capture(file, args) {
    if (file !== "grim") return guarded(file, args);
    await check();
    const image = await guarded(file, args);
    await check();
    return image;
  }
  // grim rejects -g together with -o. Keep the output boundary and compare
  // just the requested pixels in memory, e.g. crop({x:0,y:0,w:50,h:50}).
  async function crop(rect) {
    const { width, height } = await driver.monitor();
    const data = await capture("grim", [
      "-o",
      output,
      "-s",
      "1",
      "-t",
      "ppm",
      "-",
    ]);
    const header = Buffer.from("P6\n" + width + " " + height + "\n255\n");
    requireTarget(
      Buffer.isBuffer(data) &&
        data.length === header.length + width * height * 3 &&
        header.equals(data.subarray(0, header.length)),
    );
    const box = region(rect, width, height);
    const rows = [];
    for (let y = box.y; y < box.y + box.height; y++) {
      const start = header.length + (y * width + box.x) * 3;
      rows.push(data.subarray(start, start + box.width * 3));
    }
    return Buffer.concat(rows).toString("base64");
  }
  const screen = hyprland(capture, env, driver);
  const open = createOpen({ platform: "linux", driver });
  return {
    application,
    driver,
    createScreen: () => ({
      ...screen,
      crop,
      focus: async () => {
        await check();
        return expected;
      },
    }),
    createRunner: (options) => {
      const runner = createRunner({
        ...options,
        open: async (name) => {
          await check();
          signal.throwIfAborted();
          // The shared Linux "browser" shortcut opens an external search site.
          if (name === "browser")
            throw Error("Open a blank browser window manually.");
          return open(name);
        },
      });
      return {
        act: async (steps, options) => {
          destination = (await check()).cursor;
          signal.throwIfAborted();
          emit?.({ type: "executing" });
          return runner.act(steps, options);
        },
      };
    },
  };
}

/** Run one local request without provider discovery, e.g. request({...seat,text:"scroll down",emit}). */
async function request(options) {
  const { text, signal, emit, reviewNative } = options;
  const seat = await desktop(options);
  signal.throwIfAborted();
  const session = createSession({
    ...seat,
    emit,
    provider: selectProvider(
      { provider: "ollama", model: "qwen3-vl:4b-instruct" },
      {},
    ),
    reviewNative: async (steps, token) => {
      if (!reviewNative) throw Error("Approval unavailable.");
      await reviewNative(steps, token, seat.application);
      await seat.driver.monitor();
    },
  });
  signal.addEventListener("abort", session.cancel, { once: true });
  try {
    return await session.run(text);
  } finally {
    signal.removeEventListener("abort", session.cancel);
    await session.close();
  }
}
module.exports = { desktop, request };
