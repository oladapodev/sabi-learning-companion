#!/usr/bin/env python3
"""Sabi's hands and eyes on Linux: one long-running helper, JSON lines on stdin and stdout.

Commands (each answer carries the request "id" and "ok"):
  ping                                  -> platform, dry, path ('portal' | 'ydotool' | 'dry' | 'none'), session state
  apps                                  -> installed apps from Gio.AppInfo: id, name, generic, keywords, exec
  launch {app, uri?, newWindow?}        -> starts one through its desktop entry (Gio, never a shell string), with
                                           accessibility turned on (A11Y_ENV); uri: one http(s) address for a browser.
                                           Answers after the launcher exits or 900 ms: {pid, exited, code, family}
  running {app}                         -> is it running now? (process list; `flatpak ps` for Flatpaks)
  x11.windows                           -> X11/XWayland top-level windows: pid, place, active
  default_browser                       -> the desktop entry that opens https addresses
  open_uri {uri}                        -> opens an http(s) address in the default browser (through launch)
  session.start {tokenFile}             -> ONE portal session: RemoteDesktop (keyboard + pointer) with ScreenCast of a
                                           monitor, persist_mode 2, restore token kept in tokenFile. The system shows
                                           its own permission window. Answers status 'ok' | 'refused' | 'unavailable'.
  session.stop
  session.cancel                        -> closes the system's permission window if it is still open (answers the
                                           pending session.start with status 'cancelled')
  shot {maxWidth, quality, crop?, reuse?, mark?} -> JPEG (base64) of the newest frame, with the real monitor size.
                                           format 'png' (+ zoom, invert 'auto'): a grey PNG for the text reader that
                                           runs on this computer (G3); never sent to a model.
                                           format 'vlines': x of thin vertical lines down the crop (a ribbon's
                                           group separators), nothing else.
                                           mark {x,y} (monitor pixels) draws a red ring there (Teach me).
                                           crop {x,y,w,h} is in monitor pixels; reuse=true cuts from the last frame.
  move {x,y} | click {x,y,button?} | double {x,y} | drag {x1,y1,x2,y2} | scroll {x?,y?,dy}
  key {key: 'Enter' | 'Ctrl+S' ...} | type {text} | release_all
Coordinates are monitor pixels of the picture. Events (no id): {"event": "shortcut", "id": "stop"},
{"event": "session", "status": "closed"}, and in dry mode {"event": "dry", "action": {...}}.

SABI_DRY=1: never touches the portal, ydotool or the screen. Input is logged (SABI_DRY_LOG, JSON lines, typed text
only as its length) and sent as a "dry" event. Pictures come from SABI_DRY_SHOT (a JPEG/PNG file, read again when it
changes) or, with SABI_DRY_SOURCE=videotest, from a GStreamer test pattern through the same frame path as PipeWire.
"""
import base64, io, json, os, shutil, subprocess, sys, threading, time, warnings
warnings.simplefilter('ignore')
import gi
gi.require_version('Gio', '2.0')
from gi.repository import Gio, GLib

DRY = os.environ.get('SABI_DRY') == '1'
# sandbox runs only (desktop/tests/sandbox): with SABI_DRY=1, still start apps for real (input stays logged, not sent)
REAL_LAUNCH = DRY and os.environ.get('SABI_REAL_LAUNCH') == '1'
DRY_LOG = os.environ.get('SABI_DRY_LOG')
BUS_NAME = 'org.freedesktop.portal.Desktop'
OBJ = '/org/freedesktop/portal/desktop'
RD = 'org.freedesktop.portal.RemoteDesktop'
SC = 'org.freedesktop.portal.ScreenCast'
GS = 'org.freedesktop.portal.GlobalShortcuts'
BTN = {'left': 0x110, 'right': 0x111, 'middle': 0x112}

out_lock = threading.Lock()


def send(obj):
    with out_lock:
        sys.stdout.write(json.dumps(obj) + '\n')
        sys.stdout.flush()


# ---------------------------------------------------------------- keys
NAMED = {
    'enter': 0xff0d, 'return': 0xff0d, 'tab': 0xff09, 'escape': 0xff1b, 'esc': 0xff1b, 'backspace': 0xff08,
    'delete': 0xffff, 'del': 0xffff, 'insert': 0xff63, 'home': 0xff50, 'end': 0xff57, 'pageup': 0xff55,
    'pagedown': 0xff56, 'arrowleft': 0xff51, 'left': 0xff51, 'arrowup': 0xff52, 'up': 0xff52,
    'arrowright': 0xff53, 'right': 0xff53, 'arrowdown': 0xff54, 'down': 0xff54, 'space': 0x20,
    'ctrl': 0xffe3, 'control': 0xffe3, 'shift': 0xffe1, 'alt': 0xffe9, 'super': 0xffeb, 'meta': 0xffeb,
    'menu': 0xff67, 'printscreen': 0xff61,
}
for i in range(1, 13):
    NAMED[f'f{i}'] = 0xffbe + i - 1
# Linux input key codes for the ydotool fallback (US layout)
EVDEV = {'enter': 28, 'return': 28, 'tab': 15, 'escape': 1, 'esc': 1, 'backspace': 14, 'delete': 111, 'del': 111,
         'home': 102, 'end': 107, 'pageup': 104, 'pagedown': 109, 'arrowleft': 105, 'left': 105, 'arrowup': 103,
         'up': 103, 'arrowright': 106, 'right': 106, 'arrowdown': 108, 'down': 108, 'space': 57, 'ctrl': 29,
         'control': 29, 'shift': 42, 'alt': 56, 'super': 125, 'meta': 125, 'insert': 110}
for i, c in enumerate('1234567890'):
    EVDEV[c] = 2 + i
for row, start in (('qwertyuiop', 16), ('asdfghjkl', 30), ('zxcvbnm', 44)):
    for i, c in enumerate(row):
        EVDEV[c] = start + i
for i in range(1, 11):
    EVDEV[f'f{i}'] = 58 + i
EVDEV['f11'], EVDEV['f12'] = 87, 88


