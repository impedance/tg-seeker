#!/usr/bin/env python3
"""
Build structured specialist profiles from contacts and acceptance messages.
"""

import json
import re
from pathlib import Path
from collections import defaultdict, Counter
from datetime import datetime

ACCEPTANCE_JSONL = Path(__file__).parent / "acceptance_all.jsonl"
CONTACTS_JSON = Path(__file__).parent / "acceptance_contacts.json"
OUTPUT = Path(__file__).parent / "acceptance_specialists.json"

KNOWN_SPECIALISTS_RAW = [
    {
        "name": "Андрей",
        "contact": "+7-905-131-98-41",
        "specialization": "юрист",
        "pricing": "~10-15% от взысканного",
        "note": "скажите от Чупана",
        "keywords": ["+79051319841", "Андрей", "от Чупана"],
    },
    {
        "name": "Алексей",
        "contact": None,
        "specialization": "приемка + юр.сопровождение",
        "pricing": "скидка 10-15%",
        "note": "500+ дел",
        "keywords": ["Алексей", "500 успешных дел"],
    },
    {
        "name": "Ольга",
        "contact": "+7-916-033-64-26",
        "specialization": "юрист",
        "pricing": "фикс (половина до, половина после)",
        "note": None,
        "keywords": ["+79160336426", "Ольга"],
    },
    {
        "name": "Наталья Полякова",
        "contact": "@polyakova_n_urist",
        "specialization": "юрист (неустойки)",
        "pricing": "35 000₽ фикс под ключ",
        "note": "самый упоминаемый",
        "keywords": ["@polyakova_n_urist", "Наталья", "Полякова"],
    },
    {
        "name": "Илья Перунов",
        "contact": "+7-916-739-8662",
        "specialization": "юрист (неустойки, суды)",
        "pricing": "45 000₽ фикс сразу",
        "note": "проверенный, есть исполнительные листы",
        "keywords": ["Перунов", "+79167398662"],
    },
    {
        "name": "Андрей Филин",
        "contact": "+7-916-423-1984",
        "specialization": "юрист (к.ю.н., ДДУ)",
        "pricing": None,
        "note": "к.ю.н., опыт в ДДУ",
        "keywords": ["Филин", "+79164231984"],
    },
    {
        "name": "Ирина",
        "contact": None,
        "specialization": "юрист (неустойки)",
        "pricing": None,
        "note": "Никулинский суд",
        "keywords": ["Ирина"],
    },
]


def build():
    messages = []
    with open(ACCEPTANCE_JSONL, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    messages.append(json.loads(line))
                except json.JSONDecodeError:
                    continue

    contacts_data = {"contacts": []}
    try:
        with open(CONTACTS_JSON, "r", encoding="utf-8") as f:
            contacts_data = json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        pass

    specialists = []
    for raw in KNOWN_SPECIALISTS_RAW:
        matching_msgs = []
        seen_ids = set()
        for kw in raw["keywords"]:
            for m in messages:
                text = (m.get("text", "") or "").lower()
                if kw.lower() in text and m["id"] not in seen_ids:
                    seen_ids.add(m["id"])
                    matching_msgs.append(m)

        recommenders = list(set(
            m.get("sender_name") or f"user_{m['sender_id']}"
            for m in matching_msgs
            if m.get("sender_id")
        ))

        positive_reviews = []
        negative_reviews = []
        for m in matching_msgs:
            text = m.get("text", "") or ""
            lower = text.lower()
            if any(w in lower for w in ["спасиб", "рекоменд", "хорош", "помог", "отличн"]):
                positive_reviews.append(text[:200])
            elif any(w in lower for w in ["не совету", "плох", "обма", "груб"]):
                negative_reviews.append(text[:200])

        contacts_from_data = [
            c for c in contacts_data.get("contacts", [])
            if any(kw.lower() in str(c.get("context_snippet", "")).lower() for kw in raw["keywords"])
        ]

        first_mention = min((m["date"] for m in matching_msgs), default=None)
        last_mention = max((m["date"] for m in matching_msgs), default=None)

        specialist = {
            "name": raw["name"],
            "contact": raw["contact"],
            "specialization": raw["specialization"],
            "pricing": raw["pricing"],
            "note": raw["note"],
            "mention_count": len(matching_msgs),
            "first_mention": first_mention,
            "last_mention": last_mention,
            "recommended_by": recommenders[:10],
            "reviews": {
                "positive": positive_reviews[:3],
                "negative": negative_reviews[:3],
            },
            "contacts_found": contacts_from_data[:3],
            "key_messages": [
                {
                    "id": m["id"],
                    "date": m["date"],
                    "sender": m.get("sender_name"),
                    "text": (m.get("text", "") or "")[:200],
                }
                for m in sorted(matching_msgs, key=lambda x: x.get("date", ""), reverse=True)[:5]
            ],
        }
        specialists.append(specialist)

    # Extract new specialists from contacts that aren't in the known list
    known_keywords = set()
    for s in KNOWN_SPECIALISTS_RAW:
        for kw in s["keywords"]:
            known_keywords.add(kw.lower())

    # Find contacts that might be new specialists
    new_candidates = []
    for c in contacts_data.get("contacts", []):
        snippet = c.get("context_snippet", "") or ""
        if not any(kw in snippet.lower() for kw in known_keywords):
            if c.get("name") or c.get("specialization"):
                new_candidates.append(c)

    output = {
        "generated_at": datetime.now().isoformat(),
        "total_specialists": len(specialists),
        "new_candidates_found": len(new_candidates),
        "specialists": specialists,
        "new_candidates": new_candidates[:10],
    }

    with open(OUTPUT, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"Specialist profiles saved to {OUTPUT}")
    print(f"  Known specialists: {len(specialists)}")
    print(f"  New candidates: {len(new_candidates)}")
    for s in specialists:
        print(f"  {s['name']:20s} — {s['mention_count']:3d} mentions, pricing: {s['pricing'] or '—'}")

    return output


def main():
    build()


if __name__ == "__main__":
    main()
