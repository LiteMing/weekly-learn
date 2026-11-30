"""Join a progress-only snapshot to the original private printed roster.

Exports contain names and learning results, never PINs or hashes. The source
roster is read without invoking the account generator or changing credentials.
"""
import argparse
import collections
import csv
import datetime as dt
import json
from pathlib import Path

TZ = dt.timezone(dt.timedelta(hours=8))
PROGRESS_FIELDS = ('id', 'done', 'stage1_done', 'stage2_done', 'first_answers', 'first_correct',
                   'memory_reviewed', 'memory_known', 'ladder_answers', 'ladder_correct',
                   'best_streak', 'last_activity')


def build(snapshot, roster):
    source = roster['records']
    mapping = {str(r['id']): r for r in source}
    ids = [str(r['id']) for r in snapshot['students']]
    if len(mapping) != len(source) or len(set(ids)) != len(ids) or set(ids) != set(mapping):
        raise ValueError('Printed roster and real production accounts must match exactly')
    week = snapshot['week']
    rows = []
    for progress in snapshot['students']:
        person = mapping[str(progress['id'])]
        state = '已完成' if progress['done'] == week['total'] else '进行中' if progress['first_answers'] else '未开始'
        rows.append({**{key: progress[key] for key in PROGRESS_FIELDS}, 'class_id': str(person['class_id']), 'number': person['number'],
                     'name': person['name'], 'status': state})
    rows.sort(key=lambda r: (r['class_id'], r['number']))
    summaries = []
    for class_id in sorted({r['class_id'] for r in rows}):
        students = [r for r in rows if r['class_id'] == class_id]
        count = collections.Counter(r['status'] for r in students)
        first = sum(r['first_answers'] for r in students)
        summaries.append({'class_id': class_id, 'students': len(students), 'completed': count['已完成'],
                          'in_progress': count['进行中'], 'not_started': count['未开始'],
                          'completion_rate': count['已完成'] / len(students),
                          'first_accuracy': sum(r['first_correct'] for r in students) / first if first else None,
                          'memory_users': sum(r['memory_reviewed'] > 0 for r in students),
                          'memory_finished': sum(r['memory_known'] == week['memory_total'] and week['memory_total'] > 0 for r in students),
                          'ladder_users': sum(r['ladder_answers'] > 0 for r in students),
                          'ladder_answers': sum(r['ladder_answers'] for r in students),
                          'no_learning_record': sum(r['last_activity'] is None for r in students)})
    return {'as_of': snapshot['as_of'], 'week': week, 'classes': summaries, 'students': rows}


def localtime(value):
    return dt.datetime.fromtimestamp(value / 1000, TZ).strftime('%m-%d %H:%M') if value else ''