def keysym_for_char(ch):
    """X keysym for one character: Latin-1 maps to itself, everything else to 0x01000000 + code point."""
    cp = ord(ch)
    if ch == '\n':
        return 0xff0d
    if ch == '\t':
        return 0xff09
    if 0x20 <= cp <= 0x7e or 0xa0 <= cp <= 0xff:
        return cp
    return 0x01000000 + cp


def parse_chord(text):
    """'Ctrl+Shift+N' -> ([ctrl, shift], 'n'). Names are case-insensitive; one main key."""
    parts = [p.strip() for p in str(text or '').replace(' ', '').split('+') if p.strip()]
    if not parts:
        raise ValueError('empty key')
    mods, main = [p.lower() for p in parts[:-1]], parts[-1]
    for m in mods:
        if m not in ('ctrl', 'control', 'shift', 'alt', 'super', 'meta'):
            raise ValueError('unknown modifier ' + m)
    if main.lower() not in NAMED and len(main) != 1:
        raise ValueError('unknown key ' + main)
    return mods, main


def main_keysym(main):
    return NAMED[main.lower()] if main.lower() in NAMED else keysym_for_char(main.lower() if len(main) == 1 else main)


# ---------------------------------------------------------------- apps
def list_apps():
    rows = []
    for a in Gio.AppInfo.get_all():
        try:
            if not a.should_show():
                continue
            exe = a.get_executable() or ''
            row = {'id': a.get_id() or '', 'name': a.get_display_name() or a.get_name() or '', 'exec': os.path.basename(exe)}
            if isinstance(a, Gio.DesktopAppInfo):
                row['generic'] = a.get_generic_name() or ''
                row['keywords'] = list(a.get_keywords() or [])[:12]
                row['wm'] = a.get_startup_wm_class() or ''
            rows.append(row)
        except Exception:
            continue
    rows.sort(key=lambda r: r['name'].lower())
    return rows


# What apps need to show themselves to the accessibility service when Sabi starts them (B1, 3 Dec 2026).
# The person's shell may export NO_AT_BRIDGE=1, which keeps every GTK 3 app (Firefox, Zen, Thunderbird, GIMP...)
# off the accessibility bus. Sabi's own launches drop it and turn accessibility on for each toolkit:
#   GTK 3 / GTK 4 / GNOME apps   : no NO_AT_BRIDGE (GTK 4 ignores it; GTK 3 obeys it)
#   Firefox family (Firefox, Zen, LibreWolf, Floorp, Waterfox, Thunderbird): GNOME_ACCESSIBILITY=1 (Gecko starts its
#                                  accessibility at start-up when it is set, even when no screen reader runs)
#   Chromium family and Electron : ACCESSIBILITY_ENABLED=1, and --force-renderer-accessibility on the command line
#                                  (web content is only in the list with that flag)
#   Qt / KDE apps                : QT_ACCESSIBILITY=1, QT_LINUX_ACCESSIBILITY_ALWAYS_ON=1
#   Flatpak apps                 : the same variables; `flatpak run` passes them into the sandbox, and the a11y bus
#                                  reaches the app through its xdg-dbus-proxy (its accessibility pid is the proxy's)
A11Y_ENV = {'GNOME_ACCESSIBILITY': '1', 'ACCESSIBILITY_ENABLED': '1', 'QT_ACCESSIBILITY': '1', 'QT_LINUX_ACCESSIBILITY_ALWAYS_ON': '1'}
FIREFOX_LIKE = ('firefox', 'zen', 'librewolf', 'floorp', 'waterfox', 'thunderbird', 'icecat', 'mullvad')
CHROMIUM_LIKE = ('chrome', 'chromium', 'brave', 'edge', 'vivaldi', 'opera', 'thorium', 'helium')
FIELD_CODES = ('%u', '%U', '%f', '%F', '@@u', '@@')


def family(info):
    """'firefox' | 'chromium' | 'electron' | None, from the desktop entry (id, program, window class, command)."""
    words = ' '.join([info.get_id() or '', info.get_executable() or '', info.get_startup_wm_class() or '', info.get_commandline() or '']).lower()
    if any(w in words for w in FIREFOX_LIKE):
        return 'firefox'
    if any(w in words for w in CHROMIUM_LIKE):
        return 'chromium'
    exe = GLib.find_program_in_path(info.get_executable() or '') if info.get_executable() else None
    if exe:
        d = os.path.dirname(os.path.realpath(exe))
        if any(os.path.exists(os.path.join(d, f)) for f in ('resources/app.asar', 'chrome_100_percent.pak', 'resources.pak')):
            return 'electron'
    return None


def with_args(info, extra):
    """The same desktop entry with extra arguments put just before its file/address field code (so they reach the
    app also through `flatpak run ... app.id --flag @@u %u @@`). Falls back to the entry itself."""
    if not extra:
        return info
    try:
        kf = GLib.KeyFile()
        kf.load_from_file(info.get_filename(), GLib.KeyFileFlags.KEEP_TRANSLATIONS)
        argv = GLib.shell_parse_argv(kf.get_string('Desktop Entry', 'Exec'))[1]
        at = next((i for i, a in enumerate(argv) if a in FIELD_CODES), len(argv))
        argv = argv[:at] + list(extra) + argv[at:]
        kf.set_string('Desktop Entry', 'Exec', ' '.join(GLib.shell_quote(a) if not a.startswith(('%', '@@')) else a for a in argv))
        kf.set_boolean('Desktop Entry', 'DBusActivatable', False)
        out = Gio.DesktopAppInfo.new_from_keyfile(kf)
        return out or info
    except Exception:
        return info


