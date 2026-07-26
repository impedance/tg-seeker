#!/usr/bin/env python3
"""
Generate a practical HTML dashboard for apartment acceptance analysis.
Focus on actionable data: specialists, owners, defects, legal tips, checklist.
"""

import json
import re
from pathlib import Path
from datetime import datetime
from collections import Counter

BASE_DIR = Path(__file__).parent
OUTPUT = BASE_DIR / "acceptance_dashboard.html"

DATA_FILES = {
    "stats": BASE_DIR / "acceptance_stats.json",
    "graph": BASE_DIR / "acceptance_graph.json",
    "specialists": BASE_DIR / "acceptance_specialists.json",
    "owners": BASE_DIR / "acceptance_owners.json",
    "owner_profiles": BASE_DIR / "acceptance_owner_profiles.json",
    "contacts": BASE_DIR / "acceptance_contacts.json",
}


def load_data():
    data = {}
    for key, path in DATA_FILES.items():
        try:
            with open(path, "r", encoding="utf-8") as f:
                data[key] = json.load(f)
        except (FileNotFoundError, json.JSONDecodeError) as e:
            print(f"Warning: {path}: {e}")
            data[key] = {}
    return data


def fmt_name(sender):
    """Format user name - try sender_name but fall back to ID"""
    name = sender.get("sender_name")
    sid = sender.get("sender_id")
    if name:
        return name
    return f"Участник {sid}"


