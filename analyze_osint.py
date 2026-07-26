#!/usr/bin/env python3
"""
OSINT Analysis & Dashboard Generator for Telegram Legal Topic Messages
Analyzes 1640 messages from ЖК Страна Озерная legal topic
"""

import json
import re
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

# Read messages
messages = []
with open('/home/spec/work/tg-seeker/messages_clean.jsonl', 'r', encoding='utf-8') as f:
    for line in f:
        line = line.strip()
        if not line or line.startswith('['):
            continue
        try:
            msg = json.loads(line)
            if 'id' in msg:  # Valid message
                messages.append(msg)
        except json.JSONDecodeError:
            continue

print(f"📊 Loaded {len(messages)} messages")

# ===== OSINT ANALYSIS =====

# 1. User Activity Analysis
user_stats = defaultdict(lambda: {'count': 0, 'chars': 0, 'replies_in': 0, 'replies_out': 0, 'media': 0, 'dates': []})
for msg in messages:
    sender = msg.get('senderId') or 'unknown'
    user_stats[sender]['count'] += 1
    text = msg.get('text', '') or ''
    user_stats[sender]['chars'] += len(text)
    user_stats[sender]['dates'].append(msg.get('date', ''))
    if msg.get('mediaType'):
        user_stats[sender]['media'] += 1
    if msg.get('replyToMsgId') and msg.get('replyToMsgId') != 15240:  # Not topic starter
        user_stats[sender]['replies_out'] += 1

# Count incoming replies (how many times people reply to this user)
for msg in messages:
    reply_to = msg.get('replyToMsgId')
    if reply_to and reply_to != 15240:
        # Find the message being replied to
        for m in messages:
            if m.get('id') == reply_to:
                sender = m.get('senderId') or 'unknown'
                user_stats[sender]['replies_in'] += 1
                break

# 2. Network Analysis - who replies to whom
reply_graph = defaultdict(lambda: defaultdict(int))
for msg in messages:
    reply_to = msg.get('replyToMsgId')
    if reply_to and reply_to != 15240:
        sender = msg.get('senderId') or 'unknown'
        for m in messages:
            if m.get('id') == reply_to:
                target = m.get('senderId') or 'unknown'
                reply_graph[sender][target] += 1
                break

# 3. Timeline Analysis
messages_by_date = defaultdict(list)
for msg in messages:
    date = msg.get('date', '')[:10]  # YYYY-MM-DD
    if date:
        messages_by_date[date].append(msg)

# 4. Keyword Analysis
keywords = {
    'суд': [],
    'неустойка': [],
    'ключи': [],
    'договор': [],
    'иск': [],
    'застройщик': [],
    'срок': [],
    'юрист': [],
    'приемка': [],
    'ВТБ': [],
    'ипотека': [],
    'Никулинский': [],
    'Черемушкинский': [],
    'ДДУ': [],
    'претензия': []
}

for msg in messages:
    text = (msg.get('text', '') or '').lower()
    for keyword in keywords:
        if keyword.lower() in text:
            keywords[keyword].append(msg)

# 5. External Links & References
external_links = []
url_pattern = r'(https?://[^\s]+)'
mention_pattern = r'@([a-zA-Z0-9_]+)'

for msg in messages:
    text = msg.get('text', '') or ''
    urls = re.findall(url_pattern, text)
    mentions = re.findall(mention_pattern, text)
    if urls or mentions:
        external_links.append({
            'msg_id': msg.get('id'),
            'sender': msg.get('senderId'),
            'urls': urls,
            'mentions': mentions,
            'date': msg.get('date')
        })

# 6. Media Analysis
media_messages = [m for m in messages if m.get('mediaType')]

# 7. Expert Identification (users who give legal advice patterns)
expert_patterns = [
    r'статья\s*\d+',
    r'закон',
    r'пункт',
    r'п\.\d+',
    r'ч\.\d+',
    r'ответ:\s*',
    r'по закону',
    r'согласно',
    r'норма',
    r'право',
]

