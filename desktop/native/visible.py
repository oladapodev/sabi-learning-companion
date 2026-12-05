#!/usr/bin/env python3
"""Is a thing really on the screen? (G1, the owner's Calc in its Tabbed interface, 4 Dec 2026)

LibreOffice keeps its classic menu bar in the accessibility tree when the Tabbed interface hides it: the menu bar is
0 px tall, yet it and its menus ("File", "Insert" at 105,37 44x19, ...) all say VISIBLE and SHOWING. The person sees
none of them. The rule here, whatever the states say:
  - a thing is on the screen only if it and every container above it, up to the window, has a real size;
  - a container with no width or no height hides everything inside it;
  - a thing is cut to the window and to the containers that really clip (scroll panes, viewports, a web page's
    visible part): what is scrolled out of them is not on the screen. Other containers do not clip, because some
    toolkits leave their sizes stale (LibreOffice's toolbar dock right after the interface is switched, Firefox's
    toolbar while it starts): their children were drawn and seen there, outside the stale rectangle;
  - inside a web page (the browser's document) a thing outside the page's visible part is kept, marked offscreen
    (the person can scroll to it), and is never ringed.
Pure (no AT-SPI): the reader (linux_atspi.py) calls clip(); desktop/tests/visible.test.cjs runs --walk on fake trees.

  python3 -I visible.py --walk < tree.json    tree: {"frame": [x,y,w,h], "root": {role, name, box, children}}
"""
import json, sys


def intersect(a, b):
    x, y = max(a[0], b[0]), max(a[1], b[1])
    x2, y2 = min(a[0] + a[2], b[0] + b[2]), min(a[1] + a[3], b[1] + b[3])
    return [x, y, x2 - x, y2 - y] if x2 > x and y2 > y else None


CLIPPERS = ('scroll pane', 'viewport', 'document web')


def clip(box, area, in_page=False, clips=True):
    """-> (shown, area for the children, offscreen).
    shown: the part of `box` that is on the screen (None: not on the screen); children are cut to the second value
    (None: nothing inside it is on the screen). `clips`: this container cuts what is inside it (scroll pane, viewport,
    web page); other containers pass their own area on unchanged."""
    if area is None:
        return None, None, False
    if box is None:
        return None, area, False          # no place known: it shows nothing itself, its children keep the area
    if box[2] <= 0 or box[3] <= 0:
        return None, None, False          # no width or no height: it and everything in it are hidden
    shown = intersect(box, area)
    if shown is None:
        if in_page:
            return None, area, True       # a part of the web page outside its visible part: scroll to reach
        return None, (None if clips else area), False
    return shown, (shown if clips else area), False


def walk(tree):
    """A fake tree -> the things on the screen, as the reader would list them: [{role, name, box, offscreen?}]."""
    out = []
    frame = tree['frame']

    def go(node, area, depth, in_page):
        box = node.get('box')
        if depth == 0:
            shown, inner, off = frame, frame, False
        else:
            shown, inner, off = clip(box, area, in_page, node.get('role') in CLIPPERS)
        if inner is None and not off:
            return
        page = in_page or node.get('role') == 'document web'
        if depth > 0 and node.get('name'):
            if shown is not None:
                out.append({'role': node.get('role'), 'name': node['name'], 'box': shown})
            elif off and box and box[2] > 0 and box[3] > 0:
                out.append({'role': node.get('role'), 'name': node['name'], 'box': box, 'offscreen': True})
        for c in node.get('children') or []:
            go(c, inner if inner is not None else area, depth + 1, page)

    go(tree['root'], frame, 0, False)
    return out


if __name__ == '__main__':
    if '--walk' in sys.argv:
        print(json.dumps(walk(json.load(sys.stdin))))
    else:
        sys.exit(__doc__)
