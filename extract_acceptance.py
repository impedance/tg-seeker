#!/usr/bin/env python3
"""
Extract all acceptance-related messages from the database
using keyword groups A-E and save to JSONL.
"""

import sqlite3
import json
import sys
from pathlib import Path
from datetime import datetime

DB_PATH = Path(__file__).parent / "telegram_data.db"
CHAT_ID = -1001816391704
OUTPUT = Path(__file__).parent / "acceptance_all.jsonl"

KEYWORD_GROUPS = {
    "A_terms": [
        "приемк", "приёмк", "принять квартиру", "принимать квартиру",
        "акт приема", "акт приёма", "акт приема-передачи",
        "осмотр", "осмотр квартиры", "смотровая",
        "ключи", "выдача ключей", "получить ключи",
    ],
    "B_defects": [
        "дефект", "недоделк", "недостатк", "брак",
        "криво", "неровно", "трещин", "пятн", "щел", "зазор",
        "строительн", "отделк", "ремонт",
        "стяжк", "плитк", "окн", "двер", "стен", "потолок",
        "вентиляци", "розетк", "электрик", "вод", "отоплени", "труб", "стояк",
    ],
    "C_specialists": [
        "эксперт", "экспертиз", "строительный эксперт",
        "технадзор", "технический надзор",
        "приемщик", "приёмщик", "специалист по приемк",
        "инструмент", "лазерный", "уровен", "дальномер", "тепловизор",
        "чек-лист", "checklist", "что проверять", "как принимать",
    ],
    "D_legal": [
        "неустойк", "застройщик", "претензи", "ДДУ",
        "срок передачи", "просрочк",
        "подписание акта",
    ],
    "E_sections": [
        "секци", "корпус", "подъезд", "этаж",
        "1 корпус", "2 корпус", "3 корпус",
        "секция 1", "секция 2", "секция 3", "секция 4",
    ],
}

def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def search_keyword(cursor, keyword, chat_id):
    cursor.execute(
        "SELECT * FROM messages WHERE chat_id = ? AND text LIKE ? ORDER BY date",
        (chat_id, f"%{keyword}%"),
    )
    return [dict(row) for row in cursor.fetchall()]

def extract():
    conn = get_conn()
    cursor = conn.cursor()

    seen_ids = set()
    all_messages = []
    group_counts = {}

    for group_name, keywords in KEYWORD_GROUPS.items():
        group_msgs = []
        for kw in keywords:
            msgs = search_keyword(cursor, kw, CHAT_ID)
            for msg in msgs:
                if msg["id"] not in seen_ids:
                    seen_ids.add(msg["id"])
                    all_messages.append(msg)
                    group_msgs.append(msg)
        group_counts[group_name] = len(group_msgs)
        print(f"  {group_name}: {len(group_msgs)} messages")

    # Sort by date
    all_messages.sort(key=lambda m: m.get("date", ""))

    # Save to JSONL
    with open(OUTPUT, "w", encoding="utf-8") as f:
        for msg in all_messages:
            f.write(json.dumps(msg, ensure_ascii=False) + "\n")

    conn.close()

    summary = {
        "extracted_at": datetime.now().isoformat(),
        "chat_id": CHAT_ID,
        "total_messages": len(all_messages),
        "unique_senders": len(set(m["sender_id"] for m in all_messages if m["sender_id"])),
        "date_range": {
            "from": all_messages[0]["date"] if all_messages else None,
            "to": all_messages[-1]["date"] if all_messages else None,
        },
        "group_counts": group_counts,
    }

    summary_path = Path(__file__).parent / "acceptance_extract_summary.json"
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)

    print(f"\nTotal unique messages: {len(all_messages)}")
    print(f"Unique senders: {summary['unique_senders']}")
    print(f"Saved to {OUTPUT}")
    return summary

def main():
    print("Extracting acceptance-related messages...")
    extract()

if __name__ == "__main__":
    main()
