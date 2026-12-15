"""Contest proctoring configuration normalization and RAM-only multi-device session tracker."""
import json
import re
import threading
import time
from typing import Any, Dict, Optional, Tuple

PROCTORING_CONFIG_KEYS = (
    "disable_copy",
    "internal_paste_only",
    "detect_multi_device",
    "save_submission_history",
    "track_tab_focus",
    "track_network",
)

DEFAULT_PROCTORING_CONFIG: Dict[str, bool] = {k: False for k in PROCTORING_CONFIG_KEYS}

ALLOWED_PROCTORING_EVENTS = frozenset(
    {
        "TAB_SWITCH",
        "WINDOW_BLUR",
        "EXIT_FULLSCREEN",
        "PAGE_LEAVE",
        "PAGE_RETURN",
        "NETWORK_OFFLINE",
        "NETWORK_ONLINE",
        "MULTI_DEVICE",
        "EXTERNAL_PASTE_BLOCKED",
    }
)

EVENT_TO_CONFIG_KEY: Dict[str, str] = {
    "TAB_SWITCH": "track_tab_focus",
    "WINDOW_BLUR": "track_tab_focus",
    "EXIT_FULLSCREEN": "track_tab_focus",
    "PAGE_LEAVE": "track_tab_focus",
    "PAGE_RETURN": "track_tab_focus",
    "NETWORK_OFFLINE": "track_network",
    "NETWORK_ONLINE": "track_network",
    "EXTERNAL_PASTE_BLOCKED": "internal_paste_only",
    "MULTI_DEVICE": "detect_multi_device",
}


def normalize_proctoring_config(raw: Any) -> Dict[str, bool]:
    """Safely normalize raw DB/request proctoring_config (dict, JSON str, or None) to 6 booleans."""
    parsed: Any = raw
    if hasattr(parsed, "model_dump"):
        parsed = parsed.model_dump()
    elif hasattr(parsed, "dict"):
        parsed = parsed.dict()
    elif isinstance(parsed, str):
        s = parsed.strip()
        if s:
            try:
                parsed = json.loads(s)
            except Exception:
                parsed = {}
        else:
            parsed = {}
    if not isinstance(parsed, dict):
        parsed = {}
    return {k: bool(parsed.get(k, False)) for k in PROCTORING_CONFIG_KEYS}


def serialize_proctoring_config(raw: Any) -> str:
    """Serialize normalized 6-toggle proctoring config as compact JSON."""
    return json.dumps(normalize_proctoring_config(raw), separators=(",", ":"))


def has_any_proctoring_enabled(cfg: Dict[str, bool]) -> bool:
    return any(bool(cfg.get(k, False)) for k in PROCTORING_CONFIG_KEYS)


def shorten_user_agent(ua: str) -> str:
    """Extract a compact human-readable Browser / OS label from a raw User-Agent header."""
    raw = (ua or "").strip()
    if not raw:
        return "Unknown"

    # Browser detection (order matters because Chrome/Safari tokens appear in Edge/Opera)
    browser = "Browser"
    if m := re.search(r"Edg(?:A|iOS)?/(\d+)", raw):
        browser = f"Edge {m.group(1)}"
    elif m := re.search(r"(?:OPR|Opera)/(\d+)", raw):
        browser = f"Opera {m.group(1)}"
    elif m := re.search(r"CocCocBrowser/(\d+)", raw):
        browser = f"CocCoc {m.group(1)}"
    elif m := re.search(r"Firefox/(\d+)", raw):
        browser = f"Firefox {m.group(1)}"
    elif m := re.search(r"Chrome/(\d+)", raw):
        browser = f"Chrome {m.group(1)}"
    elif m := re.search(r"Version/(\d+).+Safari/", raw):
        browser = f"Safari {m.group(1)}"
    elif "Safari/" in raw:
        browser = "Safari"

    os_label = "Unknown OS"
    if "Windows" in raw:
        os_label = "Windows"
    elif "Android" in raw:
        os_label = "Android"
    elif "iPhone" in raw or "iPad" in raw or "CPU OS" in raw:
        os_label = "iOS"
    elif "Mac OS X" in raw or "Macintosh" in raw:
        os_label = "macOS"
    elif "CrOS" in raw:
        os_label = "ChromeOS"
    elif "Linux" in raw:
        os_label = "Linux"

    return f"{browser} / {os_label}"[:80]


