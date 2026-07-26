#!/usr/bin/env python3
"""
Build structured owner profiles from acceptance messages.
"""

import json
from pathlib import Path
from datetime import datetime

ACCEPTANCE_JSONL = Path(__file__).parent / "acceptance_all.jsonl"
OWNERS_JSON = Path(__file__).parent / "acceptance_owners.json"
OUTPUT = Path(__file__).parent / "acceptance_owner_profiles.json"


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

    owners_data = {"owners": []}
    try:
        with open(OWNERS_JSON, "r", encoding="utf-8") as f:
            owners_data = json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        pass

    # Enhance each owner profile with more details from raw messages
    msg_by_id = {m["id"]: m for m in messages}
    owner_profiles = []

    for owner in owners_data.get("owners", []):
        sid = owner["sender_id"]
        owner_msgs = [m for m in messages if m.get("sender_id") == sid]

        profile = {
            "sender_id": sid,
            "sender_name": owner["sender_name"],
            "message_count": owner["message_count"],
            "has_experience_story": owner["has_experience_story"],
            "sections": owner["sections"],
            "floors": owner["floors"],
            "status": owner["status"],
            "defects_mentioned": owner["defects_mentioned"],
            "recommendations": owner["recommendations"],
            "sentiment": owner["sentiment"],
            "date_first_active": min((m.get("date", "") for m in owner_msgs), default=None),
            "date_last_active": max((m.get("date", "") for m in owner_msgs), default=None),
            "media_count": sum(1 for m in owner_msgs if m.get("media_type")),
            "key_messages": owner["key_messages"],
        }
        owner_profiles.append(profile)

    # Get top-20 authors even if not matched by experience script
    from collections import Counter
    sender_counts = Counter(m["sender_id"] for m in messages if m.get("sender_id"))
    existing_ids = set(o["sender_id"] for o in owner_profiles)
    for sid, count in sender_counts.most_common(20):
        if sid not in existing_ids:
            name = next(
                (m["sender_name"] for m in messages if m.get("sender_id") == sid and m.get("sender_name")),
                f"user_{sid}",
            )
            owner_msgs = [m for m in messages if m.get("sender_id") == sid]
            profile = {
                "sender_id": sid,
                "sender_name": name,
                "message_count": count,
                "has_experience_story": False,
                "sections": [],
                "floors": [],
                "status": "unknown",
                "defects_mentioned": [],
                "recommendations": [],
                "sentiment": "neutral",
                "date_first_active": min((m.get("date", "") for m in owner_msgs), default=None),
                "date_last_active": max((m.get("date", "") for m in owner_msgs), default=None),
                "media_count": sum(1 for m in owner_msgs if m.get("media_type")),
                "key_messages": [
                    {
                        "id": m["id"],
                        "date": m["date"],
                        "text": (m.get("text", "") or "")[:200],
                    }
                    for m in owner_msgs[:3]
                ],
            }
            owner_profiles.append(profile)

    output = {
        "generated_at": datetime.now().isoformat(),
        "total_profiles": len(owner_profiles),
        "profiles": owner_profiles,
    }

    with open(OUTPUT, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"Owner profiles saved to {OUTPUT}")
    print(f"  Total profiles: {len(owner_profiles)}")
    statuses = {}
    for p in owner_profiles:
        s = p["status"]
        statuses[s] = statuses.get(s, 0) + 1
    print(f"  Statuses: {statuses}")
    return output


def main():
    build()


if __name__ == "__main__":
    main()
