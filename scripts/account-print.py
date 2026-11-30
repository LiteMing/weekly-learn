"""Prepare private, printable account cards from the local class spreadsheets.

No accounts are imported and no scores are copied. Existing generated credentials
are reused so regenerating a printout never silently changes a student's PIN.
"""

from __future__ import annotations

import argparse
import base64
import csv
import hashlib
import html
import json
import re
import secrets
import zipfile
from collections import Counter
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
ANIMALS = ["小松鼠", "小海獭", "小白鲸", "小熊猫", "小企鹅", "小海豹", "小树袋熊", "小鹿", "小刺猬", "小海豚", "小兔", "小狐狸"]

STYLE = """
@page { size: A4 portrait; margin: 12mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; color: #111; font-family: "Microsoft YaHei", "SimSun", sans-serif; }
body { background: #e9e9e9; }
.sheet { width: 186mm; height: 272mm; margin: 8mm auto; background: white; display: flex; flex-direction: column; break-after: page; page-break-after: always; }
.sheet:last-child { break-after: auto; page-break-after: auto; }
.sheet-header { height: 14mm; flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 4mm; border-bottom: .3mm solid #222; margin-bottom: 3mm; }
.sheet-header h1 { margin: 0; font-size: 13pt; font-weight: 700; }
.sheet-header span { font-size: 8.5pt; white-space: nowrap; }
.cards-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: repeat(6, 39mm); gap: 3mm 4mm; }
.account-card { min-width: 0; border: .2mm dashed #888; padding: 2.4mm 3mm; display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; break-inside: avoid; }
.card-heading, .person, .credentials { display: flex; align-items: baseline; justify-content: space-between; gap: 3mm; }
.card-heading { font-size: 8pt; color: #444; }
.person { font-size: 9pt; }
.person strong { font-size: 11pt; font-weight: 700; }
.person small { font-size: 8pt; color: #444; }
.credentials > div { display: flex; gap: 2mm; align-items: baseline; }
.credentials span { font-size: 8.5pt; }
.credentials strong { font-family: Consolas, "Courier New", monospace; font-size: 15pt; letter-spacing: .5pt; }
.access { display: flex; align-items: baseline; min-width: 0; font-size: 8pt; gap: 1mm; line-height: 1.4; }
.access-label { white-space: nowrap; }
.access-line { flex: 1; min-width: 0; border-bottom: .2mm solid #444; height: 3mm; }
.access-url { font-size: 7.8pt; overflow-wrap: anywhere; }
.card-body { display: grid; grid-template-columns: minmax(0, 1fr) 23mm; gap: 2mm; align-items: center; }
.card-info { min-width: 0; display: flex; flex-direction: column; gap: 1.4mm; }
.has-qr .credentials { align-items: flex-start; flex-direction: column; gap: .7mm; }
.has-qr .person { gap: 1mm; }
.has-qr .person small { white-space: nowrap; }
.access-qr { margin: 0; display: flex; flex-direction: column; align-items: center; gap: .3mm; }
.entry-qr { display: block; width: 23mm; height: 23mm; }
.access-qr figcaption { font-size: 7pt; line-height: 1.1; white-space: nowrap; }
.card-bottom { display: flex; align-items: baseline; justify-content: space-between; gap: 2mm; font-size: 7.3pt; line-height: 1.2; color: #444; white-space: nowrap; }
.card-bottom .entry-address { font-family: Consolas, "Courier New", monospace; color: #111; font-size: 8pt; }
.card-note { font-size: 7.5pt; color: #444; margin: 0; }
.sheet-footer { margin-top: auto; min-height: 6mm; display: flex; justify-content: space-between; align-items: flex-end; gap: 3mm; font-size: 8pt; color: #444; }
.teacher-note { font-size: 8.5pt; margin: 0 0 3mm; line-height: 1.6; }
.teacher-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 10pt; }
.teacher-table th, .teacher-table td { border: .2mm solid #777; height: 7.8mm; padding: 1.4mm 2mm; text-align: center; vertical-align: middle; }
.teacher-table th { background: #eee; font-size: 9pt; }
.teacher-table td.code { font-family: Consolas, "Courier New", monospace; font-size: 11pt; letter-spacing: .4pt; }
@media print { body { background: white; } .sheet { margin: 0; } }
"""


def esc(value: object) -> str:
    return html.escape(str(value), quote=True)