def launch(app_id, uris=None, new_window=False, answer=None):
    """Starts an app through its desktop entry, the way the shell does (a running single-instance app gets the
    request and shows its window). Answers after the launcher exits or 900 ms: {ok, pid, exited, code, family}."""
    uris = [u for u in (uris or []) if isinstance(u, str) and u.startswith(('http://', 'https://'))][:1]
    if DRY:
        dry_log({'type': 'launch', 'id': app_id, **({'uri': uris[0]} if uris else {}), **({'newWindow': True} if new_window else {})})
        if not REAL_LAUNCH:
            return answer({'ok': True, 'dry': True})
    try:
        info = Gio.DesktopAppInfo.new(str(app_id or ''))
    except TypeError:
        info = None
    if info is None:
        return answer({'ok': False, 'error': 'no such app'})
    fam = family(info)
    extra = []
    if fam in ('chromium', 'electron'):
        extra.append('--force-renderer-accessibility')
    if new_window and fam in ('firefox', 'chromium'):
        extra.append('--new-window')
    run = with_args(info, extra)
    ctx = Gio.AppLaunchContext()
    ctx.unsetenv('NO_AT_BRIDGE')
    for k, v in A11Y_ENV.items():
        ctx.setenv(k, v)
    pids = []
    try:
        ok = run.launch_uris_as_manager(uris, ctx, GLib.SpawnFlags.SEARCH_PATH | GLib.SpawnFlags.DO_NOT_REAP_CHILD, None, None,
                                        lambda _a, pid, _d: pids.append(pid), None)
    except TypeError:
        ok = run.launch_uris(uris, ctx)
    except GLib.Error as e:
        return answer({'ok': False, 'error': str(e.message)[:160]})
    res = {'ok': bool(ok), 'pid': pids[0] if pids else None, 'name': info.get_display_name(), 'family': fam, 'exited': False}
    if not ok or not pids:
        res['how'] = 'dbus' if ok else None
        return answer(res)
    done = {'sent': False}

    def finish():
        if not done['sent']:
            done['sent'] = True
            answer(res)
        return False

    def exited(pid, status):
        GLib.spawn_close_pid(pid)
        res['exited'] = True
        try:
            res['code'] = os.waitstatus_to_exitcode(status)
        except Exception:
            res['code'] = status
        finish()
    GLib.child_watch_add(GLib.PRIORITY_DEFAULT, pids[0], exited)
    GLib.timeout_add(900, finish)


def proc_rows():
    """(pid, real program path, command name) of this person's processes."""
    rows = []
    me = os.getuid()
    for d in os.listdir('/proc'):
        if not d.isdigit():
            continue
        try:
            if os.stat(f'/proc/{d}').st_uid != me:
                continue
            exe = os.readlink(f'/proc/{d}/exe')
            with open(f'/proc/{d}/comm') as f:
                comm = f.read().strip()
            rows.append((int(d), exe, comm))
        except OSError:
            continue
    return rows


def running(app_id):
    """Is the app running now? Judged by the process list (and `flatpak ps` for Flatpaks), not by the
    accessibility list, so apps that do not show themselves there still count."""
    try:
        info = Gio.DesktopAppInfo.new(str(app_id or ''))
    except TypeError:
        info = None
    if info is None:
        return {'ok': False, 'error': 'no such app'}
    flat = info.get_string('X-Flatpak') or (str(app_id).replace('.desktop', '') if 'flatpak run' in (info.get_commandline() or '') else None)
    if flat:
        try:
            out = subprocess.run(['flatpak', 'ps', '--columns=application,pid'], capture_output=True, text=True, timeout=3).stdout
            pids = [int(p) for a, p in (l.split()[:2] for l in out.splitlines() if len(l.split()) >= 2) if a == flat and p.isdigit()]
            return {'ok': True, 'running': bool(pids), 'pids': pids[:8], 'how': 'flatpak'}
        except Exception as e:
            return {'ok': True, 'running': False, 'pids': [], 'how': 'flatpak', 'error': str(e)[:80]}
    exe = info.get_executable() or ''
    path = GLib.find_program_in_path(exe) if exe else None
    real = os.path.realpath(path) if path else None
    base = os.path.basename(real or exe)[:15]
    # LibreOffice's "libreoffice" runs soffice.bin: the program with ".bin" counts as the app too
    reals = {real, real + '.bin'} if real else set()
    bases = {base, (os.path.basename(real or exe) + '.bin')[:15]} if base else set()
    pids = [p for p, e, c in proc_rows() if (e in reals or c in bases) and same_session(p)]
    return {'ok': True, 'running': bool(pids), 'pids': pids[:8], 'how': 'process'}


def same_session(pid):
    """Does the process belong to this login session (same XDG_RUNTIME_DIR)? Another session's copy of the app
    (another desktop, a test desktop) has no window here."""
    mine = os.environ.get('XDG_RUNTIME_DIR')
    if not mine:
        return True
    try:
        with open(f'/proc/{pid}/environ', 'rb') as f:
            for item in f.read().split(b'\0'):
                if item.startswith(b'XDG_RUNTIME_DIR='):
                    return item[16:].decode(errors='replace') == mine
    except OSError:
        return True
    return True


def x11_windows():
    """Top-level X11 (XWayland) windows: pid, place and whether it is the active one. Empty on a pure Wayland
    session or when xprop is missing. Positions are real screen positions."""
    try:
        root = subprocess.run(['xprop', '-root', '_NET_CLIENT_LIST', '_NET_ACTIVE_WINDOW'], capture_output=True, text=True, timeout=1).stdout
    except Exception:
        return []
    ids, active = [], None
    for line in root.splitlines():
        if line.startswith('_NET_CLIENT_LIST'):
            ids = [w.strip() for w in line.split('#')[-1].split(',') if w.strip().startswith('0x')]
        elif line.startswith('_NET_ACTIVE_WINDOW'):
            active = line.split('#')[-1].strip().split(',')[0].strip()
    out = []
    for w in ids[:60]:
        try:
            p = subprocess.run(['xprop', '-id', w, '_NET_WM_PID', 'WM_CLASS'], capture_output=True, text=True, timeout=1).stdout
            pid = next((int(l.split('=')[1]) for l in p.splitlines() if l.startswith('_NET_WM_PID') and '=' in l), None)
            cls = next((l.split('=', 1)[1].strip() for l in p.splitlines() if l.startswith('WM_CLASS') and '=' in l), '')
            g = subprocess.run(['xwininfo', '-id', w], capture_output=True, text=True, timeout=1).stdout
            num = lambda k: int(next((l.split(':')[1] for l in g.splitlines() if l.strip().startswith(k)), '0').strip())
            out.append({'wid': w, 'pid': pid, 'cls': cls, 'active': active is not None and int(w, 16) == int(active, 16),
                        'x': num('Absolute upper-left X'), 'y': num('Absolute upper-left Y'), 'w': num('Width'), 'h': num('Height')})
        except Exception:
            continue
    return out


