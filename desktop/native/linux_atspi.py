#!/usr/bin/env python3
"""Sabi's reader for Linux desktop apps, through the AT-SPI accessibility service.

Long-running. One JSON object per line on stdin, one JSON answer per line on stdout. Commands:
  {"id": 1, "cmd": "ping"}
  {"id": 2, "cmd": "list"}                                  -> windows of running apps
  {"id": 3, "cmd": "snapshot", "window": "pid:index"?}      -> pressable things of that window (default: the active one)
  {"id": 4, "cmd": "act", "target": "a12", "action": "press"|"focus"|"set_text", "text"?: "..."}
  {"id": 5, "cmd": "at", "window": "pid:index", "x": 10, "y": 20}  -> the thing at that point (same coords as snapshot)
  {"id": 6, "cmd": "cell", "window": "pid:index", "address": "B3"} -> a spreadsheet cell: its place and text
Every answer has "id" and "ok". Positions: "coords" says whether x/y are screen positions ("screen") or
only positions inside the window ("window"). Native Wayland apps can only give "window" positions.
Never moves the pointer and never sends key presses; "press" calls the element's own accessibility action.
Never returns the text of password fields.
"""
import json, os, sys, time, subprocess, warnings
warnings.simplefilter('ignore')
import gi
gi.require_version('Atspi', '2.0')
from gi.repository import Atspi, GLib
from threading import Thread
from functools import lru_cache
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from visible import clip as clip_box   # G1: a thing is on the screen only inside real-sized containers
CLIPPERS = (Atspi.Role.SCROLL_PANE, Atspi.Role.VIEWPORT, Atspi.Role.DOCUMENT_WEB)

MAX_DEPTH = 48
MAX_NODES = 2500
MAX_ITEMS = 300
# a time budget per snapshot: some apps answer slowly (a browser's list goes through its own processes); the
# reader returns what it has read by then ("partial": true) instead of running into the caller's time-out
BUDGET_S = float(os.environ.get('SABI_READER_BUDGET_MS') or 1400) / 1000
R = Atspi.Role
ROLES = {
    R.PUSH_BUTTON: 'button', R.TOGGLE_BUTTON: 'button', R.CHECK_BOX: 'checkbox', R.RADIO_BUTTON: 'radio', R.LINK: 'link',
    R.MENU_ITEM: 'menuitem', R.CHECK_MENU_ITEM: 'menuitem', R.RADIO_MENU_ITEM: 'menuitem', R.MENU: 'menu', R.PAGE_TAB: 'tab',
    R.ENTRY: 'textbox', R.TEXT: 'textbox', R.PASSWORD_TEXT: 'password', R.SPIN_BUTTON: 'spinbutton', R.COMBO_BOX: 'combobox',
    R.SLIDER: 'slider', R.LIST_ITEM: 'option', R.TABLE_CELL: 'cell', R.TREE_ITEM: 'option', R.ICON: 'button',
    R.HEADING: 'heading', R.TOGGLE_BUTTON: 'switch', R.STATUS_BAR: 'status', R.LABEL: 'label',
    R.PROGRESS_BAR: 'progress', R.ALERT: 'alert', R.NOTIFICATION: 'alert',
}
# containers whose items are earlier results or choices, not the app's present state (a calculator's history list)
GROUPS = {R.LIST: 'list', R.LIST_BOX: 'list', R.TABLE: 'table', R.TREE_TABLE: 'table', R.TREE: 'list', R.MENU: 'menu', R.TOOL_BAR: 'toolbar'}
# the big parts of a window a teacher points at (Teach me): listed as one element each, never pressed
LANDMARKS = {R.MENU_BAR: 'menubar', R.TOOL_BAR: 'toolbar', R.STATUS_BAR: 'statusbar'}
LANDMARK_NAMES = {'menubar': 'Menu bar', 'statusbar': 'Status bar', 'toolbar': 'Toolbar'}
S = Atspi.StateType
# content areas that may be empty but are known (a calculator's empty history list, a blank web page): they are not
# listed as things, but they tell the coverage maths (G2) that this part of the window is not blind
AREAS = {R.LIST: 'list', R.LIST_BOX: 'list', R.TREE: 'list', R.TREE_TABLE: 'table', R.TABLE: 'table', R.DOCUMENT_WEB: 'document',
         R.DOCUMENT_FRAME: 'document', R.DOCUMENT_TEXT: 'document', R.DOCUMENT_SPREADSHEET: 'document', R.CANVAS: 'canvas',
         R.IMAGE: 'image', R.TERMINAL: 'terminal', R.SCROLL_PANE: 'scroll'}
