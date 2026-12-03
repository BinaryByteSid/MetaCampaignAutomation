"""
Builds spreadsheet/Meta_Campaign_Automation_Template.xlsx from
spreadsheet/template_schema.json (written by tools/export-sample.js).

The workbook can be imported into Google Sheets (File > Import > Upload >
"Replace spreadsheet"). After binding the Apps Script project, run
🚀 Meta Campaign Automation > Template > Set Up / Repair Template once: it
re-applies Google-Sheets-specific dropdowns, formatting and the live
dashboard formulas without touching the rows.

Usage: npm run build:sample   (or: python tools/build_sample_xlsx.py)
"""
import json
import os
from datetime import datetime

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.formatting.rule import CellIsRule, FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'spreadsheet')
SCHEMA = json.load(open(os.path.join(ROOT, 'template_schema.json'), encoding='utf-8'))

HEADER_COLORS = {'campaign': '0B1F4D', 'adset': '123A73', 'ad': '1D4F91', 'system': '37474F'}
NAVY = '0B1F4D'
WHITE_BOLD = Font(color='FFFFFF', bold=True)
WRAP_CENTER = Alignment(wrap_text=True, vertical='center')
MAX_ROWS = 1000


def fill(hex_color):
    return PatternFill('solid', start_color=hex_color, end_color=hex_color)


def header_row(ws, headers, widths=None, color=NAVY):
    ws.append(headers)
    for i, _ in enumerate(headers, start=1):
        cell = ws.cell(row=1, column=i)
        cell.font = WHITE_BOLD
        cell.fill = fill(color)
        cell.alignment = WRAP_CENTER
        if widths:
            ws.column_dimensions[get_column_letter(i)].width = widths[i - 1] / 7
    ws.freeze_panes = 'A2'
    ws.row_dimensions[1].height = 32
    ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{MAX_ROWS}"


def build_campaigns(wb):
    ws = wb.active
    ws.title = SCHEMA['sheets']['CAMPAIGNS']
    cols = SCHEMA['columns']
    ws.append([c['header'] for c in cols])
    ws.row_dimensions[1].height = 42
    for i, c in enumerate(cols, start=1):
        letter = get_column_letter(i)
        cell = ws.cell(row=1, column=i)
        cell.font = WHITE_BOLD
        cell.fill = fill(HEADER_COLORS[c['level']])
        cell.alignment = WRAP_CENTER
        if c.get('note'):
            comment = Comment(f"{c['header']}\n\n{c['note']}", 'Meta Campaign Automation')
            comment.width, comment.height = 320, 180
            cell.comment = comment
        ws.column_dimensions[letter].width = c.get('width', 140) / 7
        rng = f"{letter}2:{letter}{MAX_ROWS}"
        if c.get('options'):
            dv = DataValidation(type='list', formula1='"' + ','.join(c['options']) + '"', allow_blank=True,
                                showErrorMessage=True, errorTitle='Invalid value',
                                error='Choose a value from the list: ' + ', '.join(c['options']))
            ws.add_data_validation(dv)
            dv.add(rng)
        elif c['type'] == 'number':
            dv = DataValidation(type='decimal', operator='greaterThanOrEqual', formula1='0', allow_blank=True,
                                showErrorMessage=True, error='Enter a number ≥ 0 (no currency symbol).')
            ws.add_data_validation(dv)
            dv.add(rng)
        if c['level'] == 'system':
            for r in range(2, 60):
                ws.cell(row=r, column=i).fill = fill('F5F7FA')

    for r_idx, row in enumerate(SCHEMA['sample'], start=2):
        for c_idx, c in enumerate(cols, start=1):
            v = row.get(c['key'])
            if v is None:
                v = '' if c['level'] == 'system' else c.get('def', '')
            cell = ws.cell(row=r_idx, column=c_idx)
            if c['type'] == 'date' and v:
                cell.value = datetime.strptime(v, '%Y-%m-%d %H:%M')
                cell.number_format = 'yyyy-mm-dd hh:mm'
            elif c['type'] == 'id':
                cell.value = str(v) if v != '' else None
                cell.number_format = '@'
            else:
                cell.value = v if v != '' else None

    # ID columns as text for all rows.
    for i, c in enumerate(cols, start=1):
        if c['type'] == 'id':
            for r in range(2, 60):
                ws.cell(row=r, column=i).number_format = '@'

    status_idx = next(i for i, c in enumerate(cols, start=1) if c['key'] == 'row_status')
    status_rng = f"{get_column_letter(status_idx)}2:{get_column_letter(status_idx)}{MAX_ROWS}"
    for status, colors in SCHEMA['statusColors'].items():
        ws.conditional_formatting.add(status_rng, CellIsRule(
            operator='equal', formula=[f'"{status}"'],
            fill=fill(colors['bg'].lstrip('#')), font=Font(color=colors['fg'].lstrip('#'), bold=True)))
    first_system = min(i for i, c in enumerate(cols, start=1) if c['level'] == 'system')
    ws.conditional_formatting.add(f"A2:{get_column_letter(first_system - 1)}{MAX_ROWS}",
                                  FormulaRule(formula=['MOD(ROW(),2)=0'], fill=fill('F3F6FB')))
    ws.freeze_panes = 'B2'
    ws.auto_filter.ref = f"A1:{get_column_letter(len(cols))}{MAX_ROWS}"