def dry_log(action):
    rec = dict(action)
    if 'text' in rec:
        rec['text'] = None
        rec['chars'] = len(action.get('text') or '')
    rec['t'] = round(time.time() * 1000)
    if DRY_LOG:
        with open(DRY_LOG, 'a') as f:
            f.write(json.dumps(rec) + '\n')
    send({'event': 'dry', 'action': action})


# ---------------------------------------------------------------- pictures
class Frames:
    """Keeps the newest frame as a PIL image (RGB). Sources: PipeWire node, GStreamer test pattern, or a file."""

    def __init__(self):
        self.pipeline = None
        self.sink = None
        self.file = None
        self.file_mtime = 0
        self.file_img = None
        self.last = None     # last image a shot was cut from (for reuse)
        self.latest = None   # the newest sample from the stream (PipeWire sends frames only when the screen changes)
        self.size = None     # its size in pixels
        self.got = threading.Event()

    def start_gst(self, desc):
        gi.require_version('Gst', '1.0')
        from gi.repository import Gst
        Gst.init(None)
        self.Gst = Gst
        self.pipeline = Gst.parse_launch(desc + ' ! videoconvert ! video/x-raw,format=RGB ! appsink name=sink max-buffers=1 drop=true sync=false emit-signals=true')
        self.sink = self.pipeline.get_by_name('sink')
        self.latest = None
        self.got.clear()

        def on_sample(sink):
            sample = sink.emit('pull-sample')
            if sample is not None:
                self.latest = sample
                caps = sample.get_caps().get_structure(0)
                self.size = (caps.get_value('width'), caps.get_value('height'))
                self.got.set()
            return Gst.FlowReturn.OK
        self.sink.connect('new-sample', on_sample)
        self.pipeline.set_state(Gst.State.PLAYING)

    def start_pipewire(self, fd, node):
        self.start_gst(f'pipewiresrc fd={fd} path={node} do-timestamp=true keepalive-time=500 always-copy=true')

    def stop(self):
        if self.pipeline is not None:
            self.pipeline.set_state(self.Gst.State.NULL)
        self.pipeline = None
        self.sink = None
        self.latest = None

    def newest(self, timeout_ms=1000):
        from PIL import Image
        if self.sink is not None:
            # the newest frame the stream sent; only the very first picture waits for one
            if self.latest is None and not self.got.wait(timeout_ms / 1000):
                raise RuntimeError('no picture yet')
            sample = self.latest
            caps = sample.get_caps().get_structure(0)
            w, h = caps.get_value('width'), caps.get_value('height')
            buf = sample.get_buffer()
            ok, info = buf.map(self.Gst.MapFlags.READ)
            try:
                stride = len(info.data) // h
                img = Image.frombuffer('RGB', (w, h), bytes(info.data), 'raw', 'RGB', stride, 1)
            finally:
                buf.unmap(info)
            return img
        if self.file:
            m = os.stat(self.file).st_mtime_ns
            if self.file_img is None or m != self.file_mtime:
                self.file_img = Image.open(self.file).convert('RGB')
                self.file_img.load()
                self.file_mtime = m
            return self.file_img
        raise RuntimeError('no picture source')


frames = Frames()


