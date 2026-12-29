"""Stands in for the desktop: a tray, a notification service and a client for the tray menu.
Usage: desktop.py serve <notifications.json> <items.json>
       desktop.py menu <items.json>             prints the tray menu
       desktop.py click <items.json> <text>     clicks the entry that starts with the text"""
import json
import sys
import time

import dbus
import dbus.mainloop.glib
import dbus.service
from gi.repository import GLib

dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
WATCHER = "org.kde.StatusNotifierWatcher"


def save(path, value):
    with open(path, "w") as file:
        json.dump(value, file)


class Watcher(dbus.service.Object):
    items = []

    @dbus.service.method(WATCHER, in_signature="s", sender_keyword="sender")
    def RegisterStatusNotifierItem(self, service, sender=None):
        self.items.append([sender, service] if service.startswith("/") else [service, "/StatusNotifierItem"])
        save(sys.argv[3], self.items)

    @dbus.service.method(WATCHER, in_signature="s")
    def RegisterStatusNotifierHost(self, service):
        pass

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="ss", out_signature="v")
    def Get(self, interface, name):
        return {"IsStatusNotifierHostRegistered": True, "ProtocolVersion": 0}.get(name, dbus.Array([], "s"))

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="s", out_signature="a{sv}")
    def GetAll(self, interface):
        return {"IsStatusNotifierHostRegistered": True, "ProtocolVersion": 0}


class Notifications(dbus.service.Object):
    shown = []

    @dbus.service.method("org.freedesktop.Notifications", in_signature="susssasa{sv}i", out_signature="u")
    def Notify(self, app, replaces, icon, title, body, actions, hints, timeout):
        self.shown.append({"app": app, "icon": icon, "title": title, "body": body, "timeout": timeout})
        save(sys.argv[2], self.shown)
        return len(self.shown)


def menu_entries():
    sender, path = json.load(open(sys.argv[2]))[-1]
    item = dbus.Interface(bus.get_object(sender, path), dbus.PROPERTIES_IFACE)
    menu = dbus.Interface(bus.get_object(sender, item.Get("org.kde.StatusNotifierItem", "Menu")), "com.canonical.dbusmenu")
    menu.AboutToShow(0)
    entries = []

    def walk(node):
        entries.append((int(node[0]), str(node[1].get("label", "")).replace("__", "_")))
        for child in node[2]:
            walk(child)

    walk(menu.GetLayout(0, -1, dbus.Array([], "s"))[1])
    return menu, entries


command = sys.argv[1]
if command == "serve":
    for path in sys.argv[2:4]:
        save(path, [])
    names = [dbus.service.BusName(name, bus) for name in (WATCHER, "org.freedesktop.Notifications")]
    Watcher(bus, "/StatusNotifierWatcher")
    Notifications(bus, "/org/freedesktop/Notifications")
    GLib.MainLoop().run()
elif command == "menu":
    print(json.dumps([text for _, text in menu_entries()[1] if text]))
else:
    menu, entries = menu_entries()
    entry = next(id for id, text in entries if text.startswith(sys.argv[3]))
    menu.Event(entry, "clicked", dbus.String("", variant_level=1), dbus.UInt32(int(time.time())))
