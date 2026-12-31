const { test } = require("node:test");
const assert = require("node:assert/strict");
const { desktop, request } = require("../app/headless/omarchy");
const { toScreen } = require("../app/headless/runner");

// A synthetic Wayland seat, e.g. seat(0) starts on the internal panel.
function seat(index = 1) {
  const monitors = [
    { name: "eDP-2", x: 0, height: 1200, scale: 1.6 },
    { name: "HDMI-A-1", x: 1200, height: 1080, scale: 1.25 },
  ].map((m, id) => ({
    ...m,
    id,
    y: 0,
    width: 1920,
    transform: 0,
    focused: index === id,
    activeWorkspace: { id: id + 1 },
  }));
  const m = monitors[index];
  const state = {
    monitors,
    env: { HYPRLAND_INSTANCE_SIGNATURE: "fake", WAYLAND_DISPLAY: "test" },
    window: {
      pid: 7,
      address: "0xabc",
      monitor: index,
      workspace: { id: index + 1 },
      xwayland: false,
      at: [m.x, 0],
      size: [1100, 700],
    },
    cursor: { x: m.x + 30, y: 44 },
    controller: new AbortController(),
    calls: [],
    output: m.name,
    address: "abc",
    workspace: index + 1,
  };
  state.signal = state.controller.signal;
  state.exec = async (file, args, input, signal) => {
    assert.equal(signal, state.signal);
    state.calls.push([file, ...args]);
    state.during?.(file, args);
    if (file === "grim") {
      assert.ok(!args.includes("-g"));
      if (args.includes("ppm")) {
        const width = index ? 1536 : 1200,
          height = index ? 864 : 750;
        return Buffer.concat([
          Buffer.from("P6\n" + width + " " + height + "\n255\n"),
          Buffer.alloc(width * height * 3),
        ]);
      }
      return Buffer.from("picture");
    }
    if (file === "hyprctl") {
      if (args[0] === "dispatch") return "ok";
      return JSON.stringify(
        { monitors, activewindow: state.window, cursorpos: state.cursor }[
          args[1]
        ],
      );
    }
    if (["wtype", "wlrctl"].includes(file)) return "";
    throw Error("Unexpected helper");
  };
  return state;
}

test("native requests bind logical coordinates to the focused connector on both scales", async () => {
  for (const index of [0, 1]) {
    const state = seat(index);
    const { createScreen } = await desktop(state);
    const screen = createScreen();
    const bounds = await screen.bounds();
    assert.deepEqual(
      toScreen(bounds, { x: 1000, y: 1000 }),
      index ? { x: 2735, y: 863 } : { x: 1199, y: 749 },
    );
    await screen.frame(state.signal);
    await screen.crop({ x: 0, y: 0, w: 100, h: 100 }, state.signal);
    assert.deepEqual(
      state.calls.filter((c) => c[0] === "grim").map((c) => c.slice(1, 3)),
      [
        ["-o", state.output],
        ["-o", state.output],
      ],
    );
  }
});

test("reject an ambiguous output or a changed workspace, focus or layout", async () => {
  for (const change of [
    (s) => s.monitors.reverse().pop(),
    (s) => (s.monitors[0].focused = true),
    (s) => (s.monitors[0].name = s.output),
    (s) => (s.monitors[1].mirrorOf = "eDP-2"),
    (s) => (s.monitors[1].scale = 1),
    (s) => s.monitors[1].activeWorkspace.id++,
    (s) => (s.window.address = "0xaaa"),
    (s) => (s.window.monitor = 0),
    (s) => s.window.workspace.id++,
    (s) => (s.cursor.x = 0),
    (s) => s.controller.abort(),
  ]) {
    const state = seat();
    const { driver } = await desktop(state);
    change(state);
    await assert.rejects(driver.type("x", state.signal));
    assert.ok(!state.calls.some((c) => c[0] === "wtype"));
  }
});