def shot(req):
    from PIL import Image
    t0 = time.perf_counter()
    img = frames.last if req.get('reuse') and frames.last is not None else frames.newest()
    mw, mh = img.size
    masks = [m for m in (req.get('mask') or []) if isinstance(m, dict)][:8]
    if masks:
        # Sabi's own windows are blacked out, so the picture never shows Sabi's words to the model
        from PIL import ImageDraw
        img = img.copy()
        dr = ImageDraw.Draw(img)
        for m in masks:
            dr.rectangle([int(m['x']), int(m['y']), int(m['x'] + m['w']), int(m['y'] + m['h'])], fill=(0, 0, 0))
    frames.last = img
    mark = req.get('mark')
    if isinstance(mark, dict) and 'x' in mark and 'y' in mark:
        # Teach me, "What is this?": a red ring where the person clicked, so the model knows which thing is meant
        from PIL import ImageDraw
        img = img.copy()
        dr = ImageDraw.Draw(img)
        mx, my = int(mark['x']), int(mark['y'])
        for rad, col in ((23, (255, 255, 255)), (20, (230, 0, 0))):   # wide enough not to cover a small icon
            dr.ellipse([mx - rad, my - rad, mx + rad, my + rad], outline=col, width=4)
    crop = req.get('crop')
    if crop:
        x, y = max(0, int(crop['x'])), max(0, int(crop['y']))
        x2, y2 = min(mw, int(crop['x'] + crop['w'])), min(mh, int(crop['y'] + crop['h']))
        if x2 - x < 2 or y2 - y < 2:
            return {'ok': False, 'error': 'empty crop'}
        img = img.crop((x, y, x2, y2))
        origin = {'x': x, 'y': y, 'w': x2 - x, 'h': y2 - y}
    else:
        origin = {'x': 0, 'y': 0, 'w': mw, 'h': mh}
    if req.get('format') == 'vlines':
        # thin vertical lines that run down most of the crop: the separators between a ribbon's groups (G3). Pure
        # pixel arithmetic on this computer; the answer is x positions only (monitor pixels)
        g = img.convert('L')
        w, h = g.size
        px = g.load()
        # a separator is one long unbroken thin line (gaps of 2 px allowed); letters and icons make short strokes only
        need = max(40, int(float(req.get('min') or 0.4) * h))
        found = []
        for x in range(1, w - 1):
            n = run = gap = 0
            for y in range(h):
                c = px[x, y]; l = px[x - 1, y]; r = px[x + 1, y]
                if abs(c - l) >= 12 and abs(c - r) >= 12 and (c - l) * (c - r) > 0:
                    run += 1 + gap; gap = 0
                elif run and gap < 2:
                    gap += 1
                else:
                    n = max(n, run); run = gap = 0
            n = max(n, run)
            if n >= need:
                if found and x - found[-1][0] <= 2:
                    if n > found[-1][1]: found[-1] = (x, n)
                else:
                    found.append((x, n))
        return {'ok': True, 'lines': [origin['x'] + x for x, _ in found], 'region': origin, 'monitor': {'w': mw, 'h': mh}, 'ms': round((time.perf_counter() - t0) * 1000, 1)}
    if req.get('format') == 'png':
        # for the text reader on this computer (G3): lossless, grey, made bigger (small interface text), and dark
        # themes turned into dark text on a light ground, which the reader reads best. Never sent anywhere.
        from PIL import ImageOps, ImageStat
        zoom = max(1.0, min(4.0, float(req.get('zoom') or 1)))
        g = img.convert('L')
        if zoom > 1: g = g.resize((max(1, round(g.size[0] * zoom)), max(1, round(g.size[1] * zoom))), Image.LANCZOS)
        if req.get('invert') == 'auto' and ImageStat.Stat(g).mean[0] < 110: g = ImageOps.invert(g)
        b = io.BytesIO()
        g.save(b, 'PNG', compress_level=1)
        return {'ok': True, 'png': base64.b64encode(b.getvalue()).decode(), 'w': g.size[0], 'h': g.size[1], 'zoom': zoom,
                'monitor': {'w': mw, 'h': mh}, 'region': origin, 'ms': round((time.perf_counter() - t0) * 1000, 1)}
    max_w = int(req.get('maxWidth') or 1280)
    scale = req.get('upscale') and img.size[0] < max_w
    if img.size[0] > max_w or scale:
        nh = max(1, round(img.size[1] * max_w / img.size[0]))
        img = img.resize((max_w, nh), Image.BILINEAR if not scale else Image.LANCZOS)
    b = io.BytesIO()
    img.save(b, 'JPEG', quality=int(req.get('quality') or 70))
    # a 16 x 16 grey thumbnail: a cheap way to tell whether the screen changed
    sig = list(img.convert('L').resize((16, 16), Image.BILINEAR).tobytes())
    return {'ok': True, 'jpeg': base64.b64encode(b.getvalue()).decode(), 'w': img.size[0], 'h': img.size[1],
            'monitor': {'w': mw, 'h': mh}, 'region': origin, 'sig': sig, 'ms': round((time.perf_counter() - t0) * 1000, 1)}