grids = {}         # window id -> the spreadsheet table of that window (for "cell")
last = {}          # id -> accessible, from the last snapshot
session = os.environ.get('XDG_SESSION_TYPE', '')


def send(obj):
    sys.stdout.write(json.dumps(obj) + '\n'); sys.stdout.flush()


def states(acc):
    try:
        return acc.get_state_set()
    except Exception:
        return None


@lru_cache(maxsize=32)
def is_x11(pid):
    """PIDs that own an X11 (XWayland) top-level window. Their AT-SPI positions are real screen positions."""
    try:
        out = subprocess.run(['xprop', '-root', '_NET_CLIENT_LIST'], capture_output=True, text=True, timeout=1).stdout
        ids = [w.strip() for w in out.split('#')[-1].split(',') if w.strip().startswith('0x')]
        for w in ids[:80]:
            p = subprocess.run(['xprop', '-id', w, '_NET_WM_PID'], capture_output=True, text=True, timeout=1).stdout
            if '=' in p:
                try:
                    if int(p.split('=')[1]) == pid: return True
                except ValueError: pass
        return False
    except Exception:
        return False


def windows(only_pid=None):
    desk = Atspi.get_desktop(0)
    res = []
    for i in range(desk.get_child_count()):
        app = desk.get_child_at_index(i)
        if app is None: continue
        try:
            pid = app.get_process_id()
            if only_pid is not None and pid != only_pid: continue
            name = app.get_name()
        except Exception:
            continue
        if pid == os.getpid(): continue
        for j in range(min(app.get_child_count(), 20)):
            w = app.get_child_at_index(j)
            if w is None: continue
            st = states(w)
            if not st or st.contains(S.DEFUNCT) or not st.contains(S.SHOWING): continue
            try: title = w.get_name()
            except Exception: title = ''
            res.append({'window': f'{pid}:{j}', 'app': name, 'pid': pid, 'title': title, 'active': st.contains(S.ACTIVE), 'acc': w, 'modal': st.contains(S.MODAL), 'popup': w.get_role() in (R.DIALOG, R.ALERT, R.MENU, R.WINDOW)})
    return res


def pick(window_id, title=None, pid=None):
    if window_id and pid is None:
        pid = int(window_id.split(':', 1)[0])
    ws = windows(pid)
    if window_id:
        popup = [w for w in ws if w['popup'] and (w['active'] or w['modal'])]
        if len(popup) == 1: return popup[0]
        original = [w for w in ws if w['window'] == window_id and (title is None or w['title'] == title)]
        named = [w for w in ws if w['title'] == title] if title else []
        # the same place in the app's list: a browser changes its title while the page loads
        same_id = [w for w in ws if w['window'] == window_id and not w['popup']]
        active = [w for w in ws if w['active']]
        for candidates in (original, named, same_id, active, ws):
            if len(candidates) == 1: return candidates[0]
        return None
    return next((w for w in ws if w['active']), None)


def extents(acc, kind):
    try:
        e = acc.get_extents(kind)
        return [e.x, e.y, e.width, e.height]
    except Exception:
        return None


def related_label(acc):
    # GTK4 menu items may expose their visible label only through LABELLED_BY.
    try:
        for relation in acc.get_relation_set():
            if relation.get_relation_type() != Atspi.RelationType.LABELLED_BY:
                continue
            for i in range(relation.get_n_targets()):
                label = relation.get_target(i)
                name = label.get_name()
                if name: return name.strip()
                text = label.get_text_iface()
                if text:
                    name = Atspi.Text.get_text(text, 0, min(80, Atspi.Text.get_character_count(text)))
                    if name: return name.strip()
    except Exception:
        pass
    return ''


def text_of(acc, limit):
    """The text an element shows (Text interface), '' when it has one and it is empty, None when it has none."""
    try:
        t = acc.get_text_iface()
        if t is None: return None
        n = Atspi.Text.get_character_count(t)
        return Atspi.Text.get_text(t, 0, min(n, limit)).replace('\u200e', '') if n > 0 else ''
    except Exception:
        return None