def build_dashboard(wb):
    ws = wb.create_sheet(SCHEMA['sheets']['DASHBOARD'])
    ws['A1'] = '📊 Meta Campaign Automation — Dashboard'
    ws['A1'].font = Font(color='FFFFFF', bold=True, size=16)
    ws['A1'].fill = fill(NAVY)
    ws.merge_cells('A1:H1')
    ws['A3'] = ('Live KPI formulas and the campaign summary table are created by the Apps Script: '
                'open 🚀 Meta Campaign Automation → Template → Set Up / Repair Template after importing this file.')
    ws['A3'].alignment = Alignment(wrap_text=True)
    ws.merge_cells('A3:H4')
    camp = SCHEMA['sheets']['CAMPAIGNS']
    cols = {c['key']: get_column_letter(i) for i, c in enumerate(SCHEMA['columns'], start=1)}
    status = f"'{camp}'!{cols['row_status']}2:{cols['row_status']}{MAX_ROWS}"
    ws['A6'] = 'Row status breakdown (Excel-compatible preview)'
    ws['A6'].font = Font(bold=True, color=NAVY)
    for i, (st, colors) in enumerate(SCHEMA['statusColors'].items(), start=1):
        h = ws.cell(row=7, column=i, value=st)
        h.font = Font(bold=True, color=colors['fg'].lstrip('#'))
        h.fill = fill(colors['bg'].lstrip('#'))
        h.alignment = Alignment(horizontal='center')
        v = ws.cell(row=8, column=i, value=f'=COUNTIF({status},"{st}")')
        v.alignment = Alignment(horizontal='center')
        ws.column_dimensions[get_column_letter(i)].width = 20
    ws['A10'] = 'Ads with a Meta Ad ID'
    ws['B10'] = f"=COUNTIF('{camp}'!{cols['ad_id']}2:{cols['ad_id']}{MAX_ROWS},\"?*\")"


def build_instructions(wb):
    ws = wb.create_sheet(SCHEMA['sheets']['INSTRUCTIONS'])
    ws.column_dimensions['A'].width = 5
    ws.column_dimensions['B'].width = 130
    ws['A1'] = '📘 How to use Meta Campaign Automation'
    ws['A1'].font = Font(color='FFFFFF', bold=True, size=16)
    ws['A1'].fill = fill(NAVY)
    ws.merge_cells('A1:B1')
    r = 3
    for title, lines in SCHEMA['instructions']:
        ws.cell(row=r, column=1, value=title).font = Font(bold=True, color=NAVY, size=12)
        ws.cell(row=r, column=1).fill = fill('E8EEF9')
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
        r += 1
        for line in lines:
            ws.cell(row=r, column=1, value='•').alignment = Alignment(horizontal='right', vertical='top')
            ws.cell(row=r, column=2, value=line).alignment = Alignment(wrap_text=True, vertical='top')
            r += 1
        r += 1
    ws.cell(row=r, column=1, value='Sample rows are fictional and labelled SAMPLE. Nothing is sent to Meta until you run a Launch action and confirm it.').font = Font(italic=True, color='546E7A')


def main():
    wb = Workbook()
    build_campaigns(wb)
    for key, headers in (('ERROR_LOG', 'errorHeaders'), ('EXECUTION_LOG', 'executionHeaders'), ('TARGETING', 'targetingHeaders')):
        ws = wb.create_sheet(SCHEMA['sheets'][key])
        header_row(ws, SCHEMA[headers], [170] * len(SCHEMA[headers]))
    build_dashboard(wb)
    build_instructions(wb)
    reg = wb.create_sheet(SCHEMA['sheets']['REGISTRY'])
    header_row(reg, SCHEMA['registryHeaders'], [200] * len(SCHEMA['registryHeaders']))
    reg.sheet_state = 'hidden'
    out = os.path.join(ROOT, 'Meta_Campaign_Automation_Template.xlsx')
    wb.save(out)
    print('Wrote', os.path.relpath(out))


if __name__ == '__main__':
    main()