def read_class(path: Path) -> list[dict]:
    # These source exports have incorrect worksheet dimensions; read actual XML
    # rows rather than trusting the advertised spreadsheet range.
    with zipfile.ZipFile(path) as archive:
        strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            strings = [
                "".join(node.text or "" for node in item.iterfind(".//s:t", NS))
                for item in ET.fromstring(archive.read("xl/sharedStrings.xml")).findall("s:si", NS)
            ]
        sheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
        rows = []
        for row in sheet.findall("s:sheetData/s:row", NS):
            values = {}
            for cell in row.findall("s:c", NS):
                node = cell.find("s:v", NS)
                value = node.text or "" if node is not None else ""
                if cell.attrib.get("t") == "s" and value:
                    value = strings[int(value)]
                elif cell.attrib.get("t") == "inlineStr":
                    value = "".join(n.text or "" for n in cell.findall(".//s:t", NS))
                values[re.sub(r"\d+$", "", cell.attrib["r"])] = value.strip()
            if int(row.attrib["r"]) == 3:
                if (values.get("B"), values.get("C"), values.get("D")) != ("班级", "考号", "姓名"):
                    raise ValueError("Source columns do not match the expected class/exam/name headers")
            if int(row.attrib["r"]) < 5 or not values.get("D"):
                continue
            class_id, exam_id, name = values.get("B", ""), values.get("C", ""), values["D"]
            if not re.fullmatch(r"\d{4}", class_id) or not re.fullmatch(r"\d+", exam_id):
                raise ValueError("Invalid student identifier in source spreadsheet")
            key = hashlib.sha256(f"{class_id}\0{exam_id}".encode()).hexdigest()
            rows.append({"source_key": key, "class_id": class_id, "name": name, "exam_id": exam_id})
        if not rows or len({r["source_key"] for r in rows}) != len(rows):
            raise ValueError("Empty source roster or duplicated source identifiers")
        return sorted(rows, key=lambda row: (row["class_id"], int(row["exam_id"])))


def document(title: str, sheets: list[str]) -> str:
    return f'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>{esc(title)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>{STYLE}</style></head><body>{"".join(sheets)}</body></html>'


@lru_cache(maxsize=8)
def qr_assets(url: str) -> tuple[bytes, bytes]:
    import qrcode
    from qrcode.image.svg import SvgPathImage

    code = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=10, border=4)
    code.add_data(url)
    code.make(fit=True)
    svg, png = BytesIO(), BytesIO()
    code.make_image(image_factory=SvgPathImage).save(svg)
    code.make_image(fill_color="black", back_color="white").save(png)
    return svg.getvalue(), png.getvalue()


def access_html(url: str) -> str:
    if not url:
        return '<div class="access"><span class="access-label">学习入口：</span><span class="access-line"></span></div>'
    image = base64.b64encode(qr_assets(url)[0]).decode("ascii")
    return f'<figure class="access-qr"><img class="entry-qr" src="data:image/svg+xml;base64,{image}" alt="学习入口二维码"><figcaption>扫码进入学习</figcaption></figure>'


def account_card(row: dict, url: str) -> str:
    person = f'<div class="person"><span>姓名：<strong class="student-name">{esc(row["name"])}</strong></span><small>序号 {row["number"]:02d}</small></div>'
    credentials = f'<div class="credentials"><div><span>学号</span><strong class="account-id">{row["id"]}</strong></div><div><span>口令</span><strong class="account-pin">{row["pin"]}</strong></div></div>'
    body = (f'<div class="card-body"><div class="card-info">{person}{credentials}</div>{access_html(url)}</div>'
            if url else f'{person}{credentials}{access_html(url)}')
    footer = (f'<div class="card-bottom"><span>学习入口：<span class="entry-address">{esc(url.rstrip("/"))}</span></span><span>免费 · 自愿使用</span></div>'
              if url else '<p class="card-note">免费 · 自愿使用；请妥善保管，按老师通知访问。</p>')
    return f'''<article class="account-card{' has-qr' if url else ''}" data-account="{esc(row['id'])}">
    <div class="card-heading"><span>每周自检 · 七年级英语</span><span>{esc(row['class_id'])} 班</span></div>
    {body}
    {footer}</article>'''


def card_sheets(class_id: str, rows: list[dict], url: str) -> list[str]:
    pages = (len(rows) + 11) // 12
    return [f'''<section class="sheet" data-kind="cards">
    <header class="sheet-header"><h1>{class_id} 班｜英语学习账号条</h1><span>全班 {len(rows)} 人 · 第 {page + 1}/{pages} 页</span></header>
    <div class="cards-grid">{''.join(account_card(row, url) for row in rows[page * 12:(page + 1) * 12])}</div>
    <footer class="sheet-footer"><span>沿虚线裁开，核对姓名后单独发放，每人一条。</span><span>{class_id} 班</span></footer></section>'''
    for page in range(pages)]