def number_of(acc):
    """The Value interface (sliders, spin buttons, progress bars), or None."""
    try:
        v = acc.get_value_iface()
        if v is None: return None
        x = Atspi.Value.get_current_value(v)
        return int(x) if float(x).is_integer() else round(x, 3)
    except Exception:
        return None


# Apps whose tabs are the person's documents, folders or pages: their names never leave this computer (only a count).
DOC_APPS = ('text-editor', 'gedit', 'kate', 'mousepad', 'xed', 'pluma', 'firefox', 'chrom', 'brave', 'edge', 'libreoffice',
            'soffice', 'nautilus', 'files', 'dolphin', 'thunar', 'nemo', 'terminal', 'console', 'ptyxis', 'konsole', 'evince',
            'papers', 'okular', 'code', 'builder', 'epiphany', 'evolution', 'thunderbird', 'geary')
import re
LOOKS_PRIVATE = re.compile(r'[/\\]|\.[A-Za-z0-9]{1,5}$|https?:|www\.|@|\s[—–-]\s')


def ui_tabs(acc, app):
    """True when a tab list names parts of the app (short interface words), not documents."""
    a = (app or '').lower()
    if any(d in a for d in DOC_APPS): return False
    try:
        tabs = [acc.get_child_at_index(i) for i in range(min(acc.get_child_count(), 24))]
        tabs = [t for t in tabs if t is not None and t.get_role() == R.PAGE_TAB]
        if not tabs or len(tabs) > 12: return False
        for t in tabs:
            name = (t.get_name() or '').strip()
            if not name: name = related_label(t)
            if not name or len(name) > 24 or LOOKS_PRIVATE.search(name): return False
        return True
    except Exception:
        return False


def page_origin(acc):
    """The web page's origin (scheme and host only, never the path) from a browser's document, or ''."""
    try:
        u = acc.get_document_attribute_value('DocURL') or ''
    except Exception:
        try: u = Atspi.Document.get_document_attribute_value(acc, 'DocURL') or ''
        except Exception: u = ''
    if not u.startswith(('http://', 'https://')): return ''
    parts = u.split('/')
    return '/'.join(parts[:3])


def action_names(acc):
    try:
        a = acc.get_action_iface()
        if a is None: return []
        return [a.get_action_name(i) for i in range(a.get_n_actions())]
    except Exception:
        return []


def is_gtk4(root):
    try:
        a = root.get_application()
        return (a.get_toolkit_name() or '').upper() == 'GTK' and (a.get_toolkit_version() or '').startswith('4.')
    except Exception:
        return False


def big_table(acc):
    """A table with more children than anyone could list (a spreadsheet)."""
    try:
        st = acc.get_state_set()
        return acc.get_child_count() > 5000 or (st is not None and st.contains(S.MANAGES_DESCENDANTS) and acc.get_child_count() > 400)
    except Exception:
        return False


def col_name(c):
    out = ''
    c += 1
    while c > 0:
        c, r = divmod(c - 1, 26)
        out = chr(65 + r) + out
    return out


def parse_address(a):
    """'B3' -> (row 2, column 1); None when it is not a cell address."""
    m = re.match(r'^\s*\$?([A-Za-z]{1,3})\$?(\d{1,7})\s*$', str(a or ''))
    if not m: return None
    col = 0
    for ch in m.group(1).upper(): col = col * 26 + (ord(ch) - 64)
    return int(m.group(2)) - 1, col - 1


def cell_text(cell):
    v = text_of(cell, 120)
    return v


def grid_info(table, coords):
    """The grid's place, the cells it shows ('A1:O29') and the cell with the cursor."""
    kind = Atspi.CoordType.SCREEN if coords == 'screen' else Atspi.CoordType.WINDOW
    rect = extents(table, kind)
    if not rect or rect[2] < 2 or rect[3] < 2: return None
    out = {'rect': rect}
    try:
        t = table.get_table_iface()
        # the first and last cells that show: walk from the top-left visible cell (found at the grid's corner)
        first = table.get_accessible_at_point(rect[0] + 2, rect[1] + 2, kind) if hasattr(table, 'get_accessible_at_point') else None
        last_c = table.get_accessible_at_point(rect[0] + rect[2] - 3, rect[1] + rect[3] - 3, kind) if hasattr(table, 'get_accessible_at_point') else None
        names = [c.get_name() for c in (first, last_c) if c is not None]
        if len(names) == 2 and all(parse_address(n) for n in names): out['range'] = f'{names[0]}:{names[1]}'
        else: out['range'] = ''
    except Exception:
        out['range'] = ''
    try:
        sel = table.get_selection_iface()
        n = Atspi.Selection.get_n_selected_children(sel) if sel else 0
        if n >= 1:
            c = Atspi.Selection.get_selected_child(sel, 0)
            name = c.get_name() or ''
            if parse_address(name):
                out['active'] = {'name': name, 'rect': extents(c, kind) or [0, 0, 0, 0], 'value': cell_text(c), 'acc': c}
    except Exception:
        pass
    return out


