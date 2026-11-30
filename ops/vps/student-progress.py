"""Read-only, credential-free progress export; names are joined locally."""
import argparse
import collections
import datetime as dt
import json
from pathlib import Path
import sqlite3


def export(database):
    db = sqlite3.connect(Path(database).resolve().as_uri() + '?mode=ro', uri=True)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA query_only=ON')
    db.execute('BEGIN')
    try:
        wid = db.execute("SELECT value FROM settings WHERE key='active_week'").fetchone()[0]
        week = json.loads(db.execute('SELECT content FROM weeks WHERE id=?', (wid,)).fetchone()[0])
        stage1 = {q['id'] for q in week['stage1_base']}
        stage2 = {q['id'] for q in week['stage2_grammar']}
        qids = stage1 | stage2
        students = [r[0] for r in db.execute('SELECT id FROM students WHERE is_demo=0 ORDER BY id')]
        real = set(students)
        attempts = collections.defaultdict(list)
        for row in db.execute('SELECT student_id,question_id,attempt_no,correct,created_at FROM attempts WHERE week_id=?', (wid,)):
            if row['student_id'] in real and row['question_id'] in qids:
                attempts[row['student_id']].append(dict(row))
        stored = db.execute('SELECT content FROM memory_decks WHERE week_id=?', (wid,)).fetchone()
        cards = {c['id'] for c in json.loads(stored[0])['cards']} if stored else set()
        memories = collections.defaultdict(list)
        for row in db.execute('SELECT student_id,card_id,status,reviewed_at FROM memory_progress WHERE week_id=?', (wid,)):
            if row['student_id'] in real and row['card_id'] in cards:
                memories[row['student_id']].append(dict(row))
        tickets = collections.defaultdict(list)
        for row in db.execute('SELECT student_id,submitted_at,correct,streak_after FROM ladder_tickets WHERE submitted_at IS NOT NULL AND abandoned=0 AND answer IS NOT NULL'):
            if row['student_id'] in real:
                tickets[row['student_id']].append(dict(row))
        last = {}
        for table, column in [('attempts', 'created_at'), ('memory_progress', 'reviewed_at'), ('review_attempts', 'created_at'), ('writings', 'created_at')]:
            for row in db.execute(f'SELECT student_id,MAX({column}) at FROM {table} GROUP BY student_id'):
                if row['student_id'] in real:
                    last[row['student_id']] = max(last.get(row['student_id'], 0), row['at'])
        output = []
        for sid in students:
            rows, memory, ladder = attempts[sid], memories[sid], tickets[sid]
            done = {r['question_id'] for r in rows if r['correct'] or r['attempt_no'] >= 2}
            first = [r for r in rows if r['attempt_no'] == 1]
            latest = max([last.get(sid, 0), *[r['submitted_at'] for r in ladder]])
            output.append({'id': sid, 'done': len(done), 'stage1_done': len(done & stage1),
                           'stage2_done': len(done & stage2), 'first_answers': len(first),
                           'first_correct': sum(r['correct'] for r in first),
                           'memory_reviewed': len(memory), 'memory_known': sum(r['status'] == 'known' for r in memory),
                           'ladder_answers': len(ladder), 'ladder_correct': sum(r['correct'] for r in ladder),
                           'best_streak': max([0, *[r['streak_after'] for r in ladder]]), 'last_activity': latest or None})
        return {'as_of': dt.datetime.now(dt.timezone.utc).isoformat(),
                'week': {'id': wid, 'title': week['unit_title'], 'label': week['week_label'],
                         'total': len(qids), 'stage1_total': len(stage1), 'stage2_total': len(stage2), 'memory_total': len(cards)},
                'students': output}
    finally:
        db.rollback()
        db.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', default='/var/lib/weekly-learn/app.sqlite')
    print(json.dumps(export(parser.parse_args().database), ensure_ascii=False))
