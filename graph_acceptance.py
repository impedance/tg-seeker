#!/usr/bin/env python3
"""
Build social graph of acceptance discussions.
Finds hub, bridge, and expert nodes based on reply patterns.
"""

import json
import re
from pathlib import Path
from collections import defaultdict, Counter
from datetime import datetime

ACCEPTANCE_JSONL = Path(__file__).parent / "acceptance_all.jsonl"
OUTPUT = Path(__file__).parent / "acceptance_graph.json"

LEGAL_PATTERNS = [
    r'статья\s*\d+', r'закон', r'пункт', r'п\.\d+', r'ч\.\d+',
    r'по закону', r'согласно', r'норма', r'право', r'судебн',
    r'иск', r'претенз', r'неустойк',
]

TECH_PATTERNS = [
    r'стяжк', r'плитк', r'вентиляци', r'розетк', r'электрик',
    r'отоплени', r'труб', r'стояк', r'тепловизор', r'дальномер',
    r'уровен', r'лазерн',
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

    msg_by_id = {m["id"]: m for m in messages}

    # Build reply graph
    reply_graph = defaultdict(lambda: {"out": defaultdict(int), "in": defaultdict(int)})

    for msg in messages:
        sender = msg.get("sender_id")
        reply_to = msg.get("reply_to_msg_id")
        if sender and reply_to and reply_to in msg_by_id:
            target = msg_by_id[reply_to].get("sender_id")
            if target and target != sender:
                reply_graph[sender]["out"][target] += 1
                reply_graph[target]["in"][sender] += 1

    # Node metrics
    nodes = {}
    all_senders = set()
    for msg in messages:
        sid = msg.get("sender_id")
        if sid:
            all_senders.add(sid)

    for sid in all_senders:
        name = next(
            (m["sender_name"] for m in messages if m.get("sender_id") == sid and m.get("sender_name")),
            f"user_{sid}",
        )
        total_msgs = sum(1 for m in messages if m.get("sender_id") == sid)
        replies_in = sum(reply_graph[sid]["in"].values()) if sid in reply_graph else 0
        replies_out = sum(reply_graph[sid]["out"].values()) if sid in reply_graph else 0

        # Count unique neighbors
        unique_replied_to = len(reply_graph[sid]["out"]) if sid in reply_graph else 0
        unique_replied_by = len(reply_graph[sid]["in"]) if sid in reply_graph else 0
        degree = unique_replied_to + unique_replied_by

        # Detect expertise
        user_text = " ".join(
            (m.get("text", "") or "").lower()
            for m in messages
            if m.get("sender_id") == sid
        )
        legal_score = sum(1 for p in LEGAL_PATTERNS if re.search(p, user_text))
        tech_score = sum(1 for p in TECH_PATTERNS if re.search(p, user_text))

        node_type = "participant"
        if legal_score >= 3:
            node_type = "legal_expert"
        elif tech_score >= 3:
            node_type = "tech_expert"
        if replies_in >= 5 and degree >= 3:
            node_type = "hub"
        if unique_replied_to >= 5 and unique_replied_by >= 3:
            node_type = "bridge"

        nodes[str(sid)] = {
            "id": sid,
            "name": name,
            "message_count": total_msgs,
            "replies_in": replies_in,
            "replies_out": replies_out,
            "unique_replied_to": unique_replied_to,
            "unique_replied_by": unique_replied_by,
            "degree": degree,
            "legal_expertise_score": legal_score,
            "tech_expertise_score": tech_score,
            "node_type": node_type,
        }

    # Build edges
    edges = []
    seen_edges = set()
    for sid, data in reply_graph.items():
        for target, count in data["out"].items():
            edge_key = tuple(sorted([sid, target]))
            if edge_key not in seen_edges:
                seen_edges.add(edge_key)
                edges.append({
                    "source": sid,
                    "target": target,
                    "weight": count,
                })

    # Identify hubs (most replied-to), bridges (connect different groups), experts
    hubs = sorted(
        [n for n in nodes.values() if n["replies_in"] >= 3],
        key=lambda x: x["replies_in"],
        reverse=True,
    )[:10]

    bridges = sorted(
        [n for n in nodes.values() if n["unique_replied_to"] >= 3 and n["unique_replied_by"] >= 2],
        key=lambda x: x["degree"],
        reverse=True,
    )[:10]

    experts = sorted(
        [n for n in nodes.values() if n["legal_expertise_score"] >= 2 or n["tech_expertise_score"] >= 2],
        key=lambda x: x["legal_expertise_score"] + x["tech_expertise_score"],
        reverse=True,
    )[:10]

    output = {
        "generated_at": datetime.now().isoformat(),
        "total_nodes": len(nodes),
        "total_edges": len(edges),
        "nodes": nodes,
        "edges": edges,
        "hubs": hubs,
        "bridges": bridges,
        "experts": experts,
        "summary": {
            "total_participants": len(nodes),
            "total_interactions": len(edges),
            "hub_count": len(hubs),
            "bridge_count": len(bridges),
            "expert_count": len(experts),
        },
    }

    with open(OUTPUT, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"Social graph saved to {OUTPUT}")
    print(f"  Nodes: {len(nodes)}, Edges: {len(edges)}")
    print(f"  Hubs: {len(hubs)}, Bridges: {len(bridges)}, Experts: {len(experts)}")

    if hubs:
        print(f"\nTop Hubs (most replied-to):")
        for h in hubs[:5]:
            print(f"  {h['name']:20s} — {h['replies_in']} replies in")

    if experts:
        print(f"\nTop Experts:")
        for e in experts[:5]:
            print(f"  {e['name']:20s} — legal:{e['legal_expertise_score']} tech:{e['tech_expertise_score']}")

    return output


def main():
    build()


if __name__ == "__main__":
    main()