def find_grid(w, coords):
    """The spreadsheet table of a window: cached from the last snapshot, else searched (documents only)."""
    g = grids.get(w['window'])
    try:
        if g is not None and g.get_role() in (R.TABLE, R.TREE_TABLE): return g
    except Exception:
        pass
    stack = [(w['acc'], 0)]
    seen = 0
    while stack and seen < 400:
        acc, depth = stack.pop(); seen += 1
        try: role = acc.get_role()
        except Exception: continue
        if role in (R.TABLE, R.TREE_TABLE) and big_table(acc):
            grids[w['window']] = acc
            return acc
        if depth > 12 or role in (R.MENU_BAR, R.MENU, R.TOOL_BAR, R.STATUS_BAR): continue
        try: n = min(acc.get_child_count(), 40)
        except Exception: n = 0
        for k in range(n):
            try:
                c = acc.get_child_at_index(k)
                if c is not None and states(c) and states(c).contains(S.SHOWING): stack.append((c, depth + 1))
            except Exception: pass
    return None


def coords_for(w):
    on_x11 = session != 'wayland' or is_x11(w['pid'])
    c = 'screen' if on_x11 else 'window'
    if os.environ.get('SABI_READER_COORDS') == 'window': c = 'window'
    return c


def cell(window_id, address, title=None, pid=None):
    """One spreadsheet cell by its address: where it is (same coords as the snapshot), whether it shows, its text."""
    rc = parse_address(address)
    if not rc: return {'ok': False, 'error': 'not a cell address'}
    w = pick(window_id, title, pid)
    if not w: return {'ok': False, 'error': 'no window'}
    coords = coords_for(w)
    kind = Atspi.CoordType.SCREEN if coords == 'screen' else Atspi.CoordType.WINDOW
    g = find_grid(w, coords)
    if g is None: return {'ok': False, 'error': 'no grid'}
    try:
        c = Atspi.Table.get_accessible_at(g.get_table_iface(), rc[0], rc[1])
    except Exception as e:
        return {'ok': False, 'error': str(e)[:80]}
    if c is None: return {'ok': False, 'error': 'no cell'}
    st = states(c)
    box = extents(c, kind)
    grid = extents(g, kind)
    shows = bool(st and st.contains(S.SHOWING)) and bool(box and grid and box[2] > 1 and box[3] > 1 and
                  box[0] >= grid[0] - 1 and box[1] >= grid[1] - 1 and box[0] + box[2] <= grid[0] + grid[2] + 2 and box[1] + box[3] <= grid[1] + grid[3] + 2)
    out = {'ok': True, 'window': w['window'], 'coords': coords, 'name': c.get_name() or f'{col_name(rc[1])}{rc[0] + 1}',
           'x': box[0] if box else 0, 'y': box[1] if box else 0, 'w': box[2] if box else 0, 'h': box[3] if box else 0,
           'shows': shows, 'value': cell_text(c) or '', 'selected': bool(st and (st.contains(S.SELECTED) or st.contains(S.FOCUSED)))}
    try:
        sel = g.get_selection_iface()
        if sel and Atspi.Selection.get_n_selected_children(sel) >= 1:
            a = Atspi.Selection.get_selected_child(sel, 0)
            out['active'] = a.get_name() or ''
    except Exception:
        pass
    return out


