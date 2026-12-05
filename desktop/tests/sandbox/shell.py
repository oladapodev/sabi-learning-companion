#!/usr/bin/env python3
"""Throwaway-desktop tools for live checks (tests/sandbox/desktop.sh ONLY; refuses to run anywhere else).

  shell.py shot <file.png>          a picture of the throwaway headless GNOME Shell (org.gnome.Shell.Screenshot)
  shell.py no-overview              leave the Activities overview the headless shell starts in
  shell.py person-select <B2>       the PERSON clicks a cell in LibreOffice Calc, and
  shell.py person-set <B2> <text>   types into it and presses Enter: played through LibreOffice's own UNO bridge
                                    (the sandbox starts it with --accept=pipe,name=sabi_sandbox), as a stand-in for
                                    their hands: the headless shell takes no real input
  shell.py person-press <7>         the PERSON presses a Calculator button (its accessibility action)
  shell.py person-click <x> <y>     the PERSON clicks there (real pointer events in the throwaway shell only)
  shell.py person-type <text>       the PERSON types on the keyboard, then presses Enter: real key events into the
                                    throwaway shell through Mutter's own remote-desktop interface on the private bus
  shell.py tree <app> <out.json>    the raw accessibility tree of that app's first window (role, name, SHOWING/VISIBLE,
                                    window extents), before any of the reader's filtering: evidence for blind bands
  shell.py uno <.uno:Command?Arg:string=x>  run one LibreOffice command in the sandbox's LibreOffice (UNO pipe), for
                                    example .uno:ToolbarMode?Mode:string=Single to switch its interface

GNOME lets only known callers use its Screenshot and OverviewActive interfaces: it checks that the caller owns a name
such as org.gnome.SettingsDaemon.MediaKeys. On the sandbox's PRIVATE session bus this script owns that name itself.
It is never run on the owner's desktop: it exits unless HOME is the throwaway home and SABI_ISOLATED is set.
"""
import os, sys, time
if not os.environ.get('SABI_ISOLATED') or os.environ.get('HOME') != os.environ.get('SABI_SANDBOX_HOME') or not os.environ.get('HOME', '').startswith('/tmp/sabi-sandbox-'):
    sys.exit('not in the throwaway desktop')
import gi
gi.require_version('Gio', '2.0')
from gi.repository import Gio, GLib


def shell_bus():
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    r = bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'RequestName',
                      GLib.Variant('(su)', ('org.gnome.SettingsDaemon.MediaKeys', 4)), None, 0, 3000, None).unpack()[0]
    if r == 1: time.sleep(0.6)   # the shell learns the new owner of the name
    return bus


def shot(out):
    bus = shell_bus()
    res = bus.call_sync('org.gnome.Shell.Screenshot', '/org/gnome/Shell/Screenshot', 'org.gnome.Shell.Screenshot', 'Screenshot',
                        GLib.Variant('(bbs)', (False, False, out)), None, 0, 8000, None).unpack()
    print('ok' if res[0] else 'failed')


def no_overview():
    bus = shell_bus()
    bus.call_sync('org.gnome.Shell', '/org/gnome/Shell', 'org.freedesktop.DBus.Properties', 'Set',
                  GLib.Variant('(ssv)', ('org.gnome.Shell', 'OverviewActive', GLib.Variant('b', False))), None, 0, 3000, None)
    print('ok')


def calc_table():
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
    Atspi.init()
    d = Atspi.get_desktop(0)
    for i in range(d.get_child_count()):
        a = d.get_child_at_index(i)
        if not a or 'soffice' not in (a.get_name() or ''): continue
        for j in range(a.get_child_count()):
            w = a.get_child_at_index(j)
            stack = [(w, 0)]
            while stack:
                acc, depth = stack.pop()
                try: role = acc.get_role()
                except Exception: continue
                if role == Atspi.Role.TABLE and acc.get_child_count() > 5000: return Atspi, acc
                if depth > 14: continue
                for k in range(min(acc.get_child_count(), 40)):
                    c = acc.get_child_at_index(k)
                    if c is not None and c.get_role() not in (Atspi.Role.MENU_BAR, Atspi.Role.MENU, Atspi.Role.TOOL_BAR): stack.append((c, depth + 1))
    sys.exit('no LibreOffice Calc grid')


def rc(addr):
    import re
    m = re.match(r'^([A-Z]{1,3})(\d+)$', addr.upper())
    col = 0
    for ch in m.group(1): col = col * 26 + ord(ch) - 64
    return int(m.group(2)) - 1, col - 1


PIPE = 'sabi_sandbox'


def uno_doc():
    """The spreadsheet in the LibreOffice this sandbox started with --accept=pipe,name=sabi_sandbox (throwaway profile)."""
    import uno
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', local)
    ctx = resolver.resolve(f'uno:pipe,name={PIPE};urp;StarOffice.ComponentContext')
    desktop = ctx.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop', ctx)
    comps = desktop.getComponents().createEnumeration()
    while comps.hasMoreElements():
        d = comps.nextElement()
        if d.supportsService('com.sun.star.sheet.SpreadsheetDocument'): return d
    sys.exit('no spreadsheet')


def person_select(addr):
    """The person clicks a cell: the cell cursor moves there (as a click does)."""
    doc = uno_doc()
    ctl = doc.getCurrentController()
    ok = ctl.select(ctl.getActiveSheet().getCellRangeByName(addr.upper()))
    print('ok' if ok else 'failed')


def person_set(addr, text):
    """The person types into a cell and presses Enter: the cell holds the number or the formula."""
    doc = uno_doc()
    cell = doc.getCurrentController().getActiveSheet().getCellRangeByName(addr.upper())
    cell.setFormula(text)
    print('ok')