def teacher_sheets(class_id: str, rows: list[dict]) -> list[str]:
    pages = (len(rows) + 26) // 27
    sheets = []
    for page in range(pages):
        body = ''.join(f'''<tr><td>{row['number']:02d}</td><td class="student-name">{esc(row['name'])}</td><td class="code account-id">{row['id']}</td><td class="code account-pin">{row['pin']}</td><td>{esc(row['alias'])}</td><td>□</td></tr>''' for row in rows[page * 27:(page + 1) * 27])
        sheets.append(f'''<section class="sheet" data-kind="teacher">
        <header class="sheet-header"><h1>{class_id} 班｜账号发放核对表</h1><span>第 {page + 1}/{pages} 页 · 共 {len(rows)} 人</span></header>
        <p class="teacher-note">教师留存。请逐一核对姓名和账号条，发放后勾选“已领”。学生登录输入“学号”和“学习口令”。</p>
        <table class="teacher-table"><colgroup><col style="width:8%"><col style="width:16%"><col style="width:19%"><col style="width:19%"><col style="width:28%"><col style="width:10%"></colgroup>
        <thead><tr><th>序号</th><th>姓名</th><th>平台学号</th><th>初始口令</th><th>学习代号</th><th>已领</th></tr></thead><tbody>{body}</tbody></table>
        <footer class="sheet-footer"><span>仅单独交付对应学生；请勿整班群发这份含口令总表。</span><span>{class_id} 班 · 教师留存</span></footer></section>''')
    return sheets