def at(window_id, x, y, title=None, pid=None):
    """The thing at a point of the window (same coords as the snapshot): the deepest one that has a name, with the
    names of the parts it sits in ("Formatting > Bold")."""
    w = pick(window_id, title, pid)
    if not w: return {'ok': False, 'error': 'no window'}
    coords = coords_for(w)
    kind = Atspi.CoordType.SCREEN if coords == 'screen' else Atspi.CoordType.WINDOW
    acc = w['acc']
    chain = []
    for _ in range(40):
        try:
            c = acc.get_accessible_at_point(int(x), int(y), kind)
        except Exception:
            c = None
        if c is None: break
        try:
            if c.get_role() == R.APPLICATION: break
        except Exception: break
        # G1: a thing with no size (the hidden menu bar of LibreOffice's Tabbed interface) or not over the point is
        # not what the person clicked, whatever the toolkit answers
        b = extents(c, kind)
        if b is not None and (b[2] <= 0 or b[3] <= 0 or not (b[0] <= x < b[0] + b[2] and b[1] <= y < b[1] + b[3])): break
        chain.append(c)
        acc = c
    # the deepest thing with a name or a useful role
    best = None
    for c in reversed(chain):
        try:
            role = c.get_role(); name = (c.get_name() or '').strip() or related_label(c)
        except Exception:
            continue
        if name or role in (R.TABLE_CELL, R.ENTRY, R.TEXT, R.PUSH_BUTTON, R.TOGGLE_BUTTON, R.COMBO_BOX):
            best = c; break
    if best is None: return {'ok': True, 'found': False, 'coords': coords}
    role = best.get_role()
    kind_name = ROLES.get(role) or LANDMARKS.get(role) or (best.get_role_name() or 'thing')
    name = (best.get_name() or '').strip() or related_label(best)
    if role == R.PASSWORD_TEXT: value = None
    elif kind_name in ('textbox', 'cell', 'spinbutton', 'combobox'): value = text_of(best, 80)
    else: value = None
    box = extents(best, kind) or [0, 0, 0, 0]
    parts = []
    for c in chain[:-1]:
        try:
            r = c.get_role(); n = (c.get_name() or '').strip()
        except Exception:
            continue
        if r in LANDMARKS: parts.append(n or LANDMARK_NAMES[LANDMARKS[r]])
        elif r in (R.TABLE, R.TREE_TABLE) and big_table(c): parts.append('Sheet grid')
        elif r in (R.PANEL, R.PAGE_TAB, R.DIALOG, R.MENU) and n and not LOOKS_PRIVATE.search(n) and len(n) < 40: parts.append(n)
    try: desc = (best.get_description() or '').strip()[:80]
    except Exception: desc = ''
    out = {'ok': True, 'found': True, 'coords': coords, 'role': kind_name, 'name': name[:80], 'x': box[0], 'y': box[1], 'w': box[2], 'h': box[3],
           'in': parts[-4:]}
    if desc and desc != name: out['desc'] = desc
    if value is not None and w['app'] and not LOOKS_PRIVATE.search(value or ''): out['value'] = value
    return out