def build_device_info(
    ip: str,
    user_agent: str,
    session_id: str,
    device_fingerprint: str = "",
) -> str:
    """Build a concise, storage-friendly device descriptor for proctoring logs."""
    ua_short = shorten_user_agent(user_agent)
    sid_short = (session_id or "")[:12]
    parts = [ua_short]
    if ip:
        parts.append(f"IP:{ip}")
    if sid_short:
        parts.append(f"SID:{sid_short}")
    if device_fingerprint:
        parts.append(f"FP:{device_fingerprint[:16]}")
    return " | ".join(parts)[:240]


class ActiveContestSessionTracker:
    """
    Lightweight RAM-only active-session tracker for detecting concurrent multi-device
    or multi-tab exam sessions within a sliding 30-second window (zero extra DB polling).
    """

    def __init__(self, window_seconds: float = 30.0, alert_cooldown_seconds: float = 30.0) -> None:
        self._window = window_seconds
        self._cooldown = alert_cooldown_seconds
        self._lock = threading.Lock()
        # (contest_id, user_id) -> {session_id: {ip, ua, fp, last_seen}}
        self._sessions: Dict[Tuple[int, int], Dict[str, Dict[str, Any]]] = {}
        # (contest_id, user_id) -> last monotonic timestamp when MULTI_DEVICE was persisted
        self._last_alert: Dict[Tuple[int, int], float] = {}
        self._last_gc: float = time.monotonic()

    def _gc_locked(self, now: float) -> None:
        if now - self._last_gc < 60.0:
            return
        self._last_gc = now
        stale_keys = []
        for key, sess_map in self._sessions.items():
            expired = [sid for sid, info in sess_map.items() if now - info["last_seen"] > self._window * 2]
            for sid in expired:
                sess_map.pop(sid, None)
            if not sess_map:
                stale_keys.append(key)
        for key in stale_keys:
            self._sessions.pop(key, None)
            self._last_alert.pop(key, None)

    def record_and_check(
        self,
        contest_id: int,
        user_id: int,
        session_id: str,
        ip: str,
        ua_short: str,
        fingerprint: str = "",
    ) -> Tuple[bool, Optional[str]]:
        """
        Records the heartbeat for `(contest_id, user_id, session_id)` and checks whether
        any other session was active within the last `window_seconds` (30s).

        Returns `(multi_device_detected, alert_details_to_log)`.
        `alert_details_to_log` is non-None at most once per `alert_cooldown_seconds`
        per `(contest_id, user_id)` to avoid DB flooding.
        """
        now = time.monotonic()
        key = (int(contest_id), int(user_id))
        sid = (session_id or "").strip()[:64]
        if not sid:
            return False, None

        with self._lock:
            self._gc_locked(now)
            sess_map = self._sessions.setdefault(key, {})

            # Evict expired sessions for this user
            for old_sid in list(sess_map.keys()):
                if now - sess_map[old_sid]["last_seen"] > self._window:
                    sess_map.pop(old_sid, None)

            other_sessions = [
                (other_sid, info)
                for other_sid, info in sess_map.items()
                if other_sid != sid
            ]

            # Upsert current session
            sess_map[sid] = {
                "ip": ip,
                "ua": ua_short,
                "fp": fingerprint,
                "last_seen": now,
            }

            if not other_sessions:
                return False, None

            # Pick the most recently seen conflicting session
            other_sid, other_info = max(other_sessions, key=lambda x: x[1]["last_seen"])
            diff_device = (
                (other_info["ip"] != ip)
                or (other_info["ua"] != ua_short)
                or (fingerprint and other_info["fp"] and other_info["fp"] != fingerprint)
            )
            if diff_device:
                details = (
                    f"Phát hiện đăng nhập đồng thời trên nhiều thiết bị/IP "
                    f"(Hiện tại: {ua_short} [{ip}]; Phiên khác: {other_info['ua']} [{other_info['ip']}])"
                )
            else:
                details = (
                    f"Phát hiện mở nhiều tab/phiên thi cùng lúc trên cùng thiết bị "
                    f"({ua_short} [{ip}], {len(other_sessions) + 1} phiên hoạt động)"
                )

            last_logged = self._last_alert.get(key, 0.0)
            if now - last_logged >= self._cooldown:
                self._last_alert[key] = now
                return True, details[:500]
            return True, None


proctoring_session_tracker = ActiveContestSessionTracker()