# ---------------------------------------------------------------- the portal session
class Portal:
    def __init__(self):
        self.bus = None
        self.session = None
        self.stream = None       # (node_id, props)
        self.size = None         # logical size of the stream (for absolute pointer motion)
        self.token_file = None
        self.status = 'none'
        self.pressed_buttons = set()
        self.pressed_keys = set()
        self.seq = 0
        self.shortcuts = None
        self.pending = None      # the portal Request object path waiting for the person's answer
        self.start_answer = None # the answer of a session.start still waiting

    def sender(self):
        return self.bus.get_unique_name()[1:].replace('.', '_')

    def token(self):
        self.seq += 1
        return f'sabi{os.getpid()}_{self.seq}'

    def request(self, iface, method, args_fn, done):
        """Calls a portal method that answers through a Request object's Response signal."""
        tok = self.token()
        path = f'/org/freedesktop/portal/desktop/request/{self.sender()}/{tok}'
        sub = [None]

        def on_response(_c, _s, _p, _i, _sig, params):
            self.bus.signal_unsubscribe(sub[0])
            if self.pending == path:
                self.pending = None
            code, results = params.unpack()
            done(code, results)
        self.pending = path
        sub[0] = self.bus.signal_subscribe(BUS_NAME, 'org.freedesktop.portal.Request', 'Response', path, None,
                                           Gio.DBusSignalFlags.NONE, on_response)
        try:
            self.bus.call_sync(BUS_NAME, OBJ, iface, method, args_fn(tok), None, Gio.DBusCallFlags.NONE, 60000, None)
        except GLib.Error as e:
            self.bus.signal_unsubscribe(sub[0])
            self.pending = None
            done(2, {'error': str(e.message)[:200]})

    def available(self):
        try:
            self.bus = self.bus or Gio.bus_get_sync(Gio.BusType.SESSION, None)
            v = self.bus.call_sync(BUS_NAME, OBJ, 'org.freedesktop.DBus.Properties', 'Get', GLib.Variant('(ss)', (RD, 'AvailableDeviceTypes')),
                                   None, Gio.DBusCallFlags.NONE, 2000, None).unpack()[0]
            return (v & 3) == 3
        except Exception:
            return False

    def start(self, token_file, answer_once):
        """Answers once with {'status': 'ok'|'refused'|'unavailable'|'cancelled', ...}."""
        self.token_file = token_file
        answered = [False]

        def answer(res):
            if answered[0]:
                return
            answered[0] = True
            self.start_answer = None
            answer_once(res)
        self.start_answer = answer
        if not self.available():
            return answer({'ok': True, 'status': 'unavailable', 'error': 'no RemoteDesktop portal'})
        restore = ''
        try:
            if token_file and os.path.exists(token_file):
                restore = open(token_file).read().strip()[:200]
        except OSError:
            restore = ''

        def fail(code, results):
            self.status = 'refused' if code == 1 else 'unavailable'
            answer({'ok': True, 'status': self.status, 'error': results.get('error') if isinstance(results, dict) else None})

        def created(code, results):
            if code != 0:
                return fail(code, results)
            self.session = results['session_handle']

            def opts(tok):
                o = {'handle_token': GLib.Variant('s', tok), 'types': GLib.Variant('u', 3), 'persist_mode': GLib.Variant('u', 2)}
                if restore:
                    o['restore_token'] = GLib.Variant('s', restore)
                return GLib.Variant('(oa{sv})', (self.session, o))
            self.request(RD, 'SelectDevices', opts, devices)

        def devices(code, results):
            if code != 0:
                return fail(code, results)
            self.request(SC, 'SelectSources', lambda tok: GLib.Variant('(oa{sv})', (self.session, {
                'handle_token': GLib.Variant('s', tok), 'types': GLib.Variant('u', 1), 'multiple': GLib.Variant('b', False),
                'cursor_mode': GLib.Variant('u', 1)})), sources)

        def sources(code, results):
            if code != 0:
                return fail(code, results)
            self.request(RD, 'Start', lambda tok: GLib.Variant('(osa{sv})', (self.session, '', {'handle_token': GLib.Variant('s', tok)})), started)

        def started(code, results):
            if code != 0:
                return fail(code, results)
            streams = results.get('streams') or []
            if not streams:
                return fail(2, {'error': 'no screen stream'})
            node, props = streams[0]
            self.stream = node
            self.size = props.get('size')
            tok = results.get('restore_token')
            if tok and self.token_file:
                try:
                    os.makedirs(os.path.dirname(self.token_file), exist_ok=True)
                    with open(self.token_file, 'w') as f:
                        f.write(tok)
                    os.chmod(self.token_file, 0o600)
                except OSError:
                    pass
            try:
                ret, fds = self.bus.call_with_unix_fd_list_sync(BUS_NAME, OBJ, SC, 'OpenPipeWireRemote',
                                                                GLib.Variant('(oa{sv})', (self.session, {})), None,
                                                                Gio.DBusCallFlags.NONE, 5000, None, None)
                fd = fds.get(ret.unpack()[0])
                frames.start_pipewire(fd, node)
            except Exception as e:
                return fail(2, {'error': 'screen stream: ' + str(e)[:150]})
            self.bus.signal_subscribe(BUS_NAME, 'org.freedesktop.portal.Session', 'Closed', self.session, None,
                                      Gio.DBusSignalFlags.NONE, lambda *a: self.closed())
            self.status = 'ok'
            answer({'ok': True, 'status': 'ok', 'path': 'portal', 'stream': {'node': node, 'size': list(self.size) if self.size else None,
                                                                              'position': list(props.get('position') or (0, 0))}})

        self.request(RD, 'CreateSession', lambda tok: GLib.Variant('(a{sv})', ({
            'handle_token': GLib.Variant('s', tok), 'session_handle_token': GLib.Variant('s', self.token())},)), created)

    def cancel(self):
        """Closes a permission window still waiting for the person, and the half-made session."""
        path, self.pending = self.pending, None
        if path:
            try:
                self.bus.call_sync(BUS_NAME, path, 'org.freedesktop.portal.Request', 'Close', None, None, Gio.DBusCallFlags.NONE, 2000, None)
            except Exception:
                pass
        if self.session and self.status != 'ok':
            try:
                self.bus.call_sync(BUS_NAME, self.session, 'org.freedesktop.portal.Session', 'Close', None, None, Gio.DBusCallFlags.NONE, 2000, None)
            except Exception:
                pass
            self.session = None
        if self.start_answer:
            self.start_answer({'ok': True, 'status': 'cancelled'})
            return True
        return False

    def closed(self):
        self.status = 'none'
        self.session = None
        frames.stop()
        send({'event': 'session', 'status': 'closed'})

    def stop(self):
        if self.session:
            try:
                self.release_all()
                self.bus.call_sync(BUS_NAME, self.session, 'org.freedesktop.portal.Session', 'Close', None, None, Gio.DBusCallFlags.NONE, 2000, None)
            except Exception:
                pass
        self.session = None
        self.status = 'none'
        frames.stop()

    def _call(self, method, sig, args):
        self.bus.call_sync(BUS_NAME, OBJ, RD, method, GLib.Variant(sig, (self.session, {}) + tuple(args)), None, Gio.DBusCallFlags.NONE, 2000, None)

    def to_stream(self, x, y, img_size):
        """Monitor pixels of the picture -> the stream's logical coordinates (they differ on a scaled monitor)."""
        img_size = img_size or frames.size
        if self.size and img_size:
            return x * self.size[0] / img_size[0], y * self.size[1] / img_size[1]
        return x, y

    def move(self, x, y, img_size=None):
        sx, sy = self.to_stream(x, y, img_size)
        self._call('NotifyPointerMotionAbsolute', '(oa{sv}udd)', (self.stream, float(sx), float(sy)))

    def button(self, name, down):
        code = BTN.get(name, BTN['left'])
        self._call('NotifyPointerButton', '(oa{sv}iu)', (code, 1 if down else 0))
        (self.pressed_buttons.add if down else self.pressed_buttons.discard)(code)

    def scroll(self, steps):
        self._call('NotifyPointerAxisDiscrete', '(oa{sv}ui)', (0, int(steps)))

    def keysym(self, sym, down):
        self._call('NotifyKeyboardKeysym', '(oa{sv}iu)', (int(sym), 1 if down else 0))
        (self.pressed_keys.add if down else self.pressed_keys.discard)(sym)

    def release_all(self):
        for code in list(self.pressed_buttons):
            try:
                self._call('NotifyPointerButton', '(oa{sv}iu)', (code, 0))
            except Exception:
                pass
        for sym in list(self.pressed_keys):
            try:
                self._call('NotifyKeyboardKeysym', '(oa{sv}iu)', (int(sym), 0))
            except Exception:
                pass
        self.pressed_buttons.clear()
        self.pressed_keys.clear()

    def bind_stop(self, trigger, answer):
        """Optional: the stop key through the GlobalShortcuts portal (works while any app has focus)."""
        try:
            self.bus = self.bus or Gio.bus_get_sync(Gio.BusType.SESSION, None)
        except Exception:
            return answer({'ok': False, 'error': 'no session bus'})

        def created(code, results):
            if code != 0:
                return answer({'ok': False, 'status': 'refused' if code == 1 else 'unavailable'})
            handle = results['session_handle']
            self.shortcuts = handle
            self.bus.signal_subscribe(BUS_NAME, GS, 'Activated', OBJ, None, Gio.DBusSignalFlags.NONE,
                                      lambda _c, _s, _p, _i, _n, params: send({'event': 'shortcut', 'id': params.unpack()[1]}))
            shortcuts = [('stop', {'description': GLib.Variant('s', 'Stop Sabi'), 'preferred_trigger': GLib.Variant('s', trigger)})]
            self.request(GS, 'BindShortcuts', lambda tok: GLib.Variant('(oa(sa{sv})sa{sv})', (handle, shortcuts, '', {'handle_token': GLib.Variant('s', tok)})),
                         lambda c, r: answer({'ok': c == 0, 'status': 'ok' if c == 0 else 'refused'}))
        self.request(GS, 'CreateSession', lambda tok: GLib.Variant('(a{sv})', ({
            'handle_token': GLib.Variant('s', tok), 'session_handle_token': GLib.Variant('s', self.token())},)), created)