def snapshot(window_id, title=None, pid=None):
    t0 = time.perf_counter()
    w = pick(window_id, title, pid)
    if not w: return {'ok': False, 'error': 'no window'}
    root = w['acc']
    frame_screen = extents(root, Atspi.CoordType.SCREEN)
    frame_window = extents(root, Atspi.CoordType.WINDOW)
    on_x11 = session != 'wayland' or is_x11(w['pid'])
    coords = 'screen' if on_x11 else 'window'
    if os.environ.get('SABI_READER_COORDS') == 'window': coords = 'window'   # tests only: act as a native Wayland app
    items, seen = [], 0
    doc = {'url': None}
    last.clear()
    PRESSABLE = ('button', 'link', 'menuitem', 'tab', 'option', 'switch', 'checkbox', 'radio', 'cell')
    # GTK 4 counts some margins twice: in GNOME Calculator two nested panels of the same size both say they sit
    # 12,12 from their parent, so every key is reported 12 px right and down of where it is drawn (checked against
    # pictures of the throwaway desktop). For GTK 4 apps the offset a child repeats from its parent is taken off.
    gtk4 = is_gtk4(root)
    # (accessible, depth, inside, group, correction, parent's place in its parent, the area its containers leave
    # visible, inside a web page): G1, a thing is listed only where it and every container above it are really shown
    frame0 = frame_screen if coords == 'screen' else frame_window
    stack = [(root, 0, None, None, (0, 0), None, frame0 if frame0 and frame0[2] > 0 and frame0[3] > 0 else None, False)]
    hidden = 0
    areas = []
    partial = False
    while stack and seen < MAX_NODES and len(items) < MAX_ITEMS:
        if time.perf_counter() - t0 > BUDGET_S:
            partial = True
            break
        acc, depth, inside, group_in, corr, parent_rel, area, in_page = stack.pop()
        seen += 1
        st = states(acc)
        if st is None or (depth > 0 and not st.contains(S.SHOWING)): continue
        try: role = acc.get_role()
        except Exception: continue
        if role == R.DOCUMENT_WEB and doc['url'] is None:
            doc['url'] = page_origin(acc)
        kind_box = extents(acc, Atspi.CoordType.SCREEN if coords == 'screen' else Atspi.CoordType.WINDOW) if depth > 0 else None
        rel = None
        if gtk4 and depth > 0:
            rel = extents(acc, Atspi.CoordType.PARENT)
            if rel and parent_rel and rel == parent_rel and (rel[0] or rel[1]):
                corr = (corr[0] + rel[0], corr[1] + rel[1])
            if kind_box and (corr[0] or corr[1]):
                kind_box = [kind_box[0] - corr[0], kind_box[1] - corr[1], kind_box[2], kind_box[3]]
        # G1: a container drawn with no height or no width shows nothing, whatever its states say (LibreOffice's
        # Tabbed interface keeps the hidden classic menu bar at 0 px tall, its menus "VISIBLE" over the ribbon):
        # skip all of it; and everything is cut to the window and to the containers that clip (visible.py)
        offscreen = False
        child_area = area
        if depth > 0 and area is not None:
            shown, child_area, offscreen = clip_box(kind_box, area, in_page, role in CLIPPERS)
            if child_area is None and not offscreen:
                hidden += 1
                continue
            if shown is None and not offscreen and child_area is not None:
                # outside the visible area, but it does not clip: it is not listed, its children may be
                kind_box = None
            if shown is not None: kind_box = shown
            elif offscreen: child_area = area
        if role == R.DOCUMENT_WEB: in_page = True
        if depth > 0 and role in AREAS and not offscreen and kind_box and kind_box[2] > 8 and kind_box[3] > 8 and len(areas) < 40:
            areas.append({'role': AREAS[role], 'x': kind_box[0], 'y': kind_box[1], 'w': kind_box[2], 'h': kind_box[3]})
        if depth > 0 and role in LANDMARKS and kind_box and kind_box[2] > 1 and kind_box[3] > 1:
            lk = LANDMARKS[role]
            try: lname = (acc.get_name() or '').strip()
            except Exception: lname = ''
            items.append({'id': f'a{len(items)}', 'role': lk, 'name': (lname or LANDMARK_NAMES[lk])[:40],
                          'x': kind_box[0], 'y': kind_box[1], 'w': kind_box[2], 'h': kind_box[3]})
        if role in (R.TABLE, R.TREE_TABLE) and big_table(acc):
            # a spreadsheet: 2 147 483 647 children. One element for the grid (with the cells it shows), the
            # cell with the cursor, and nothing else: reading the first children would give only row 1
            g = grid_info(acc, coords)
            if g:
                grids[w['window']] = acc
                gel = {'id': f'a{len(items)}', 'role': 'grid', 'name': 'Sheet grid', 'x': g['rect'][0], 'y': g['rect'][1],
                       'w': g['rect'][2], 'h': g['rect'][3], 'value': g['range']}
                items.append(gel)
                if g.get('active'):
                    a = g['active']
                    el = {'id': f'a{len(items)}', 'role': 'cell', 'name': a['name'], 'x': a['rect'][0], 'y': a['rect'][1],
                          'w': a['rect'][2], 'h': a['rect'][3], 'selected': True, 'in': 'table'}
                    if a.get('value') is not None: el['value'] = a['value']
                    last[el['id']] = a['acc']
                    items.append(el)
            continue
        if role == R.PAGE_TAB_LIST and ui_tabs(acc, w['app']):
            pass   # tabs that name parts of the app ("All Day", "Time Slot", "Month"): listed one by one below
        elif role == R.PAGE_TAB_LIST or (role in (R.LIST, R.LIST_BOX) and 'recent' in (acc.get_name() or '').lower()):
            group = 'tablist' if role == R.PAGE_TAB_LIST else 'recent-list'
            # the place of the tab row is not private (only the tabs' names are): a teacher can point at it
            b = kind_box if kind_box and kind_box[2] > 1 and kind_box[3] > 1 else [0, 0, 0, 0]
            items.append({'id': f'a{len(items)}', 'role': group, 'name': str(acc.get_child_count()),
                              'x': b[0], 'y': b[1], 'w': b[2], 'h': b[3]})
            continue
        child_group = GROUPS.get(role, group_in)
        kind = ROLES.get(role)
        acts = action_names(acc) if kind or role in (R.PANEL, R.FILLER) else []
        if kind is None and acts and any(a in ('click', 'press', 'activate') for a in acts):
            kind = 'button'
        # a label inside a button repeats the button's name: skip it
        if kind in ('label', 'heading', 'status') and inside is not None: kind = None
        child_inside = inside
        if kind and depth > 0:
            box = kind_box
            try: name = (acc.get_name() or '').strip()
            except Exception: name = ''
            if not name and kind not in ('label', 'heading', 'status'):
                try: name = (acc.get_description() or '').strip()
                except Exception: pass
            if not name and kind in PRESSABLE:
                name = related_label(acc)
            if not name and kind in ('label', 'heading', 'status', 'alert'):
                name = text_of(acc, 80)
            if not name and role == R.TEXT and w['app'] == 'gnome-text-editor' and not w['popup']:
                name = 'Document text'
            keep = box and box[2] > 1 and box[3] > 1 and (name or kind in ('textbox', 'password', 'spinbutton', 'combobox'))
            if keep and offscreen and not in_page: keep = False
            if keep and kind == 'label' and len(items) > 200: keep = False
            if keep and items and items[-1]['name'] == name and items[-1]['x'] == box[0] and items[-1]['y'] == box[1]:
                if acts and not items[-1].get('actions'):
                    items.pop()  # Prefer the actionable child of a GTK menu button.
                else:
                    keep = False
            if keep:
                el = {'id': f'a{len(items)}', 'role': kind, 'name': name[:80], 'x': box[0], 'y': box[1], 'w': box[2], 'h': box[3]}
                if not st.contains(S.ENABLED) or not st.contains(S.SENSITIVE): el['enabled'] = False
                if st.contains(S.FOCUSED): el['focused'] = True
                if st.contains(S.EXPANDED): el['expanded'] = True
                if st.contains(S.SELECTED): el['selected'] = True
                if kind in ('checkbox', 'radio', 'switch'): el['value'] = 'checked' if st.contains(S.CHECKED) or st.contains(S.PRESSED) else 'not checked'
                elif kind in ('textbox', 'spinbutton', 'combobox', 'password'):
                    # the present content, also when it is empty: "nothing to clear" is a fact the planner needs
                    if kind == 'password':
                        el['value'] = 'filled' if text_of(acc, 1) else 'empty'
                    else:
                        v = text_of(acc, 120)
                        if v is None: v = number_of(acc)
                        el['value'] = '' if v is None else str(v)
                    if kind == 'textbox' and not st.contains(S.EDITABLE): el['readonly'] = True
                elif kind in ('slider', 'progress'):
                    v = number_of(acc)
                    if v is not None: el['value'] = str(v)
                if kind in PRESSABLE or kind in ('textbox', 'combobox', 'spinbutton', 'slider'):
                    try:
                        dsc = (acc.get_description() or '').strip().replace('\u200e', '')
                        if dsc and dsc != name: el['desc'] = dsc[:60]
                    except Exception: pass
                if group_in: el['in'] = group_in
                if offscreen: el['offscreen'] = True
                if acts: el['actions'] = acts[:4]
                last[el['id']] = acc
                items.append(el)
                if kind in PRESSABLE: child_inside = name
        if depth < MAX_DEPTH:
            group_next = child_group
            try: n = acc.get_child_count()
            except Exception: n = 0
            kids = []
            for k in range(min(n, 400)):
                try:
                    c = acc.get_child_at_index(k)
                    if c is not None: kids.append((c, depth + 1, child_inside, group_next, corr, rel, child_area, in_page))
                except Exception: pass
            stack.extend(reversed(kids))
    # Some toolkits (GTK 4 on X11 here) answer every position with 0,0: then there are no positions at all.
    if items and all(e['x'] == 0 and e['y'] == 0 for e in items): coords = 'none'
    return {'ok': True, 'window': w['window'], 'app': w['app'], 'pid': w['pid'], 'title': w['title'], 'coords': coords, 'popup': w['popup'],
            'frame': frame_screen if coords == 'screen' else frame_window, 'elements': items, 'visited': seen, 'hidden': hidden, 'areas': areas,
            **({'url': doc['url']} if doc['url'] else {}), **({'partial': True} if partial else {}),
            'ms': round((time.perf_counter() - t0) * 1000)}


