# Acceptance Analysis (apartment acceptance)

Full pipeline: extract, process and visualize all messages about apartment acceptance.

```bash
make acceptance-all             # Full cycle: sync → extract → HTML dashboard
make acceptance-process         # No sync, just process existing data
make acceptance-dashboard       # Regenerate HTML dashboard only
make acceptance-extract         # Extract messages from DB → acceptance_all.jsonl
make acceptance-contacts        # Specialist contacts (phones, @usernames)
make acceptance-owners          # Owner experience stories
make acceptance-stats           # Statistics → acceptance_stats.json
make acceptance-graph           # Social graph → acceptance_graph.json
make acceptance-specialists     # Specialist profiles
make acceptance-profiles        # Owner profiles
make acceptance-concrete-checklist # Concrete acceptance checklist
```

## Output files

| File | Contents |
|------|----------|
| `acceptance_all.jsonl` | All messages with acceptance-related keywords |
| `acceptance_contacts.json` | Extracted phones and @usernames in acceptance context |
| `acceptance_owners.json` | Owner stories: status, section, defects |
| `acceptance_stats.json` | Metrics (monthly activity, top keywords) |
| `acceptance_graph.json` | Social-graph nodes/edges of the reply network |
| `acceptance_specialists.json` | Structured profiles of 7 known specialists |
| `acceptance_owner_profiles.json` | Detailed profiles of top-20 owners |
| `acceptance_dashboard.html` | **Self-contained HTML dashboard** (no server) |
| `acceptance_APP.md` | АПП breakdown: what is pushed for signing (ДС, п.3/7/8, инструкция, Sign.Me), what to exclude/include, application templates, msg-ID gotchas |
| `acceptance_checklist_beton.md` | Concrete acceptance checklist (zones, defects, norms) |

## Dashboard sections

- Stat cards (messages, participants, specialists, graph edges)
- Activity by month and weekday (Chart.js)
- Top keywords (horizontal bar)
- Keyword group distribution (doughnut)
- Top-20 active users with role badges
- Expandable specialist cards (contacts, pricing, reviews, key messages)
- Owner experience cards (status, section, defects, recommendations)
- Defect distribution by category (doughnut)
- Social graph (D3.js force-directed, drag/zoom)
- Insights and useful links
