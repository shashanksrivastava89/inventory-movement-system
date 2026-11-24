"""Turns the supplied customer master workbook into the seed JSON.

Run this only when a new version of the workbook arrives. The output is
committed, so nobody needs Python to seed an environment — `prisma/seed.ts`
reads the JSON.

    python scripts/convert-customer-master.py \
      master-data/customer-master/Customer_General_Data_Master_v1_2026-08-20.xlsx

What it is careful about, and why:

  The `GST Number` column holds three different kinds of value. Most rows carry
  a real GSTIN; 2,157 carry `URP`, which is SAP for "unregistered person"; a
  few dozen carry a TAN, which is a TDS registration and not a GSTIN at all.
  Only the first is stored as a GSTIN. Writing the other two into that field
  would put a wrong place of supply on a challan.

  `Region` is the SAP two-letter state code (MH), not the GST numeric code
  (27). It is translated, never truncated — `'MH'[:2]` is `'MH'`, which is the
  exact bug this script exists to avoid.

  Nothing is invented. A row whose state cannot be resolved is written with a
  null state code and reported, because a customer nobody can raise a challan
  for is information the business needs, not a row to quietly drop.
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

try:
    import openpyxl
except ImportError:
    sys.exit('openpyxl is required: pip install openpyxl')

# Must stay identical to STATE_ABBREVIATIONS in src/domain/tax.ts.
STATE_ABBREVIATIONS = {
    'JK': '01', 'HP': '02', 'PB': '03', 'CH': '04', 'UT': '05', 'UA': '05',
    'HR': '06', 'DL': '07', 'RJ': '08', 'UP': '09', 'BR': '10', 'SK': '11',
    'AR': '12', 'NL': '13', 'MN': '14', 'MZ': '15', 'TR': '16', 'ML': '17',
    'AS': '18', 'WB': '19', 'JH': '20', 'OR': '21', 'OD': '21', 'CT': '22',
    'CG': '22', 'MP': '23', 'GJ': '24', 'DN': '26', 'DD': '26', 'MH': '27',
    'KA': '29', 'GA': '30', 'LD': '31', 'KL': '32', 'TN': '33', 'PY': '34',
    'AN': '35', 'TS': '36', 'TG': '36', 'AP': '37', 'LA': '38',
}

ASSIGNED_GST_CODES = set(STATE_ABBREVIATIONS.values())
GSTIN = re.compile(r'^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$')


def text(value):
    if value is None:
        return ''
    return str(value).strip()


def main(source_path, output_path):
    workbook = openpyxl.load_workbook(source_path, read_only=True, data_only=True)
    sheet = workbook[workbook.sheetnames[0]]
    rows = sheet.iter_rows(values_only=True)
    header = next(rows)
    column = {name: index for index, name in enumerate(header)}

    required = ['Customer Code', 'Customer Name', 'Region', 'GST Number']
    missing = [name for name in required if name not in column]
    if missing:
        sys.exit(f'The workbook is missing expected columns: {missing}')

    def cell(row, name):
        index = column.get(name)
        return text(row[index]) if index is not None and index < len(row) else ''

    out = []
    seen_codes = set()
    stats = Counter()
    exceptions = []

    for row in rows:
        if not row or not text(row[0]):
            continue
        code = cell(row, 'Customer Code')
        if code in seen_codes:
            stats['duplicate customer code'] += 1
            continue
        seen_codes.add(code)

        raw_gst = cell(row, 'GST Number').upper()
        region = cell(row, 'Region').upper()

        if GSTIN.match(raw_gst) and raw_gst[:2] in ASSIGNED_GST_CODES:
            gstin, status, state_code = raw_gst, 'REGISTERED', raw_gst[:2]
            stats['registered'] += 1
        elif raw_gst == 'URP':
            gstin, status, state_code = '', 'UNREGISTERED', STATE_ABBREVIATIONS.get(region)
            stats['unregistered (URP)'] += 1
        elif raw_gst:
            # A TAN or something else that is not a GST number. Kept out of the
            # GSTIN field and reported rather than stored as one.
            gstin, status, state_code = '', 'UNKNOWN', STATE_ABBREVIATIONS.get(region)
            stats['GST column held a non-GSTIN'] += 1
            exceptions.append((code, cell(row, 'Customer Name'), raw_gst))
        else:
            gstin, status, state_code = '', 'UNKNOWN', STATE_ABBREVIATIONS.get(region)
            stats['no GST number on file'] += 1

        if state_code is None:
            stats['state could not be resolved'] += 1
            if region:
                exceptions.append((code, cell(row, 'Customer Name'), f'unknown region {region!r}'))

        name = cell(row, 'Customer Name')
        second = cell(row, 'Name (field 2)')

        out.append({
            'code': code,
            'name': f'{name} {second}'.strip() if second else name,
            'city': cell(row, 'City'),
            'state': region,
            'stateCode': state_code or '',
            'gst': gstin,
            'gstStatus': status,
            'email': cell(row, 'E-Mail Address'),
            'street': cell(row, 'Street'),
            'pin': cell(row, 'Postal Code'),
            'pan': cell(row, 'PAN Number'),
            'accountGroup': cell(row, 'Account group'),
        })

    out.sort(key=lambda r: (r['name'], r['code']))
    Path(output_path).write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding='utf-8')

    print(f'{len(out)} customers written to {output_path}')
    for label, count in sorted(stats.items(), key=lambda kv: -kv[1]):
        print(f'  {count:>5}  {label}')
    resolved = sum(1 for r in out if r['stateCode'])
    print(f'  {resolved:>5}  have a usable GST state code ({resolved * 100 // max(len(out), 1)}%)')

    if exceptions:
        print(f'\n{len(exceptions)} rows need a human to look at them:')
        for code, name, detail in exceptions[:15]:
            print(f'  {code}  {name[:38]:38}  {detail}')
        if len(exceptions) > 15:
            print(f'  ... and {len(exceptions) - 15} more')


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'seed/customer-master.json')
