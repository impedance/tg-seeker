#!/usr/bin/env python3
"""
Calculate statistical metrics for acceptance topic.
"""

import sqlite3
import json
import re
from pathlib import Path
from collections import Counter, defaultdict
from datetime import datetime

DB_PATH = Path(__file__).parent / "telegram_data.db"
CHAT_ID = -1001816391704
ACCEPTANCE_JSONL = Path(__file__).parent / "acceptance_all.jsonl"
OUTPUT = Path(__file__).parent / "acceptance_stats.json"

CHAT_ID = -1001816391704

KEYWORD_GROUPS = {
    "A_terms": ["приемк", "приёмк", "осмотр", "ключи"],
    "B_defects": ["дефект", "недоделк", "недостатк", "брак", "криво", "трещин", "стяжк", "плитк"],
    "C_specialists": ["эксперт", "экспертиз", "технадзор", "приемщик", "инструмент"],
    "D_legal": ["неустойк", "застройщик", "претензи", "ДДУ", "срок передачи"],
    "E_sections": ["секци", "корпус", "подъезд", "этаж"],
}


def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def stats():
    messages = []
    with open(ACCEPTANCE_JSONL, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    messages.append(json.loads(line))
                except json.JSONDecodeError:
                    continue

    if not messages:
        print("No acceptance messages found. Run extract_acceptance.py first.")
        return

    n = len(messages)
    senders = set(m["sender_id"] for m in messages if m["sender_id"])
    dates = [m["date"] for m in messages if m.get("date")]
    dates.sort()

    # Activity by month
    monthly = Counter()
    for m in messages:
        d = m.get("date", "")
        if d:
            monthly[d[:7]] += 1

    # Activity by day of week
    weekday_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    weekday_counts = Counter()
    for m in messages:
        d = m.get("date", "")
        if d:
            try:
                dt = datetime.fromisoformat(d.replace("Z", "+00:00"))
                weekday_counts[weekday_names[dt.weekday()]] += 1
            except (ValueError, IndexError):
                pass

    # Top active users
    user_counts = Counter()
    for m in messages:
        sid = m.get("sender_id")
        if sid:
            user_counts[sid] += 1

    top_users = []
    for sid, count in user_counts.most_common(20):
        name = next(
            (m["sender_name"] for m in messages if m.get("sender_id") == sid and m.get("sender_name")),
            f"user_{sid}",
        )
        top_users.append({
            "sender_id": sid,
            "sender_name": name,
            "message_count": count,
        })

    # Media distribution
    media_types = Counter()
    for m in messages:
        mt = m.get("media_type")
        if mt:
            media_types[mt] += 1

    # Keyword frequency across all messages
    keyword_freq = Counter()
    for m in messages:
        text = (m.get("text", "") or "").lower()
        words = re.findall(r'\b[а-яa-z]{4,}\b', text)
        for w in words:
            keyword_freq[w] += 1

    top_keywords = dict(keyword_freq.most_common(30))

    # Keyword group distribution
    group_distribution = {}
    for group_name, keywords in KEYWORD_GROUPS.items():
        group_msg_ids = set()
        for kw in keywords:
            for m in messages:
                text = (m.get("text", "") or "").lower()
                if kw.lower() in text:
                    group_msg_ids.add(m["id"])
        group_distribution[group_name] = len(group_msg_ids)

    # Section/corpus mentions
    section_pattern = re.compile(r'(?:секци[яюи]|корпус|подъезд)\s*(\d+)', re.IGNORECASE)
    section_mentions = Counter()
    for m in messages:
        text = m.get("text", "") or ""
        for match in section_pattern.finditer(text):
            section_mentions[match.group(0)] += 1

    # Status mentions
    status_counts = {
        "принял/приняла": sum(1 for m in messages if re.search(r'принял\w*\s', (m.get("text","")or"").lower())),
        "не принял": sum(1 for m in messages if re.search(r'не принял\w*', (m.get("text","")or"").lower())),
        "в процессе": sum(1 for m in messages if re.search(r'в процессе|жд\w+\s+приемк', (m.get("text","")or"").lower())),
    }

    defect_categories = compute_defect_categories(messages)

    result = {
        "generated_at": datetime.now().isoformat(),
        "chat_id": CHAT_ID,
        "total_messages": n,
        "unique_senders": len(senders),
        "date_range": {
            "from": dates[0] if dates else None,
            "to": dates[-1] if dates else None,
        },
        "messages_with_media": sum(1 for m in messages if m.get("media_type")),
        "media_by_type": dict(media_types),
        "activity_by_month": dict(sorted(monthly.items())),
        "activity_by_weekday": dict(weekday_counts),
        "top_users": top_users,
        "top_keywords": top_keywords,
        "keyword_group_distribution": group_distribution,
        "section_mentions": dict(section_mentions.most_common(20)),
        "status_mentions": status_counts,
        "defect_categories": defect_categories,
    }

    with open(OUTPUT, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)

    print(f"Statistics saved to {OUTPUT}")
    print(f"  Messages: {n}")
    print(f"  Unique senders: {len(senders)}")
    print(f"  Date range: {dates[0][:10]} to {dates[-1][:10]}")
    print(f"  Media messages: {result['messages_with_media']}")
    print(f"  Keyword groups: {group_distribution}")
    print(f"  Status: {status_counts}")
    return result


def compute_defect_categories(messages):
    categories = {
        "Стены/потолок (трещины, неровности)": 0,
        "Окна/двери (царапины, перекосы)": 0,
        "Стяжка/пол (трещины, неровности)": 0,
        "Электрика (розетки, щиток)": 0,
        "Сантехника/трубы/отопление": 0,
        "Плитка/отделка": 0,
        "Вентиляция": 0,
    }
    patterns = {
        "Стены/потолок (трещины, неровности)": [r'стен[ыа]', r'потолк', r'трещин', r'неровн', r'штукатур', r'шпакл'],
        "Окна/двери (царапины, перекосы)": [r'окн[ао]', r'двер', r'подокон', r'стеклопак', r'балкон'],
        "Стяжка/пол (трещины, неровности)": [r'стяжк', r'пол[ао]', r'трещин.*пол'],
        "Электрика (розетки, щиток)": [r'розетк', r'электрик', r'щиток', r'автомат', r'провод', r'узо'],
        "Сантехника/трубы/отопление": [r'труб[аы]', r'вод[аы]', r'отоплени', r'радиатор', r'канализ', r'санузел', r'стояк'],
        "Плитка/отделка": [r'плитк', r'керам', r'фарфор', r'отделк'],
        "Вентиляция": [r'вентиляци', r'вытяжк', r'душник', r'вентканал'],
    }

    for m in messages:
        text = (m.get("text", "") or "").lower()
        for cat, pats in patterns.items():
            for p in pats:
                if re.search(p, text):
                    categories[cat] += 1
                    break

    return categories


def main():
    stats()


if __name__ == "__main__":
    main()
