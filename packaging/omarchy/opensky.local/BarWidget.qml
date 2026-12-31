import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import qs.Commons
import qs.Ui

BarWidget {
  id: root
  moduleName: "opensky.local"
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight
  property bool opened: false
  property bool busy: false
  property bool cancelled: false
  property string phase: "idle"
  property string message: ""
  property string mark: ""
  property var selection: null
  property var pending: null
  property bool focusEmpty: false
  property var terminal: null
  readonly property string output: panel.screen ? panel.screen.name : ""
  readonly property string node: setting("node", "")
  readonly property string project: setting("project", "")

  Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  // Check peers before taking ownership, e.g. anotherBusy() on HDMI.
  function anotherBusy() {
    return bar && bar.moduleWidgets(moduleName).some(item => item !== root && item.busy)
  }

  // Pin before the keyboard panel takes focus, e.g. open() from shell.summon.
  function open() {
    if (anotherBusy()) { broadcast("stopWork"); return }
    if (busy) { stopWork(); return }
    if (!output || Hyprland.focusedMonitor?.name !== output) return
    const win = Hyprland.activeToplevel
    selection = win && win.monitor?.name === output
      ? {output: output, workspace: win.workspace?.id, address: win.address} : null
    if (!message) phase = "idle"
    opened = true
  }

  // Dismiss outside clicks without leaving the microphone live, e.g. close().
  function close() {
    opened = false
    form.input.clear()
    message = ""
    if (busy) stopWork()
  }

  // Stop even while the panel fades out or the helper starts, e.g. stopWork().
  function stopWork() {
    if (!busy) return
    startup.stop()
    cancelled = true
    pending = null
    terminal = null
    phase = "cancelled"
    message = ""
    if (worker.running) worker.signal(15)
    else busy = false
  }

  // Queue one request for the selected window, e.g. begin("text", "scroll down").
  function begin(kind, text) {
    if (busy || anotherBusy()) return
    if (!node.startsWith("/") || !project.startsWith("/") || !selection ||
        output !== selection.output || Hyprland.focusedMonitor?.name !== output) {
      phase = "error"
      message = strings.t("setup")
      return
    }
    cancelled = false
    focusEmpty = false
    terminal = null
    mark = ""
    message = ""
    busy = true
    phase = "processing"
    startup.restart()
    pending = Object.assign({}, selection, {type: kind, text: text})
    if (kind === "voice") worker.running = true
    else {
      form.input.clear()
      opened = false
      dispatchText()
    }
  }

  // Classify Hyprland's focus without treating a layer surface as a toplevel,
  // e.g. windowFocus("0x0") returns "empty".
  function windowFocus(address) {
    const focused = String(address ?? "").toLowerCase().replace(/^0x/, "").replace(/^0+/, "")
    if (!focused) return "empty"
    const original = String(selection?.address ?? "").toLowerCase().replace(/^0x/, "").replace(/^0+/, "")
    return focused === original ? "original" : "other"
  }

  // Require both the unmapped panel and the original seat, e.g. before writing stdin.
  function textTargetReady() {
    return !opened && !panel.visible && !panel.backingWindowVisible && !focusEmpty &&
      selection && selection.output === output && Hyprland.focusedMonitor?.name === output &&
      Hyprland.focusedWorkspace?.id === selection.workspace &&
      windowFocus(Hyprland.activeToplevel?.address) === "original"
  }

  // Wake the worker once when unmapping and focus restoration both complete.
  function dispatchText() {
    if (busy && !cancelled && pending?.type === "text" && !worker.running && textTargetReady())
      worker.running = true
  }

  // A proposal has no success state, e.g. receive('{"type":"action"}').
  function receive(line) {
    if (!busy || pending || cancelled || terminal) return
    try {
      if (line.length > 65536) throw Error()
      const event = JSON.parse(line)
      if (["done","error","transcript"].includes(event.type)) terminal = event
      else if (event.type === "status") phase = "processing"
      else if (event.type === "action") phase = "review"
      else if (["listening","processing","executing"].includes(event.type)) phase = event.type
      else if (event.type === "mark") mark = [event.action, event.x, event.y, event.text || ""].join(" ")
      else throw Error()
    } catch (_) { stopWork() }
  }

  // Never refocus a different screen for a late reply, e.g. finished(0).
  function finished(code) {
    if (!busy) return
    startup.stop()
    busy = false
    pending = null
    if (cancelled) return
    const event = code === 0 && terminal ? terminal : {type:"error", message:strings.t("setup")}
    terminal = null
    if (event.type === "transcript") {
      form.input.text = event.text
      form.input.forceActiveFocus()
      phase = "edit"
    } else {
      phase = event.type === "done" ? "result" : "error"
      message = phase === "result" && mark ? mark : String(event.message || event.text || "")
    }
    if (selection && (opened || Hyprland.activeToplevel?.address === selection.address) && selection.output === output && Hyprland.focusedMonitor?.name === output &&
        Hyprland.focusedWorkspace?.id === selection.workspace) opened = true
  }

  ShellIpc {
    target: "opensky.local"
    // Fan out the emergency command to every bar, e.g. omarchy-shell opensky.local stop.
    function stop(): void { root.broadcast("stopWork") }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    active: root.busy || root.phase === "error"
    text: root.busy ? (root.vertical ? "󰓛" : "󰓛 " + strings.t(root.phase)) : "󰖙"
    fontSize: Style.font.subtitle
    tooltipText: "Opensky · " + strings.t(root.phase) + (root.busy ? " · " + strings.t("stop") : "")
    Accessible.name: tooltipText
    onPressed: {
      if (root.busy) root.stopWork()
      else if (root.opened) root.close()
      else root.open()
    }
  }

  KeyboardPanel {
    id: panel
    anchorItem: button
    bar: root.bar
    owner: root
    open: root.opened
    contentWidth: fittedContentWidth(Style.spacing.dropdownWidth * 2)
    contentHeight: fittedContentHeight(form.implicitHeight)
    focusTarget: form.input
    onVisibleChanged: root.dispatchText()
    onBackingWindowVisibleChanged: root.dispatchText()
    Prompt {
      id: form
      width: parent.width
      output: root.output
      busy: root.busy
      phase: root.phase
      message: root.message
      onSubmit: text => root.begin("text", text)
      onCancel: root.busy ? root.stopWork() : root.close()
      onMicrophone: {
        if (!root.busy) root.begin("voice", "")
        else if (root.phase === "listening") {
          root.phase = "processing"
          worker.write('{"type":"finish"}\n')
        }
      }
    }
  }

  // A missing Node executable may never emit started or exited.
  Timer {
    id: startup
    interval: 5000
    onTriggered: {
      root.stopWork()
      root.phase = "error"
      root.message = strings.t("setup")
    }
  }

  Process {
    id: worker
    command: [root.node, root.project + "/bin/opensky-omarchy.js"]
    clearEnvironment: true
    environment: ({
      HOME: Quickshell.env("HOME"), PATH: Quickshell.env("PATH"),
      LANG: Quickshell.env("LANG"), WAYLAND_DISPLAY: Quickshell.env("WAYLAND_DISPLAY"),
      HYPRLAND_INSTANCE_SIGNATURE: Quickshell.env("HYPRLAND_INSTANCE_SIGNATURE"),
      XDG_RUNTIME_DIR: Quickshell.env("XDG_RUNTIME_DIR"),
      XDG_CURRENT_DESKTOP: Quickshell.env("XDG_CURRENT_DESKTOP"),
      XDG_SESSION_TYPE: "wayland", DBUS_SESSION_BUS_ADDRESS: Quickshell.env("DBUS_SESSION_BUS_ADDRESS")
    })
    stdinEnabled: true
    onStarted: {
      startup.stop()
      if (root.cancelled || !root.pending) {
        signal(15)
        return
      }
      if (root.pending.type === "text" && !root.textTargetReady()) {
        root.stopWork()
        return
      }
      const request = root.pending
      root.pending = null
      write(JSON.stringify(request) + "\n")
    }
    stdout: SplitParser { onRead: line => root.receive(line) }
    onExited: code => root.finished(code)
  }
  // Losing the selected output never transfers a running command.
  Connections {
    target: Hyprland
    // Invalidate even if a connector is quickly plugged back in, e.g. monitoraddedv2.
    function onRawEvent(event) {
      if (!event || !root.selection) return
      if (root.busy && !root.cancelled && !root.opened && root.phase !== "review" && event.name === "activewindowv2") {
        const focus = root.windowFocus(event.data)
        if (focus === "empty" && root.pending?.type === "text" && !worker.running) {
          root.focusEmpty = true
        } else if (focus === "original") {
          root.focusEmpty = false
          root.dispatchText()
        } else {
          root.stopWork()
        }
      }
      if (["monitoradded","monitoraddedv2","monitorremoved","monitorremovedv2","configreloaded","moveworkspacev2"].includes(event.name)) {
        root.stopWork()
        root.selection = null
      }
    }
    // Quickshell can update the toplevel after the raw event, e.g. after restore.
    function onActiveToplevelChanged() {
      root.dispatchText()
    }
    // A different focused monitor always stops work, e.g. when crossing the bar.
    function onFocusedMonitorChanged() {
      if (root.busy && Hyprland.focusedMonitor?.name !== root.output) root.stopWork()
    }
    // Do not follow the user to another workspace, e.g. workspace 2.
    function onFocusedWorkspaceChanged() {
      if (root.busy && root.selection && Hyprland.focusedWorkspace?.id !== root.selection.workspace) root.stopWork()
    }
  }
  Component.onDestruction: stopWork()
}