def act(target, action, text=None):
    acc = last.get(target)
    if acc is None: return {'ok': False, 'error': 'stale'}
    try: role = acc.get_role()
    except Exception: return {'ok': False, 'error': 'stale'}
    if action == 'set_text':
        if role == R.PASSWORD_TEXT: return {'ok': False, 'error': 'password'}
        e = acc.get_editable_text_iface()
        if e is None: return {'ok': False, 'error': 'not a text box'}
        return {'ok': bool(e.set_text_contents(str(text or '')[:500]))}
    if action == 'focus':
        c = acc.get_component_iface()
        return {'ok': bool(c and c.grab_focus())}
    a = acc.get_action_iface()
    if a is None: return {'ok': False, 'error': 'no action'}
    names = [a.get_action_name(i) for i in range(a.get_n_actions())]
    for want in ('click', 'press', 'activate', 'toggle', 'select', 'jump', 'expand or contract'):
        if want in names: return {'ok': bool(a.do_action(names.index(want))), 'did': want}
    # never a text action as a stand-in for a press: they copy to the person's clipboard, paste, cut, clear or delete
    unsafe = ('clipboard.', 'selection.', 'text.', 'link.', 'menu.popup')
    safe = [n for n in names if n and not n.startswith(unsafe)]
    if safe: return {'ok': bool(a.do_action(names.index(safe[0]))), 'did': safe[0]}
    if role in (R.ENTRY, R.TEXT, R.SPIN_BUTTON, R.PASSWORD_TEXT, R.COMBO_BOX):
        c = acc.get_component_iface()
        return {'ok': bool(c and c.grab_focus()), 'did': 'focus'}
    return {'ok': False, 'error': 'no action'}


