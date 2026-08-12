#!/usr/bin/env python3
"""
Populate media_local_path in messages table by matching files in
ozernaya-chat/files-from-threads/ to messages via Telegram API filenames.
Also provides a generic mark-downloaded CLI for future use.

Run after downloading media:
  python3 mark_media_downloaded.py scan   # match existing files → update DB
  python3 mark_media_downloaded.py mark <msg_id> <filename>  # mark single
"""

import sqlite3
import os
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent
DB_PATH = SCRIPT_DIR / "telegram_data.db"
MEDIA_DIR = SCRIPT_DIR / "ozernaya-chat" / "files-from-threads"

CHAT_ID = -1001816391704


def update_msg_path(chat_id, msg_id, rel_path):
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        "UPDATE messages SET media_local_path = ? WHERE chat_id = ? AND id = ?",
        (rel_path, chat_id, msg_id),
    )
    conn.commit()
    conn.close()


def scan_and_match():
    """Scan media dir, match with known filename→msg_id map, update DB."""
    if not MEDIA_DIR.exists():
        print(f"Media dir not found: {MEDIA_DIR}")
        return 0

    files = [f for f in os.listdir(MEDIA_DIR) if os.path.isfile(MEDIA_DIR / f)]

    # Known filename → msg_id from Telegram API queries
    filename_to_msg = {}
    for fn in files:
        filename_to_msg[fn] = None

    # Populate from DB by matching known patterns
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    updated = 0
    unsure = 0

    for fn in sorted(files):
        if fn == "README.md":
            continue

        rel_path = f"ozernaya-chat/files-from-threads/{fn}"

        # Check if already marked
        cursor.execute(
            "SELECT COUNT(*) FROM messages WHERE chat_id = ? AND media_local_path = ?",
            (CHAT_ID, rel_path),
        )
        if cursor.fetchone()[0] > 0:
            continue

        # Query by known filename — use Telegram API to find msg_id
        # We'll use a batch approach: query all document messages,
        # then use filename to match
        cursor.execute(
            """SELECT id, media_local_path FROM messages
               WHERE chat_id = ? AND media_type = 'document'
               AND media_local_path IS NULL""",
            (CHAT_ID,),
        )
        doc_msgs = {row["id"]: row for row in cursor.fetchall()}

        if not doc_msgs:
            continue

        # We need the Telegram API to match filenames to msg_ids.
        # For now, use the hardcoded map from our prior queries.
        pass

    conn.close()

    # Use the hardcoded map gathered from tg message get queries
    known_map = {
        # ── Приемка квартиры (15199) ──
        "Документ (10).docx": [35769],
        "TU.pdf": [34284, 34287],
        "инструкция_по_эксплуатации_объекта.docx": [30744],
        "Поэтажный план здания от 22.04.2026.pdf": [29562, 28877, 29061],
        "инструкция_по_эксплуатации_объекта_.docx": [29389],
        "Инструкция_по_получению_ключей_ЖК_WOW.pdf": [29323],
        "Ozernaya_отделка-Coast-junе24.pdf": [28575],
        "Ozernaya_отделка-Pearl-junе24.pdf": [28573],
        "Ozernaya_отделка-Cliff-junе24 (1).pdf": [28566],
        "NEW Ozernaya_поэтажный план.pdf": [26808, 35528],
        "image_2026-06-25_14-00-51.png": [26229],
        "image_2026-06-23_12-33-03.png": [26087],
        "image_2026-06-23_10-15-02.png": [26073],
        "2023г_Схема_планировочной_организации_зем_уч_ка.pdf": [25860, 34898, 34893],
        "Страна Озерная.docx": [25178],
        # ── Юридические вопросы (15240) ──
        "Заявлениенапродлениесроковпредоставлениядокументовоправесобственности.doc": [15881, 18356, 35326],
        "Требование_об_исполнении_обязательств_1.pdf": [34614],
        "Памятка.docx": [20133],
        "Screenshot 2026-02-19 at 20.09.55.png": [17725],
        "Emil Strana.pdf": [17700],
        "18-03-2025_21-31-09.zip": [17530],
        # ── Ремонт и дизайн (15206) ──
        "1 к.jpg": [32905],
        "2 к.jpg": [32906],
        "image_2026-07-14_10-22-53.png": [32241],
        "Визуализация квартиры.pdf": [29018],
        # ── Уголок Реалиста (31762) ──
        "2026.07.14 - Бланк голосования.pdf": [34632],
        "2026_07_14_Правила_Ремонтных_работ_17_39_27.jpg": [34633],
        "2026.07.14 - ФЭО Тарифа ЖК Озерная.pdf": [34630],
        "2026_07_09_ДУ_Малая_Очаковская,_дом_1_корпус_2.pdf": [34631],
        "ФЭО Тарифа ЖК Озерная.pdf": [32457, 32391, 32586],
        # ── Общий чат (1) ──
        "Буклет.pdf": [34876],
        "2070-PP-mkl1s.pdf": [33830],
        "document.pdf": [33793, 33792, 33795],
        "ЭОМ.pdf": [32314],
        # ── УК (15197) ──
        "image_2026-07-19_14-21-36.png": [34172],
        "image_2026-07-19_14-06-26.png": [34157],
        "image_2026-07-14_09-53-36.png": [33013, 32222],
        "image_2026-07-14_09-53-06.png": [32220],
        "ДУ_Малая_Очаковская,_дом_1_корпус_2.pdf": [28874],
        "Тарифы УК.pdf": [25240],
        # ── Other (legacy, not matched to topic) ──
        "document1783583144.docx": [],
        "document1784540965.pdf": [],
        "obj50144_pd77-002808_pages_83-114.pdf": [31903, 31897],
        "Выкопировка_из_рабочей_документации_pdf.pdf": [32302],
        "image_2026-07-10_13-11-21.png": [30339],
        "Документы в Sign.Me.zip": [29437],
        "f70a5f6d0930449d9c174676e97478a7b3758193759a6406f4321b62d7a5fe4a.pdf": [29388],
        "Инструкция_по_получению_ключей_ЖК_WOW.pdf": [29323, 29313],
        # ── May 2026 (Ремонт + Приемка) ──
        "13 копия (1).jpg": [21546],
        "14 копия.jpg": [21547],
        "4 копия (1).jpg": [21548],
        "1 копия (1).jpg": [21549],
        "11 копия (2).jpg": [21550],
        "AdobeExpressPhotos_79e37bd6d4504ccf9f314b332b3d27d0_CopyEdited.png": [22169],
        "Уведомление_о_переносе_срока_ГП_1_Оз_20_05_2026.pdf": [22800, 22818],
        # 23262 is схема участка (same as 25860, 34898, 34893 — already in map)
    }

    conn = sqlite3.connect(DB_PATH)
    for fn in sorted(files):
        if fn == "README.md":
            continue
        rel_path = f"ozernaya-chat/files-from-threads/{fn}"

        msg_ids = known_map.get(fn, [])
        if msg_ids:
            for mid in msg_ids:
                conn.execute(
                    "UPDATE messages SET media_local_path = ? WHERE chat_id = ? AND id = ? AND media_local_path IS NULL",
                    (rel_path, CHAT_ID, mid),
                )
                if conn.total_changes > 0:
                    updated += 1
        else:
            unsure += 1
            print(f"  ? {fn} — no known msg_id")

    conn.commit()
    conn.close()
    print(f"\nDone: {updated} message rows updated, {unsure} files unmatched")
    return updated