test("discard a late frame and recheck every double-click and final scroll", async () => {
  const state = seat();
  const { createScreen, driver } = await desktop(state);
  state.during = (file) => {
    if (file === "grim") state.window.pid++;
  };
  await assert.rejects(createScreen().frame(state.signal));
  const next = seat();
  const desk = await desktop(next);
  next.during = (file) => {
    if (file === "wlrctl") next.window.pid++;
  };
  await assert.rejects(desk.driver.click(next.cursor, "left", 2));
  assert.equal(next.calls.filter((c) => c[0] === "wlrctl").length, 1);
  await assert.rejects(driver.scroll(100));
  assert.ok(!state.calls.some((c) => c[0] === "wlrctl"));
});

test("built-ins need no inference and stop between characters on either output", async () => {
  for (const index of [0, 1]) {
    const state = seat(index);
    const events = [];
    state.during = (file) => {
      if (file === "wtype") state.controller.abort();
    };
    await request({ ...state, text: "type ab", emit: (e) => events.push(e) });
    assert.equal(state.calls.filter((c) => c[0] === "wtype").length, 1);
    assert.ok(!events.some((e) => e.type === "done"));
  }
});

const { PassThrough } = require("node:stream");
const { EventEmitter } = require("node:events");
const { serve, record, review } = require("../bin/opensky-omarchy");

/** Simulate a pipe helper that exits on Stop, e.g. child().kill(). */
function child() {
  const proc = new EventEmitter();
  proc.stdout = new PassThrough();
  proc.stdin = new PassThrough();
  proc.kill = () => {
    proc.stopped = true;
    queueMicrotask(() => proc.emit("close", null, "SIGTERM"));
  };
  return proc;
}

test("voice requires explicit finish, sends mono WAV to Spanish ASR and never submits text", async () => {
  const proc = child(),
    control = new AbortController(),
    finish = new AbortController(),
    events = [];
  const job = record({
    signal: control.signal,
    finish: finish.signal,
    emit: (e) => events.push(e),
    spawn: () => proc,
    recognize: async (wav, request, signal, lang) => {
      assert.equal(lang, "es");
      assert.equal(
        Buffer.from(wav.split(",")[1], "base64").readUInt32LE(24),
        16000,
      );
      return "Hola";
    },
  });
  proc.emit("spawn");
  proc.stdout.write(Buffer.alloc(6400));
  finish.abort();
  assert.equal(await job, "Hola");
  assert.ok(proc.stopped);
  assert.equal(events[0].type, "listening");
});

test("Stop kills the microphone and rejects late audio without recognition", async () => {
  const proc = child(),
    control = new AbortController();
  const job = record({
    signal: control.signal,
    finish: new AbortController().signal,
    emit: () => {},
    spawn: () => proc,
    recognize: () => assert.fail(),
  });
  control.abort();
  await assert.rejects(job);
  assert.ok(proc.stopped);
});

test("an IPC peer cannot approve or queue another command and EOF cancels", async () => {
  for (const extra of ['{"type":"approve"}\n', '{"type":"text"}\n', ""]) {
    const input = new PassThrough(),
      events = [];
    let count = 0;
    const job = serve({
      input,
      signals: new EventEmitter(),
      emit: (e) => events.push(e),
      run: async ({ signal, text }) => {
        count++;
        assert.equal(text, "type  A  ");
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve, { once: true }),
        );
      },
    });
    input.write(
      JSON.stringify({
        type: "text",
        text: "type  A  ",
        address: "abc",
        workspace: 1,
        output: "DP-1",
      }) + "\n",
    );
    input.end(extra);
    await job;
    assert.equal(count, 1);
    assert.ok(!events.some((e) => e.type === "done"));
  }
});

test("review refuses the wrong code and aborts the independent helper", async () => {
  for (const cancel of [true, false]) {
    const proc = child(),
      control = new AbortController();
    const job = review(
      [{ action: "type", text: "abc" }],
      control.signal,
      () => proc,
    );
    if (cancel) control.abort();
    else {
      proc.stdout.write("yes");
      proc.emit("close", 0);
    }
    await assert.rejects(job);
    if (cancel) assert.ok(proc.stopped);
  }
});

