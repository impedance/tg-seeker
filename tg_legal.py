#!/usr/bin/env python3
"""
Lawyer extraction & analysis for Telegram chat data.
Extracts structured lawyer info from messages and tracks mentions.
"""

import sqlite3
import json
import sys
import re
from pathlib import Path
from datetime import datetime

DB_PATH = Path(__file__).parent / "telegram_data.db"

KNOWN_LAWYERS = {
    "Андрей": {
        "contact": "+7-905-131-98-41",
        "pricing": "10-15% от взысканного",
        "note": "скажите от Чупана",
        "keywords": ["+79051319841", "Андрей", "от Чупана"],
    },
    "Алексей": {
        "contact": None,
        "pricing": "скидка 10-15%",
        "note": "приёмка + юр. сопровождение, 500+ дел",
        "keywords": ["Алексей", "500 успешных дел"],
    },
    "Ольга": {
        "contact": "+7-916-033-64-26",
        "pricing": "фикс (половина до, после)",
        "note": None,
        "keywords": ["+79160336426", "Ольга"],
    },
    "Наталья Полякова": {
        "contact": "@polyakova_n_urist",
        "pricing": "35 000₽ фикс под ключ",
        "note": "самый упоминаемый, неустойки",
        "keywords": ["@polyakova_n_urist", "Наталья", "Полякова"],
    },
    "Илья Перунов": {
        "contact": "+7-916-739-8662",
        "pricing": "45 000₽ фикс сразу",
        "note": "проверенный, есть исполнительные листы",
        "keywords": ["Перунов", "+79167398662"],
    },
    "Андрей Филин": {
        "contact": "+7-916-423-1984",
        "pricing": None,
        "note": "к.ю.н., опыт в ДДУ",
        "keywords": ["Филин", "+79164231984"],
    },
    "Ирина": {
        "contact": None,
        "pricing": None,
        "note": "специалист по неустойкам, Никулинский суд",
        "keywords": ["Ирина"],
    },
}


def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def count_mentions(cursor, keyword):
    cursor.execute(
        "SELECT COUNT(*) FROM messages WHERE text LIKE ?",
        (f"%{keyword}%",),
    )
    return cursor.fetchone()[0]


def extract():
    """Extract structured lawyer data from the database"""
    conn = get_conn()
    cursor = conn.cursor()

    results = []
    for name, info in KNOWN_LAWYERS.items():
        total_mentions = 0
        matching_msgs = set()
        for kw in info["keywords"]:
            cursor.execute(
                "SELECT id, date, sender_name, substr(text,1,300) as snippet FROM messages WHERE text LIKE ? ORDER BY date DESC LIMIT 20",
                (f"%{kw}%",),
            )
            for row in cursor.fetchall():
                if row["id"] not in matching_msgs:
                    matching_msgs.add(row["id"])
                    total_mentions += 1

        results.append({
            "name": name,
            "contact": info["contact"],
            "pricing": info["pricing"],
            "note": info["note"],
            "mentions": total_mentions,
        })

    conn.close()

    output = {
        "extracted_at": datetime.now().isoformat(),
        "lawyers": results,
        "total_mentions": sum(r["mentions"] for r in results),
    }

    out_path = Path(__file__).parent / "lawyers_extracted.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"Extracted {len(results)} lawyers to {out_path}")
    for r in results:
        print(f"  {r['name']:20s} — {r['mentions']:3d} mentions, contact: {r['contact'] or '—'}")
    return output