def handle(req):
    cmd = req.get('cmd')
    if cmd == 'ping': return {'ok': True, 'platform': 'linux', 'session': session, 'pid': os.getpid()}
    if cmd == 'list':
        t0 = time.perf_counter()
        ws = [{k: v for k, v in w.items() if k != 'acc'} for w in windows(req.get('pid'))]
        return {'ok': True, 'windows': ws, 'ms': round((time.perf_counter() - t0) * 1000)}
    if cmd == 'snapshot': return snapshot(req.get('window'), req.get('title'), req.get('pid'))
    if cmd == 'act': return act(req.get('target'), req.get('action', 'press'), req.get('text'))
    if cmd == 'at': return at(req.get('window'), req.get('x', 0), req.get('y', 0), req.get('title'), req.get('pid'))
    if cmd == 'cell': return cell(req.get('window'), req.get('address'), req.get('title'), req.get('pid'))
    return {'ok': False, 'error': 'unknown command'}


def main():
    Atspi.init()
    loop = GLib.MainLoop()

    def focused(event):
        try:
            source = event.source
            pid = source.get_process_id()
            restricted = os.environ.get('SABI_HELPER_TEST_PID')
            if restricted and pid != int(restricted):
                return
            for _ in range(30):
                if source.get_role() in (R.FRAME, R.WINDOW) and source.get_parent().get_role() == R.APPLICATION:
                    send({'focus': {'pid': pid, 'app': source.get_application().get_name(),
                                    'window': f'{pid}:{source.get_index_in_parent()}'}})
                    return
                source = source.get_parent()
                if source is None:
                    return
        except Exception:
            pass

    listener = Atspi.EventListener.new(focused)
    listener.register('window:activate')

    def respond(req):
        try: res = handle(req)
        except Exception as e: res = {'ok': False, 'error': str(e)[:200]}
        res['id'] = req.get('id')
        send(res)
        return False

    def read_requests():
        for line in sys.stdin:
            try: req = json.loads(line)
            except ValueError: continue
            GLib.idle_add(respond, req)
        GLib.idle_add(loop.quit)

    send({'ready': True, 'platform': 'linux'})
    Thread(target=read_requests, daemon=True).start()
    loop.run()


if __name__ == '__main__':
    main()
