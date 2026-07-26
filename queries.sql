-- Useful SQL queries for analyzing Telegram data
-- Run with: sqlite3 telegram_data.db < queries.sql

-- 1. Get latest messages about ЗОС/РНВЭ
SELECT 
    datetime(date) as msg_date,
    sender_name,
    substr(text, 1, 200) as preview
FROM messages 
WHERE text LIKE '%ЗОС%' OR text LIKE '%РНВЭ%' OR text LIKE '%зос%' OR text LIKE '%рнвэ%'
ORDER BY date DESC
LIMIT 20;

-- 2. Most active users (top 10)
SELECT 
    sender_id,
    sender_name,
    COUNT(*) as message_count
FROM messages 
WHERE chat_id = -1001816391704
GROUP BY sender_id 
ORDER BY message_count DESC 
LIMIT 10;

-- 3. Messages per day (last 30 days)
SELECT 
    date(date) as day,
    COUNT(*) as message_count
FROM messages 
WHERE chat_id = -1001816391704
  AND date >= datetime('now', '-30 days')
GROUP BY day
ORDER BY day DESC;

-- 4. Search for specific legal terms
SELECT 
    datetime(date) as msg_date,
    sender_name,
    text
FROM messages 
WHERE text LIKE '%неустойка%'
   OR text LIKE '%суд%'
   OR text LIKE '%иск%'
   OR text LIKE '%претензия%'
ORDER BY date DESC
LIMIT 30;

-- 5. Thread analysis (replies)
SELECT 
    m1.id as message_id,
    m1.sender_name as author,
    substr(m1.text, 1, 100) as original,
    COUNT(m2.id) as reply_count
FROM messages m1
LEFT JOIN messages m2 ON m2.reply_to_msg_id = m1.id
WHERE m1.chat_id = -1001816391704
GROUP BY m1.id
HAVING reply_count > 5
ORDER BY reply_count DESC
LIMIT 20;

-- 6. Timeline of construction milestones
SELECT 
    date(date) as day,
    sender_name,
    substr(text, 1, 300) as update_text
FROM messages 
WHERE chat_id = -1001816391704
  AND (
    text LIKE '%ЗОС%' 
    OR text LIKE '%РНВЭ%' 
    OR text LIKE '%ввод в эксплуатацию%'
    OR text LIKE '%ключи%'
    OR text LIKE '%сдача%'
  )
ORDER BY date DESC
LIMIT 50;

-- 7. Media messages count
SELECT 
    media_type,
    COUNT(*) as count
FROM messages 
WHERE chat_id = -1001816391704
  AND media_type IS NOT NULL
GROUP BY media_type
ORDER BY count DESC;

-- 9. Lawyer mentions with contacts
SELECT 
    datetime(date) as msg_date,
    sender_name,
    substr(text, 1, 300) as text
FROM messages 
WHERE chat_id = -1001816391704
  AND (text LIKE '%юрист%' OR text LIKE '%адвокат%')
ORDER BY date DESC
LIMIT 30;

-- 10. Messages mentioning specific known lawyers
SELECT 
    datetime(date) as msg_date,
    sender_name,
    substr(text, 1, 200) as preview
FROM messages 
WHERE chat_id = -1001816391704
  AND (text LIKE '%@polyakova_n_urist%'
    OR text LIKE '%Перунов%'
    OR text LIKE '%Филин%'
    OR text LIKE '%+79051319841%'
    OR text LIKE '%+79160336426%'
    OR text LIKE '%+79164231984%'
    OR text LIKE '%+79167398662%')
ORDER BY date DESC
LIMIT 30;

-- 11. Most mentioned lawyers (by keyword frequency in context)
SELECT 
    substr(text, instr(text, 'юрист'), 80) as context,
    COUNT(*) as mention_count
FROM messages 
WHERE chat_id = -1001816391704
  AND text LIKE '%юрист%'
GROUP BY context
ORDER BY mention_count DESC
LIMIT 20;

-- 12. Users who most discuss lawyers
SELECT 
    sender_id,
    sender_name,
    COUNT(*) as lawyer_mentions
FROM messages 
WHERE chat_id = -1001816391704
  AND (text LIKE '%юрист%' OR text LIKE '%адвокат%')
GROUP BY sender_id
ORDER BY lawyer_mentions DESC
LIMIT 10;

-- 8. Forwarded messages (external sources)
SELECT 
    datetime(date) as msg_date,
    sender_name,
    forward_from,
    substr(text, 1, 200) as preview
FROM messages 
WHERE chat_id = -1001816391704
  AND forward_from IS NOT NULL
ORDER BY date DESC
LIMIT 20;
