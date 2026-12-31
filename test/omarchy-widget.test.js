const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createContext, runInContext } = require("node:vm");

const widget = readFileSync(
  join(__dirname, "../packaging/omarchy/opensky.local/BarWidget.qml"),
  "utf8",
);

/** Run the widget's QML handlers against a synthetic seat, e.g. panel().submit(). */
function panel() {
  const original = { address: "0xabc" };
  const selection = { output: "HDMI-A-1", workspace: 11, ...original };
  const writes = [];
  const signals = [];
  const view = { visible: true, backingWindowVisible: true };
  const seat = {
    activeToplevel: original,
    focusedMonitor: { name: selection.output },
    focusedWorkspace: { id: selection.workspace },
  };
  const worker = { running: false, signal: (sig) => signals.push(sig) };
  const context = createContext({
    panel: view,
    Hyprland: seat,
    worker,
    form: { input: { clear() {} } },
    strings: { t: (key) => key },
    startup: { restart() {}, stop() {} },
    write: (line) => writes.push(line),
    signal: worker.signal,
    get visible() {
      return view.visible;
    },
    busy: false,
    opened: true,
    cancelled: false,
    phase: "idle",
    selection,
    output: selection.output,
    node: "/node",
    project: "/opensky",
    pending: null,
    focusEmpty: false,
    terminal: null,
    bar: null,
  });
  context.root = context;
  for (const [body] of widget.matchAll(/^  function [\s\S]*?^  }/gm))
    runInContext(body, context);
  for (const [body] of widget.matchAll(/^    function on\w+[\s\S]*?^    }/gm))
    runInContext(body, context);

  /** Invoke the declared property handler, e.g. emit("Visible"). */
  function emit(name) {
    const handler = widget.match(
      new RegExp(`^    on${name}: (?:({[\\s\\S]*?^    })|(.*))`, "m"),
    );
    if (handler)
      runInContext(`(() => { ${handler[1] ?? handler[2]} })()`, context);
  }

  return {
    state: context,
    worker,
    writes,
    signals,
    submit: () => context.begin("text", "open files"),
    toplevel(address) {
      seat.activeToplevel = address ? { address: "0x" + address } : null;
      context.onActiveToplevelChanged?.();
    },
    focus(address) {
      this.toplevel(address);
      this.rawFocus(address);
    },
    rawFocus: (data) => context.onRawEvent({ name: "activewindowv2", data }),
    workspace(id) {
      seat.focusedWorkspace = { id };
      context.onFocusedWorkspaceChanged();
    },
    hide() {
      view.visible = false;
      emit("VisibleChanged");
    },
    unmap() {
      view.backingWindowVisible = false;
      emit("BackingWindowVisibleChanged");
    },
    started: () => emit("Started"),
    exited() {
      worker.running = false;
      context.finished(0);
    },
  };
}

test("Enter writes one request only after the panel unmaps", () => {
  const p = panel();
  p.submit();
  assert.equal(p.state.opened, false);
  assert.equal(p.worker.running, false);
  p.hide();
  assert.equal(p.worker.running, false);
  p.unmap();
  assert.equal(p.worker.running, true);
  p.focus("abc");
  p.started();
  p.focus("abc");
  assert.equal(p.writes.length, 1);
  assert.deepEqual(JSON.parse(p.writes[0]), {
    output: "HDMI-A-1",
    workspace: 11,
    address: "0xabc",
    type: "text",
    text: "open files",
  });
  p.state.receive('{"type":"done","message":"Opened"}');
  p.exited();
  assert.equal(p.state.phase, "result");
});

test("empty focus during close waits for the original window", () => {
  for (const empty of ["", "0", "0000000000000000", "0x0"]) {
    const p = panel();
    p.submit();
    p.focus(empty);
    p.hide();
    p.unmap();
    assert.equal(p.state.cancelled, false);
    assert.equal(p.worker.running, false);
    p.focus("abc");
    assert.equal(p.worker.running, true);
    p.started();
    assert.equal(p.writes.length, 1);
  }
});

test("restoring the original window before fade-out preserves the request", () => {
  const p = panel();
  p.submit();
  p.focus("");
  p.focus("abc");
  p.hide();
  assert.equal(p.worker.running, false);
  p.unmap();
  p.started();
  assert.equal(p.writes.length, 1);
});

test("an empty event blocks stale focus until the original toplevel is confirmed", () => {
  const p = panel();
  p.submit();
  p.rawFocus("");
  p.hide();
  p.unmap();
  assert.equal(p.worker.running, false);
  p.toplevel("");
  p.rawFocus("abc");
  assert.equal(p.worker.running, false);
  p.toplevel("abc");
  assert.equal(p.worker.running, true);
});

test("another window or workspace cancels even if the original context returns", () => {
  for (const change of [(p) => p.focus("def"), (p) => p.workspace(12)]) {
    const p = panel();
    p.submit();
    p.focus("");
    change(p);
    p.focus("abc");
    p.workspace(11);
    p.hide();
    p.unmap();
    assert.equal(p.state.cancelled, true);
    assert.equal(p.worker.running, false);
    assert.deepEqual(p.writes, []);
  }
});

test("Stop while closing discards the request and ignores a late result", () => {
  const p = panel();
  p.submit();
  p.hide();
  p.state.stopWork();
  p.focus("abc");
  p.unmap();
  p.state.receive('{"type":"done","message":"Late"}');
  p.exited();
  assert.equal(p.state.phase, "cancelled");
  assert.equal(p.state.message, "");
  assert.equal(p.state.opened, false);
  assert.equal(p.state.busy, false);
  assert.equal(p.state.terminal, null);
  assert.equal(p.worker.running, false);
  assert.deepEqual(p.writes, []);
});

test("Stop or focus loss before the worker starts prevents the write", () => {
  for (const cancel of [(p) => p.state.stopWork(), (p) => p.focus("def")]) {
    const p = panel();
    p.submit();
    p.hide();
    p.unmap();
    assert.equal(p.worker.running, true);
    cancel(p);
    p.started();
    assert.deepEqual(p.writes, []);
    assert.ok(p.signals.includes(15));
    assert.equal(p.state.busy, true);
    p.exited();
    assert.equal(p.state.busy, false);
  }
});

test("a cancelled running worker cannot publish results before or after exit", () => {
  const p = panel();
  p.submit();
  p.hide();
  p.unmap();
  p.started();
  p.state.receive('{"type":"done","message":"Before Stop"}');
  p.state.stopWork();
  p.state.receive('{"type":"done","message":"After Stop"}');
  p.exited();
  p.state.receive('{"type":"done","message":"After exit"}');
  assert.equal(p.state.terminal, null);
  assert.equal(p.state.phase, "cancelled");
  assert.equal(p.state.opened, false);
  assert.equal(p.writes.length, 1);
});
