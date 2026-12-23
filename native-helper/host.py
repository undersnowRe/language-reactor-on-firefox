#!/usr/bin/env python3
"""Firefox native messaging host for RL Study.

Protocol: stdio, little-endian length prefix, JSON UTF-8 per invocation.
The selected local folder contains RL-Study.json and data files.
"""

import json
import os
import sys
import uuid
import base64
import re
from pathlib import Path

ROOT_DIR = Path(Path(__file__).with_name('folder.txt').read_text(encoding='utf-8-sig').strip())
if not ROOT_DIR.is_absolute() or ROOT_DIR.is_symlink():
    raise ValueError("Invalid backup folder")
DESCRIPTOR_PATH = ROOT_DIR / "RL-Study.json"

FILENAME_RE = re.compile(
    r"^(?:state-[0-9a-f-]{36}-[0-9]{8}\.json|audio-[0-9a-f]{64}\.wav)$"
)
MAX_READ = 393216


def _ensure_dir():
    ROOT_DIR.mkdir(parents=True, exist_ok=True)


def _load_descriptor():
    if DESCRIPTOR_PATH.exists():
        if DESCRIPTOR_PATH.is_symlink():
            raise ValueError("Invalid descriptor")
        with open(DESCRIPTOR_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    return None


def _save_descriptor(desc):
    _ensure_dir()
    tmp = DESCRIPTOR_PATH.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(desc, f, indent=2)
    tmp.rename(DESCRIPTOR_PATH)


def _read_exact(stdin, n):
    """Read exactly n bytes from stdin buffer, or raise."""
    data = b""
    while len(data) < n:
        chunk = stdin.read(n - len(data))
        if not chunk:
            raise OSError("unexpected eof")
        data += chunk
    return data


def _read_nm():
    """Read one native-messaging message (4-byte LE length + JSON)."""
    length_bytes = _read_exact(sys.stdin.buffer, 4)
    message_length = int.from_bytes(length_bytes, "little")
    payload = _read_exact(sys.stdin.buffer, message_length)
    return json.loads(payload.decode("utf-8"))


def _write_nm(message):
    """Write one native-messaging message with LE length prefix."""
    payload = json.dumps(message, separators=(",", ":")).encode("utf-8")
    length = len(payload)
    sys.stdout.buffer.write(length.to_bytes(4, "little"))
    sys.stdout.buffer.write(payload)
    sys.stdout.buffer.flush()


def _valid_name(name):
    """Return True if filename matches the allowed pattern and has no traversal."""
    if not FILENAME_RE.fullmatch(name):
        return False
    # Disallow path components
    if "/" in name or "\\" in name or os.path.sep in name:
        return False
    # Disallow null bytes
    if "\x00" in name:
        return False
    return True


def _check_id(descriptor, msg_id):
    """Check that msg.id matches descriptor.id (or descriptor is None)."""
    if descriptor is None:
        return False
    return bool(msg_id) and descriptor.get("id") == msg_id


# ---------------------------------------------------------------------------
# Operations
# ---------------------------------------------------------------------------

def _op_init(descriptor, msg):
    """Init: create directory and descriptor if absent, never overwrite, return descriptor."""
    _ensure_dir()
    if descriptor is None:
        new_id = str(uuid.uuid4())
        new_desc = {"format": "RLStudy", "version": 1, "id": new_id}
        _save_descriptor(new_desc)
        return { "ok": True, "value": new_desc }
    # descriptor exists — never overwrite
    return { "ok": True, "value": descriptor }


def _op_info(descriptor, msg):
    """Info: read descriptor."""
    if descriptor is not None:
        return { "ok": True, "value": descriptor }
    return { "ok": False, "error": "descriptor not found" }


def _op_list(descriptor, msg):
    """List: return array of filenames matching the pattern."""
    _ensure_dir()
    files = []
    if ROOT_DIR.exists():
        for entry in ROOT_DIR.iterdir():
            if entry.is_file() and not entry.is_symlink():
                name = entry.name
                if _valid_name(name):
                    files.append(name)
    files.sort()
    return { "ok": True, "value": files }


def _op_read(descriptor, msg):
    """Read: {name, offset} -> base64 string up to 393216 bytes starting offset."""
    name = msg.get("name")
    offset = msg.get("offset", 0) or 0
    if not _valid_name(name):
        return { "ok": False, "error": "invalid filename" }
    filepath = ROOT_DIR / name
    if not filepath.exists():
        return { "ok": False, "error": "file not found" }
    if not filepath.is_file() or filepath.is_symlink():
        return { "ok": False, "error": "not a regular file" }
    try:
        with filepath.open('rb') as stream:
            stream.seek(offset)
            data = stream.read(MAX_READ)
    except OSError as e:
        return { "ok": False, "error": f"read error: {e}" }
    # Slice from offset
    if offset < 0:
        return { "ok": False, "error": "offset must be non-negative" }
    sliced = data
    b64 = base64.b64encode(sliced).decode("utf-8")
    return { "ok": True, "value": b64 }


def _op_write(descriptor, msg):
    """Write: {name, data} data base64 entire file atomic replace."""
    name = msg.get("name")
    data_b64 = msg.get("data")
    if not _valid_name(name):
        return { "ok": False, "error": "invalid filename" }
    if data_b64 is None:
        return { "ok": False, "error": "missing data" }
    try:
        data = base64.b64decode(data_b64)
    except Exception as e:
        return { "ok": False, "error": f"base64 decode error: {e}" }
    filepath = ROOT_DIR / name
    _ensure_dir()
    # Atomic replace: write to temp then rename
    tmp = filepath.with_suffix("."+uuid.uuid4().hex+".tmp")
    try:
        with open(tmp, "xb") as f:
            f.write(data)
        tmp.replace(filepath)
    except OSError as e:
        return { "ok": False, "error": f"write error: {e}" }
    return { "ok": True, "value": {"name": name} }


def _op_remove(descriptor, msg):
    """Remove: only .json backup snapshots."""
    name = msg.get("name")
    if not _valid_name(name):
        return { "ok": False, "error": "invalid filename" }
    filepath = ROOT_DIR / name
    # Only allow .json backup snapshots — must match the pattern and end .json
    if not FILENAME_RE.fullmatch(name) or not name.endswith('.json'):
        return { "ok": False, "error": "invalid filename" }
    # Additional check: must be a .json file (the pattern already ensures this)
    if not filepath.exists():
        return { "ok": False, "error": "file not found" }
    if filepath.is_symlink():
        return { "ok": False, "error": "refusing symlink" }
    try:
        filepath.unlink()
    except OSError as e:
        return { "ok": False, "error": f"remove error: {e}" }
    return { "ok": True, "value": {"name": name} }


# ---------------------------------------------------------------------------
# Main loop
# ---------------------------------------------------------------------------

def choose(create):
    global ROOT_DIR, DESCRIPTOR_PATH
    import tkinter as tk
    from tkinter import filedialog
    ui = tk.Tk()
    ui.withdraw()
    ui.attributes('-topmost', True)
    start = str(ROOT_DIR if ROOT_DIR.exists() else Path.home())
    if create:
        selected = filedialog.askdirectory(parent=ui, initialdir=start, title='新しいバックアップを置く専用フォルダを選択')
    else:
        selected = filedialog.askopenfilename(parent=ui, initialdir=start, title='RL-Study.json を選択',filetypes=[('RL Study','RL-Study.json')])
    ui.destroy()
    if not selected:
        raise ValueError('選択をキャンセルしました')
    path=Path(selected)
    if not create and path.name!='RL-Study.json':
        raise ValueError('RL-Study.json を選択してください')
    ROOT_DIR = path if create else path.parent
    DESCRIPTOR_PATH = ROOT_DIR/'RL-Study.json'
    if ROOT_DIR.is_symlink() or not ROOT_DIR.is_absolute():
        raise ValueError('保存先を確認してください')
    desc = _load_descriptor()
    if create:
        if desc is not None:
            raise ValueError('既存のバックアップを使用してください')
        desc = _op_init(None,{})['value']
    if not desc or desc.get('format')!='RLStudy' or desc.get('version')!=1:
        raise ValueError('バックアップ形式が違います')
    uuid.UUID(desc['id'])
    Path(__file__).with_name('folder.txt').write_text(str(ROOT_DIR),encoding='utf-8')
    return {'ok':True,'value':dict(desc,folder=str(ROOT_DIR))}

def main():

    try:
        msg = _read_nm()
    except OSError:
        return

    if not isinstance(msg, dict) or "op" not in msg:
        return

    op = msg["op"]
    if op in ('choose','new'):
        try:
            _write_nm(choose(op=='new'))
        except Exception as e:
            _write_nm({'ok':False,'error':str(e)})
        return
    descriptor = _load_descriptor()

    # init+info do not require an id; everything else is checked before any work.
    if op not in ("init", "info") and not _check_id(descriptor, msg.get("id")):
        _write_nm({ "ok": False, "error": "id mismatch" })
        return

    try:
        if op == "init":
            result = _op_init(descriptor, msg)
        elif op == "info":
            result = _op_info(descriptor, msg)
        elif op == "list":
            result = _op_list(descriptor, msg)
        elif op == "read":
            result = _op_read(descriptor, msg)
        elif op == "write":
            result = _op_write(descriptor, msg)
        elif op == "remove":
            result = _op_remove(descriptor, msg)
        else:
            result = { "ok": False, "error": f"unknown op: {op}" }

        if op in ('init','info') and result['ok']:
            result['value']['folder']=str(ROOT_DIR)
        _write_nm(result)

    except Exception as e:
        # Unexpected error — send error response
        try:
            _write_nm({ "ok": False, "error": str(e) })
        except Exception:
            pass


if __name__ == "__main__":
    main()