def write_excel(output: Path, rows: list[dict]) -> None:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.worksheet.pagebreak import Break
    from openpyxl.worksheet.page import PageMargins

    book = Workbook()
    sheet = book.active
    sheet.title = "账号核对总表"
    sheet.merge_cells("A1:G1")
    sheet["A1"] = "每周自检 · 七年级英语账号发放核对总表"
    sheet["A1"].font = Font(name="Microsoft YaHei", size=16, bold=True)
    sheet.row_dimensions[1].height = 32
    sheet.merge_cells("A2:G2")
    sheet["A2"] = "教师留存；账号待导入使用环境后生效。请按姓名单独发放，并在已发放栏做记录。"
    sheet["A2"].font = Font(name="Microsoft YaHei", size=10)
    sheet.row_dimensions[2].height = 28
    headers = ["班级", "序号", "姓名", "平台学号", "初始口令", "学习代号", "已发放"]
    sheet.append(headers)
    edge = Side(style="thin", color="B0B0B0")
    for cell in sheet[3]:
        cell.font = Font(name="Microsoft YaHei", size=10, bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="334155")
        cell.alignment = Alignment(horizontal="center", vertical="center")
    sheet.row_dimensions[3].height = 26
    last_class = None
    for index, row in enumerate(rows, 4):
        if last_class is not None and row["class_id"] != last_class:
            sheet.row_breaks.append(Break(id=index - 1))
        last_class = row["class_id"]
        sheet.append([row["class_id"], f'{row["number"]:02d}', row["name"], row["id"], row["pin"], row["alias"], ""])
        sheet.row_dimensions[index].height = 24
        for cell in sheet[index]:
            cell.font = Font(name="Microsoft YaHei", size=10)
            cell.number_format = "@"
            cell.alignment = Alignment(horizontal="center", vertical="center")
            cell.border = Border(left=edge, right=edge, top=edge, bottom=edge)
    for column, width in zip("ABCDEFG", [11, 8, 14, 17, 17, 22, 11]):
        sheet.column_dimensions[column].width = width
    sheet.freeze_panes = "D4"
    sheet.auto_filter.ref = f"A3:G{sheet.max_row}"
    sheet.print_title_rows = "1:3"
    sheet.print_area = f"A1:G{sheet.max_row}"
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
    sheet.page_setup.orientation = "portrait"
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.page_margins = PageMargins(left=.4, right=.4, top=.4, bottom=.4, header=.1, footer=.2)
    sheet.oddFooter.center.text = "第 &P / &N 页 · 教师留存"
    book.save(output / "教师核对总表.xlsx")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=ROOT / "其他材料")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--url", default=None, help="Student login URL encoded in every card's QR; reuse the saved URL when omitted")
    parser.add_argument("--cards-only", action="store_true", help="Reprint existing student cards without replacing teacher tables or import bundles")
    parser.add_argument("--issued-roster", action="store_true", help="Rebuild teacher tables and imports from already issued accounts")
    parser.add_argument("--filename-suffix", default="", help="Optional suffix for versioned HTML/PDF printouts")
    args = parser.parse_args()
    if not re.fullmatch(r"[\w-]{0,30}", args.filename_suffix):
        raise ValueError("Filename suffix may contain only letters, digits, underscores and hyphens")
    if args.url is not None and args.url and (not re.match(r"^https?://[^\s]+$", args.url) or len(args.url) > 120):
        raise ValueError("Provide a valid HTTP(S) student URL, or leave the URL blank")
    source = args.input.resolve()
    output = (args.output or source / "账号打印单").resolve()
    output.mkdir(parents=True, exist_ok=True)
    manifest_path = output / "账号信息_教师保管.json"
    previous = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {"records": []}
    retired = previous.get("retired", [])
    excluded = {r["source_key"] for r in retired}
    reserved = {r["id"] for r in retired}
    previous["records"] = [r for r in previous["records"] if r["source_key"] not in excluded and r["id"] not in reserved]
    if args.cards_only or args.issued_roster:
        if not previous["records"]:
            raise ValueError("Cards-only mode needs an existing account manifest")
        # Reprinting uses the issued account list, not later spreadsheet exports
        # that may contain duplicate rosters or a different student population.
        input_rows = previous["records"]
        paths = [source / name for name in previous.get("source_files", [])]
    else:
        paths = sorted(source.glob("*.xlsx"))
        if not paths:
            raise ValueError("No XLSX source files found")
        input_rows = [row for path in paths for row in read_class(path)]
        input_rows.sort(key=lambda row: (row["class_id"], int(row["exam_id"])))
    input_rows = [row for row in input_rows if row["source_key"] not in excluded]
    if len({row["source_key"] for row in input_rows}) != len(input_rows):
        raise ValueError("The same student occurs more than once in the supplied sources")
    if args.url is None:
        args.url = previous.get("url", "")
    if args.url and (not re.match(r"^https?://[^\s]+$", args.url) or len(args.url) > 120):
        raise ValueError("Provide a valid HTTP(S) student URL, or leave the URL blank")
    # Prepare the QR before replacing any existing printout or credentials.
    if args.url:
        svg, png = qr_assets(args.url)
        (output / "学习入口二维码.svg").write_bytes(svg)
        (output / "学习入口二维码.png").write_bytes(png)
    known = {row["source_key"]: row for row in previous["records"]}
    if args.cards_only and any(row["source_key"] not in known for row in input_rows):
        raise ValueError("Cards-only mode requires an existing generated account for every student")
    used_ids = {row["id"] for row in previous["records"]} | reserved
    used_pins = {row["pin"] for row in previous["records"]}
    records = []
    for source_row in input_rows:
        key, class_id = source_row["source_key"], source_row["class_id"]
        if key in known:
            row = {**known[key], "name": source_row["name"]}
        else:
            number = next((n for n in range(1, 100) if f"{class_id}{n:02d}" not in used_ids), None)
            if number is None:
                raise ValueError("A class exceeds the supported 99-account numbering range")
            student_id = f"{class_id}{number:02d}"
            pin = str(secrets.randbelow(900000) + 100000)
            while pin in used_pins:
                pin = str(secrets.randbelow(900000) + 100000)
            row = {"source_key": key, "class_id": class_id, "number": number, "name": source_row["name"], "id": student_id, "pin": pin, "alias": f"{class_id[-2:]}班·{ANIMALS[(number - 1) % len(ANIMALS)]}{number:02d}"}
            used_ids.add(student_id)
            used_pins.add(pin)
        if not re.fullmatch(r"\d{6}", row["id"]) or not re.fullmatch(r"\d{6}", row["pin"]) or len(row["alias"]) > 20:
            raise ValueError("Generated record is not compatible with the application account schema")
        records.append(row)
    records.sort(key=lambda row: (row["class_id"], row["number"]))
    if len({row["id"] for row in records}) != len(records) or len({row["pin"] for row in records}) != len(records):
        raise ValueError("Duplicate generated credentials")
    # Preserve older mappings if a later source file temporarily omits students.
    archive = {**known, **{row["source_key"]: row for row in records}}
    manifest = ({**previous, "url": args.url} if args.cards_only else {"schema_version": 1, "status": "generated_not_imported", "url": args.url, "source_files": [path.name for path in paths], "records": sorted(archive.values(), key=lambda row: (row["class_id"], row["number"]))})
    if retired:
        manifest["retired"] = retired
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    imports = output / "教师导入包"
    if not args.cards_only:
        imports.mkdir(exist_ok=True)
    combined, teacher, pdf_jobs, counts = [], [], [], Counter()
    for class_id in sorted({row["class_id"] for row in records}):
        group = [row for row in records if row["class_id"] == class_id]
        counts[class_id] = len(group)
        pages = card_sheets(class_id, group, args.url)
        stem = f"学生账号条_{class_id}班{args.filename_suffix}"
        (output / f"{stem}.html").write_text(document(stem, pages), encoding="utf-8")
        pdf_jobs.append({"stem": stem, "pages": len(pages), "cards": len(group)})
        combined.extend(pages)
        if not args.cards_only:
            teacher.extend(teacher_sheets(class_id, group))
        for start in range(0, 0 if args.cards_only else len(group), 30):
            batch = [{key: row[key] for key in ["id", "alias", "pin"]} for row in group[start:start + 30]]
            name = f"{class_id}班_第{start // 30 + 1}批_{len(batch)}人.json"
            (imports / name).write_text(json.dumps(batch, ensure_ascii=False, indent=2), encoding="utf-8")
    combined_stem = f"学生账号条_两班合并{args.filename_suffix}"
    jobs = [(combined_stem, combined, len(records))]
    if not args.cards_only:
        jobs.append(("教师核对总表", teacher, 0))
    for stem, sheets, card_count in jobs:
        (output / f"{stem}.html").write_text(document(stem, sheets), encoding="utf-8")
        pdf_jobs.append({"stem": stem, "pages": len(sheets), "cards": card_count})
    if not args.cards_only:
        write_excel(output, records)
        with (output / "教师核对总表.csv").open("w", encoding="utf-8-sig", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(["班级", "序号", "姓名", "平台学号", "初始口令", "学习代号", "已发放"])
            for row in records:
                writer.writerow([row["class_id"], f'{row["number"]:02d}', row["name"], row["id"], row["pin"], row["alias"], ""])
    instructions = f'''# 家长会账号打印说明

本次共 {len(records)} 人：{'；'.join(f'{key} 班 {value} 人' for key, value in sorted(counts.items()))}。

## 打印与发放

- 学生账号条：A4 纵向、实际大小或 100%、单面打印；每页 12 条。按虚线裁开，核对姓名后每人发一条。
- 本次学生打印文件带“{args.filename_suffix or '无额外后缀'}”后缀；两班可分别打印，也可用“{combined_stem}.pdf”连续打印；班级之间另起一页。
- “教师核对总表.pdf”用于现场勾选发放；Excel/CSV 总表用于教师检索、补打。
- HTML 是同版可打印文件，浏览器打开后 Ctrl+P，关闭浏览器额外页眉页脚。
- {'每张账号条右侧为学习入口二维码，扫码后输入学号和口令。二维码只含统一入口，不含姓名、账号或口令。对应网址：' + args.url if args.url else '尚未提供正式学生访问网址，账号条暂留填写线；提供正式入口后用 --url 重新生成二维码版，不会改变账号和口令。'}
- {'卡片底部同时保留完整入口地址，可在浏览器手动输入。' if args.url else '入口地址待配置。'}
- {'同目录另附“学习入口二维码.png / .svg”，可单独展示；HTML 内嵌矢量二维码，离线打印不需要联网。' if args.url else '日本 VPS 的线路测试地址不是学生登录页，不能当作正式学习入口印发。'}

## 账号生效

这些是新生成的待导入账号，生成打印文件不会创建或覆盖应用数据库中的账号。
在实际使用环境的教师登录页登录，进入“试用账号”，依次粘贴“教师导入包”里的 4 个 JSON 文件并创建。
每批不超过 30 人；导入包只有平台学号、学习代号、口令，不包含真实姓名和成绩。
如果提示学号已存在，请先核对原账号，不要为了导入而覆盖历史口令或作答。

## 编号与补打

学号为班号加两位序号，共 6 位；首次按考号升序分配，不按成绩排名。
口令为独立随机 6 位数字，班级之间的学号不重复，所有新口令也已检查无重复。
“账号信息_教师保管.json”保存补打所需的对应关系。重新运行脚本会复用原账号和口令，避免纸条与导入包不一致。
请保留这份本机总表，单独交付每人的账号条；不要将含全班口令的文件整体发群。
本目录和原始材料已被项目 Git 忽略；不进入网页静态资源或题库。
'''
    (output / "打印与导入说明.md").write_text(instructions, encoding="utf-8")
    report = {"classes": dict(counts), "students": len(records), "import_batches": sum((n + 29) // 30 for n in counts.values()), "url_filled": bool(args.url), "qr_enabled": bool(args.url), "qr_size_mm": 23 if args.url else None, "cards_only": args.cards_only, "filename_suffix": args.filename_suffix, "pdf_jobs": pdf_jobs}
    (output / "生成校验.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