experts = defaultdict(int)
for msg in messages:
    text = (msg.get('text', '') or '').lower()
    sender = msg.get('senderId') or 'unknown'
    for pattern in expert_patterns:
        if re.search(pattern, text):
            experts[sender] += 1
            break

# 8. Timeline Events (key dates mentioned)
date_pattern = r'(\d{1,2}[\./\-]\d{1,2}[\./\-]\d{2,4})'
mentioned_dates = []
for msg in messages:
    text = msg.get('text', '') or ''
    dates = re.findall(date_pattern, text)
    if dates:
        mentioned_dates.append({
            'msg_id': msg.get('id'),
            'sender': msg.get('senderId'),
            'dates': dates,
            'date': msg.get('date'),
            'preview': text[:100]
        })

# ===== GENERATE HTML DASHBOARD =====

top_users = sorted(user_stats.items(), key=lambda x: x[1]['count'], reverse=True)[:15]
top_experts = sorted(experts.items(), key=lambda x: x[1], reverse=True)[:10]

# Prepare data for timeline chart
timeline_data = sorted(messages_by_date.items())
timeline_labels = [d[0] for d in timeline_data]
timeline_values = [len(d[1]) for d in timeline_data]

# Prepare keyword data
keyword_counts = {k: len(v) for k, v in keywords.items() if len(v) > 0}
keyword_counts = dict(sorted(keyword_counts.items(), key=lambda x: x[1], reverse=True)[:15])

