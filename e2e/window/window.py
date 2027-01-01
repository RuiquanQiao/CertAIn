"""The real window: title bar drawn by the app, everything else still Windows'.

    npm run test:window [-- path\\to\\app.exe]

Runs the test copy (tauri.json: its own identifier, never the installed app) on a Windows desktop of its own,
with an empty data folder, and speaks to it by window messages only: nothing on the user's screen, no mouse."""
import ctypes, os, shutil, subprocess, sys, tempfile, time, urllib.request
from ctypes import wintypes as w
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXE = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / ".cache/window/target/release/app.exe").resolve()
PORT = 9446  # opened by tauri.json: the WebView does not take it from the environment under an administrator
if not EXE.exists():
    sys.exit(f"not built: {EXE}")

u, k = ctypes.WinDLL("user32", use_last_error=True), ctypes.WinDLL("kernel32", use_last_error=True)
u.CreateDesktopW.restype = ctypes.c_void_p
u.CreateDesktopW.argtypes = [w.LPCWSTR, ctypes.c_void_p, ctypes.c_void_p, w.DWORD, w.DWORD, ctypes.c_void_p]
u.SetThreadDesktop.argtypes = [ctypes.c_void_p]
for f in (u.PostMessageW, u.SendMessageW):
    f.argtypes = [w.HWND, w.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
u.MonitorFromWindow.restype = ctypes.c_void_p
u.MonitorFromWindow.argtypes = [w.HWND, w.DWORD]
u.GetMonitorInfoW.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
# A machine in the cloud has nobody at its screen: there the ordinary desktop will do.
CI = bool(os.environ.get("CI"))
desk = None if CI else u.CreateDesktopW("CertAInWindowTest", None, None, 0, 0x10000000, None)
if not CI and (not desk or not u.SetThreadDesktop(desk)):
    raise ctypes.WinError(ctypes.get_last_error())
EACH = ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)


class STARTUPINFO(ctypes.Structure):
    _fields_ = [("cb", w.DWORD), ("r1", w.LPWSTR), ("lpDesktop", w.LPWSTR), ("lpTitle", w.LPWSTR), ("d", w.DWORD * 7),
                ("dwFlags", w.DWORD), ("wShowWindow", w.WORD), ("r2", w.WORD), ("r3", ctypes.c_void_p), ("h", w.HANDLE * 3)]


class PROCESS(ctypes.Structure):
    _fields_ = [("hProcess", w.HANDLE), ("hThread", w.HANDLE), ("pid", w.DWORD), ("tid", w.DWORD)]


class MONITOR(ctypes.Structure):
    _fields_ = [("cb", w.DWORD), ("all", w.RECT), ("work", w.RECT), ("flags", w.DWORD)]


def start(data):
    env = {**os.environ, "CERTAIN_LIBRARY_HOME": str(data / "libraries"), "WEBVIEW2_USER_DATA_FOLDER": str(data / "webview")}
    si, p = STARTUPINFO(lpDesktop=None if CI else "CertAInWindowTest"), PROCESS()
    si.cb = ctypes.sizeof(si)
    block = ctypes.create_unicode_buffer("\0".join(f"{a}={b}" for a, b in env.items()) + "\0\0")
    if not k.CreateProcessW(None, ctypes.create_unicode_buffer(f'"{EXE}"'), None, None, False, 0x400, block, str(data), ctypes.byref(si), ctypes.byref(p)):
        raise ctypes.WinError(ctypes.get_last_error())
    return p


def until(what, test, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        got = test()
        if got:
            return got
        time.sleep(0.1)
    if CI:
        ps = "Get-CimInstance Win32_Process | ? { $_.Name -match 'app.exe|webview' } | % { \"$($_.ProcessId) $($_.Name) $($_.CommandLine)\".Substring(0, 400) }"
        print(subprocess.run(["powershell", "-NoProfile", "-Command", ps + "; netstat -ano | findstr LISTENING | findstr 94"], capture_output=True, text=True).stdout)
    print(log()[-2000:])
    raise SystemExit(f"FAIL  waited {seconds} s for: {what}")


def rect(h):
    r = w.RECT()
    u.GetWindowRect(h, ctypes.byref(r))
    return r.left, r.top, r.right, r.bottom


def main_window(pid):
    best = []

    def each(h, _):
        p = w.DWORD()
        u.GetWindowThreadProcessId(h, ctypes.byref(p))
        if p.value == pid and u.IsWindowVisible(h):
            l, t, r, b = rect(h)
            best.append(((r - l) * (b - t), h))
        return True
    u.EnumDesktopWindows(ctypes.c_void_p(desk), EACH(each), 0)
    return max(best)[1] if best and max(best)[0] > 100_000 else None


def child(parent, cls):
    out = []

    def each(h, _):
        name = ctypes.create_unicode_buffer(128)
        u.GetClassNameW(h, name, 128)
        if name.value == cls:
            out.append(h)
        return True
    u.EnumChildWindows(parent, EACH(each), 0)
    return out[0] if out else None


def page_up():
    try:
        return b"CertAIn" in urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=1).read()
    except OSError:
        return False