def generate_html(data):
    stats = data.get("stats", {})
    specialists_data = data.get("specialists", {})
    owners_data = data.get("owners", {})
    owner_profiles_data = data.get("owner_profiles", {})
    graph_data = data.get("graph", {})
    contacts_data = data.get("contacts", {})

    specialists = specialists_data.get("specialists", [])
    owners = owners_data.get("owners", [])
    nodes = graph_data.get("nodes", {})
    contacts = contacts_data.get("contacts", [])

    total_messages = stats.get("total_messages", 0)
    unique_senders = stats.get("unique_senders", 0)
    date_from = (stats.get("date_range", {}) or {}).get("from", "")[:10]
    date_to = (stats.get("date_range", {}) or {}).get("to", "")[:10]
    top_users = stats.get("top_users", [])
    section_mentions = stats.get("section_mentions", {})
    status_mentions = stats.get("status_mentions", {})
    defect_categories = stats.get("defect_categories", {})

    date_str = datetime.now().strftime("%d.%m.%Y %H:%M")

    # Inline JSON data
    specialists_json = json.dumps(specialists, ensure_ascii=False)
    owners_json = json.dumps(owners, ensure_ascii=False)
    defect_cat_json = json.dumps(defect_categories, ensure_ascii=False)

    # Social graph data
    graph_nodes = []
    graph_edges = []
    for nid, n in nodes.items():
        graph_nodes.append({
            "id": nid,
            "name": n.get("name", f"user_{nid}"),
            "type": n.get("node_type", "participant"),
            "msg_count": n.get("message_count", 0),
            "replies_in": n.get("replies_in", 0),
        })
    for e in graph_data.get("edges", []):
        graph_edges.append({
            "source": str(e["source"]),
            "target": str(e["target"]),
            "weight": e.get("weight", 1),
        })
    graph_nodes_j = json.dumps(graph_nodes, ensure_ascii=False)
    graph_edges_j = json.dumps(graph_edges, ensure_ascii=False)

    TG_LINK = "https://t.me/c/1816391704/"
    phones = [c["value"] for c in contacts if c.get("type") == "phone"]
    usernames = [c["value"] for c in contacts if c.get("type") == "username"]
    phones_str = ", ".join(phones) if phones else "—"
    usernames_str = ", ".join(usernames) if usernames else "—"

    html = f"""<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Приёмка квартир — ЖК Страна Озерная</title>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
<script src="https://d3js.org/d3.v7.min.js"></script>
<style>
* {{ margin: 0; padding: 0; box-sizing: border-box; }}
body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0a0a0f; color: #e0e0e0; line-height: 1.6; }}
.container {{ max-width: 1200px; margin: 0 auto; padding: 16px; }}
header {{ padding: 24px 0 16px; border-bottom: 2px solid #1a1a2e; margin-bottom: 20px; }}
h1 {{ font-size: 1.8em; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }}
.subtitle {{ color: #888; font-size: 0.95em; margin-top: 4px; }}
.stats-row {{ display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 20px; }}
.stat-pill {{ background: #1a1a2e; border: 1px solid #2a2a4a; padding: 8px 16px; border-radius: 20px; font-size: 0.85em; }}
.stat-pill strong {{ color: #667eea; }}
.panel {{ background: #1a1a2e; border: 1px solid #2a2a4a; border-radius: 12px; padding: 20px; margin-bottom: 20px; }}
.panel h2 {{ color: #667eea; font-size: 1.1em; margin-bottom: 14px; display: flex; align-items: center; gap: 8px; }}
.panel h2 .sub {{ color: #888; font-weight: normal; font-size: 0.8em; }}
.card {{ background: #1a1f2b; border: 1px solid #2a3040; border-radius: 10px; margin-bottom: 8px; overflow: hidden; }}
.card-header {{ display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; cursor: pointer; user-select: none; transition: background .15s; }}
.card-header:hover {{ background: #212736; }}
.card-header.open .expand-icon {{ transform: rotate(180deg); }}
.card-name {{ font-weight: 600; font-size: 14px; }}
.card-meta {{ font-size: 12px; color: #8892a4; }}
.expand-icon {{ color: #667eea; font-size: 14px; transition: transform .2s; display: inline-block; margin-left: 8px; }}
.card-body {{ display: none; padding: 0 16px 16px; border-top: 1px solid #2a3040; font-size: 13px; }}
.card-body.open {{ display: block; }}
.info-row {{ display: flex; padding: 6px 0; border-bottom: 1px solid #232a38; font-size: 13px; }}
.info-row:last-child {{ border-bottom: none; }}
.info-label {{ color: #8892a4; min-width: 120px; flex-shrink: 0; }}
.info-value {{ color: #e1e6ef; }}
.quote {{ background: #0f1218; border-left: 3px solid #667eea; padding: 8px 12px; margin: 6px 0; border-radius: 0 6px 6px 0; font-size: 12px; color: #c8ced8; line-height: 1.5; }}
.badge {{ display: inline-block; padding: 2px 10px; border-radius: 12px; font-size: 10px; font-weight: 600; margin-left: 4px; }}
.badge-expert {{ background: #667eea; color: #fff; }}
.badge-hub {{ background: #f093fb; color: #fff; }}
.badge-bridge {{ background: #4facfe; color: #fff; }}
.badge-accepted {{ background: #1a3a28; color: #5dba7a; }}
.badge-rejected {{ background: #3a2020; color: #e85a5a; }}
.badge-progress {{ background: #3a3520; color: #e8a838; }}
.badge-unknown {{ background: #2a3040; color: #8892a4; }}
.tabs {{ display: flex; gap: 2px; margin-bottom: 12px; flex-wrap: wrap; }}
.tab {{ padding: 6px 14px; background: #0f1218; border: 1px solid #2a3040; border-radius: 6px 6px 0 0; cursor: pointer; color: #8892a4; font-size: 12px; }}
.tab.active {{ background: #1a1f2b; border-bottom-color: #1a1f2b; color: #667eea; font-weight: 600; }}
.tab-content {{ display: none; }}
.tab-content.active {{ display: block; }}
.search-box {{ margin-bottom: 12px; }}
.search-box input {{ width: 100%; padding: 8px 14px; background: #0f1218; border: 1px solid #2a3040; border-radius: 6px; color: #e0e0e0; font-size: 13px; }}
.search-box input:focus {{ outline: none; border-color: #667eea; }}
.grid-2 {{ display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 20px; }}
.grid-3 {{ display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 20px; margin-bottom: 20px; }}
#social-graph {{ width: 100%; height: 400px; background: #0f1218; border-radius: 8px; }}
.chart-container {{ position: relative; height: 260px; }}
table {{ width: 100%; border-collapse: collapse; }}
th, td {{ padding: 8px 10px; text-align: left; border-bottom: 1px solid #2a2a4a; font-size: 13px; }}
th {{ color: #667eea; font-weight: 600; font-size: 12px; }}
tr:hover {{ background: rgba(102,126,234,0.08); }}

/* Lifehacks */
.lifehack {{ background: linear-gradient(135deg, #1a2530, #1a1a2e); border: 1px solid #2a4050; border-radius: 10px; padding: 16px; margin-bottom: 12px; }}
.lifehack h4 {{ color: #5dba7a; font-size: 14px; margin-bottom: 6px; }}
.lifehack p {{ color: #c8ced8; font-size: 13px; line-height: 1.6; }}
.lifehack ul {{ margin: 6px 0; padding-left: 18px; }}
.lifehack li {{ color: #c8ced8; font-size: 13px; margin: 3px 0; }}
.checklist {{ background: #0f1218; border: 1px solid #2a3040; border-radius: 8px; padding: 12px 16px; margin: 6px 0; }}
.checklist label {{ display: flex; align-items: flex-start; gap: 8px; padding: 4px 0; cursor: pointer; font-size: 13px; color: #c8ced8; }}
.checklist input[type="checkbox"] {{ margin-top: 3px; accent-color: #667eea; }}
footer {{ text-align: center; padding: 24px 0; color: #555; border-top: 1px solid #2a2a4a; margin-top: 20px; font-size: 12px; }}
a {{ color: #667eea; text-decoration: none; }}
a:hover {{ text-decoration: underline; }}
@media (max-width: 768px) {{ .grid-2, .grid-3 {{ grid-template-columns: 1fr; }} }}
</style>
</head>
<body>
<div class="container">

<header>
  <h1>Приёмка квартир — ЖК Страна Озерная</h1>
  <div class="subtitle">{date_str} · {total_messages} сообщений · {unique_senders} участников · {len(specialists)} специалистов · {date_from} – {date_to}</div>
</header>

<div class="stats-row">
  <span class="stat-pill"><strong>{total_messages}</strong> сообщений по теме</span>
  <span class="stat-pill"><strong>{unique_senders}</strong> участников</span>
  <span class="stat-pill"><strong>{len(specialists)}</strong> специалистов</span>
  <span class="stat-pill"><strong>{len(owners)}</strong> собственников</span>
  <span class="stat-pill"><strong>{len(graph_data.get('edges', []))}</strong> связей в чате</span>
</div>

<div class="grid-2">
  <div class="panel">
    <h2>Специалисты по приёмке</h2>
    <div id="specialists-container">
"""

    for s in specialists:
        name = s.get("name", "—")
        contact = s.get("contact") or "—"
        pricing = s.get("pricing") or "—"
        spec = s.get("specialization", "")
        mcount = s.get("mention_count", 0)
        recommenders = s.get("recommended_by", [])
        positive = s.get("reviews", {}).get("positive", [])
        negative = s.get("reviews", {}).get("negative", [])
        key_msgs = s.get("key_messages", [])

        html += f"""      <div class="card">
        <div class="card-header" onclick="toggleCard(this)">
          <span><span class="card-name">{name}</span> <span class="badge badge-expert">{spec.split('(')[0].strip()}</span></span>
          <span><span class="card-meta">{mcount} упом. | {contact}</span> <span class="expand-icon">▼</span></span>
        </div>
        <div class="card-body">
          <div class="info-row"><span class="info-label">Контакты</span><span class="info-value">{contact}</span></div>
          <div class="info-row"><span class="info-label">Специализация</span><span class="info-value">{spec}</span></div>
          <div class="info-row"><span class="info-label">Стоимость</span><span class="info-value">{pricing}</span></div>
          <div class="info-row"><span class="info-label">Упоминаний</span><span class="info-value">{mcount}</span></div>
          <div class="info-row"><span class="info-label">Рекомендовали</span><span class="info-value">{', '.join(recommenders[:5]) or '—'}</span></div>
"""
        if positive:
            html += '          <div class="info-row"><span class="info-label">Отзывы</span><span class="info-value">\n'
            for p in positive[:2]:
                html += f'            <div class="quote">{p[:200]}</div>\n'
            html += '          </span></div>\n'
        html += '          <div class="info-row"><span class="info-label">Сообщения</span><span class="info-value">\n'
        for km in key_msgs[:3]:
            tid = km.get("id", "")
            tdate = (km.get("date", "") or "")[:10]
            ttxt = (km.get("text", "") or "")[:150]
            html += f'            <div class="quote"><a href="{TG_LINK}{tid}" target="_blank" style="color:#667eea">#{tid}</a> ({tdate}): {ttxt}</div>\n'
        html += '          </span></div>\n'
        html += '        </div>\n      </div>\n'

    html += """    </div>
  </div>

  <div class="panel">
    <h2>Опыт собственников</h2>
    <div class="tabs">
"""

    for tid, tlab in [("all","Все"), ("accepted","Приняли"), ("rejected_with_issues","С дефектами"), ("in_progress","В процессе")]:
        act = " active" if tid == "all" else ""
        html += f'      <div class="tab{act}" onclick="switchTab(\'{tid}\', this)">{tlab}</div>\n'

    html += """    </div>
    <div id="owners-container">
"""

    for o in owners:
        name = o.get("sender_name") or f"Участник {o.get('sender_id', '')}"
        sid = o.get("sender_id", "")
        status = o.get("status", "unknown")
        sections = o.get("sections", [])
        defects = o.get("defects_mentioned", [])
        recommendations = o.get("recommendations", [])
        sentiment = o.get("sentiment", "neutral")
        has_exp = o.get("has_experience_story", False)
        msg_count = o.get("message_count", 0)

        status_map = {
            "accepted": '<span class="badge badge-accepted">Принял</span>',
            "rejected_with_issues": '<span class="badge badge-rejected">С дефектами</span>',
            "in_progress": '<span class="badge badge-progress">В процессе</span>',
        }
        sb = status_map.get(status, '<span class="badge badge-unknown">—</span>')
        sec = ", ".join(sections) if sections else "—"
        exp_mark = " ✅" if has_exp else ""

        html += f"""      <div class="card" data-status="{status}">
        <div class="card-header" onclick="toggleCard(this)">
          <span><span class="card-name">{name}{exp_mark}</span> {sb}</span>
          <span><span class="card-meta">{sec} · {msg_count} сообщ.</span> <span class="expand-icon">▼</span></span>
        </div>
        <div class="card-body">
          <div class="info-row"><span class="info-label">ID</span><span class="info-value"><code>{sid}</code></span></div>
          <div class="info-row"><span class="info-label">Секция/корпус</span><span class="info-value">{sec}</span></div>
          <div class="info-row"><span class="info-label">Статус</span><span class="info-value">{sb}</span></div>
          <div class="info-row"><span class="info-label">Сообщений</span><span class="info-value">{msg_count}</span></div>
"""
        if has_exp:
            html += '          <div class="info-row"><span class="info-label">Опыт</span><span class="info-value">Личный опыт приемки</span></div>\n'
        if defects:
            html += '          <div class="info-row"><span class="info-label">Дефекты</span><span class="info-value"><ul style="margin:0;padding-left:16px">\n'
            for d in defects[:3]:
                html += f'            <li style="font-size:12px">{d[:180]}</li>\n'
            html += '          </ul></span></div>\n'
        if recommendations:
            html += f'          <div class="info-row"><span class="info-label">Контакты</span><span class="info-value">{" ".join(recommendations[:3])}</span></div>\n'
        km = o.get("key_messages", [])
        if km:
            html += '          <div class="info-row"><span class="info-label">Сообщения</span><span class="info-value">\n'
            for m_ in km[:2]:
                html += f'            <div class="quote"><a href="{TG_LINK}{m_["id"]}" target="_blank" style="color:#667eea">#{m_["id"]}</a> ({(m_.get("date","") or "")[:10]}): {(m_.get("text","") or "")[:150]}</div>\n'
            html += '          </span></div>\n'
        html += '        </div>\n      </div>\n'

    html += """    </div>
  </div>
</div>

<div class="grid-2">
  <div class="panel">
    <h2>Дефекты по категориям</h2>
    <div class="chart-container"><canvas id="chartDefects"></canvas></div>
  </div>
  <div class="panel">
    <h2>Статус приёмки (упоминания)</h2>
"""

    for k, v in sorted(status_mentions.items(), key=lambda x: -x[1]):
        pct = round(v / max(sum(status_mentions.values()), 1) * 100)
        html += f"""    <div class="info-row"><span class="info-label">{k}</span><span class="info-value">{v} упоминаний ({pct}%)</span></div>
"""

    html += f"""    <div style="margin-top:12px">
"""
    for sec, count in sorted(section_mentions.items(), key=lambda x: -x[1])[:8]:
        html += f'      <span class="badge badge-unknown">{sec}: {count}</span>\n'
    BOTTOM_TEMPLATE = """    </div>
  </div>
</div>

<div class="panel">
  <h2>Юридические лайфхаки по приёмке квартиры</h2>
  <div class="grid-3">

    <div class="lifehack">
      <h4>1. Сроки осмотра — 7 дней</h4>
      <p>По 214-ФЗ у вас есть 7 рабочих дней на осмотр квартиры с момента получения уведомления от застройщика. Проверьте точный срок в вашем ДДУ — может быть меньше, но не больше.</p>
      <ul>
        <li><strong>Важно:</strong> не подписывайте акт до осмотра</li>
        <li><strong>Совет:</strong> придите на осмотр с экспертом или технадзором</li>
      </ul>
    </div>

    <div class="lifehack">
      <h4>2. Как фиксировать дефекты</h4>
      <p>Составьте <strong>акт осмотра</strong> с перечнем недостатков. Требуйте его подписания представителем застройщика. Если отказывается — направьте акт заказным письмом с описью вложения.</p>
      <ul>
        <li>Фотографируйте каждый дефект с рулеткой для масштаба</li>
        <li>Снимайте видео обхода всей квартиры</li>
        <li>Пригласите независимого эксперта (строительно-техническая экспертиза)</li>
      </ul>
    </div>

    <div class="lifehack">
      <h4>3. Претензия застройщику</h4>
      <p>Недостатки нужно зафиксировать письменно. Претензия подаётся в свободной форме с указанием:</p>
      <ul>
        <li>Перечня дефектов со ссылками на СНиП/ГОСТ</li>
        <li>Требования: устранить / уменьшить цену / возместить расходы</li>
        <li>Срока устранения (обычно 30-45 дней)</li>
      </ul>
      <p>Отправляйте ценным письмом с описью и уведомлением.</p>
    </div>

    <div class="lifehack">
      <h4>4. Неустойка за просрочку</h4>
      <p>Если застройщик нарушил срок передачи квартиры — вы имеете право на неустойку:</p>
      <ul>
        <li><strong>Физлица:</strong> 1/150 ставки ЦБ × цена ДДУ × дни просрочки</li>
        <li><strong>Юрлица:</strong> 1/300 ставки ЦБ</li>
        <li>Плюс компенсация морального вреда и штраф 50% за несоблюдение добровольного порядка</li>
      </ul>
    </div>

    <div class="lifehack">
      <h4>5. Судебная практика</h4>
      <p>Основные суды для ЖК Страна Озерная:</p>
      <ul>
        <li><strong>Никулинский суд</strong> — высокие суммы взысканий, но дольше</li>
        <li><strong>Черемушкинский суд</strong> — быстрее, но суммы ниже</li>
        <li><strong>Мосгорсуд</strong> — апелляции</li>
      </ul>
      <p>Важно: до суда обязательно соблюсти досудебный порядок (претензия).</p>
    </div>

    <div class="lifehack">
      <h4>6. Кого нанять</h4>
      <p>Рекомендации из чата:</p>
      <ul>
        <li><strong>Строительный эксперт/технадзор</strong> — 5-15 тыс. за осмотр, нужен для фиксации скрытых дефектов</li>
        <li><strong>Юрист по ДДУ</strong> — составление претензии и суд</li>
        <li><strong>Адвокат</strong> — если сумма иска > 1 млн руб.</li>
      </ul>
      <p>Специалисты из чата — в карточках выше.</p>
    </div>

  </div>
</div>

<div class="panel">
  <h2>Чек-лист: что проверить при приёмке</h2>
  <div class="grid-3">
    <div class="checklist">
      <h4 style="color:#667eea;font-size:13px;margin-bottom:6px">Геометрия и конструкции</h4>
      <label><input type="checkbox"> Стены — ровные, без трещин, отклонения ≤ 10 мм на 2 м</label>
      <label><input type="checkbox"> Потолок — без трещин, перепады ≤ 10 мм</label>
      <label><input type="checkbox"> Пол/стяжка — без трещин, неровности ≤ 5 мм на 2 м</label>
      <label><input type="checkbox"> Углы — 90°, без завалов</label>
      <label><input type="checkbox"> Уровень пола лазерным нивелиром</label>
    </div>
    <div class="checklist">
      <h4 style="color:#667eea;font-size:13px;margin-bottom:6px">Инженерия и отделка</h4>
      <label><input type="checkbox"> Окна — открывание/закрывание, уплотнители, фурнитура</label>
      <label><input type="checkbox"> Остекление — без царапин, трещин, сколов</label>
      <label><input type="checkbox"> Входная дверь — плотно, без зазоров, царапин</label>
      <label><input type="checkbox"> Розетки — кол-во, места, работоспособность (тестером)</label>
      <label><input type="checkbox"> Электрощиток — УЗО, автоматы, маркировка</label>
    </div>
    <div class="checklist">
      <h4 style="color:#667eea;font-size:13px;margin-bottom:6px">Сантехника и вентиляция</h4>
      <label><input type="checkbox"> Радиаторы отопления — без подтёков, крепления</label>
      <label><input type="checkbox"> Трубы водоснабжения — без повреждений</label>
      <label><input type="checkbox"> Канализация — запаха нет, трубы закреплены</label>
      <label><input type="checkbox"> Вентиляция — проверить тягу (лист бумаги к решётке)</label>
      <label><input type="checkbox"> Счётчики воды/тепла — наличие и показания</label>
    </div>
  </div>
  <div style="margin-top:8px;color:#8892a4;font-size:12px">💡 Возьмите с собой: лазерный уровень/рулетку, тестер розеток, зажигалку (для вентиляции), телефон с камерой</div>
</div>

<div class="panel">
  <h2>Социальный граф обсуждений</h2>
  <div style="display:flex;align-items:center;gap:16px;margin-bottom:12px;flex-wrap:wrap">
    <span style="font-size:12px;color:#8892a4">Узлы = участники. Размер = активность. Цвет = роль:</span>
    <span style="font-size:11px"><span style="color:#f093fb;">●</span> Хаб — кому отвечают чаще всего</span>
    <span style="font-size:11px"><span style="color:#667eea;">●</span> Эксперт — техническая/юридическая лексика</span>
    <span style="font-size:11px"><span style="color:#4facfe;">●</span> Мост — связывает разные подтемы</span>
    <span style="font-size:11px">Перетащите узлы для удобного просмотра</span>
  </div>
  <div id="social-graph"></div>
</div>

<div class="panel">
  <h2>Полезные ресурсы</h2>
  <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px">
    <div style="background:#0f1218;border:1px solid #2a3040;border-radius:8px;padding:12px;font-size:13px">
      <strong style="color:#667eea">Калькулятор неустойки</strong><br>
      <span style="color:#8892a4">unestoyki.ru — рассчитайте сумму взыскания</span>
    </div>
    <div style="background:#0f1218;border:1px solid #2a3040;border-radius:8px;padding:12px;font-size:13px">
      <strong style="color:#667eea">214-ФЗ</strong><br>
      <span style="color:#8892a4">Закон об участии в долевом строительстве</span>
    </div>
    <div style="background:#0f1218;border:1px solid #2a3040;border-radius:8px;padding:12px;font-size:13px">
      <strong style="color:#667eea">Судебная практика</strong><br>
      <span style="color:#8892a4">Никулинский · Черемушкинский · Мосгорсуд</span>
    </div>
    <div style="background:#0f1218;border:1px solid #2a3040;border-radius:8px;padding:12px;font-size:13px">
      <strong style="color:#667eea">OSINT дашборд</strong><br>
      <span style="color:#8892a4"><a href="osint_dashboard.html">Юридические вопросы (ЗОС, суды, неустойки)</a></span>
    </div>
    <div style="background:#0f1218;border:1px solid #2a3040;border-radius:8px;padding:12px;font-size:13px">
      <strong style="color:#667eea">Контакты специалистов</strong><br>
      <span style="color:#8892a4">__PHONES_STR__ __USERNAMES_STR__</span>
    </div>
  </div>
</div>

<footer>
  <p>Сгенерировано: __DATE_STR__ · acceptance_dashboard.html · Данные из telegram_data.db</p>
</footer>

</div>

<script>
function toggleCard(h) { h.classList.toggle('open'); h.nextElementSibling.classList.toggle('open'); }

function switchTab(id, el) {
  document.querySelectorAll('.tabs .tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  document.querySelectorAll('#owners-container .card').forEach(c => {
    c.style.display = (id === 'all' || c.dataset.status === id) ? '' : 'none';
  });
}

const defectData = __DEFECT_CAT__;
new Chart(document.getElementById('chartDefects'), {
  type: 'doughnut',
  data: {
    labels: Object.keys(defectData).filter(k => defectData[k] > 0),
    datasets: [{
      data: Object.values(defectData).filter(v => v > 0),
      backgroundColor: ['#667eea','#764ba2','#f093fb','#f5576c','#4facfe','#43e97b','#fa709a']
    }]
  },
  options: {
    responsive: true, maintainAspectRatio: false,
    plugins: { legend: { position: 'right', labels: { color: '#8892a4', font: { size: 11 } } } }
  }
});

const gNodes = __GRAPH_NODES__;
const gEdges = __GRAPH_EDGES__;
const w = document.getElementById('social-graph').clientWidth || 800, h = 400;

const svg = d3.select('#social-graph').append('svg').attr('width', w).attr('height', h);
const defs = svg.append('defs');
gNodes.forEach((n,i) => {
  const c = n.type === 'hub' ? '#f093fb' : n.type === 'bridge' ? '#4facfe' : n.type.includes('expert') ? '#667eea' : '#555';
  defs.append('radialGradient').attr('id','g'+i)
    .append('stop').attr('offset','0%').attr('stop-color',c);
  defs.select('#g'+i).append('stop').attr('offset','100%').attr('stop-color','#1a1a2e');
});

const sim = d3.forceSimulation(gNodes)
  .force('link', d3.forceLink(gEdges).id(d=>d.id).distance(70))
  .force('charge', d3.forceManyBody().strength(-120))
  .force('center', d3.forceCenter(w/2, h/2));

const links = svg.append('g').selectAll('line').data(gEdges).enter().append('line')
  .attr('stroke','#2a3040').attr('stroke-width', d=>Math.min(d.weight,2));

const nodes = svg.append('g').selectAll('circle').data(gNodes).enter().append('circle')
  .attr('r', d=>Math.max(4, Math.min(Math.sqrt(d.msg_count||3)*2.5, 16)))
  .attr('fill', (d,i)=>'url(#g'+i+')')
  .attr('stroke', d=>d.type==='hub'?'#f093fb':d.type.includes('expert')?'#667eea':'#333')
  .attr('stroke-width',1.2)
  .call(d3.drag().on('start',(e,d)=>{if(!e.active)sim.alphaTarget(.3).restart();d.fx=d.x;d.fy=d.y;})
    .on('drag',(e,d)=>{d.fx=e.x;d.fy=e.y;})
    .on('end',(e,d)=>{if(!e.active)sim.alphaTarget(0);d.fx=null;d.fy=null;}));

nodes.append('title').text(d=>d.name+' ('+d.type+', '+d.msg_count+' msgs, входящих '+d.replies_in+')');

sim.on('tick',()=>{
  links.attr('x1',d=>d.source.x).attr('y1',d=>d.source.y).attr('x2',d=>d.target.x).attr('y2',d=>d.target.y);
  nodes.attr('cx',d=>d.x).attr('cy',d=>d.y);
});
</script>
</body>
</html>"""

    html += (
        BOTTOM_TEMPLATE
        .replace("__DATE_STR__", date_str)
        .replace("__PHONES_STR__", phones_str)
        .replace("__USERNAMES_STR__", usernames_str)
        .replace("__DEFECT_CAT__", defect_cat_json)
        .replace("__GRAPH_NODES__", graph_nodes_j)
        .replace("__GRAPH_EDGES__", graph_edges_j)
    )

    with open(OUTPUT, "w", encoding="utf-8") as f:
        f.write(html)

    print(f"Dashboard: {OUTPUT} ({len(html)} bytes)")
    return html


def main():
    print("Loading data...")
    data = load_data()
    print("Generating dashboard...")
    generate_html(data)


if __name__ == "__main__":
    main()