test("the widget uses the native theme, plain text, and only exposes Stop over IPC", () => {
  const fs = require("node:fs");
  const dir = "packaging/omarchy/opensky.local/";
  const widget = fs.readFileSync(dir + "BarWidget.qml", "utf8");
  const panel = fs.readFileSync(dir + "Prompt.qml", "utf8");
  assert.match(widget, /ShellIpc\s*\{[^}]*function stop\(/);
  assert.match(widget, /clearEnvironment: true/);
  assert.match(panel, /Color.popups.text/);
  assert.doesNotMatch(widget + panel, /#[0-9a-f]{6}|Text.RichText|\.run\(/i);
  assert.equal(
    (panel.match(/\bText \{/g) || []).length,
    (panel.match(/textFormat: Text.PlainText/g) || []).length,
  );
  for (const locale of ["es", "en"]) {
    const strings = JSON.parse(
      fs.readFileSync(dir + "i18n/" + locale + ".json"),
    );
    for (const key of [
      "listening",
      "processing",
      "executing",
      "error",
      "stop",
      "idle",
    ])
      assert.ok(strings[key]);
  }
});

test("local open, typing, scroll and click reach the original window only", async () => {
  for (const text of ["open calculator", "type  ñ ", "scroll down", "click"]) {
    const state = seat(),
      events = [],
      opened = [],
      typed = [];
    const result = await request({
      ...state,
      text,
      emit: (e) => events.push(e),
      launch: async (name) => opened.push(name),
      exec: async (file, args, data, signal) => {
        if (file === "wtype") typed.push(data);
        return state.exec(file, args, data, signal);
      },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(
      events.map((e) => e.type),
      ["action", "executing", "done"],
    );
    assert.ok(!state.calls.some((c) => c[0] === "grim"));
    if (text.startsWith("open")) assert.deepEqual(opened, ["calculator"]);
    else if (text.startsWith("type")) assert.deepEqual(typed, [" ", "ñ", " "]);
    else assert.equal(state.calls.filter((c) => c[0] === "wlrctl").length, 1);
  }
});

test("native input blocks XWayland typing, movement off the output, and a pointer outside the window", async () => {
  const state = seat();
  state.window.xwayland = true;
  const { driver } = await desktop(state);
  await assert.rejects(driver.type("a"));
  await assert.rejects(driver.move({ x: 1199, y: 0 }));
  state.cursor.x = 2550;
  await assert.rejects(driver.click(state.cursor, "left", 1));
  assert.ok(
    !state.calls.some(
      (c) => c[0] === "wtype" || c[0] === "wlrctl" || c[1] === "dispatch",
    ),
  );
});

test("a model action needs separate review and an unchanged target after approval", async () => {
  const { createSession } = require("../app/headless/cli");
  for (const mode of ["allow", "deny", "change", "batch", "cancel"]) {
    const state = seat(),
      events = [];
    let reviews = 0;
    class Client {
      // Model stub, e.g. new Client("",callbacks).
      constructor(key, callbacks) {
        this.callbacks = callbacks;
      }
      // Ask for a key normally considered safe, e.g. ask("navigate").
      async ask() {
        const step = { action: "press", text: "tab", effect: "none" };
        try {
          await this.callbacks.act(mode === "batch" ? [step, step] : [step]);
          this.callbacks.done("sent");
        } catch (e) {
          this.callbacks.error(e.message);
        }
      }
      close() {}
      interrupt() {}
    }
    const session = createSession({
      ...(await desktop(state)),
      provider: { id: "ollama", Client },
      emit: (e) => events.push(e),
      reviewNative: async () => {
        reviews++;
        if (mode === "deny") throw Error("Denied");
        if (mode === "change") state.window.address = "0xbbb";
        if (mode === "cancel") session.cancel();
      },
    });
    const res = await session.run("navigate");
    await session.close();
    assert.equal(res.ok, mode === "allow");
    assert.equal(reviews, mode === "batch" ? 0 : 1);
    assert.equal(
      state.calls.filter((c) => c[0] === "wtype").length,
      mode === "allow" ? 1 : 0,
    );
  }
});

test("Stop during the last cursor read prevents input on both outputs", async () => {
  for (const index of [0, 1]) {
    const state = seat(index);
    const { driver } = await desktop(state);
    state.during = (_, args) => {
      if (args[1] === "cursorpos") state.controller.abort();
    };
    await assert.rejects(driver.click(state.cursor, "left", 1));
    assert.ok(!state.calls.some((c) => c[0] === "wlrctl"));
  }
});

test("reject a disconnected output and a reconnected connector with a different id", async () => {
  const state = seat();
  const { createScreen } = await desktop(state);
  const old = state.monitors.pop();
  await assert.rejects(createScreen().frame(state.signal));
  state.monitors.push({ ...old, id: 3 });
  state.window.monitor = 3;
  await assert.rejects(createScreen().frame(state.signal));
  assert.ok(!state.calls.some((c) => c[0] === "grim"));
});

test("foreign focus, negative origins and a rotated output use logical coordinates", async () => {
  const state = seat();
  state.output = "eDP-2";
  await assert.rejects(desktop(state));
  state.output = "HDMI-A-1";
  state.monitors[1].x = -864;
  state.monitors[1].transform = 1;
  state.cursor.x = -100;
  state.window.at[0] = -864;
  const { createScreen } = await desktop(state);
  assert.deepEqual(await createScreen().bounds(), {
    x: -864,
    y: 0,
    width: 864,
    height: 1536,
  });
});

test("a failed or cancelled ASR request cannot send a late transcript", async () => {
  const proc = child(),
    control = new AbortController(),
    finish = new AbortController();
  const job = record({
    signal: control.signal,
    finish: finish.signal,
    emit: () => {},
    spawn: () => proc,
    recognize: async () => {
      control.abort();
      return "click";
    },
  });
  proc.stdout.write(Buffer.alloc(6400));
  finish.abort();
  await assert.rejects(job);
});

test("approval crops compare only the selected pixels and reject a truncated PPM", async () => {
  const state = seat();
  let offset = -1;
  const { createScreen } = await desktop({
    ...state,
    exec: async (...args) => {
      const data = await state.exec(...args);
      if (args[0] === "grim") {
        if (offset === -2) return data.subarray(1);
        if (offset >= 0) data[data.length - 1 - offset] = 1;
      }
      return data;
    },
  });
  const crop = () => createScreen().crop({ x: 990, y: 990, w: 10, h: 10 });
  const before = await crop();
  offset = 60;
  assert.equal(await crop(), before);
  // Fractional grid edges round down. Pick a pixel inside the last complete row.
  offset = 1536 * 3 + 6;
  assert.notEqual(await crop(), before);
  offset = -2;
  await assert.rejects(crop());
});

test("native open browser does not follow the Linux driver's external landing page", async () => {
  const launched = [];
  const result = await request({
    ...seat(),
    text: "open browser",
    emit: () => {},
    launch: async (name) => launched.push(name),
  });
  assert.equal(result.ok, false);
  assert.deepEqual(launched, []);
});

test("real headless vision loop checks local capabilities before an output-specific capture", async (t) => {
  for (const mode of ["local", "cloud", "text"]) {
    const state = seat(),
      calls = [],
      events = [];
    const fetch = t.mock.method(globalThis, "fetch", async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push({ url, body, redirect: opts.redirect });
      const info = {
        capabilities: mode === "text" ? ["completion"] : ["vision"],
        remote_host: mode === "cloud" ? "denied" : undefined,
      };
      const response = {
        done: true,
        message: {
          content: JSON.stringify({ answer: "Ventana vacía", steps: [] }),
        },
      };
      return Response.json(url.endsWith("/api/show") ? info : response);
    });
    const result = await request({
      ...state,
      text: "Describe la pantalla",
      emit: (e) => events.push(e),
    });
    fetch.mock.restore();
    assert.equal(result.ok, mode === "local");
    assert.equal(calls[0].url, "http://127.0.0.1:11434/api/show");
    assert.equal(calls[0].body.model, "qwen3-vl:4b-instruct");
    assert.ok(calls.every((c) => c.redirect === "error"));
    assert.equal(
      state.calls.filter((c) => c[0] === "grim").length,
      mode === "local" ? 1 : 0,
    );
    if (mode === "local") {
      assert.equal(calls[1].url, "http://127.0.0.1:11434/api/chat");
      assert.deepEqual(calls[1].body.messages.at(-1).images, [
        Buffer.from("picture").toString("base64"),
      ]);
      assert.equal(events.at(-1).text, "Ventana vacía");
    } else assert.equal(calls.length, 1);
  }
});