def export(report, output):
    from openpyxl import Workbook, load_workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    output.mkdir(parents=True, exist_ok=True)
    week = report['week']
    header = ['序号', '姓名', '平台学号', '本周状态', '完成题数', '总题数', '第一阶完成', '第二阶完成',
              '首答正确率', '卡片记住', '卡片总数', '天梯答题数', '天梯正确率', '最长连击', '最后学习时间']
    def values(r):
        return [r['number'], r['name'], r['id'], r['status'], r['done'], week['total'], r['stage1_done'],
                r['stage2_done'], round(r['first_correct'] / r['first_answers'], 4) if r['first_answers'] else None,
                r['memory_known'], week['memory_total'], r['ladder_answers'],
                round(r['ladder_correct'] / r['ladder_answers'], 4) if r['ladder_answers'] else None,
                r['best_streak'], localtime(r['last_activity'])]
    book = Workbook()
    overview = book.active
    overview.title = '两班汇总'
    overview.append(['班级', '人数', '已完成', '进行中', '未开始', '完成率', '首答正确率', '卡片使用', '卡片全部记住', '天梯人数', '天梯答题数', '无学习记录'])
    for s in report['classes']:
        overview.append([s[k] for k in ['class_id', 'students', 'completed', 'in_progress', 'not_started', 'completion_rate',
                                       'first_accuracy', 'memory_users', 'memory_finished', 'ladder_users', 'ladder_answers', 'no_learning_record']])
    for row in overview.iter_rows(min_row=2):
        row[5].number_format = row[6].number_format = '0.0%'
    moment = dt.datetime.fromisoformat(report['as_of']).astimezone(TZ).strftime('%Y-%m-%d %H:%M')
    lines = [f'# 两班学习情况｜{moment}', '', f"{week['title']}｜本周 {week['total']} 题、记忆卡片 {week['memory_total']} 张。", '',
             '完成表示已走完规定作答流程，含第二次作答，不代表全部答对。卡片“记住”为学生自标记。', '']
    for summary in report['classes']:
        cid = summary['class_id'];rows = [r for r in report['students'] if r['class_id'] == cid]
        sheet = book.create_sheet(f'{cid}班')
        sheet.append(header)
        for r in rows:
            sheet.append(values(r))
        for row in sheet.iter_rows(min_row=2):
            row[2].number_format = '@'
            row[8].number_format = row[12].number_format = '0.0%'
            color = {'已完成': 'E8F2E8', '进行中': 'FFF4DA', '未开始': 'F2F2F2'}[row[3].value]
            row[3].fill = PatternFill('solid', fgColor=color)
        with (output / f'{cid}班_逐人学习情况.csv').open('w', encoding='utf-8-sig', newline='') as handle:
            writer = csv.writer(handle);writer.writerow(header)
            for r in rows:
                writer.writerow([("'" + v if isinstance(v, str) and v.startswith(('=', '+', '-', '@', '\t', '\r')) else v) for v in values(r)])
        lines.extend([f'## {cid} 班（{len(rows)} 人）', '',
                      f"已完成 {summary['completed']} 人；进行中 {summary['in_progress']} 人；未开始 {summary['not_started']} 人。", ''])
        for status in ['已完成', '进行中', '未开始']:
            own = [r for r in rows if r['status'] == status]
            lines.extend([f'### {status}（{len(own)} 人）', ''])
            lines.append('、'.join(f"{r['name']}（{r['done']}/{week['total']}）" if status == '进行中' else r['name'] for r in own) or '无')
            lines.append('')
    for sheet in book:
        sheet.freeze_panes = 'A2';sheet.auto_filter.ref = sheet.dimensions
        sheet.sheet_view.showGridLines = False
        for cell in sheet[1]:
            cell.font = Font(name='Microsoft YaHei', bold=True, color='FFFFFF')
            cell.fill = PatternFill('solid', fgColor='405A55')
            cell.alignment = Alignment(vertical='center')
        sheet.row_dimensions[1].height = 27
        for column in sheet.columns:
            letter = column[0].column_letter
            sheet.column_dimensions[letter].width = 19 if column[0].value == '最后学习时间' else 16 if column[0].value == '平台学号' else 13
        sheet.sheet_properties.pageSetUpPr.fitToPage = True
        sheet.page_setup.orientation = 'landscape';sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
        sheet.page_setup.fitToWidth = 1;sheet.page_setup.fitToHeight = 0
        sheet.print_title_rows = '1:1'
    target = output / '两班逐人学习情况.xlsx'
    book.save(target)
    checked = load_workbook(target, read_only=True, data_only=True)
    assert checked.sheetnames == ['两班汇总', *[f"{s['class_id']}班" for s in report['classes']]]
    for s in report['classes']:
        assert checked[f"{s['class_id']}班"].max_row == s['students'] + 1
    checked.close()
    (output / '两班学习情况.md').write_text('\n'.join(lines), encoding='utf-8')
    (output / '学习快照_不含口令.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    return target


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--snapshot', type=Path, required=True)
    parser.add_argument('--roster', type=Path, default=Path('其他材料/账号打印单/账号信息_教师保管.json'))
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    result = build(json.loads(args.snapshot.read_text(encoding='utf-8')), json.loads(args.roster.read_text(encoding='utf-8')))
    path = export(result, args.output)
    print(json.dumps({'as_of': result['as_of'], 'classes': result['classes'], 'excel': str(path),
                      'groups': {s['class_id']: {status: [{'name': r['name'], 'done': r['done']} for r in result['students']
                                if r['class_id'] == s['class_id'] and r['status'] == status] for status in ['已完成', '进行中', '未开始']}
                                 for s in result['classes']}}, ensure_ascii=False))
