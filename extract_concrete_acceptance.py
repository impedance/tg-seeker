#!/usr/bin/env python3
"""
Extract concrete (бетон / без отделки) acceptance messages from DB
for the acceptance checklist. Saves to acceptance_concrete_messages.jsonl.
"""

import sqlite3, json, sys
from pathlib import Path
from datetime import datetime

DB_PATH = Path(__file__).parent / "telegram_data.db"
CHAT_ID = -1001816391704
OUTPUT = Path(__file__).parent / "acceptance_concrete_messages.jsonl"

THREADS = [15199, 15206, 15240, 15197]

CONCRETE_TERMS = [
    "бетон", "без отделк", "чернов", "стяжк", "монолит",
    "чистов", "коробк",
]

DEFECT_TERMS = [
    "дефект", "замечани", "косяк", "недостат", "брак",
    "трещин", "царапин", "неровн", "отклон", "криво",
    "скол", "вмятин", "зазор", "перепад", "уклон",
    "дует", "продува", "не работа", "сломан", "отвали",
    "замена", "заменят",
]

TOPIC_TERMS = [
    "окн", "стеклопакет", "стекл", "рама", "подоконник", "откос",
    "двер", "замок", "ручк", "глазок", "уплотнител",
    "стен", "геометри", "отклонен", "мостик холод",
    "потолк", "плит перекрыт", "закладн",
    "вентиляци", "тяга", "воздуховод", "анемометр",
    "электрик", "проводк", "розетк", "щиток", "фаза", "заземлен",
    "отоплен", "радиатор", "конвектор", "стояк",
    "водоснабж", "канализаци", "ХВС", "ГВС",
    "площад", "обмер", "замер", "БТИ", "план",
    "машиномест", "парковк", "МОП", "подъезд", "лифт",
]

def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def extract():
    conn = get_conn()
    cursor = conn.cursor()

    thread_ids_str = ",".join(str(t) for t in THREADS)

    seen = set()
    all_msgs = []

    for ct in CONCRETE_TERMS:
        for dt in DEFECT_TERMS:
            cursor.execute(
                f"SELECT * FROM messages WHERE chat_id = ? AND thread_id IN ({thread_ids_str}) "
                "AND text LIKE ? AND text LIKE ? ORDER BY date",
                (CHAT_ID, f"%{ct}%", f"%{dt}%"),
            )
            for row in cursor.fetchall():
                d = dict(row)
                if d["id"] not in seen:
                    seen.add(d["id"])
                    all_msgs.append(d)

    for ct in CONCRETE_TERMS:
        for tt in TOPIC_TERMS:
            if f"{ct}/{tt}" in [f"{c}/{t}" for c in CONCRETE_TERMS for t in DEFECT_TERMS]:
                continue
            cursor.execute(
                f"SELECT * FROM messages WHERE chat_id = ? AND thread_id IN ({thread_ids_str}) "
                "AND text LIKE ? AND text LIKE ? ORDER BY date",
                (CHAT_ID, f"%{ct}%", f"%{tt}%"),
            )
            for row in cursor.fetchall():
                d = dict(row)
                if d["id"] not in seen:
                    seen.add(d["id"])
                    all_msgs.append(d)

    for tt in TOPIC_TERMS:
        for dt in DEFECT_TERMS:
            cursor.execute(
                f"SELECT * FROM messages WHERE chat_id = ? AND thread_id = 15199 "
                "AND text LIKE ? AND text LIKE ? ORDER BY date",
                (CHAT_ID, f"%{tt}%", f"%{dt}%"),
            )
            for row in cursor.fetchall():
                d = dict(row)
                if d["id"] not in seen:
                    seen.add(d["id"])
                    all_msgs.append(d)

    key_ids = [
        33438, 31482, 31534, 35433, 35140, 35903, 36415, 36529,
        32093, 31481, 30856, 29645, 26627, 32095, 30762, 30961,
        35944, 33813, 35125, 35930, 32133, 36082, 32231, 32229,
        29431, 29432, 32100, 32231, 28091, 27768, 29575, 29582,
        29644, 30109, 29940, 30957, 30762,
    ]
    for kid in key_ids:
        cursor.execute(
            "SELECT * FROM messages WHERE chat_id = ? AND id = ?",
            (CHAT_ID, kid),
        )
        row = cursor.fetchone()
        if row:
            d = dict(row)
            if d["id"] not in seen:
                seen.add(d["id"])
                all_msgs.append(d)

    all_msgs.sort(key=lambda m: m.get("date", ""))

    with open(OUTPUT, "w", encoding="utf-8") as f:
        for msg in all_msgs:
            f.write(json.dumps(msg, ensure_ascii=False) + "\n")

    conn.close()

    summary = {
        "extracted_at": datetime.now().isoformat(),
        "chat_id": CHAT_ID,
        "total_messages": len(all_msgs),
        "date_range": {
            "from": all_msgs[0]["date"] if all_msgs else None,
            "to": all_msgs[-1]["date"] if all_msgs else None,
        },
    }

    print(f"Extracted {len(all_msgs)} messages to {OUTPUT}")
    return summary

if __name__ == "__main__":
    extract()