portal = Portal()


# ---------------------------------------------------------------- the ydotool fallback
class Ydotool:
    """Input through the ydotoold daemon (uinput). Used only when the portal is refused or missing."""
    held = set()

    @staticmethod
    def ok():
        return shutil.which('ydotool') is not None and os.path.exists(os.environ.get('YDOTOOL_SOCKET', f'/run/user/{os.getuid()}/.ydotool_socket')) or \
            (shutil.which('ydotool') is not None and os.path.exists('/tmp/.ydotool_socket'))

    @staticmethod
    def run(*args):
        subprocess.run(['ydotool', *[str(a) for a in args]], timeout=5, check=True, capture_output=True)

    def move(self, x, y, _size=None):
        self.run('mousemove', '--absolute', '-x', int(round(x)), '-y', int(round(y)))

    def button(self, name, down):
        code = {'left': 0, 'right': 1, 'middle': 2}.get(name, 0)
        self.run('click', hex(code | (0x40 if down else 0x80)))
        (self.held.add if down else self.held.discard)(('b', code))

    def scroll(self, steps):
        self.run('mousemove', '--wheel', '-x', 0, '-y', -int(steps))

    def key_codes(self, mods, main, down):
        codes = [EVDEV[m] for m in mods] + [EVDEV[main.lower()]]
        self.run('key', *[f'{c}:{1 if down else 0}' for c in codes])

    def type_text(self, text):
        self.run('type', '--key-delay', 12, '--', text)

    def release_all(self):
        for kind, code in list(self.held):
            try:
                self.run('click', hex(code | 0x80))
            except Exception:
                pass
        self.held.clear()


ydo = Ydotool()


def screenshot_portal():
    """Fallback picture: one Screenshot portal call (non-interactive). Returns a PIL image."""
    from PIL import Image
    bus = portal.bus or Gio.bus_get_sync(Gio.BusType.SESSION, None)
    portal.bus = bus
    result = {}
    loop = GLib.MainLoop()

    def done(code, results):
        result['code'] = code
        result['uri'] = results.get('uri') if isinstance(results, dict) else None
        loop.quit()
    portal.request('org.freedesktop.portal.Screenshot', 'Screenshot',
                   lambda tok: GLib.Variant('(sa{sv})', ('', {'handle_token': GLib.Variant('s', tok), 'interactive': GLib.Variant('b', False)})), done)
    GLib.timeout_add(8000, loop.quit)
    loop.run()
    if result.get('code') != 0 or not result.get('uri'):
        raise RuntimeError('screenshot refused')
    file = Gio.File.new_for_uri(result['uri']).get_path()
    img = Image.open(file).convert('RGB')
    img.load()
    try:
        os.unlink(file)   # the portal saves into the Pictures folder: do not leave copies of the screen there
    except OSError:
        pass
    return img


# ---------------------------------------------------------------- dispatch
state = {'path': 'dry' if DRY else 'none', 'img_size': None}


def inp():
    return ydo if state['path'] == 'ydotool' else portal


def do_input(cmd, req):
    """One input command. Dry mode only logs it."""
    if DRY:
        dry_log({'type': cmd, **{k: v for k, v in req.items() if k not in ('id', 'cmd')}})
        return {'ok': True, 'dry': True}
    if state['path'] not in ('portal', 'ydotool'):
        return {'ok': False, 'error': 'no control session'}
    dev = inp()
    size = state['img_size']
    if cmd == 'move':
        dev.move(req['x'], req['y'], size)
    elif cmd in ('click', 'double'):
        dev.move(req['x'], req['y'], size)
        for _ in range(2 if cmd == 'double' else 1):
            dev.button(req.get('button', 'left'), True)
            dev.button(req.get('button', 'left'), False)
    elif cmd == 'drag':
        dev.move(req['x1'], req['y1'], size)
        dev.button('left', True)
        for i in range(1, 9):
            t = i / 8
            dev.move(req['x1'] + (req['x2'] - req['x1']) * t, req['y1'] + (req['y2'] - req['y1']) * t, size)
            time.sleep(0.012)
        dev.button('left', False)
    elif cmd == 'scroll':
        if req.get('x') is not None:
            dev.move(req['x'], req['y'], size)
        dev.scroll(int(req.get('dy') or 3))
    elif cmd == 'key':
        mods, main = parse_chord(req['key'])
        if dev is ydo:
            dev.key_codes(mods, main, True)
            dev.key_codes(mods, main, False)
        else:
            syms = [NAMED[m] for m in mods] + [main_keysym(main)]
            for s in syms:
                dev.keysym(s, True)
            for s in reversed(syms):
                dev.keysym(s, False)
    elif cmd == 'type':
        text = str(req.get('text') or '')[:500]
        if dev is ydo:
            dev.type_text(text)
        else:
            for ch in text:
                s = keysym_for_char(ch)
                dev.keysym(s, True)
                dev.keysym(s, False)
    elif cmd == 'release_all':
        dev.release_all()
    return {'ok': True}