def person_press(name):
    """The person presses a Calculator button (its own accessibility action stands in for their click)."""
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
    Atspi.init()
    d = Atspi.get_desktop(0)
    for i in range(d.get_child_count()):
        a = d.get_child_at_index(i)
        if not a or 'calculator' not in (a.get_name() or ''): continue
        stack = [a]
        while stack:
            acc = stack.pop()
            try:
                if acc.get_role() == Atspi.Role.PUSH_BUTTON and (acc.get_name() or '').strip() == name:
                    act = acc.get_action_iface()
                    print('ok' if act and act.do_action(0) else 'failed'); return
                for k in range(min(acc.get_child_count(), 80)):
                    c = acc.get_child_at_index(k)
                    if c is not None: stack.append(c)
            except Exception:
                pass
    print('no such button')


def rd_session():
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    path = bus.call_sync('org.gnome.Mutter.RemoteDesktop', '/org/gnome/Mutter/RemoteDesktop', 'org.gnome.Mutter.RemoteDesktop', 'CreateSession',
                         None, GLib.VariantType('(o)'), 0, 5000, None).unpack()[0]
    S = 'org.gnome.Mutter.RemoteDesktop.Session'
    call = lambda m, v=None: bus.call_sync('org.gnome.Mutter.RemoteDesktop', path, S, m, v, None, 0, 5000, None)
    call('Start')
    time.sleep(0.3)
    return call


def person_click(x, y):
    """The PERSON clicks at (x, y) of the throwaway screen: the pointer goes to the top-left corner, then moves there."""
    call = rd_session()
    for _ in range(4): call('NotifyPointerMotionRelative', GLib.Variant('(dd)', (-4000.0, -4000.0))); time.sleep(0.02)
    x, y = float(x), float(y)
    steps = 20
    for _ in range(steps): call('NotifyPointerMotionRelative', GLib.Variant('(dd)', (x / steps, y / steps))); time.sleep(0.01)
    time.sleep(0.1)
    call('NotifyPointerButton', GLib.Variant('(ib)', (0x110, True))); time.sleep(0.05)
    call('NotifyPointerButton', GLib.Variant('(ib)', (0x110, False))); time.sleep(0.2)
    call('Stop')
    print('ok')


def person_type(text):
    call = rd_session()
    def key(sym):
        call('NotifyKeyboardKeysym', GLib.Variant('(ub)', (sym, True))); time.sleep(0.03)
        call('NotifyKeyboardKeysym', GLib.Variant('(ub)', (sym, False))); time.sleep(0.03)
    for ch in text: key(ord(ch))
    key(0xff0d)   # Return
    time.sleep(0.3)
    call('Stop')
    print('ok')


def tree(app_sub, out):
    import json
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
    Atspi.init()
    d = Atspi.get_desktop(0)
    S = Atspi.StateType
    for i in range(d.get_child_count()):
        a = d.get_child_at_index(i)
        if not a or app_sub not in (a.get_name() or '').lower(): continue
        for j in range(a.get_child_count()):
            w = a.get_child_at_index(j)
            st = w.get_state_set() if w else None
            if not st or not st.contains(S.SHOWING): continue
            n = [0]
            def node(acc, depth):
                n[0] += 1
                try:
                    e = acc.get_extents(Atspi.CoordType.WINDOW); st = acc.get_state_set()
                    out_ = {'role': acc.get_role_name(), 'name': (acc.get_name() or '')[:60],
                            'box': [e.x, e.y, e.width, e.height], 'showing': st.contains(S.SHOWING), 'visible': st.contains(S.VISIBLE)}
                    if acc.get_role() == Atspi.Role.TABLE and acc.get_child_count() > 5000: out_['children'] = []; out_['cells'] = acc.get_child_count(); return out_
                    if depth < 30 and n[0] < 4000:
                        out_['children'] = [node(acc.get_child_at_index(k), depth + 1) for k in range(min(acc.get_child_count(), 60)) if acc.get_child_at_index(k) is not None]
                    return out_
                except Exception as ex:
                    return {'error': str(ex)[:60]}
            json.dump(node(w, 0), open(out, 'w'))
            print('ok', n[0]); return
    print('no such app')


def uno(cmd):
    import uno as _uno
    from com.sun.star.beans import PropertyValue
    doc = uno_doc()
    local = _uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', local)
    ctx = resolver.resolve(f'uno:pipe,name={PIPE};urp;StarOffice.ComponentContext')
    disp = ctx.ServiceManager.createInstanceWithContext('com.sun.star.frame.DispatchHelper', ctx)
    base, _, arg = cmd.partition('?')
    props = []
    if arg:
        k, _, v = arg.partition('=')
        p = PropertyValue(); p.Name = k.split(':')[0]; p.Value = v; props.append(p)
    disp.executeDispatch(doc.getCurrentController().getFrame(), base, '', 0, tuple(props))
    print('ok')


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'shot': shot(sys.argv[2])
    elif cmd == 'no-overview': no_overview()
    elif cmd == 'person-select': person_select(sys.argv[2])
    elif cmd == 'person-set': person_set(sys.argv[2], sys.argv[3])
    elif cmd == 'person-type': person_type(sys.argv[2])
    elif cmd == 'person-click': person_click(sys.argv[2], sys.argv[3])
    elif cmd == 'person-press': person_press(sys.argv[2])
    elif cmd == 'tree': tree(sys.argv[2], sys.argv[3])
    elif cmd == 'uno': uno(sys.argv[2])
    else: sys.exit(__doc__)
