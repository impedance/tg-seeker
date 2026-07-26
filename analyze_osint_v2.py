#!/usr/bin/env python3
"""
OSINT Analysis & Dashboard Generator v2.0
- CSS-based charts (no external deps)
- Clickable keywords and links
- User profile links
"""

import json
import re
from collections import Counter, defaultdict
from datetime import datetime

# Read messages
messages = []
with open('/home/spec/work/tg-seeker/messages_clean.jsonl', 'r', encoding='utf-8') as f:
    for line in f:
        line = line.strip()
        if not line or line.startswith('['):
            continue
        try:
            msg = json.loads(line)
            if 'id' in msg:
                messages.append(msg)
        except:
            continue

# Read user profiles if available
user_profiles = {}
try:
    with open('/home/spec/work/tg-seeker/user_profiles.jsonl', 'r') as f:
        for line in f:
            if line.strip() and not line.startswith('['):
                try:
                    profile = json.loads(line)
                    uid = str(profile.get('id'))
                    username = profile.get('username') or ''
                    first = profile.get('firstName') or ''
                    last = profile.get('lastName') or ''
                    name = username or f"{first} {last}".strip() or uid
                    user_profiles[uid] = name
                except:
                    pass
except:
    pass

# Analysis
user_stats = defaultdict(lambda: {'count': 0, 'chars': 0, 'media': 0, 'dates': []})
for msg in messages:
    sender = str(msg.get('senderId') or 'unknown')
    user_stats[sender]['count'] += 1
    text = msg.get('text', '') or ''
    user_stats[sender]['chars'] += len(text)
    user_stats[sender]['dates'].append(msg.get('date', ''))
    if msg.get('mediaType'):
        user_stats[sender]['media'] += 1

top_users = sorted(user_stats.items(), key=lambda x: x[1]['count'], reverse=True)[:15]

# Timeline
messages_by_date = defaultdict(int)
for msg in messages:
    date = msg.get('date', '')[:10]
    if date:
        messages_by_date[date] += 1

timeline = sorted(messages_by_date.items())
max_msgs = max(messages_by_date.values()) if messages_by_date else 1

# Keywords
keywords = ['суд', 'неустойка', 'ключи', 'договор', 'иск', 'застройщик', 'срок', 'юрист', 
            'приемка', 'ВТБ', 'ипотека', 'Никулинский', 'Черемушкинский', 'ДДУ', 'претензия',
            'заседание', 'судья', 'возражение', 'акт', 'школа']

keyword_data = {}
for kw in keywords:
    count = 0
    msg_ids = []
    for msg in messages:
        text = (msg.get('text', '') or '').lower()
        if kw.lower() in text:
            count += 1
            msg_ids.append(msg.get('id'))
    if count > 0:
        keyword_data[kw] = {'count': count, 'msg_ids': msg_ids}

keyword_data = dict(sorted(keyword_data.items(), key=lambda x: x[1]['count'], reverse=True)[:15])

# External links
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
            'text_preview': text[:100] + '...' if len(text) > 100 else text,
            'urls': urls,
            'mentions': mentions,
            'date': msg.get('date', '')[:10]
        })

# Media messages
media_msgs = [m for m in messages if m.get('mediaType')]

# Generate HTML
max_timeline = max([v for _, v in timeline]) if timeline else 1