def list_lawyers():
    """Show all known lawyers with mention counts"""
    conn = get_conn()
    cursor = conn.cursor()

    total = count_mentions(cursor, "юрист") + count_mentions(cursor, "адвокат")

    print(f"\n{'Lawyer':20s} {'Mentions':>8s} {'Contact':25s} {'Note':s}")
    print("-" * 80)

    for name, info in KNOWN_LAWYERS.items():
        mentions = 0
        seen = set()
        for kw in info["keywords"]:
            cursor.execute(
                "SELECT id FROM messages WHERE text LIKE ?",
                (f"%{kw}%",),
            )
            for row in cursor.fetchall():
                if row["id"] not in seen:
                    seen.add(row["id"])
                    mentions += 1

        contact = info["contact"] or "—"
        note = info["note"] or ""
        print(f"{name:20s} {mentions:>8d} {contact:25s} {note:s}")

    print("-" * 80)
    cursor.execute(
        "SELECT COUNT(*) FROM messages \
         WHERE chat_id = -1001816391704 \
         AND (text LIKE '%юрист%' OR text LIKE '%адвокат%')"
    )
    total_lawyer_msgs = cursor.fetchone()[0]
    print(f"{'Total "юрист/адвокат" msgs':20s} {total_lawyer_msgs:>8d}")
    conn.close()


def mentions(name):
    """Show messages mentioning a specific lawyer"""
    if name not in KNOWN_LAWYERS:
        print(f"Unknown lawyer: {name}")
        print(f"Known: {', '.join(KNOWN_LAWYERS.keys())}")
        return

    conn = get_conn()
    cursor = conn.cursor()
    info = KNOWN_LAWYERS[name]

    seen = set()
    for kw in info["keywords"]:
        cursor.execute(
            "SELECT id, date, sender_name, text FROM messages \
             WHERE text LIKE ? ORDER BY date DESC LIMIT 30",
            (f"%{kw}%",),
        )
        for row in cursor.fetchall():
            if row["id"] not in seen:
                seen.add(row["id"])
                print(f"\n[{row['date']}] {row['sender_name']}:")
                print(f"  {row['text'][:300]}")

    conn.close()
    print(f"\n— {len(seen)} messages mentioning {name}")


def stats():
    """Show overall statistics about legal discussions"""
    conn = get_conn()
    cursor = conn.cursor()

    terms = {
        "юрист/адвокат": "юрист%' OR text LIKE '%адвокат",
        "суд": "суд%' OR text LIKE '%суда%' OR text LIKE '%судебн",
        "иск": "иск",
        "неустойка": "неустойк",
        "претензия": "претенз",
        "застройщик": "застройщик",
    }

    print(f"\nLegal keyword frequency in chat:")
    print(f"{'Term':20s} {'Count':>6s}")
    print("-" * 28)

    for label, pattern in terms.items():
        cursor.execute(
            f"SELECT COUNT(*) FROM messages \
             WHERE chat_id = -1001816391704 \
             AND (text LIKE '%{pattern}%')"
        )
        count = cursor.fetchone()[0]
        print(f"{label:20s} {count:>6d}")

    print()
    list_lawyers()

    cursor.execute(
        "SELECT sender_id, COUNT(*) as cnt FROM messages \
         WHERE chat_id = -1001816391704 \
         AND (text LIKE '%юрист%' OR text LIKE '%адвокат%') \
         GROUP BY sender_id ORDER BY cnt DESC LIMIT 5"
    )
    print(f"\nTop 5 users discussing lawyers:")
    for row in cursor.fetchall():
        print(f"  sender_id={row['sender_id']:>10d} — {row['cnt']} msgs")

    conn.close()


def main():
    if len(sys.argv) < 2:
        print("Usage:")
        print("  python3 tg_legal.py list           — Show known lawyers with stats")
        print("  python3 tg_legal.py extract        — Extract lawyer data to JSON")
        print("  python3 tg_legal.py mentions <имя> — Show messages mentioning a lawyer")
        print("  python3 tg_legal.py stats          — Legal discussion statistics")
        print()
        print(f"Known lawyers: {', '.join(KNOWN_LAWYERS.keys())}")
        sys.exit(1)

    command = sys.argv[1]

    if command == "list":
        list_lawyers()
    elif command == "extract":
        extract()
    elif command == "mentions" and len(sys.argv) > 2:
        mentions(sys.argv[2])
    elif command == "stats":
        stats()
    else:
        print(f"Unknown command: {command}")
        sys.exit(1)


if __name__ == "__main__":
    main()