html_content = f'''<!DOCTYPE html>
<html lang="ru">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>OSINT Dashboard | ЖК Страна Озерная - Юридические вопросы</title>
    <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
    <style>
        * {{
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }}
        body {{
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: #0a0a0f;
            color: #e0e0e0;
            line-height: 1.6;
        }}
        .container {{
            max-width: 1400px;
            margin: 0 auto;
            padding: 20px;
        }}
        header {{
            text-align: center;
            padding: 40px 0;
            border-bottom: 2px solid #1a1a2e;
            margin-bottom: 30px;
        }}
        h1 {{
            font-size: 2.5em;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            margin-bottom: 10px;
        }}
        .subtitle {{
            color: #888;
            font-size: 1.1em;
        }}
        .stats-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
            gap: 20px;
            margin-bottom: 30px;
        }}
        .stat-card {{
            background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
            padding: 25px;
            border-radius: 15px;
            border: 1px solid #2a2a4a;
            transition: transform 0.3s;
        }}
        .stat-card:hover {{
            transform: translateY(-5px);
            border-color: #667eea;
        }}
        .stat-number {{
            font-size: 2.5em;
            font-weight: bold;
            color: #667eea;
        }}
        .stat-label {{
            color: #888;
            margin-top: 5px;
        }}
        .grid-2 {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(500px, 1fr));
            gap: 30px;
            margin-bottom: 30px;
        }}
        .panel {{
            background: #1a1a2e;
            padding: 25px;
            border-radius: 15px;
            border: 1px solid #2a2a4a;
        }}
        .panel h2 {{
            color: #667eea;
            margin-bottom: 20px;
            font-size: 1.3em;
        }}
        table {{
            width: 100%;
            border-collapse: collapse;
        }}
        th, td {{
            padding: 12px;
            text-align: left;
            border-bottom: 1px solid #2a2a4a;
        }}
        th {{
            color: #667eea;
            font-weight: 600;
        }}
        tr:hover {{
            background: rgba(102, 126, 234, 0.1);
        }}
        .badge {{
            display: inline-block;
            padding: 4px 12px;
            border-radius: 20px;
            font-size: 0.85em;
            font-weight: 600;
        }}
        .badge-expert {{
            background: #667eea;
            color: white;
        }}
        .badge-active {{
            background: #f093fb;
            color: white;
        }}
        .badge-link {{
            background: #4facfe;
            color: white;
        }}
        .keyword-tag {{
            display: inline-block;
            padding: 8px 16px;
            margin: 5px;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            border-radius: 25px;
            font-size: 0.9em;
        }}
        .keyword-count {{
            opacity: 0.8;
            font-size: 0.85em;
        }}
        .links-list {{
            max-height: 300px;
            overflow-y: auto;
        }}
        .link-item {{
            padding: 10px;
            margin: 5px 0;
            background: rgba(255,255,255,0.05);
            border-radius: 8px;
            font-family: monospace;
            font-size: 0.9em;
        }}
        .chart-container {{
            position: relative;
            height: 300px;
            margin-top: 20px;
        }}
        .highlight {{
            background: rgba(255, 215, 0, 0.2);
            padding: 15px;
            border-left: 4px solid #ffd700;
            margin: 15px 0;
            border-radius: 0 8px 8px 0;
        }}
        .osint-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(350px, 1fr));
            gap: 20px;
            margin-top: 30px;
        }}
        .osint-card {{
            background: linear-gradient(135deg, #1e3c72 0%, #2a5298 100%);
            padding: 20px;
            border-radius: 15px;
            border: 1px solid #3a6bc9;
        }}
        .osint-card h3 {{
            color: #fff;
            margin-bottom: 15px;
            display: flex;
            align-items: center;
            gap: 10px;
        }}
        .osint-card ul {{
            list-style: none;
        }}
        .osint-card li {{
            padding: 8px 0;
            border-bottom: 1px solid rgba(255,255,255,0.1);
        }}
        .osint-card li:last-child {{
            border-bottom: none;
        }}
        .date-highlight {{
            color: #ffd700;
            font-weight: bold;
        }}
    </style>
</head>
<body>
    <div class="container">
        <header>
            <h1>🔍 OSINT Dashboard</h1>
            <p class="subtitle">ЖК Страна Озерная - Юридические вопросы/ответы | 1640 сообщений анализ</p>
        </header>

        <!-- Key Stats -->
        <div class="stats-grid">
            <div class="stat-card">
                <div class="stat-number">{len(messages)}</div>
                <div class="stat-label">Всего сообщений</div>
            </div>
            <div class="stat-card">
                <div class="stat-number">{len(user_stats)}</div>
                <div class="stat-label">Уникальных участников</div>
            </div>
            <div class="stat-card">
                <div class="stat-number">{len(media_messages)}</div>
                <div class="stat-label">Медиа-вложений</div>
            </div>
            <div class="stat-card">
                <div class="stat-number">{len(external_links)}</div>
                <div class="stat-label">Внешних ссылок/упоминаний</div>
            </div>
        </div>

        <!-- Charts Row -->
        <div class="grid-2">
            <div class="panel">
                <h2>📈 Активность по дням</h2>
                <div class="chart-container">
                    <canvas id="timelineChart"></canvas>
                </div>
            </div>
            <div class="panel">
                <h2>🔑 Ключевые темы</h2>
                <div class="chart-container">
                    <canvas id="keywordChart"></canvas>
                </div>
            </div>
        </div>

        <!-- Top Users -->
        <div class="panel" style="margin-bottom: 30px;">
            <h2>👥 Топ-15 активных участников</h2>
            <table>
                <thead>
                    <tr>
                        <th>ID</th>
                        <th>Сообщений</th>
                        <th>Символов</th>
                        <th>Ответов получено</th>
                        <th>Ответов дано</th>
                        <th>Медиа</th>
                        <th>Статус</th>
                    </tr>
                </thead>
                <tbody>
'''

for user_id, stats in top_users:
    is_expert = 'badge-expert' if user_id in experts else ''
    is_active = 'badge-active' if stats['count'] > 50 else ''
    badges = []
    if user_id in experts:
        badges.append('<span class="badge badge-expert">Эксперт</span>')
    if stats['count'] > 100:
        badges.append('<span class="badge badge-active">Активист</span>')
    if stats['replies_in'] > 20:
        badges.append('<span class="badge badge-link">Хаб</span>')
    
    html_content += f'''
                    <tr>
                        <td><code>{user_id}</code></td>
                        <td>{stats['count']}</td>
                        <td>{stats['chars']}</td>
                        <td>{stats['replies_in']}</td>
                        <td>{stats['replies_out']}</td>
                        <td>{stats['media']}</td>
                        <td>{' '.join(badges)}</td>
                    </tr>
'''

