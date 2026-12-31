// Private one-shot NDJSON pipes. No network listener, shell or credential discovery.
const { spawn: launch } = require("node:child_process");
const { randomInt } = require("node:crypto");
const { join } = require("node:path");
const { createInterface } = require("node:readline");
const { describe } = require("../app/headless/approve");
const { wave } = require("../app/speech");
const { transcribe } = require("../app/local-services");
const { request } = require("../app/headless/omarchy");

/** Reap only our own helper, e.g. supervise(recorder, signal). */
function supervise(child, signal) {
  let timer;
  const stop = () => {
    if (timer) return;
    child.kill();
    timer = setTimeout(() => child.kill("SIGKILL"), 800);
  };
  signal.addEventListener("abort", stop, { once: true });
  const closed = new Promise((resolve) => {
    child.once("error", () => {}); // Spawn failure is followed by close.
    child.once("close", (code, reason) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve({ code, reason });
    });
  });
  return { stop, closed };
}

/** Record one bounded utterance in memory, e.g. record({signal,finish,emit}). */
async function record({
  signal,
  finish,
  emit,
  spawn = launch,
  recognize = transcribe,
}) {
  signal.throwIfAborted();
  const child = spawn(
    "pw-record",
    ["--raw", "--rate=16000", "--channels=1", "--format=s16", "-"],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const { stop, closed } = supervise(child, signal);
  const chunks = [];
  let bytes = 0,
    expired = false;
  const expire = () => {
    expired = true;
    stop();
  };
  const timer = setTimeout(expire, 30000);
  child.once("spawn", () => {
    if (!signal.aborted) emit({ type: "listening" });
  });
  child.stdout.on("data", (chunk) => {
    bytes += chunk.length;
    if (bytes > 960000) expire();
    else chunks.push(chunk);
  });
  finish.addEventListener("abort", stop, { once: true });
  const { code, reason } = await closed;
  clearTimeout(timer);
  finish.removeEventListener("abort", stop);
  signal.throwIfAborted();
  if (
    expired ||
    !finish.aborted ||
    (code !== 0 && reason !== "SIGTERM") ||
    bytes < 3200 ||
    bytes % 2
  )
    throw Error("Check PipeWire and record a shorter phrase.");
  emit({ type: "processing" });
  const text = await recognize(
    wave(Buffer.concat(chunks), 16000),
    fetch,
    signal,
    "es",
  );
  signal.throwIfAborted();
  if (!text || text.length > 5000 || /[\r\n\0]/.test(text))
    throw Error("Try speaking again.");
  return text;
}

/** Only a separate foreground prompt can answer, e.g. review([click], signal). */
async function review(steps, signal, spawn = launch, context = "") {
  signal.throwIfAborted();
  const code = String(randomInt(1000, 10000));
  const child = spawn(
    "/usr/bin/python",
    ["-I", join(__dirname, "omarchy-review.py")],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  const { closed } = supervise(
    child,
    AbortSignal.any([signal, AbortSignal.timeout(24000)]),
  );
  const start = performance.now();
  let answer = "";
  child.stdout.on("data", (data) => {
    if (answer.length < 16) answer += data;
  });
  child.stdin.on("error", () => {});
  child.stdin.end(
    JSON.stringify({ code, context, action: steps.map(describe).join("\n") }),
  );
  const result = await closed;
  signal.throwIfAborted();
  const elapsed = performance.now() - start;
  if (
    result.code !== 0 ||
    answer !== code + "\n" ||
    elapsed < 400 ||
    elapsed >= 24000
  )
    throw Error("Action cancelled");
}

/** Consume one command and cancellation only, e.g. serve({input,emit}). */
async function serve({
  input,
  emit,
  signals = process,
  run = request,
  listen = record,
}) {
  const controller = new AbortController(),
    finish = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  const lines = createInterface({ input, terminal: false });
  let task,
    voice = false;
  const relay = (e) => {
    if (!signal.aborted) emit(e);
  };
  /** Validate before starting any helper, e.g. start({type:"voice"}). */
  async function start(msg) {
    if (msg.type === "voice") {
      voice = true;
      const text = await listen({ signal, finish: finish.signal, emit: relay });
      relay({ type: "transcript", text });
      return;
    }
    const { text, output, address, workspace } = msg;
    if (
      msg.type !== "text" ||
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 5000 ||
      /[\r\n\0]/.test(text) ||
      typeof address !== "string" ||
      !/^(?:0x)?[a-f0-9]{1,16}$/i.test(address) ||
      typeof output !== "string" ||
      !Number.isSafeInteger(workspace)
    )
      throw Error("Invalid request.");
    relay({ type: "processing" });
    await run({
      text,
      output,
      address,
      workspace,
      signal,
      emit: relay,
      reviewNative: (steps, token, app) =>
        review(steps, token, launch, output + " · " + app),
    });
  }
  signals.on("SIGINT", cancel);
  signals.on("SIGTERM", cancel);
  lines.on("close", cancel);
  input.on("error", cancel);
  try {
    await new Promise((resolve) => {
      signal.addEventListener("abort", resolve, { once: true });
      lines.on("line", (line) => {
        if (signal.aborted) return;
        let msg;
        try {
          if (line.length <= 32768) msg = JSON.parse(line);
        } catch {}
        if (!msg) return cancel();
        if (task) {
          if (voice && msg.type === "finish" && !finish.signal.aborted)
            finish.abort();
          else cancel();
          return;
        }
        task = start(msg).catch(() =>
          relay({
            type: "error",
            message: voice
              ? "Check PipeWire and local Whisper."
              : "Check the focused window and display.",
          }),
        );
        task.then(resolve);
      });
    });
    await task;
  } finally {
    lines.close();
    signals.off("SIGINT", cancel);
    signals.off("SIGTERM", cancel);
  }
}

if (require.main === module) {
  // Restrict inherited settings even when launched directly outside the plugin.
  for (const key of Object.keys(process.env)) {
    if (
      ![
        "HOME",
        "PATH",
        "LANG",
        "XDG_RUNTIME_DIR",
        "WAYLAND_DISPLAY",
        "HYPRLAND_INSTANCE_SIGNATURE",
        "DBUS_SESSION_BUS_ADDRESS",
        "XDG_CURRENT_DESKTOP",
        "XDG_SESSION_TYPE",
      ].includes(key)
    )
      delete process.env[key];
  }
  process.stdout.on("error", () => process.stdin.destroy());
  serve({
    input: process.stdin,
    emit: (event) => process.stdout.write(JSON.stringify(event) + "\n"),
  }).finally(() => process.stdin.destroy());
}
module.exports = { serve, record, review };
