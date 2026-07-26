#!/usr/bin/env python3
"""
Extract specialist contacts (phones, @usernames) from acceptance-related messages.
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
OUTPUT = Path(__file__).parent / "acceptance_contacts.json"

PHONE_PATTERN = re.compile(r'(\+7\d{10}|8\d{10})')
USERNAME_PATTERN = re.compile(r'@(\w{3,})')

SPECIALIZATION_KEYWORDS = {
    "приемщик": ["приемщик", "приёмщик", "специалист по приемк", "осмотрщик"],
    "эксперт": ["эксперт", "экспертиз", "строительный эксперт"],
    "технадзор": ["технадзор", "технический надзор"],
}

def detect_specialization(text):
    text_lower = (text or "").lower()
    for spec, keywords in SPECIALIZATION_KEYWORDS.items():
        for kw in keywords:
            if kw in text_lower:
                return spec
    return None

def extract():
    # Load acceptance messages
    messages = []
    with open(ACCEPTANCE_JSONL, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                messages.append(json.loads(line))

    # Build message lookup by ID
    msg_by_id = {m["id"]: m for m in messages}

    # Find contacts in acceptance context
    contacts = []
    seen_phones = set()
    seen_usernames = set()

    for msg in messages:
        text = msg.get("text", "") or ""
        sender = msg.get("sender_name") or f"user_{msg['sender_id']}"

        phones = PHONE_PATTERN.findall(text)
        usernames = USERNAME_PATTERN.findall(text)

        specialization = detect_specialization(text)

        # Extract name from context (simple heuristic)
        name = None
        name_match = re.search(r'([А-Я][а-я]+)\s+([А-Я][а-я]+)', text)
        if name_match:
            name = name_match.group(0)

        for phone in phones:
            full_phone = phone  # Already full number with prefix
            if full_phone not in seen_phones:
                seen_phones.add(full_phone)
                contacts.append({
                    "type": "phone",
                    "value": full_phone,
                    "name": name,
                    "specialization": specialization,
                    "context_snippet": text[:200],
                    "message_id": msg["id"],
                    "date": msg["date"],
                    "mentioned_by": sender,
                    "mentioned_by_id": msg["sender_id"],
                })

        for username in usernames:
            if username.lower() not in seen_usernames:
                seen_usernames.add(username.lower())
                contacts.append({
                    "type": "username",
                    "value": f"@{username}",
                    "name": name,
                    "specialization": specialization,
                    "context_snippet": text[:200],
                    "message_id": msg["id"],
                    "date": msg["date"],
                    "mentioned_by": sender,
                    "mentioned_by_id": msg["sender_id"],
                })

    # Look at reply chains to find contacts in context
    reply_contacts = []
    for msg in messages:
        reply_to = msg.get("reply_to_msg_id")
        if reply_to and reply_to in msg_by_id:
            parent = msg_by_id[reply_to]
            parent_text = (parent.get("text", "") or "")
            child_text = (msg.get("text", "") or "")
            combined = parent_text + " " + child_text

            phones = PHONE_PATTERN.findall(combined)
            usernames = USERNAME_PATTERN.findall(combined)

            specialization = detect_specialization(combined)
            name_match = re.search(r'([А-Я][а-я]+)\s+([А-Я][а-я]+)', combined)
            name = name_match.group(0) if name_match else None

            for phone in phones:
                full_phone = phone
                if full_phone not in seen_phones:
                    seen_phones.add(full_phone)
                    reply_contacts.append({
                        "type": "phone",
                        "value": full_phone,
                        "name": name,
                        "specialization": specialization,
                        "context_snippet": combined[:200],
                        "message_id": msg["id"],
                        "reply_to_msg_id": reply_to,
                        "date": msg["date"],
                        "mentioned_by": f"{parent.get('sender_name')} / {msg.get('sender_name')}",
                        "mentioned_by_id": msg["sender_id"],
                    })

            for username in usernames:
                if username.lower() not in seen_usernames:
                    seen_usernames.add(username.lower())
                    reply_contacts.append({
                        "type": "username",
                        "value": f"@{username}",
                        "name": name,
                        "specialization": specialization,
                        "context_snippet": combined[:200],
                        "message_id": msg["id"],
                        "reply_to_msg_id": reply_to,
                        "date": msg["date"],
                        "mentioned_by": f"{parent.get('sender_name')} / {msg.get('sender_name')}",
                        "mentioned_by_id": msg["sender_id"],
                    })

    # Merge and deduplicate
    all_contacts = contacts + reply_contacts

    output = {
        "extracted_at": datetime.now().isoformat(),
        "chat_id": CHAT_ID,
        "total_contacts": len(all_contacts),
        "phones_found": sum(1 for c in all_contacts if c["type"] == "phone"),
        "usernames_found": sum(1 for c in all_contacts if c["type"] == "username"),
        "contacts": all_contacts,
    }

    with open(OUTPUT, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"Extracted {len(all_contacts)} contacts ({output['phones_found']} phones, {output['usernames_found']} usernames)")
    print(f"Saved to {OUTPUT}")

    for c in all_contacts:
        spec = f" [{c['specialization']}]" if c['specialization'] else ""
        name = f" ({c['name']})" if c['name'] else ""
        print(f"  {c['type']:8s}: {c['value']:25s}{name}{spec}")

    return output

def main():
    extract()

if __name__ == "__main__":
    main()