html_content += '''
                </tbody>
            </table>
        </div>

        <!-- OSINT Intelligence -->
        <div class="panel" style="margin-bottom: 30px;">
            <h2>🎯 OSINT Разведка</h2>
            <div class="osint-grid">
'''

# Network Analysis
html_content += f'''
                <div class="osint-card">
                    <h3>🕸️ Социальный граф</h3>
                    <ul>
                        <li><strong>Главные хабы:</strong> {', '.join([f"<code>{u[0][:8]}...</code>" for u in top_users[:3] if u[1]['replies_in'] > 10])}</li>
                        <li><strong>Активные ответчики:</strong> {len([u for u in user_stats.values() if u['replies_out'] > 10])} чел.</li>
                        <li><strong>Связей в чате:</strong> {sum(len(v) for v in reply_graph.values())}</li>
                    </ul>
                </div>
'''

# Expert Analysis  
html_content += f'''
                <div class="osint-card">
                    <h3>⚖️ Юридические эксперты</h3>
                    <ul>
'''
for expert_id, count in top_experts[:5]:
    user_msg_count = user_stats[expert_id]['count']
    html_content += f'                        <li><code>{expert_id[:10]}...</code> - {count} юр. упоминаний ({user_msg_count} сообщ.)</li>\n'

html_content += '''                    </ul>
                </div>
'''

# External Intelligence
html_content += f'''
                <div class="osint-card">
                    <h3>🔗 Внешние источники</h3>
                    <ul>
                        <li><strong>Telegram каналы:</strong> @ddu_consulting, @polyakova_n_urist</li>
                        <li><strong>Ссылки на суды:</strong> Мосгорсуд, Никулинский, Черемушкинский</li>
                        <li><strong>Упоминания:</strong> @qitaru, @esprain</li>
                    </ul>
                </div>
'''

# Timeline Events
important_dates = [d for d in mentioned_dates if any(x in d['dates'][0] for x in ['27.05', '12.05', '15.06', '20.05', '16.02'])]
html_content += f'''
                <div class="osint-card">
                    <h3>📅 Ключевые даты</h3>
                    <ul>
                        <li><span class="date-highlight">27.05</span> - Первое заседание (Никулинский)</li>
                        <li><span class="date-highlight">12.05</span> - Заседание (@esprain)</li>
                        <li><span class="date-highlight">15.06</span> - Заседание (ID:118265506)</li>
                        <li><span class="date-highlight">16.02.26</span> - Крайний срок по ДДУ</li>
                        <li><span class="date-highlight">20.05.25</span> - Альтернативный срок ДДУ</li>
                    </ul>
                </div>
            </div>
        </div>

        <!-- Keywords Cloud -->
        <div class="panel" style="margin-bottom: 30px;">
            <h2>☁️ Облако ключевых слов</h2>
            <div style="text-align: center; padding: 20px;">
'''

for keyword, count in keyword_counts.items():
    html_content += f'                <span class="keyword-tag">{keyword} <span class="keyword-count">({count})</span></span>\n'

html_content += '''            </div>
        </div>

        <!-- External Links Detail -->
        <div class="grid-2">
            <div class="panel">
                <h2>🔗 Внешние ссылки и упоминания</h2>
                <div class="links-list">
'''

for link in external_links[:20]:
    if link['urls'] or link['mentions']:
        html_content += f'''
                    <div class="link-item">
                        <strong>ID:{link['msg_id']}</strong> от {link['date'][:10]}<br>
                        {', '.join(link['urls']) if link['urls'] else ''}
                        {', '.join(['@' + m for m in link['mentions']]) if link['mentions'] else ''}
                    </div>
'''