def handle(req, answer):
    cmd = req.get('cmd')
    if cmd == 'ping':
        return answer({'ok': True, 'platform': 'linux', 'dry': DRY, 'path': state['path'], 'pid': os.getpid(), 'session': state.get('started', False),
                       'portal': (not DRY) and portal.available(), 'ydotool': (not DRY) and Ydotool.ok()})
    if cmd == 'apps':
        return answer({'ok': True, 'apps': list_apps()})
    if cmd == 'launch':
        uri = req.get('uri')
        if uri is not None and not str(uri).startswith(('http://', 'https://')):
            return answer({'ok': False, 'error': 'only web addresses'})
        return launch(req.get('app'), [str(uri)] if uri else None, bool(req.get('newWindow')), answer)
    if cmd == 'running':
        if DRY and os.environ.get('SABI_DRY_RUNNING') is not None:
            on = req.get('app') in os.environ['SABI_DRY_RUNNING'].split(',')
            return answer({'ok': True, 'running': on, 'pids': [], 'how': 'dry'})
        return answer(running(req.get('app')))
    if cmd == 'x11.windows':
        return answer({'ok': True, 'windows': x11_windows()})
    if cmd == 'default_browser':
        a = Gio.AppInfo.get_default_for_uri_scheme('https')
        return answer({'ok': True, 'app': a.get_id() if a else None, 'name': a.get_display_name() if a else None})
    if cmd == 'open_uri':
        uri = str(req.get('uri') or '')
        if not uri.startswith(('http://', 'https://')):
            return answer({'ok': False, 'error': 'only web addresses'})
        a = Gio.AppInfo.get_default_for_uri_scheme('https')
        if a is not None and isinstance(a, Gio.DesktopAppInfo):
            # the default browser through its own desktop entry, with accessibility on (same as launch)
            return launch(a.get_id(), [uri], bool(req.get('newWindow')), answer)
        if DRY:
            dry_log({'type': 'open_uri', 'uri': uri})
            return answer({'ok': True, 'dry': True})
        return answer({'ok': bool(Gio.AppInfo.launch_default_for_uri(uri, None))})
    if cmd == 'session.start':
        if DRY:
            src = os.environ.get('SABI_DRY_SOURCE')
            if src == 'videotest':
                w, h = (os.environ.get('SABI_DRY_MONITOR') or '1280x720').split('x')
                frames.start_gst(f'videotestsrc is-live=true pattern=smpte ! video/x-raw,width={w},height={h},framerate=30/1')
            elif os.environ.get('SABI_DRY_SHOT'):
                frames.file = os.environ['SABI_DRY_SHOT']
            state['path'] = 'dry'
            state['started'] = True
            return answer({'ok': True, 'status': 'ok', 'path': 'dry', 'dry': True})
        if state['path'] in ('portal', 'ydotool'):
            return answer({'ok': True, 'status': 'ok', 'path': state['path']})

        def after(res):
            if res.get('status') == 'ok':
                state['path'] = 'portal'
                state['started'] = True
                return answer(res)
            # missing: ydotool for input and the Screenshot portal for pictures (never after a "no" or a cancel)
            if res.get('status') == 'unavailable' and Ydotool.ok():
                state['path'] = 'ydotool'
                state['started'] = True
                frames.file = None
                return answer({'ok': True, 'status': 'ok', 'path': 'ydotool', 'note': 'portal ' + res.get('status', '?')})
            return answer(res)
        return portal.start(req.get('tokenFile'), after)
    if cmd == 'session.cancel':
        if DRY:
            return answer({'ok': True, 'cancelled': False})
        return answer({'ok': True, 'cancelled': portal.cancel()})
    if cmd == 'session.stop':
        if not DRY:
            portal.stop()
        else:
            frames.stop()
        state['path'] = 'dry' if DRY else 'none'
        return answer({'ok': True})
    if cmd == 'shortcut.bind':
        if DRY:
            return answer({'ok': True, 'status': 'ok', 'dry': True})
        return portal.bind_stop(str(req.get('trigger') or '<Control><Alt>Escape'), answer)
    if cmd == 'shot':
        if not DRY and state['path'] == 'ydotool' and not frames.sink:
            img = screenshot_portal()
            frames.last = img
            req = dict(req, reuse=True)
        if not DRY and state['path'] == 'none':
            return answer({'ok': False, 'error': 'no picture session'})
        res = shot(req)
        if res.get('ok'):
            state['img_size'] = (res['monitor']['w'], res['monitor']['h'])
        return answer(res)
    if cmd in ('move', 'click', 'double', 'drag', 'scroll', 'key', 'type', 'release_all'):
        if cmd == 'key':
            parse_chord(req.get('key'))   # refuse unknown keys before anything is pressed
        return answer(do_input(cmd, req))
    return answer({'ok': False, 'error': 'unknown command'})


def main():
    loop = GLib.MainLoop()

    def respond(req):
        def answer(res):
            res['id'] = req.get('id')
            send(res)
        try:
            handle(req, answer)
        except Exception as e:
            answer({'ok': False, 'error': str(e)[:200]})
        return False

    def read_requests():
        for line in sys.stdin:
            try:
                req = json.loads(line)
            except ValueError:
                continue
            # release_all and stop must not wait behind a slow request: they run on the reader thread at once
            if req.get('cmd') == 'release_all' and DRY:
                respond(req)
                continue
            GLib.idle_add(respond, req)
        GLib.idle_add(loop.quit)

    send({'ready': True, 'platform': 'linux', 'dry': DRY})
    threading.Thread(target=read_requests, daemon=True).start()
    loop.run()
    if not DRY:
        portal.stop()


if __name__ == '__main__':
    if '--selftest' in sys.argv:
        # pure parts only: no bus, no input, no screen
        assert parse_chord('Ctrl+Shift+n') == (['ctrl', 'shift'], 'n')
        assert main_keysym('Enter') == 0xff0d and main_keysym('a') == 0x61 and keysym_for_char('é') == 0xe9
        assert keysym_for_char('×') == 0xd7 and keysym_for_char('₦') == 0x01000000 + 0x20a6
        for bad in ('Hyper+x', '', 'Ctrl+Nope'):
            try:
                parse_chord(bad)
                raise SystemExit('accepted ' + bad)
            except ValueError:
                pass
        print('linux_control selftest ok')
        sys.exit(0)
    main()