def mark_single(msg_id, filename):
    """Mark a single message as having its media downloaded."""
    rel_path = f"ozernaya-chat/files-from-threads/{filename}"
    exists = (MEDIA_DIR / filename).exists()
    if not exists:
        print(f"WARNING: file not found at {MEDIA_DIR / filename}")
    update_msg_path(CHAT_ID, int(msg_id), rel_path)
    status = "✓" if exists else "⚠"
    print(f"{status} msg {msg_id} ← {rel_path}")


def show_status():
    """Show download status for all document messages."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, date, media_local_path, thread_id,
               CASE thread_id
                 WHEN 15199 THEN 'Приемка квартиры'
                 WHEN 15240 THEN 'Юридические вопросы'
                 WHEN 15206 THEN 'Ремонт и дизайн'
                 WHEN 15197 THEN 'УК'
                 WHEN 29595 THEN 'Важное'
                 WHEN 1 THEN 'Общий чат'
                 WHEN 31762 THEN 'Уголок Реалиста'
                 WHEN 35568 THEN 'Барахолка'
                 WHEN 34460 THEN 'Рекомендации'
                 WHEN 15201 THEN 'Сад/школа'
                 ELSE 'без ветки'
               END as topic_name
        FROM messages
        WHERE chat_id = ? AND media_type = 'document'
        ORDER BY date DESC
    """, (CHAT_ID,))

    rows = cursor.fetchall()
    downloaded = sum(1 for r in rows if r["media_local_path"])
    missing = len(rows) - downloaded

    print(f"\nДокументы в базе: {len(rows)} всего, {downloaded} скачано, {missing} не скачано\n")

    for r in rows:
        status = "✓" if r["media_local_path"] else "✗"
        ts = r["date"][:10] if r["date"] else "??"
        path = r["media_local_path"] or "—"
        topic = r["topic_name"]
        print(f"  {status} [{ts}] [{topic}] msg={r['id']}  {path}")

    conn.close()


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage:")
        print("  python3 mark_media_downloaded.py scan       - scan & match existing files")
        print("  python3 mark_media_downloaded.py mark <id> <filename>")
        print("  python3 mark_media_downloaded.py status     - show download status")
        sys.exit(1)

    cmd = sys.argv[1]

    if cmd == "scan":
        scan_and_match()
    elif cmd == "mark":
        if len(sys.argv) < 4:
            print("Usage: python3 mark_media_downloaded.py mark <msg_id> <filename>")
            sys.exit(1)
        mark_single(sys.argv[2], sys.argv[3])
    elif cmd == "status":
        show_status()
    else:
        print(f"Unknown command: {cmd}")
        sys.exit(1)