html = f'''<!DOCTYPE html>
<html lang="ru">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>OSINT Dashboard | ЖК Страна Озерная</title>
    <style>
        * {{ margin: 0; padding: 0; box-sizing: border-box; }}
        body {{
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: #0a0a0f;
            color: #e0e0e0;
            line-height: 1.6;
            padding: 20px;
        }}
        .container {{ max-width: 1400px; margin: 0 auto; }}
        
        header {{
            text-align: center;
            padding: 30px 0;
            border-bottom: 2px solid #1a1a2e;
            margin-bottom: 30px;
        }}
        h1 {{
            font-size: 2.2em;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            margin-bottom: 10px;
        }}
        .subtitle {{ color: #888; }}
        
        .stats-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 15px;
            margin-bottom: 30px;
        }}
        .stat-card {{
            background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
            padding: 20px;
            border-radius: 12px;
            border: 1px solid #2a2a4a;
        }}
        .stat-number {{ font-size: 2em; font-weight: bold; color: #667eea; }}
        .stat-label {{ color: #888; font-size: 0.9em; }}
        
        .grid-2 {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(500px, 1fr));
            gap: 20px;
            margin-bottom: 30px;
        }}
        
        .panel {{
            background: #1a1a2e;
            padding: 20px;
            border-radius: 12px;
            border: 1px solid #2a2a4a;
        }}
        .panel h2 {{
            color: #667eea;
            margin-bottom: 15px;
            font-size: 1.2em;
        }}
        
        /* CSS Bar Chart */
        .bar-chart {{
            display: flex;
            flex-direction: column;
            gap: 8px;
            max-height: 300px;
            overflow-y: auto;
        }}
        .bar-item {{
            display: flex;
            align-items: center;
            gap: 10px;
        }}
        .bar-label {{
            min-width: 80px;
            font-size: 0.85em;
            color: #aaa;
        }}
        .bar-visual {{
            flex: 1;
            height: 24px;
            background: #2a2a4a;
            border-radius: 4px;
            overflow: hidden;
            position: relative;
        }}
        .bar-fill {{
            height: 100%;
            background: linear-gradient(90deg, #667eea 0%, #764ba2 100%);
            border-radius: 4px;
            transition: width 0.3s ease;
            display: flex;
            align-items: center;
            justify-content: flex-end;
            padding-right: 8px;
            font-size: 0.8em;
            color: white;
            font-weight: bold;
        }}
        
        /* Timeline */
        .timeline-chart {{
            display: flex;
            align-items: flex-end;
            gap: 2px;
            height: 200px;
            padding: 20px 0;
            overflow-x: auto;
        }}
        .timeline-bar {{
            flex: 1;
            min-width: 20px;
            background: linear-gradient(to top, #667eea, #764ba2);
            border-radius: 2px 2px 0 0;
            position: relative;
            cursor: pointer;
            transition: opacity 0.2s;
        }}
        .timeline-bar:hover {{
            opacity: 0.8;
        }}
        .timeline-bar::after {{
            content: attr(data-date) '\\A' attr(data-value) ' msgs';
            white-space: pre;
            position: absolute;
            bottom: 100%;
            left: 50%;
            transform: translateX(-50%);
            background: #333;
            color: white;
            padding: 5px 10px;
            border-radius: 4px;
            font-size: 0.75em;
            opacity: 0;
            pointer-events: none;
            transition: opacity 0.2s;
            z-index: 100;
        }}
        .timeline-bar:hover::after {{
            opacity: 1;
        }}
        
        /* Keywords */
        .keywords-grid {{
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            padding: 10px 0;
        }}
        .keyword-tag {{
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 8px 16px;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            border-radius: 20px;
            font-size: 0.9em;
            cursor: pointer;
            transition: transform 0.2s, box-shadow 0.2s;
            text-decoration: none;
            color: white;
        }}
        .keyword-tag:hover {{
            transform: translateY(-2px);
            box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);
        }}
        .keyword-count {{
            background: rgba(255,255,255,0.2);
            padding: 2px 8px;
            border-radius: 12px;
            font-size: 0.8em;
        }}
        
        /* User table */
        table {{
            width: 100%;
            border-collapse: collapse;
            font-size: 0.9em;
        }}
        th, td {{
            padding: 10px;
            text-align: left;
            border-bottom: 1px solid #2a2a4a;
        }}
        th {{ color: #667eea; font-weight: 600; }}
        tr:hover {{ background: rgba(102, 126, 234, 0.1); }}
        .user-link {{
            color: #667eea;
            text-decoration: none;
        }}
        .user-link:hover {{
            text-decoration: underline;
        }}
        .badge {{
            display: inline-block;
            padding: 3px 10px;
            border-radius: 15px;
            font-size: 0.75em;
            margin-left: 5px;
        }}
        .badge-expert {{ background: #667eea; }}
        .badge-active {{ background: #f5576c; }}
        
        /* Links */
        .links-list {{
            max-height: 400px;
            overflow-y: auto;
        }}
        .link-item {{
            padding: 12px;
            margin: 8px 0;
            background: rgba(255,255,255,0.05);
            border-radius: 8px;
            border-left: 3px solid #667eea;
        }}
        .link-item a {{
            color: #4facfe;
            text-decoration: none;
            word-break: break-all;
        }}
        .link-item a:hover {{
            text-decoration: underline;
        }}
        .link-meta {{
            color: #666;
            font-size: 0.8em;
            margin-top: 5px;
        }}
        
        /* Filtered messages */
        #filtered-messages {{
            display: none;
            margin-top: 20px;
            padding: 20px;
            background: rgba(102, 126, 234, 0.1);
            border-radius: 12px;
            border: 1px solid #667eea;
        }}
        .message-item {{
            padding: 10px;
            margin: 8px 0;
            background: rgba(0,0,0,0.3);
            border-radius: 8px;
            font-size: 0.9em;
        }}
        .message-header {{
            color: #888;
            font-size: 0.8em;
            margin-bottom: 5px;
        }}
        
        /* Insights */
        .insight-card {{
            background: linear-gradient(135deg, #1e3c72 0%, #2a5298 100%);
            padding: 15px;
            border-radius: 10px;
            margin: 10px 0;
            border-left: 4px solid #ffd700;
        }}
        .insight-card h4 {{
            color: #ffd700;
            margin-bottom: 8px;
        }}
        
        .close-btn {{
            float: right;
            background: #f5576c;
            color: white;
            border: none;
            padding: 5px 15px;
            border-radius: 4px;
            cursor: pointer;
        }}
    </style>
</head>
<body>
    <div class="container">
        <header>
            <h1>🔍 OSINT Dashboard</h1>
            <p class="subtitle">ЖК Страна Озерная - Юридические вопросы | {len(messages)} сообщений</p>
        </header>
        
        <!-- Stats -->
        <div class="stats-grid">
            <div class="stat-card">
                <div class="stat-number">{len(messages)}</div>
                <div class="stat-label">Всего сообщений</div>
            </div>
            <div class="stat-card">
                <div class="stat-number">{len(user_stats)}</div>
                <div class="stat-label">Участников</div>
            </div>
            <div class="stat-card">
                <div class="stat-number">{len(media_msgs)}</div>
                <div class="stat-label">Медиа</div>
            </div>
            <div class="stat-card">
                <div class="stat-number">{len(external_links)}</div>
                <div class="stat-label">Ссылки/упоминания</div>
            </div>
        </div>
        
        <!-- Timeline -->
        <div class="panel" style="margin-bottom: 20px;">
            <h2>📅 Активность по дням (последние 30 дней)</h2>
            <div class="timeline-chart">
'''

