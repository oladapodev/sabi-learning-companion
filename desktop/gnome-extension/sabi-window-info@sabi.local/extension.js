import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const NAME = 'org.sabi.WindowInfo';
const XML = `<node><interface name="${NAME}">
  <method name="List"><arg type="s" direction="out"/></method>
  <signal name="Changed"/>
</interface></node>`;
const rect = ({ x, y, width, height }) => [x, y, width, height];

export default class WindowInfo extends Extension {
    enable() {
        this.signals = [];
        this.windows = new Map();
        this.object = Gio.DBusExportedObject.wrapJSObject(XML, { List: () => this.list() });
        this.object.export(Gio.DBus.session, '/org/sabi/WindowInfo');
        this.owner = Gio.bus_own_name_on_connection(Gio.DBus.session, NAME, Gio.BusNameOwnerFlags.NONE, null, null);
        const connect = (object, signal, fn) => this.signals.push([object, object.connect(signal, fn)]);
        for (const signal of ['restacked', 'notify::focus-window'])
            connect(global.display, signal, () => this.changed());
        connect(global.workspace_manager, 'active-workspace-changed', () => this.changed());
        connect(global.display, 'window-created', (_display, window) => {
            this.watch(window);
            this.changed();
        });
        for (const actor of global.get_window_actors())
            this.watch(actor.meta_window);
    }

    list() {
        const workspace = global.workspace_manager.get_active_workspace();
        const windows = global.display.sort_windows_by_stacking([...this.windows.keys()]);
        return JSON.stringify(windows.flatMap((window, stack) => {
            if (![Meta.WindowType.NORMAL, Meta.WindowType.DIALOG, Meta.WindowType.MODAL_DIALOG,
                Meta.WindowType.UTILITY].includes(window.get_window_type()) || !window.located_on_workspace(workspace))
                return [];
            const monitor = window.get_monitor();
            return [{
                id: window.get_stable_sequence(), pid: window.get_pid(),
                // Some apps use draft text as their title. Share a matching key, not the title.
                titleHash: GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, window.get_title() || '', -1),
                wmClass: window.get_wm_class(),
                frame: rect(window.get_frame_rect()), buffer: rect(window.get_buffer_rect()),
                monitor, scale: monitor < 0 ? 1 : global.display.get_monitor_scale(monitor),
                normal: window.get_window_type() === Meta.WindowType.NORMAL,
                focused: window === global.display.focus_window, minimized: window.minimized, stack,
            }];
        }));
    }

    watch(window) {
        if (this.windows.has(window))
            return;
        const ids = ['position-changed', 'size-changed', 'notify::minimized', 'notify::title', 'workspace-changed']
            .map(signal => window.connect(signal, () => this.changed()));
        ids.push(window.connect('unmanaged', () => {
            this.unwatch(window);
            this.changed();
        }));
        this.windows.set(window, ids);
    }

    unwatch(window) {
        for (const id of this.windows.get(window))
            window.disconnect(id);
        this.windows.delete(window);
    }

    changed() {
        if (this.timer)
            return;
        this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            this.timer = 0;
            this.object.emit_signal('Changed', null);
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        if (this.timer)
            GLib.Source.remove(this.timer);
        this.timer = 0;
        for (const [object, id] of this.signals)
            object.disconnect(id);
        for (const window of this.windows.keys())
            this.unwatch(window);
        Gio.bus_unown_name(this.owner);
        this.object.unexport();
        this.object = null;
    }
}
