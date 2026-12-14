"""Keeps a Geometry Nodes "Import PLY" node in sync with the geometry the server saves.

How to use: open this file in Blender's Scripting workspace (Text Editor -> Open) and press
Run Script. From then on, every 500 ms Blender checks `server/storage/buffer.ply` and, when it
has changed, points the "Import PLY" node at a fresh copy so the node re-imports it.

Re-running the script replaces the old timer rather than stacking a second one. To stop it, set
ENABLED = False below and run the script again.

Needs a Blender with the Import PLY geometry node (an "Import PLY" node under Add > Input).
The script is untested against every Blender version: if the node isn't found or its path
socket can't be set, it prints why in the system console (Window > Toggle System Console on
Windows; the launching terminal on macOS/Linux).
"""

import shutil
import tempfile
import time
from pathlib import Path

import bpy

# --- Settings -----------------------------------------------------------------------------

# The file the server writes. By default it's found by walking up from this script to the repo
# root (the folder containing both `server/` and `blender/`). Set it by hand if that fails, e.g.
# for an unsaved text block, which has no `__file__`.
PLY_PATH = None


def _default_ply_path():
    try:
        # In Blender's Text Editor `__file__` is "<path>/live_ply.py/live_ply.py", so don't count
        # on a fixed number of parents.
        for parent in Path(__file__).resolve().parents:
            if (parent / "server").is_dir() and (parent / "blender").is_dir():
                return parent / "server" / "storage" / "buffer.ply"
    except NameError:
        pass
    raise RuntimeError("live_ply: couldn't find the repo root; set PLY_PATH at the top of the script")


PLY_PATH = Path(PLY_PATH) if PLY_PATH else _default_ply_path()

# Which node(s) to keep updated: any node with this name or label, in any node group.
NODE_NAME = "Import PLY"

# Set to False and re-run the script to stop watching.
ENABLED = True

# Seconds between checks.
INTERVAL = 0.5

# ------------------------------------------------------------------------------------------

TIMER_KEY = "live_ply_timer"

# The Import PLY node caches by file path (it won't re-read a changed file at the same path), so
# every update is copied to a new, uniquely named file and the node is pointed at it.
COPY_DIR = Path(tempfile.gettempdir()) / "beamng_live_ply"
_KEEP_COPIES = 3  # newest copies to keep; older ones are deleted

_last_mtime_ns = None
_copies = []
_warned = set()


def _warn_once(message):
    if message not in _warned:
        _warned.add(message)
        print(f"[live_ply] {message}")


def _find_nodes():
    for group in bpy.data.node_groups:
        for node in group.nodes:
            if node.name == NODE_NAME or node.label == NODE_NAME:
                yield node


def _path_socket(node):
    for socket in node.inputs:
        if socket.name == "Path" or socket.bl_idname == "NodeSocketString":
            return socket
    return None


def _update():
    """Runs every INTERVAL seconds; returns the delay until the next run."""
    global _last_mtime_ns
    try:
        mtime_ns = PLY_PATH.stat().st_mtime_ns
    except OSError:
        _warn_once(f"waiting for {PLY_PATH} to exist")
        return INTERVAL

    if mtime_ns == _last_mtime_ns:
        return INTERVAL

    nodes = list(_find_nodes())
    if not nodes:
        _warn_once(f'no node named or labelled "{NODE_NAME}" in any node group')
        return INTERVAL

    copy = COPY_DIR / f"live_{time.time_ns()}.ply"
    try:
        COPY_DIR.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(PLY_PATH, copy)
    except OSError as error:
        _warn_once(f"could not copy {PLY_PATH}: {error}")
        return INTERVAL  # try again next tick; mtime isn't recorded yet

    updated = 0
    for node in nodes:
        socket = _path_socket(node)
        if socket is None or socket.is_linked:
            _warn_once(f'"{node.name}" has no unlinked path input to set')
            continue
        socket.default_value = str(copy)
        updated += 1

    if updated:
        _last_mtime_ns = mtime_ns
        _copies.append(copy)
        while len(_copies) > _KEEP_COPIES:
            _copies.pop(0).unlink(missing_ok=True)
        # Make sure open viewports redraw even if nothing else is changing.
        for window in bpy.context.window_manager.windows:
            for area in window.screen.areas:
                area.tag_redraw()
    else:
        copy.unlink(missing_ok=True)  # nothing used it
    return INTERVAL


def stop():
    old = bpy.app.driver_namespace.pop(TIMER_KEY, None)
    if old is not None and bpy.app.timers.is_registered(old):
        bpy.app.timers.unregister(old)


def start():
    stop()  # replace a timer left by a previous run of this script
    bpy.app.driver_namespace[TIMER_KEY] = _update
    bpy.app.timers.register(_update, first_interval=INTERVAL)
    print(f"[live_ply] watching {PLY_PATH} every {INTERVAL * 1000:.0f} ms")


if ENABLED:
    start()
else:
    stop()
    print("[live_ply] stopped")
