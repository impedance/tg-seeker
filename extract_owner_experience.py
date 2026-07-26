#!/usr/bin/env python3
"""
Extract owner experience messages from acceptance discussions.
Finds personal stories, groups by sender, links to sections/corps.
"""

import sqlite3
import json
import re
from pathlib import Path
from collections import defaultdict
from datetime import datetime

DB_PATH = Path(__file__).parent / "telegram_data.db"
CHAT_ID = -1001816391704
ACCEPTANCE_JSONL = Path(__file__).parent / "acceptance_all.jsonl"
OUTPUT = Path(__file__).parent / "acceptance_owners.json"

EXPERIENCE_PATTERNS = [
    r'я принимал',
    r'я принял',
    r'я была на приемк',
    r'мой осмотр',
    r'я осматривал',
    r'я была на осмотр',
    r'я прошёл приемк',
    r'я прошла приемк',
    r'у меня приемк',
    r'моя приёмк',
    r'мы принимал',
    r'мы принял',
    r'у нас приемк',
    r'наша квартир',
]

SECTION_PATTERN = re.compile(r'(?:секци[яюи]|корпус|подъезд)\s*(\d+)', re.IGNORECASE)
FLOOR_PATTERN = re.compile(r'(?:этаж)\s*(\d+)', re.IGNORECASE)
STATUS_ACCEPTED = re.compile(r'(?:принял|приняла|прошёл|прошла|подписал)\s*(?:акт|квартиру|приемк)', re.IGNORECASE)
STATUS_REJECTED = re.compile(r'(?:не принял|не приняла|отказал)|(?:дефект|недоделк|брак)\s*(?:много|куч|сплошн)', re.IGNORECASE)


def extract():
    messages = []
    with open(ACCEPTANCE_JSONL, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                messages.append(json.loads(line))
            except json.JSONDecodeError:
                continue

    sender_msgs = defaultdict(list)
    for msg in messages:
        sid = msg.get("sender_id")
        if sid:
            sender_msgs[sid].append(msg)

    owners = []
    for sid, msgs in sorted(sender_msgs.items(), key=lambda x: len(x[1]), reverse=True):
        sender_name = msgs[0].get("sender_name") or f"user_{sid}"
        all_text = " ".join((m.get("text", "") or "") for m in msgs).lower()

        has_experience = any(re.search(p, all_text, re.IGNORECASE) for p in EXPERIENCE_PATTERNS)
        if not has_experience and len(msgs) < 3:
            continue

        sections = set()
        floors = set()
        for m in msgs:
            text = m.get("text", "") or ""
            for match in SECTION_PATTERN.finditer(text):
                sections.add(match.group(0))
            for match in FLOOR_PATTERN.finditer(text):
                floors.add(match.group(0))

        status = "unknown"
        if re.search(STATUS_ACCEPTED, all_text):
            status = "accepted"
        if re.search(STATUS_REJECTED, all_text):
            status = "rejected_with_issues"
        if "еще не" in all_text or "ещё не" in all_text or "в процессе" in all_text or "жду" in all_text:
            if status == "unknown":
                status = "in_progress"

        defects = []
        defect_keywords = [
            "дефект", "недоделк", "недостатк", "брак", "криво", "неровно",
            "трещин", "щел", "зазор", "пятн", "стяжк", "плитк",
            "окн", "двер", "стен", "потолок", "розетк", "труб",
        ]
        for m in msgs:
            text = (m.get("text", "") or "").lower()
            for kw in defect_keywords:
                if kw in text:
                    snippet = (m.get("text", "") or "")[:150]
                    if snippet not in defects:
                        defects.append(snippet)

        recommendations = []
        phone_pattern = re.compile(r'(\+7\d{10}|8\d{10})')
        username_pattern = re.compile(r'@(\w{3,})')
        for m in msgs:
            text = m.get("text", "") or ""
            phones = phone_pattern.findall(text)
            usernames = username_pattern.findall(text)
            for p in phones:
                recommendations.append(p)
            for u in usernames:
                recommendations.append(f"@{u}")

        positive_words = ["нормальн", "хорош", "отличн", "довол", "спасиб", "принял"]
        negative_words = ["ужас", "плох", "кошмар", "разочарован", "обман", "брак", "дефект"]
        pos_score = sum(1 for w in positive_words if w in all_text)
        neg_score = sum(1 for w in negative_words if w in all_text)
        if pos_score > neg_score:
            sentiment = "positive"
        elif neg_score > pos_score:
            sentiment = "negative"
        else:
            sentiment = "neutral"

        owner = {
            "sender_id": sid,
            "sender_name": sender_name,
            "message_count": len(msgs),
            "has_experience_story": has_experience,
            "sections": list(sections) if sections else [],
            "floors": list(floors) if floors else [],
            "status": status,
            "defects_mentioned": defects[:5],
            "recommendations": list(set(recommendations))[:5],
            "sentiment": sentiment,
            "key_messages": [
                {
                    "id": m["id"],
                    "date": m["date"],
                    "text": (m.get("text", "") or "")[:200],
                }
                for m in msgs[:5]
            ],
        }
        owners.append(owner)

    output = {
        "extracted_at": datetime.now().isoformat(),
        "chat_id": CHAT_ID,
        "total_owners": len(owners),
        "with_experience": sum(1 for o in owners if o["has_experience_story"]),
        "by_status": {
            "accepted": sum(1 for o in owners if o["status"] == "accepted"),
            "rejected_with_issues": sum(1 for o in owners if o["status"] == "rejected_with_issues"),
            "in_progress": sum(1 for o in owners if o["status"] == "in_progress"),
            "unknown": sum(1 for o in owners if o["status"] == "unknown"),
        },
        "owners": owners,
    }

    with open(OUTPUT, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"Extracted {len(owners)} owners ({output['with_experience']} with experience stories)")
    print(f"Status: {output['by_status']}")
    print(f"Saved to {OUTPUT}")
    return output


def main():
    extract()


if __name__ == "__main__":
    main()
