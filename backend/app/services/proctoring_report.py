"""Contest Proctoring Analytics, Evidence Timeline & Report Export (XLSX / CSV / PDF)."""
import csv
import io
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from backend.app.core.database import Database
from backend.app.core.proctoring import normalize_proctoring_config

VN_TZ = timezone(timedelta(hours=7))

PROCTORING_RULE_LABELS: Dict[str, str] = {
    "disable_copy": "Chặn copy đề bài",
    "internal_paste_only": "Chỉ cho dán nội bộ (chặn dán ngoài)",
    "detect_multi_device": "Phát hiện đa thiết bị / nhiều tab",
    "save_submission_history": "Lưu đầy đủ lịch sử nộp bài",
    "track_tab_focus": "Theo dõi chuyển tab / mất focus / Fullscreen",
    "track_network": "Giám sát mất kết nối & khôi phục mạng",
}

EVENT_TYPE_LABELS: Dict[str, str] = {
    "TAB_SWITCH": "Chuyển sang tab khác / thu nhỏ trình duyệt",
    "WINDOW_BLUR": "Mất focus cửa sổ thi",
    "EXIT_FULLSCREEN": "Thoát chế độ toàn màn hình (Fullscreen)",
    "PAGE_LEAVE": "Rời khỏi trang thi",
    "PAGE_RETURN": "Quay lại trang thi",
    "NETWORK_OFFLINE": "Mất kết nối mạng (OFFLINE)",
    "NETWORK_ONLINE": "Khôi phục kết nối mạng (ONLINE)",
    "MULTI_DEVICE": "Phát hiện đăng nhập nhiều thiết bị / nhiều tab",
    "EXTERNAL_PASTE_BLOCKED": "Chặn dán nội dung từ bên ngoài",
}


