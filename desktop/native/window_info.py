"""Watch the optional GNOME window geometry service via the session bus."""
import json
from gi.repository import Gio, GLib

NAME = 'org.sabi.WindowInfo'
PATH = '/org/sabi/WindowInfo'
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
owner = None


def publish(rows):
    print(json.dumps(rows), flush=True)


def refresh(*_):
    if owner:
        bus.call(owner, PATH, NAME, 'List', None, GLib.VariantType.new('(s)'),
                 Gio.DBusCallFlags.NO_AUTO_START, 1000, None, received, owner)


def received(connection, result, sender):
    if sender != owner:
        return
    try:
        publish(json.loads(connection.call_finish(result).unpack()[0]))
    except (GLib.Error, ValueError):
        publish(None)


def appeared(_bus, _name, sender):
    global owner
    owner = sender
    refresh()


def vanished(*_):
    global owner
    owner = None
    publish(None)


bus.signal_subscribe(NAME, NAME, 'Changed', PATH, None, Gio.DBusSignalFlags.NONE, refresh)
Gio.bus_watch_name_on_connection(bus, NAME, Gio.BusNameWatcherFlags.NONE, appeared, vanished)
GLib.MainLoop().run()