# Timeline bars
for date, count in timeline[-30:]:
    height = (count / max_timeline) * 100
    html += f'                <div class="timeline-bar" style="height: {height}%;" data-date="{date}" data-value="{count}"></div>\n'

html += '''            </div>
        </div>
'''

# Keywords
html += '''
        <!-- Keywords -->
        <div class="panel" style="margin-bottom: 20px;">
            <h2>🔑 Ключевые слова (нажми для фильтрации)</h2>
            <div class="keywords-grid">
'''

messages_json = json.dumps([{'id': m.get('id'), 'text': m.get('text', ''), 'date': m.get('date', '')[:10], 'sender': m.get('senderId')} for m in messages[:500]], ensure_ascii=False)

for kw, data in keyword_data.items():
    html += f'                <a href="#" class="keyword-tag" onclick="filterMessages(\'{kw}\'); return false;">{kw} <span class="keyword-count">{data["count"]}</span></a>\n'

html += f'''            </div>
        </div>
        
        <!-- Filtered Messages Panel -->
        <div id="filtered-messages">
            <button class="close-btn" onclick="closeFilter()">✕ Закрыть</button>
            <h3 id="filter-title">Сообщения</h3>
            <div id="messages-list"></div>
        </div>
        
        <!-- Top Users -->
        <div class="panel" style="margin-bottom: 20px;">
            <h2>👥 Топ-15 активных участников</h2>
            <table>
                <thead>
                    <tr>
                        <th>Пользователь</th>
                        <th>Сообщений</th>
                        <th>Символов</th>
                        <th>Медиа</th>
                        <th>Профиль</th>
                    </tr>
                </thead>
                <tbody>
'''

for user_id, stats in top_users:
    user_name = user_profiles.get(user_id, f"User {user_id[:8]}...")
    badges = []
    if stats['count'] > 50:
        badges.append('<span class="badge badge-active">Актив</span>')
    if stats['count'] > 100:
        badges.append('<span class="badge badge-expert">Лидер</span>')
    
    html += f'''
                    <tr>
                        <td><a href="tg://user?id={user_id}" class="user-link" target="_blank">{user_name}</a>{' '.join(badges)}</td>
                        <td>{stats['count']}</td>
                        <td>{stats['chars']}</td>
                        <td>{stats['media']}</td>
                        <td><a href="tg://user?id={user_id}" style="color:#4facfe;">Открыть ↗</a></td>
                    </tr>
'''