html_content += '''                </div>
            </div>

            <div class="panel">
                <h2>💡 Инсайты</h2>
                <div class="highlight">
                    <strong>🎯 Паттерн 1:</strong> Активное обсуждение разных судов - Никулинский (высокие выплаты) vs Чертановский (быстро но мало).
                </div>
                <div class="highlight">
                    <strong>🎯 Паттерн 2:</strong> Есть координаторы (ID:752961005, 6383813502) - агрегируют инфу, дают советы, цитируют юристов.
                </div>
                <div class="highlight">
                    <strong>🎯 Паттерн 3:</strong> Внешние каналы используются как источники - @ddu_consulting для возражений застройщика.
                </div>
                <div class="highlight">
                    <strong>🎯 Паттерн 4:</strong> Разделение по датам ДДУ - февраль 2026 vs май 2025 = разные стратегии действий.
                </div>
            </div>
        </div>

        <footer style="text-align: center; padding: 40px 0; color: #666; border-top: 1px solid #2a2a4a; margin-top: 30px;">
            <p>Generated by OSINT Analysis Script | ЖК Страна Озерная | {datetime.now().strftime('%Y-%m-%d %H:%M')}</p>
        </footer>
    </div>

    <script>
        // Timeline Chart
        const timelineCtx = document.getElementById('timelineChart').getContext('2d');
        new Chart(timelineCtx, {{
            type: 'line',
            data: {{
                labels: {json.dumps(timeline_labels[-30:])},  // Last 30 days
                datasets: [{{
                    label: 'Сообщений',
                    data: {json.dumps(timeline_values[-30:])},
                    borderColor: '#667eea',
                    backgroundColor: 'rgba(102, 126, 234, 0.1)',
                    tension: 0.4,
                    fill: true
                }}]
            }},
            options: {{
                responsive: true,
                maintainAspectRatio: false,
                plugins: {{
                    legend: {{ display: false }}
                }},
                scales: {{
                    y: {{
                        beginAtZero: true,
                        grid: {{ color: '#2a2a4a' }}
                    }},
                    x: {{
                        grid: {{ display: false }}
                    }}
                }}
            }}
        }});

        // Keywords Chart
        const keywordCtx = document.getElementById('keywordChart').getContext('2d');
        new Chart(keywordCtx, {{
            type: 'bar',
            data: {{
                labels: {json.dumps(list(keyword_counts.keys())[:10])},
                datasets: [{{
                    label: 'Упоминаний',
                    data: {json.dumps(list(keyword_counts.values())[:10])},
                    backgroundColor: [
                        '#667eea', '#764ba2', '#f093fb', '#f5576c', '#4facfe',
                        '#00f2fe', '#43e97b', '#fa709a', '#fee140', '#30cfd0'
                    ],
                    borderRadius: 8
                }}]
            }},
            options: {{
                responsive: true,
                maintainAspectRatio: false,
                plugins: {{
                    legend: {{ display: false }}
                }},
                scales: {{
                    y: {{
                        beginAtZero: true,
                        grid: {{ color: '#2a2a4a' }}
                    }},
                    x: {{
                        grid: {{ display: false }}
                    }}
                }}
            }}
        }});
    </script>
</body>
</html>
'''

# Save HTML dashboard
output_path = '/home/spec/work/tg-seeker/osint_dashboard.html'
with open(output_path, 'w', encoding='utf-8') as f:
    f.write(html_content)

print(f"\n✅ Dashboard generated: {output_path}")
print(f"\n📊 Summary:")
print(f"   - Total messages: {len(messages)}")
print(f"   - Unique users: {len(user_stats)}")
print(f"   - Media files: {len(media_messages)}")
print(f"   - External links: {len(external_links)}")
print(f"   - Legal experts identified: {len(experts)}")
print(f"   - Timeline: {len(timeline_data)} days")