failed = []


def check(what, ok, seen=""):
    print("ok   " if ok else "FAIL ", what, "" if ok else f"-- {seen}")
    if not ok:
        failed.append(what)


LOG = Path(os.environ["LOCALAPPDATA"]) / "ai.certain.bench/logs/certain.log"
logged = LOG.stat().st_size if LOG.exists() else 0


def log():
    return LOG.read_bytes()[logged:].decode("utf8", "replace") if LOG.exists() else ""


data = Path(tempfile.mkdtemp(prefix="certain-window-")).resolve()
proc = start(data)
try:
    h = until("the window", lambda: main_window(proc.pid), 60)
    until("the page", page_up, 60)
    maximise = until("the maximise button Windows knows about", lambda: child(h, "CERTAIN_MAX_BUTTON"))
    time.sleep(2)
    style = u.GetWindowLongW(h, -16)
    for name, bit in (("resize border", 0x40000), ("minimise", 0x20000), ("maximise", 0x10000)):
        check(f"the window keeps its {name} style", bool(style & bit), hex(style & 0xFFFFFFFF))
    p = w.POINT(0, 0)
    u.ClientToScreen(h, ctypes.byref(p))
    check("no system title bar above the page", p.y - rect(h)[1] <= 2, f"page starts {p.y - rect(h)[1]} px down")
    # 9 is HTMAXBUTTON: what makes Windows 11 offer its snap layouts on hover.
    check("the maximise button is one to Windows (snap layouts)", u.SendMessageW(maximise, 0x84, 0, 0) == 9)

    before = rect(h)
    m = MONITOR(cb=ctypes.sizeof(MONITOR))
    u.GetMonitorInfoW(u.MonitorFromWindow(h, 2), ctypes.byref(m))

    def click():
        u.PostMessageW(maximise, 0xA1, 9, 0)
        u.PostMessageW(maximise, 0xA2, 9, 0)

    for n in range(3):
        click()
        until("maximised", lambda: u.IsZoomed(h), 5)
        time.sleep(0.6)
        c = w.RECT()
        u.GetClientRect(h, ctypes.byref(c))
        o = w.POINT(0, 0)
        u.ClientToScreen(h, ctypes.byref(o))
        area = m.work
        check(f"maximised {n + 1}: the page is inside the screen", o.x >= area.left - 1 and o.y >= area.top - 1 and o.x + c.right <= area.right + 1 and o.y + c.bottom <= area.bottom + 1, f"{o.x},{o.y} {c.right}x{c.bottom} in {area.right}x{area.bottom}")
        click()
        until("restored", lambda: not u.IsZoomed(h), 5)
        time.sleep(0.6)
        check(f"restored {n + 1}: same place and size", rect(h) == before, f"{before} -> {rect(h)}")
    u.PostMessageW(h, 0xA3, 2, 0)  # a double click on the caption, as Windows sends it
    until("maximised by a double click", lambda: u.IsZoomed(h), 5)
    u.PostMessageW(h, 0x112, 0xF120, 0)
    until("restored from the window menu", lambda: not u.IsZoomed(h), 5)

    def button(what):
        subprocess.run(["node", "e2e/window/page.mjs", str(PORT), what], cwd=ROOT, check=True, timeout=60)

    # Written by the page through the app: its scripts run under the policy of tauri.conf.json, and nothing went wrong.
    until("the line in the log that the page has started", lambda: "started 0." in log(), 10)
    check("no error in the log", "ERROR" not in log(), log())
    subprocess.run(["node", "e2e/window/page.mjs", str(PORT), "throw"], cwd=ROOT, check=True, timeout=60)
    until("an error on the page to reach the log", lambda: "made to fail" in log(), 10)
    subprocess.run(["node", "e2e/window/page.mjs", str(PORT), "script"], cwd=ROOT, check=True, timeout=60)
    until("a script from elsewhere to be refused", lambda: "] script-src-elem https://example.org/" in log(), 10)

    button("minimise")
    until("minimised by the page's own button", lambda: u.IsIconic(h), 10)
    u.PostMessageW(h, 0x112, 0xF120, 0)
    until("back from minimised", lambda: not u.IsIconic(h), 10)
    time.sleep(0.6)
    check("back from minimised: same place and size", rect(h) == before, f"{before} -> {rect(h)}")
    button("close")
    until("the process to end by itself", lambda: k.WaitForSingleObject(proc.hProcess, 0) == 0, 20)
    check("closed by the page's own button, nothing left running", True)
finally:
    if k.WaitForSingleObject(proc.hProcess, 0) != 0:
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
    time.sleep(1)
    shutil.rmtree(data, ignore_errors=True)
print(f"{len(failed)} failed" if failed else "window: all passed")
sys.exit(bool(failed))
