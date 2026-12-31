"""One isolated, plain-text Wayland approval. Only the parent's pipe receives the code."""
import json
import os
import sys
import time

import gi
gi.require_version("Gtk", "4.0")
gi.require_version("Gdk", "4.0")
from gi.repository import Gdk, GLib, Gtk

data = json.load(sys.stdin)
loop = GLib.MainLoop()
window = Gtk.Window(title="Opensky · Revisar acción")
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
window.set_child(box)
box.append(Gtk.Label(label=data["context"]))
details = Gtk.Label(label=data["action"], wrap=True, selectable=False)
details.set_max_width_chars(60)
scroll = Gtk.ScrolledWindow()
scroll.set_propagate_natural_height(True)
scroll.set_child(details)
box.append(scroll)
box.append(Gtk.Label(label="Para permitir una vez, escribe " + data["code"] + " y pulsa Intro."))
entry = Gtk.Entry(max_length=4)
box.append(entry)
cancel = Gtk.Button(label="Cancelar")
box.append(cancel)
keys = Gtk.EventControllerKey()
window.add_controller(keys)
started = time.monotonic()
parent = os.getppid()


def keep_open():
    """Cancel when the owner disappears, e.g. after a shell crash."""
    if parent <= 1 or os.getppid() != parent or time.monotonic() - started >= 24:
        loop.quit()
        return False
    return True


def accept(field):
    """Return a manually entered challenge after the preview, e.g. accept(entry)."""
    adjustment = scroll.get_vadjustment()
    if (keep_open() and window.is_active() and time.monotonic() - started >= 0.4
            and adjustment.get_value() + adjustment.get_page_size() >= adjustment.get_upper()
            and field.get_text() == data["code"]):
        print(field.get_text(), flush=True)
    loop.quit()


entry.connect("activate", accept)
cancel.connect("clicked", lambda _: loop.quit())
keys.connect("key-pressed", lambda _, key, *_args: loop.quit() if key == Gdk.KEY_Escape else False)
window.connect("close-request", lambda _: loop.quit())
GLib.timeout_add(250, keep_open)
window.connect("notify::is-active", lambda win, _: None if win.is_active() else loop.quit())
window.present()
entry.grab_focus()
loop.run()
window.destroy()