html += '''                </tbody>
            </table>
        </div>
'''

# External Links
html += '''
        <div class="grid-2">
            <div class="panel">
                <h2>🔗 Внешние ссылки и упоминания</h2>
                <div class="links-list">
'''

for link in external_links[:25]:
    urls_html = '<br>'.join([f'<a href="{url}" target="_blank">{url[:60]}...</a>' if len(url) > 60 else f'<a href="{url}" target="_blank">{url}</a>' for url in link['urls']])
    mentions_html = ' '.join([f'<a href="tg://resolve?domain={m}" target="_blank" style="color:#f5576c;">@{m}</a>' for m in link['mentions']])
    
    html += f'''
                    <div class="link-item">
                        <div>{link['text_preview'][:80]}...</div>
                        <div style="margin-top:8px;">{urls_html}</div>
                        <div style="margin-top:5px;">{mentions_html}</div>
                        <div class="link-meta">ID:{link['msg_id']} | {link['date']} | <a href="tg://user?id={link['sender']}">автор</a></div>
                    </div>
'''

html += '''                </div>
            </div>
            
            <div class="panel">
                <h2>💡 Ключевые инсайты</h2>
                
                <div class="insight-card">
                    <h4>🎯 Разделение по срокам ДДУ</h4>
                    Два лагеря: февраль 2026 vs май 2025. Разные стратегии суда и неустойки.
                </div>
                
                <div class="insight-card">
                    <h4>🏛️ Судебные стратегии</h4>
                    Никулинский (высокие выплаты) vs Чертановский (быстро но мало). Люди выбирают суд consciously.
                </div>
                
                <div class="insight-card">
                    <h4>📢 Внешние каналы</h4>
                    @ddu_consulting — источник возражений застройщика. @polyakova_n_urist — внешний юрист.
                </div>
                
                <div class="insight-card">
                    <h4>👥 Лидеры мнений</h4>
                    ID:752961005 и ID:6383813502 — координаторы, агрегируют инфу, отвечают на вопросы.
                </div>
                
                <div class="insight-card">
                    <h4>⚡ Предстоящие события</h4>
                    12.05, 27.05, 15.06 — первые заседания. Результаты станут прецедентом для остальных.
                </div>
            </div>
        </div>
        
        <footer style="text-align:center; padding:30px; color:#666; border-top:1px solid #2a2a4a; margin-top:30px;">
            <p>OSINT Analysis | Generated {datetime.now().strftime('%Y-%m-%d %H:%M')}</p>
        </footer>
    </div>
    
    <script>
        const messages = {messages_json};
        
        function filterMessages(keyword) {{
            const filtered = messages.filter(m => m.text && m.text.toLowerCase().includes(keyword.toLowerCase()));
            const container = document.getElementById('filtered-messages');
            const list = document.getElementById('messages-list');
            const title = document.getElementById('filter-title');
            
            title.textContent = `Сообщения с ключевым словом "${{keyword}}" (${{filtered.length}} найдено)`;
            
            list.innerHTML = filtered.slice(0, 20).map(m => `
                <div class="message-item">
                    <div class="message-header">
                        ID:${{m.id}} | ${{m.date}} | <a href="tg://user?id=${{m.sender}}" style="color:#667eea;">автор</a>
                    </div>
                    <div>${{m.text.substring(0, 200)}}${{m.text.length > 200 ? '...' : ''}}</div>
                </div>
            `).join('');
            
            if (filtered.length > 20) {{
                list.innerHTML += `<div style="text-align:center; padding:10px; color:#888;">...и ещё ${{filtered.length - 20}} сообщений</div>`;
            }}
            
            container.style.display = 'block';
            container.scrollIntoView({{ behavior: 'smooth' }});
        }}
        
        function closeFilter() {{
            document.getElementById('filtered-messages').style.display = 'none';
        }}
    </script>
</body>
</html>
'''

# Save
with open('/home/spec/work/tg-seeker/osint_dashboard.html', 'w', encoding='utf-8') as f:
    f.write(html)

print(f"✅ Dashboard updated!")
print(f"   - CSS-based charts (no external deps)")
print(f"   - Clickable keywords filter messages")
print(f"   - Clickable links (tg:// and https://)")
print(f"   - User profile links")