def parse_dt_utc(val: Any) -> datetime:
    if isinstance(val, datetime):
        return val if val.tzinfo else val.replace(tzinfo=timezone.utc)
    dt = datetime.fromisoformat(str(val).replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def format_dt_vn(val: Any) -> str:
    if not val:
        return "—"
    try:
        dt = parse_dt_utc(val).astimezone(VN_TZ)
        return dt.strftime("%d/%m/%Y %H:%M:%S")
    except Exception:
        return str(val)


def format_duration_vi(seconds: int) -> str:
    sec = max(0, int(seconds or 0))
    if sec == 0:
        return "0 giây"
    hours, rem = divmod(sec, 3600)
    mins, secs = divmod(rem, 60)
    if hours > 0:
        return f"{hours:02d} giờ {mins:02d} phút {secs:02d} giây"
    if mins > 0:
        return f"{mins:02d} phút {secs:02d} giây"
    return f"{secs} giây"


def build_proctoring_summary_data(
    db: Database,
    contest: Dict[str, Any],
    scoreboard: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Aggregates contest standings + per-student proctoring metrics + submission counts
    using lightweight SQL GROUP BY queries (optimized for Neon DB & Railway 512MB RAM).
    """
    contest_id = int(contest["id"])
    cfg = normalize_proctoring_config(contest.get("proctoring_config"))
    c_problems = scoreboard.get("problems") or []
    standings = scoreboard.get("standings") or []

    log_agg_rows = db.fetchall(
        """
        SELECT
            user_id,
            COUNT(*) AS total_events,
            SUM(CASE WHEN event_type = 'TAB_SWITCH' THEN 1 ELSE 0 END) AS tab_switch_count,
            SUM(CASE WHEN event_type = 'WINDOW_BLUR' THEN 1 ELSE 0 END) AS window_blur_count,
            SUM(CASE WHEN event_type = 'EXIT_FULLSCREEN' THEN 1 ELSE 0 END) AS exit_fullscreen_count,
            SUM(CASE WHEN event_type = 'PAGE_RETURN' THEN duration_seconds ELSE 0 END) AS total_away_seconds,
            SUM(CASE WHEN event_type = 'NETWORK_OFFLINE' THEN 1 ELSE 0 END) AS network_offline_count,
            SUM(CASE WHEN event_type = 'MULTI_DEVICE' THEN 1 ELSE 0 END) AS multi_device_count,
            SUM(CASE WHEN event_type = 'EXTERNAL_PASTE_BLOCKED' THEN 1 ELSE 0 END) AS external_paste_count,
            MAX(created_at) AS last_event_at
        FROM contest_proctoring_logs
        WHERE contest_id = %s
        GROUP BY user_id
        """,
        (contest_id,),
    )
    log_map: Dict[int, Dict[str, Any]] = {int(r["user_id"]): r for r in log_agg_rows}

    sub_cnt_rows = db.fetchall(
        """
        SELECT user_id, COUNT(*) AS submission_count
        FROM submissions
        WHERE contest_id = %s
        GROUP BY user_id
        """,
        (contest_id,),
    )
    sub_cnt_map: Dict[int, int] = {int(r["user_id"]): int(r["submission_count"] or 0) for r in sub_cnt_rows}

    by_user: Dict[int, Dict[str, Any]] = {}
    for row in standings:
        uid = int(row["user_id"])
        lg = log_map.get(uid, {})
        by_user[uid] = {
            "user_id": uid,
            "rank": int(row.get("rank") or 0),
            "username": row.get("username") or "",
            "full_name": row.get("full_name") or "",
            "display_name": row.get("display_name") or row.get("full_name") or row.get("username") or "",
            "solved_count": int(row.get("solved_count", row.get("solved", 0)) or 0),
            "total_score": int(row.get("total_score") or 0),
            "total_penalty": int(row.get("total_penalty", row.get("penalty", 0)) or 0),
            "problems": row.get("problems") or {},
            "submission_count": sub_cnt_map.get(uid, 0),
            "tab_switch_count": int(lg.get("tab_switch_count") or 0),
            "window_blur_count": int(lg.get("window_blur_count") or 0),
            "exit_fullscreen_count": int(lg.get("exit_fullscreen_count") or 0),
            "total_away_seconds": int(lg.get("total_away_seconds") or 0),
            "network_offline_count": int(lg.get("network_offline_count") or 0),
            "multi_device_count": int(lg.get("multi_device_count") or 0),
            "external_paste_count": int(lg.get("external_paste_count") or 0),
            "total_events": int(lg.get("total_events") or 0),
            "last_event_at": lg.get("last_event_at"),
        }

    # Include any user who triggered proctoring logs even if not yet registered on scoreboard
    missing_uids = [uid for uid in log_map.keys() if uid not in by_user]
    if missing_uids:
        ph = ", ".join(["%s"] * len(missing_uids))
        extra_users = db.fetchall(
            f"SELECT id, username, full_name FROM users WHERE id IN ({ph})",
            tuple(missing_uids),
        )
        for u in extra_users:
            uid = int(u["id"])
            lg = log_map.get(uid, {})
            full_name = (u.get("full_name") or "").strip()
            by_user[uid] = {
                "user_id": uid,
                "rank": len(by_user) + 1,
                "username": u["username"],
                "full_name": full_name,
                "display_name": full_name or u["username"],
                "solved_count": 0,
                "total_score": 0,
                "total_penalty": 0,
                "problems": {},
                "submission_count": sub_cnt_map.get(uid, 0),
                "tab_switch_count": int(lg.get("tab_switch_count") or 0),
                "window_blur_count": int(lg.get("window_blur_count") or 0),
                "exit_fullscreen_count": int(lg.get("exit_fullscreen_count") or 0),
                "total_away_seconds": int(lg.get("total_away_seconds") or 0),
                "network_offline_count": int(lg.get("network_offline_count") or 0),
                "multi_device_count": int(lg.get("multi_device_count") or 0),
                "external_paste_count": int(lg.get("external_paste_count") or 0),
                "total_events": int(lg.get("total_events") or 0),
                "last_event_at": lg.get("last_event_at"),
            }

    items = list(by_user.values())
    items.sort(key=lambda x: (x["rank"] if x["rank"] > 0 else 999999, x["username"]))

    totals = {
        "total_participants": len(items),
        "total_log_count": sum(int(x["total_events"]) for x in items),
        "flagged_tab_switch_users": sum(1 for x in items if x["tab_switch_count"] > 0),
        "flagged_blur_users": sum(1 for x in items if x["window_blur_count"] > 0),
        "flagged_fullscreen_users": sum(1 for x in items if x["exit_fullscreen_count"] > 0),
        "flagged_multi_device_users": sum(1 for x in items if x["multi_device_count"] > 0),
        "flagged_external_paste_users": sum(1 for x in items if x["external_paste_count"] > 0),
        "flagged_offline_users": sum(1 for x in items if x["network_offline_count"] > 0),
        "total_away_seconds_all": sum(int(x["total_away_seconds"]) for x in items),
    }

    return {
        "contest": {
            "id": contest_id,
            "title": contest.get("title") or "",
            "start_time": contest.get("start_time"),
            "end_time": contest.get("end_time"),
            "status": contest.get("status") or "",
            "penalty_minutes": int(contest.get("penalty_minutes") or 20),
            "proctoring_config": cfg,
            "created_by": contest.get("created_by"),
        },
        "problems": c_problems,
        "totals": totals,
        "items": items,
    }


def build_student_timeline_data(
    db: Database,
    contest: Dict[str, Any],
    scoreboard: Dict[str, Any],
    user_id: int,
) -> Optional[Dict[str, Any]]:
    """Build complete chronological behavior timeline & contest submission history for one student."""
    contest_id = int(contest["id"])
    user_row = db.fetchone(
        "SELECT id, username, full_name, email FROM users WHERE id = %s",
        (user_id,),
    )
    if not user_row:
        return None

    c_problems = scoreboard.get("problems") or []
    prob_label_map = {int(p["problem_id"]): p.get("label") or "" for p in c_problems}

    logs = db.fetchall(
        """
        SELECT id, event_type, duration_seconds, device_info, details, created_at
        FROM contest_proctoring_logs
        WHERE contest_id = %s AND user_id = %s
        ORDER BY created_at ASC, id ASC
        """,
        (contest_id, user_id),
    )

    subs = db.fetchall(
        """
        SELECT s.id, s.problem_id, p.code AS problem_code, p.title AS problem_title,
               s.language, s.status, s.verdict, s.score, s.max_score,
               s.execution_time_ms, s.memory_kb, s.created_at
        FROM submissions s
        JOIN problems p ON p.id = s.problem_id
        WHERE s.contest_id = %s AND s.user_id = %s
        ORDER BY s.created_at ASC, s.id ASC
        """,
        (contest_id, user_id),
    )

    devices_seen: List[str] = []
    seen_dev_set = set()
    timeline: List[Dict[str, Any]] = []

    tab_switch_count = 0
    window_blur_count = 0
    exit_fullscreen_count = 0
    total_away_seconds = 0
    network_offline_count = 0
    multi_device_count = 0
    external_paste_count = 0

    for lg in logs:
        et = str(lg.get("event_type") or "")
        dur = int(lg.get("duration_seconds") or 0)
        dev = (lg.get("device_info") or "").strip()
        if dev and dev not in seen_dev_set:
            seen_dev_set.add(dev)
            devices_seen.append(dev)

        if et == "TAB_SWITCH":
            tab_switch_count += 1
        elif et == "WINDOW_BLUR":
            window_blur_count += 1
        elif et == "EXIT_FULLSCREEN":
            exit_fullscreen_count += 1
        elif et == "PAGE_RETURN":
            total_away_seconds += dur
        elif et == "NETWORK_OFFLINE":
            network_offline_count += 1
        elif et == "MULTI_DEVICE":
            multi_device_count += 1
        elif et == "EXTERNAL_PASTE_BLOCKED":
            external_paste_count += 1

        timeline.append(
            {
                "uid": f"log-{lg['id']}",
                "kind": "proctoring",
                "event_type": et,
                "label": EVENT_TYPE_LABELS.get(et, et),
                "duration_seconds": dur,
                "device_info": dev,
                "details": lg.get("details") or "",
                "created_at": lg.get("created_at"),
            }
        )

    formatted_subs: List[Dict[str, Any]] = []
    for s in subs:
        pid = int(s["problem_id"])
        lbl = prob_label_map.get(pid) or s.get("problem_code") or f"#{pid}"
        mem_mb = round(int(s.get("memory_kb") or 0) / 1024.0, 2)
        sub_obj = {
            "id": int(s["id"]),
            "problem_id": pid,
            "problem_label": lbl,
            "problem_code": s.get("problem_code") or "",
            "problem_title": s.get("problem_title") or "",
            "language": s.get("language") or "",
            "status": s.get("status") or "",
            "verdict": s.get("verdict") or "",
            "score": int(s.get("score") or 0),
            "max_score": int(s.get("max_score") or 0),
            "execution_time_ms": int(s.get("execution_time_ms") or 0),
            "memory_kb": int(s.get("memory_kb") or 0),
            "memory_used_mb": mem_mb,
            "created_at": s.get("created_at"),
        }
        formatted_subs.append(sub_obj)
        timeline.append(
            {
                "uid": f"sub-{s['id']}",
                "kind": "submission",
                "event_type": "SUBMISSION",
                "label": f"Nộp bài {lbl} ({s.get('problem_code') or ''})",
                "duration_seconds": 0,
                "device_info": "",
                "details": f"Kết quả: {s.get('verdict')} ({s.get('score')}/{s.get('max_score')} điểm · {s.get('language')} · {s.get('execution_time_ms')}ms)",
                "submission_id": int(s["id"]),
                "problem_label": lbl,
                "problem_code": s.get("problem_code") or "",
                "problem_title": s.get("problem_title") or "",
                "language": s.get("language") or "",
                "verdict": s.get("verdict") or "",
                "score": int(s.get("score") or 0),
                "max_score": int(s.get("max_score") or 0),
                "created_at": s.get("created_at"),
            }
        )

    def _tl_sort_key(item: Dict[str, Any]) -> Tuple[datetime, str]:
        try:
            return (parse_dt_utc(item.get("created_at")), str(item.get("uid") or ""))
        except Exception:
            return (datetime.min.replace(tzinfo=timezone.utc), str(item.get("uid") or ""))

    timeline.sort(key=_tl_sort_key)

    sb_match = next(
        (r for r in (scoreboard.get("standings") or []) if int(r["user_id"]) == user_id),
        None,
    )

    return {
        "contest_id": contest_id,
        "contest_title": contest.get("title") or "",
        "user": {
            "id": int(user_row["id"]),
            "username": user_row["username"],
            "full_name": (user_row.get("full_name") or "").strip(),
            "display_name": (user_row.get("full_name") or "").strip() or user_row["username"],
            "email": user_row.get("email") or "",
        },
        "summary": {
            "rank": int(sb_match["rank"]) if sb_match else 0,
            "solved_count": int(sb_match.get("solved_count", sb_match.get("solved", 0))) if sb_match else 0,
            "total_score": int(sb_match["total_score"]) if sb_match else 0,
            "total_penalty": int(sb_match.get("total_penalty", sb_match.get("penalty", 0))) if sb_match else 0,
            "submission_count": len(formatted_subs),
            "tab_switch_count": tab_switch_count,
            "window_blur_count": window_blur_count,
            "exit_fullscreen_count": exit_fullscreen_count,
            "total_away_seconds": total_away_seconds,
            "network_offline_count": network_offline_count,
            "multi_device_count": multi_device_count,
            "external_paste_count": external_paste_count,
            "total_events": len(logs),
        },
        "devices": devices_seen,
        "timeline": timeline,
        "submissions": list(reversed(formatted_subs)),
    }


def _fetch_all_contest_logs_and_subs(
    db: Database, contest_id: int
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    logs = db.fetchall(
        """
        SELECT l.id, l.user_id, u.username, u.full_name,
               l.event_type, l.duration_seconds, l.device_info, l.details, l.created_at
        FROM contest_proctoring_logs l
        LEFT JOIN users u ON u.id = l.user_id
        WHERE l.contest_id = %s
        ORDER BY l.created_at ASC, l.id ASC
        """,
        (contest_id,),
    )
    subs = db.fetchall(
        """
        SELECT s.id, s.user_id, u.username, u.full_name,
               s.problem_id, p.code AS problem_code, p.title AS problem_title,
               s.language, s.verdict, s.score, s.max_score,
               s.execution_time_ms, s.memory_kb, s.created_at
        FROM submissions s
        LEFT JOIN users u ON u.id = s.user_id
        LEFT JOIN problems p ON p.id = s.problem_id
        WHERE s.contest_id = %s
        ORDER BY s.created_at ASC, s.id ASC
        """,
        (contest_id,),
    )
    return logs, subs


def export_contest_report_xlsx(
    db: Database,
    contest: Dict[str, Any],
    scoreboard: Dict[str, Any],
) -> bytes:
    """Generate formatted multi-sheet Excel (.xlsx) report using openpyxl."""
    import openpyxl  # type: ignore
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side  # type: ignore
    from openpyxl.utils import get_column_letter  # type: ignore

    summary = build_proctoring_summary_data(db, contest, scoreboard)
    contest_id = int(contest["id"])
    logs, subs = _fetch_all_contest_logs_and_subs(db, contest_id)
    c_problems = summary["problems"]
    prob_label_map = {int(p["problem_id"]): p.get("label") or "" for p in c_problems}
    cfg = summary["contest"]["proctoring_config"]

    wb = openpyxl.Workbook()

    title_font = Font(name="Calibri", size=14, bold=True, color="FFFFFF")
    title_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
    section_font = Font(name="Calibri", size=11, bold=True, color="0F172A")
    header_font = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    meta_key_font = Font(name="Calibri", size=10, bold=True, color="334155")
    warn_fill = PatternFill(start_color="FEF2F2", end_color="FEF2F2", fill_type="solid")
    warn_font = Font(name="Calibri", size=10, bold=True, color="B91C1C")
    thin_side = Side(style="thin", color="CBD5E1")
    cell_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    def _autofit(ws, min_w: int = 10, max_w: int = 52) -> None:
        for col in ws.columns:
            col_idx = col[0].column
            col_letter = get_column_letter(col_idx)
            longest = min_w
            for cell in col:
                val = str(cell.value or "")
                longest = max(longest, min(max_w, len(val) + 3))
            ws.column_dimensions[col_letter].width = longest

    # ---- Sheet 1: Tong_hop_Ky_thi ----
    ws1 = wb.active
    ws1.title = "Tong_hop_Ky_thi"

    ws1.merge_cells("A1:K1")
    ws1["A1"] = f"BÁO CÁO KẾT QUẢ & GIÁM SÁT KỲ THI: {contest.get('title') or ''}"
    ws1["A1"].font = title_font
    ws1["A1"].fill = title_fill
    ws1["A1"].alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws1.row_dimensions[1].height = 28

    meta_rows = [
        ("Mã kỳ thi", f"#{contest_id}"),
        ("Tên kỳ thi", contest.get("title") or ""),
        ("Thời gian bắt đầu (GMT+7)", format_dt_vn(contest.get("start_time"))),
        ("Thời gian kết thúc (GMT+7)", format_dt_vn(contest.get("end_time"))),
        ("Trạng thái kỳ thi", str(contest.get("status") or "")),
        ("Thời gian xuất báo cáo", format_dt_vn(datetime.now(timezone.utc))),
        (
            "Danh sách bài tập",
            ", ".join(f"{p['label']}. {p['code']} ({p['title']} - {p['points']}đ)" for p in c_problems)
            or "Không có",
        ),
        (
            "Cấu hình Giám sát (Proctoring)",
            " | ".join(
                f"{label}: {'BẬT' if cfg.get(k) else 'TẮT'}"
                for k, label in PROCTORING_RULE_LABELS.items()
            ),
        ),
    ]

    row_cursor = 3
    for k, v in meta_rows:
        ws1.cell(row=row_cursor, column=1, value=k).font = meta_key_font
        ws1.merge_cells(start_row=row_cursor, start_column=2, end_row=row_cursor, end_column=11)
        val_cell = ws1.cell(row=row_cursor, column=2, value=v)
        val_cell.alignment = Alignment(wrap_text=True, vertical="top")
        row_cursor += 1

    row_cursor += 1
    ws1.cell(
        row=row_cursor,
        column=1,
        value="BẢNG ĐIỂM & TỔNG HỢP GIÁM SÁT HÀNH VI THÍ SINH",
    ).font = section_font
    row_cursor += 1

    headers = ["Hạng", "Họ và tên", "Tên đăng nhập"]
    for p in c_problems:
        headers.append(f"Bài {p['label']} ({p['points']}đ)")
    headers.extend(
        [
            "Số bài AC",
            "Tổng điểm",
            "Penalty (phút)",
            "Số lần nộp",
            "Chuyển tab",
            "Mất focus",
            "Thoát Fullscreen",
            "Tổng TG rời trang",
            "TG rời trang (giây)",
            "Mất mạng",
            "Cảnh báo Đa thiết bị",
            "Dán ngoài bị chặn",
        ]
    )

    header_row_idx = row_cursor
    for col_i, h in enumerate(headers, start=1):
        cell = ws1.cell(row=header_row_idx, column=col_i, value=h)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = cell_border
    ws1.row_dimensions[header_row_idx].height = 24
    row_cursor += 1

    for item in summary["items"]:
        probs_map = item.get("problems") or {}
        row_vals: List[Any] = [
            item["rank"],
            item["full_name"] or item["display_name"],
            item["username"],
        ]
        for p in c_problems:
            cell_data = probs_map.get(str(p["problem_id"]))
            if not cell_data:
                row_vals.append(0)
            else:
                row_vals.append(int(cell_data.get("score") or 0))
        row_vals.extend(
            [
                item["solved_count"],
                item["total_score"],
                item["total_penalty"],
                item["submission_count"],
                item["tab_switch_count"],
                item["window_blur_count"],
                item["exit_fullscreen_count"],
                format_duration_vi(item["total_away_seconds"]),
                item["total_away_seconds"],
                item["network_offline_count"],
                item["multi_device_count"],
                item["external_paste_count"],
            ]
        )
        is_flagged = (
            item["multi_device_count"] > 0
            or item["external_paste_count"] > 0
            or item["tab_switch_count"] >= 3
        )
        for col_i, val in enumerate(row_vals, start=1):
            cell = ws1.cell(row=row_cursor, column=col_i, value=val)
            cell.border = cell_border
            if col_i not in (2, 3):
                cell.alignment = Alignment(horizontal="center", vertical="center")
            if is_flagged and col_i >= len(headers) - 7:
                cell.fill = warn_fill
                if isinstance(val, int) and val > 0:
                    cell.font = warn_font
        row_cursor += 1

    ws1.freeze_panes = f"A{header_row_idx + 1}"
    _autofit(ws1)

    # ---- Sheet 2: Nhat_ky_Hanh_vi ----
    ws2 = wb.create_sheet(title="Nhat_ky_Hanh_vi")
    log_headers = [
        "STT",
        "Thời gian (GMT+7)",
        "Họ và tên",
        "Tên đăng nhập",
        "Mã sự kiện",
        "Mô tả sự kiện",
        "Thời lượng rời trang (giây)",
        "Thiết bị / IP / Phiên",
        "Chi tiết minh chứng",
    ]
    for col_i, h in enumerate(log_headers, start=1):
        c = ws2.cell(row=1, column=col_i, value=h)
        c.font = header_font
        c.fill = header_fill
        c.alignment = Alignment(horizontal="center", vertical="center")
        c.border = cell_border
    ws2.row_dimensions[1].height = 24

    for idx, lg in enumerate(logs, start=1):
        et = str(lg.get("event_type") or "")
        vals = [
            idx,
            format_dt_vn(lg.get("created_at")),
            (lg.get("full_name") or "").strip() or (lg.get("username") or ""),
            lg.get("username") or "",
            et,
            EVENT_TYPE_LABELS.get(et, et),
            int(lg.get("duration_seconds") or 0),
            lg.get("device_info") or "",
            lg.get("details") or "",
        ]
        for col_i, val in enumerate(vals, start=1):
            c = ws2.cell(row=idx + 1, column=col_i, value=val)
            c.border = cell_border
            if col_i in (1, 5, 7):
                c.alignment = Alignment(horizontal="center", vertical="center")
    ws2.freeze_panes = "A2"
    _autofit(ws2, max_w=64)

    # ---- Sheet 3: Lich_su_Nop_bai ----
    ws3 = wb.create_sheet(title="Lich_su_Nop_bai")
    sub_headers = [
        "Mã bài nộp",
        "Thời gian nộp (GMT+7)",
        "Họ và tên",
        "Tên đăng nhập",
        "Bài thi",
        "Mã bài",
        "Ngôn ngữ",
        "Kết quả",
        "Điểm",
        "Điểm tối đa",
        "Thời gian chạy (ms)",
        "Bộ nhớ (MB)",
    ]
    for col_i, h in enumerate(sub_headers, start=1):
        c = ws3.cell(row=1, column=col_i, value=h)
        c.font = header_font
        c.fill = header_fill
        c.alignment = Alignment(horizontal="center", vertical="center")
        c.border = cell_border
    ws3.row_dimensions[1].height = 24

    for idx, s in enumerate(subs, start=1):
        lbl = prob_label_map.get(int(s["problem_id"]), "")
        vals = [
            int(s["id"]),
            format_dt_vn(s.get("created_at")),
            (s.get("full_name") or "").strip() or (s.get("username") or ""),
            s.get("username") or "",
            lbl,
            s.get("problem_code") or "",
            s.get("language") or "",
            s.get("verdict") or "",
            int(s.get("score") or 0),
            int(s.get("max_score") or 0),
            int(s.get("execution_time_ms") or 0),
            round(int(s.get("memory_kb") or 0) / 1024.0, 2),
        ]
        for col_i, val in enumerate(vals, start=1):
            c = ws3.cell(row=idx + 1, column=col_i, value=val)
            c.border = cell_border
            if col_i in (1, 5, 6, 7, 8, 9, 10, 11, 12):
                c.alignment = Alignment(horizontal="center", vertical="center")
    ws3.freeze_panes = "A2"
    _autofit(ws3)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def export_contest_report_csv(
    db: Database,
    contest: Dict[str, Any],
    scoreboard: Dict[str, Any],
) -> bytes:
    """Generate UTF-8 BOM CSV report (opens cleanly with Vietnamese accents in Excel)."""
    summary = build_proctoring_summary_data(db, contest, scoreboard)
    contest_id = int(contest["id"])
    logs, _ = _fetch_all_contest_logs_and_subs(db, contest_id)
    c_problems = summary["problems"]
    cfg = summary["contest"]["proctoring_config"]

    out = io.StringIO()
    writer = csv.writer(out)

    writer.writerow(["BÁO CÁO KẾT QUẢ & GIÁM SÁT KỲ THI - HKKD_Judge"])
    writer.writerow(["Mã kỳ thi", f"#{contest_id}"])
    writer.writerow(["Tên kỳ thi", contest.get("title") or ""])
    writer.writerow(["Thời gian bắt đầu (GMT+7)", format_dt_vn(contest.get("start_time"))])
    writer.writerow(["Thời gian kết thúc (GMT+7)", format_dt_vn(contest.get("end_time"))])
    writer.writerow(["Trạng thái", contest.get("status") or ""])
    writer.writerow(
        [
            "Danh sách bài tập",
            "; ".join(f"{p['label']}. {p['code']} ({p['title']} - {p['points']}đ)" for p in c_problems),
        ]
    )
    writer.writerow(
        [
            "Cấu hình Giám sát",
            "; ".join(
                f"{label}: {'BẬT' if cfg.get(k) else 'TẮT'}"
                for k, label in PROCTORING_RULE_LABELS.items()
            ),
        ]
    )
    writer.writerow([])
    writer.writerow(["PHẦN 1: BẢNG ĐIỂM & TỔNG HỢP GIÁM SÁT HÀNH VI"])

    headers = ["Hạng", "Họ và tên", "Tên đăng nhập"]
    for p in c_problems:
        headers.append(f"Bài {p['label']} ({p['points']}đ)")
    headers.extend(
        [
            "Số bài AC",
            "Tổng điểm",
            "Penalty (phút)",
            "Số lần nộp",
            "Chuyển tab",
            "Mất focus",
            "Thoát Fullscreen",
            "Tổng thời gian rời trang",
            "Tổng TG rời trang (giây)",
            "Mất kết nối mạng",
            "Cảnh báo Đa thiết bị",
            "Dán ngoài bị chặn",
        ]
    )
    writer.writerow(headers)

    for item in summary["items"]:
        probs_map = item.get("problems") or {}
        row: List[Any] = [
            item["rank"],
            item["full_name"] or item["display_name"],
            item["username"],
        ]
        for p in c_problems:
            cell_data = probs_map.get(str(p["problem_id"]))
            row.append(int(cell_data.get("score") or 0) if cell_data else 0)
        row.extend(
            [
                item["solved_count"],
                item["total_score"],
                item["total_penalty"],
                item["submission_count"],
                item["tab_switch_count"],
                item["window_blur_count"],
                item["exit_fullscreen_count"],
                format_duration_vi(item["total_away_seconds"]),
                item["total_away_seconds"],
                item["network_offline_count"],
                item["multi_device_count"],
                item["external_paste_count"],
            ]
        )
        writer.writerow(row)

    writer.writerow([])
    writer.writerow(["PHẦN 2: NHẬT KÝ SỰ KIỆN GIÁM SÁT CHI TIẾT"])
    writer.writerow(
        [
            "STT",
            "Thời gian (GMT+7)",
            "Họ và tên",
            "Tên đăng nhập",
            "Mã sự kiện",
            "Mô tả sự kiện",
            "Thời lượng rời trang (giây)",
            "Thiết bị / IP / Phiên",
            "Chi tiết",
        ]
    )
    for idx, lg in enumerate(logs, start=1):
        et = str(lg.get("event_type") or "")
        writer.writerow(
            [
                idx,
                format_dt_vn(lg.get("created_at")),
                (lg.get("full_name") or "").strip() or (lg.get("username") or ""),
                lg.get("username") or "",
                et,
                EVENT_TYPE_LABELS.get(et, et),
                int(lg.get("duration_seconds") or 0),
                lg.get("device_info") or "",
                lg.get("details") or "",
            ]
        )

    return ("\ufeff" + out.getvalue()).encode("utf-8")


def _register_unicode_pdf_fonts() -> Tuple[str, str]:
    """
    Register a Unicode TrueType font pair supporting full Vietnamese diacritics.
    Checks Debian/Railway DejaVuSans first, then common Linux/Windows fallbacks.
    """
    from reportlab.pdfbase import pdfmetrics  # type: ignore
    from reportlab.pdfbase.ttfonts import TTFont  # type: ignore

    candidates = [
        (
            "HKKD_Sans",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        ),
        (
            "HKKD_LibSans",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        ),
        (
            "HKKD_WinArial",
            "C:\\Windows\\Fonts\\arial.ttf",
            "C:\\Windows\\Fonts\\arialbd.ttf",
        ),
        (
            "HKKD_WinSegoe",
            "C:\\Windows\\Fonts\\segoeui.ttf",
            "C:\\Windows\\Fonts\\segoeuib.ttf",
        ),
    ]
    for family, regular_path, bold_path in candidates:
        if os.path.exists(regular_path):
            reg_name = family
            bold_name = f"{family}-Bold"
            if reg_name not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont(reg_name, regular_path))
            if os.path.exists(bold_path):
                if bold_name not in pdfmetrics.getRegisteredFontNames():
                    pdfmetrics.registerFont(TTFont(bold_name, bold_path))
                return reg_name, bold_name
            return reg_name, reg_name
    return "Helvetica", "Helvetica-Bold"


def export_contest_report_pdf(
    db: Database,
    contest: Dict[str, Any],
    scoreboard: Dict[str, Any],
) -> bytes:
    """
    Generate a clean, printable A4 Landscape PDF report with full Vietnamese Unicode
    support via reportlab + DejaVuSans (ultra-low RAM footprint for Railway Free).
    """
    from xml.sax.saxutils import escape

    from reportlab.lib import colors  # type: ignore
    from reportlab.lib.pagesizes import A4, landscape  # type: ignore
    from reportlab.lib.styles import ParagraphStyle  # type: ignore
    from reportlab.lib.units import mm  # type: ignore
    from reportlab.platypus import (  # type: ignore
        Paragraph,
        SimpleDocTemplate,
        Spacer,
        Table,
        TableStyle,
    )

    font_regular, font_bold = _register_unicode_pdf_fonts()
    summary = build_proctoring_summary_data(db, contest, scoreboard)
    contest_id = int(contest["id"])
    logs, _ = _fetch_all_contest_logs_and_subs(db, contest_id)
    c_problems = summary["problems"]
    cfg = summary["contest"]["proctoring_config"]
    totals = summary["totals"]

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=landscape(A4),
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=12 * mm,
        bottomMargin=14 * mm,
        title=f"Bao cao ky thi #{contest_id} - HKKD_Judge",
    )

    s_title = ParagraphStyle(
        "TitleStyle",
        fontName=font_bold,
        fontSize=14,
        leading=18,
        textColor=colors.HexColor("#0F172A"),
    )
    s_subtitle = ParagraphStyle(
        "SubStyle",
        fontName=font_regular,
        fontSize=8.5,
        leading=12,
        textColor=colors.HexColor("#475569"),
    )
    s_h2 = ParagraphStyle(
        "H2Style",
        fontName=font_bold,
        fontSize=10.5,
        leading=14,
        textColor=colors.HexColor("#0F172A"),
        spaceBefore=8,
        spaceAfter=4,
    )
    s_cell = ParagraphStyle(
        "CellStyle",
        fontName=font_regular,
        fontSize=7.5,
        leading=10,
        textColor=colors.HexColor("#0F172A"),
    )
    s_cell_bold = ParagraphStyle(
        "CellBoldStyle",
        fontName=font_bold,
        fontSize=7.5,
        leading=10,
        textColor=colors.HexColor("#0F172A"),
    )
    s_th = ParagraphStyle(
        "ThStyle",
        fontName=font_bold,
        fontSize=7.5,
        leading=9.5,
        textColor=colors.white,
        alignment=1,
    )

    elements: List[Any] = []
    elements.append(
        Paragraph(
            f"BÁO CÁO KẾT QUẢ &amp; GIÁM SÁT KỲ THI — HKKD_Judge",
            s_title,
        )
    )
    elements.append(
        Paragraph(
            f"Kỳ thi: <b>{escape(str(contest.get('title') or ''))}</b> (Mã #{contest_id}) &nbsp;|&nbsp; "
            f"Thời gian: {escape(format_dt_vn(contest.get('start_time')))} → {escape(format_dt_vn(contest.get('end_time')))} (GMT+7) &nbsp;|&nbsp; "
            f"Xuất lúc: {escape(format_dt_vn(datetime.now(timezone.utc)))}",
            s_subtitle,
        )
    )
    elements.append(Spacer(1, 5))

    # Section 1: Contest Info & Proctoring Switches
    rules_summary = " &nbsp;·&nbsp; ".join(
        f"{escape(label)}: <b>{'BẬT' if cfg.get(k) else 'TẮT'}</b>"
        for k, label in PROCTORING_RULE_LABELS.items()
    )
    probs_summary = (
        ", ".join(
            f"<b>{escape(str(p['label']))}</b> ({escape(str(p['code']))} - {p['points']}đ)"
            for p in c_problems
        )
        or "Không có bài tập"
    )
    meta_table = Table(
        [
            [
                Paragraph("<b>Bài tập trong kỳ thi</b>", s_cell_bold),
                Paragraph(probs_summary, s_cell),
            ],
            [
                Paragraph("<b>Chế độ Giám sát</b>", s_cell_bold),
                Paragraph(rules_summary, s_cell),
            ],
            [
                Paragraph("<b>Tổng quan hành vi</b>", s_cell_bold),
                Paragraph(
                    f"Tổng thí sinh: <b>{totals['total_participants']}</b> &nbsp;|&nbsp; "
                    f"Tổng sự kiện log: <b>{totals['total_log_count']}</b> &nbsp;|&nbsp; "
                    f"HS chuyển tab: <b>{totals['flagged_tab_switch_users']}</b> &nbsp;|&nbsp; "
                    f"Đa thiết bị: <b>{totals['flagged_multi_device_users']}</b> &nbsp;|&nbsp; "
                    f"Dán ngoài bị chặn: <b>{totals['flagged_external_paste_users']}</b> &nbsp;|&nbsp; "
                    f"Mất mạng: <b>{totals['flagged_offline_users']}</b>",
                    s_cell,
                ),
            ],
        ],
        colWidths=[42 * mm, 231 * mm],
    )
    meta_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#F1F5F9")),
                ("BACKGROUND", (1, 0), (1, -1), colors.HexColor("#FFFFFF")),
                ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#CBD5E1")),
                ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#E2E8F0")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    elements.append(meta_table)
    elements.append(Spacer(1, 6))

    # Section 2: Combined Scoreboard & Proctoring Summary Table
    elements.append(
        Paragraph("1. BẢNG ĐIỂM &amp; TỔNG HỢP GIÁM SÁT HÀNH VI THÍ SINH", s_h2)
    )

    # Show up to 6 per-problem score columns cleanly on A4 landscape; if more, summarize in a compact cell
    inline_probs = c_problems if len(c_problems) <= 6 else []
    sum_headers = [
        Paragraph("#", s_th),
        Paragraph("Thí sinh", s_th),
    ]
    for p in inline_probs:
        sum_headers.append(Paragraph(escape(str(p["label"])), s_th))
    if not inline_probs and c_problems:
        sum_headers.append(Paragraph("Điểm từng bài", s_th))
    sum_headers.extend(
        [
            Paragraph("AC / Điểm / Pen", s_th),
            Paragraph("Nộp", s_th),
            Paragraph("Tab", s_th),
            Paragraph("Focus", s_th),
            Paragraph("FullScr", s_th),
            Paragraph("TG rời trang", s_th),
            Paragraph("Mạng", s_th),
            Paragraph("Thiết bị / Dán", s_th),
        ]
    )

    sum_rows: List[List[Any]] = [sum_headers]
    for item in summary["items"]:
        probs_map = item.get("problems") or {}
        name_html = f"<b>{escape(item['display_name'])}</b>"
        if item["full_name"] and item["full_name"] != item["username"]:
            name_html += f"<br/><font color='#64748B'>@{escape(item['username'])}</font>"
        row_cells: List[Any] = [
            Paragraph(str(item["rank"]), s_cell),
            Paragraph(name_html, s_cell),
        ]
        if inline_probs:
            for p in inline_probs:
                cd = probs_map.get(str(p["problem_id"]))
                sc = int(cd.get("score") or 0) if cd else 0
                row_cells.append(Paragraph(str(sc) if (cd and (cd.get("submitted") or cd.get("solved"))) else "—", s_cell))
        elif c_problems:
            compact_scores = " ".join(
                f"{p['label']}:{int((probs_map.get(str(p['problem_id'])) or {}).get('score') or 0)}"
                for p in c_problems
            )
            row_cells.append(Paragraph(escape(compact_scores), s_cell))

        dev_paste = f"ĐTB: {item['multi_device_count']} / Dán: {item['external_paste_count']}"
        row_cells.extend(
            [
                Paragraph(
                    f"<b>{item['solved_count']}</b> / <b>{item['total_score']}đ</b> / {item['total_penalty']}m",
                    s_cell,
                ),
                Paragraph(str(item["submission_count"]), s_cell),
                Paragraph(str(item["tab_switch_count"]), s_cell),
                Paragraph(str(item["window_blur_count"]), s_cell),
                Paragraph(str(item["exit_fullscreen_count"]), s_cell),
                Paragraph(escape(format_duration_vi(item["total_away_seconds"])), s_cell),
                Paragraph(str(item["network_offline_count"]), s_cell),
                Paragraph(escape(dev_paste), s_cell),
            ]
        )
        sum_rows.append(row_cells)

    if len(sum_rows) == 1:
        sum_rows.append([Paragraph("Chưa có thí sinh nào.", s_cell)] + [""] * (len(sum_headers) - 1))

    # Calculate proportional column widths fitting exactly 273 mm (A4 landscape usable width)
    fixed_right = [28, 12, 12, 13, 14, 28, 13, 28]  # sum = 148 mm
    rank_w = 10
    rem_w = 273 - rank_w - sum(fixed_right)  # 115 mm for name + problem cols
    if inline_probs:
        p_w = min(14, max(9, int(54 / max(1, len(inline_probs)))))
        name_w = rem_w - p_w * len(inline_probs)
        col_widths = [rank_w * mm, name_w * mm] + [p_w * mm] * len(inline_probs) + [w * mm for w in fixed_right]
    elif c_problems:
        col_widths = [rank_w * mm, 55 * mm, (rem_w - 55) * mm] + [w * mm for w in fixed_right]
    else:
        col_widths = [rank_w * mm, rem_w * mm] + [w * mm for w in fixed_right]

    t_sum = Table(sum_rows, colWidths=col_widths, repeatRows=1)
    sum_style = [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F172A")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
        ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#94A3B8")),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#E2E8F0")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]
    for r_idx, item in enumerate(summary["items"], start=1):
        if item["multi_device_count"] > 0 or item["external_paste_count"] > 0:
            sum_style.append(("BACKGROUND", (0, r_idx), (-1, r_idx), colors.HexColor("#FEF2F2")))
    t_sum.setStyle(TableStyle(sum_style))
    elements.append(t_sum)

    # Section 3: Detailed Chronological Proctoring Events (capped safely at 500 rows for A4 PDF readability & RAM)
    elements.append(Spacer(1, 8))
    max_pdf_logs = 500
    log_heading = f"2. NHẬT KÝ SỰ KIỆN GIÁM SÁT CHI TIẾT ({len(logs)} sự kiện"
    if len(logs) > max_pdf_logs:
        log_heading += f" — hiển thị {max_pdf_logs} sự kiện đầu tiên; xem đầy đủ trong file Excel .xlsx)"
    else:
        log_heading += ")"
    elements.append(Paragraph(log_heading, s_h2))

    if not logs:
        elements.append(Paragraph("Không ghi nhận sự kiện giám sát nào trong kỳ thi này.", s_subtitle))
    else:
        log_rows: List[List[Any]] = [
            [
                Paragraph("STT", s_th),
                Paragraph("Thời gian", s_th),
                Paragraph("Thí sinh", s_th),
                Paragraph("Sự kiện", s_th),
                Paragraph("Rời trang", s_th),
                Paragraph("Thiết bị / IP", s_th),
                Paragraph("Chi tiết minh chứng", s_th),
            ]
        ]
        for idx, lg in enumerate(logs[:max_pdf_logs], start=1):
            et = str(lg.get("event_type") or "")
            dur = int(lg.get("duration_seconds") or 0)
            who = (lg.get("full_name") or "").strip() or (lg.get("username") or "")
            uname = lg.get("username") or ""
            who_html = f"<b>{escape(who)}</b>"
            if uname and who != uname:
                who_html += f" (@{escape(uname)})"
            log_rows.append(
                [
                    Paragraph(str(idx), s_cell),
                    Paragraph(escape(format_dt_vn(lg.get("created_at"))), s_cell),
                    Paragraph(who_html, s_cell),
                    Paragraph(f"<b>{escape(et)}</b><br/>{escape(EVENT_TYPE_LABELS.get(et, et))}", s_cell),
                    Paragraph(escape(format_duration_vi(dur)) if dur > 0 else "—", s_cell),
                    Paragraph(escape(str(lg.get("device_info") or "—")), s_cell),
                    Paragraph(escape(str(lg.get("details") or "—")), s_cell),
                ]
            )
        t_logs = Table(
            log_rows,
            colWidths=[10 * mm, 29 * mm, 38 * mm, 48 * mm, 22 * mm, 50 * mm, 76 * mm],
            repeatRows=1,
        )
        t_logs.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1E293B")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                    ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#94A3B8")),
                    ("INNERGRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#E2E8F0")),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        elements.append(t_logs)

    def _draw_footer(canvas_obj, doc_obj):
        canvas_obj.saveState()
        canvas_obj.setFont(font_regular, 8)
        canvas_obj.setFillColor(colors.HexColor("#64748B"))
        canvas_obj.drawString(
            12 * mm,
            7 * mm,
            f"HKKD_Judge — Biên bản kết quả & giám sát kỳ thi #{contest_id}",
        )
        canvas_obj.drawRightString(
            landscape(A4)[0] - 12 * mm,
            7 * mm,
            f"Trang {doc_obj.page}",
        )
        canvas_obj.restoreState()

    doc.build(elements, onFirstPage=_draw_footer, onLaterPages=_draw_footer)
    return buf.getvalue()
