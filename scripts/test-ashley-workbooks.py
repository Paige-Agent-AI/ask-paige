"""Offline miniature cinema ledger only. No generated workbook is retained."""
import hashlib
import io
import json
import runpy
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

verify = runpy.run_path(str(Path(__file__).with_name("verify-ashley-workbooks.py")))["verify"]


def miniature(revised, mutate=None):
    # Literal, unrelated sample. This does not take business records as inputs.
    rows = [
        ["Show", "Title", "Date", "Guests", "Fee", "Paid", "Balance", "Cost", "Unpaid"],
        ["A-112233445566", "Matinee", "2028-03-10", 8, 90, 0, 90, 15.75 if revised else 12.5, 0 if revised else 12.5],
        ["Show", "Charge", "Budget", "Actual", "Settled"],
        ["A-112233445566", "Rental", None, 15.75 if revised else 12.5, revised],
        ["A-112233445566", "Chairs", 10, 0, True],
    ]
    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    package = "http://schemas.openxmlformats.org/package/2006"
    def cell(address, value):
        if value is None:
            return ""
        if type(value) is bool:
            return f'<c r="{address}" t="b"><v>{int(value)}</v></c>'
        if type(value) is str:
            return f'<c r="{address}" t="inlineStr"><is><t>{value}</t></is></c>'
        return f'<c r="{address}"><v>{value}</v></c>'
    sheet = "".join(f'<row r="{i}">' + "".join(cell(f"{chr(65+j)}{i}", v) for j, v in enumerate(row)) + "</row>"
                    for i, row in enumerate(rows, 1))
    parts = {
        "[Content_Types].xml": f'<Types xmlns="{package}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
        "_rels/.rels": f'<Relationships xmlns="{package}/relationships"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        "xl/_rels/workbook.xml.rels": f'<Relationships xmlns="{package}/relationships"><Relationship Id="rId1" Type="{rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="{rel}/styles" Target="styles.xml"/></Relationships>',
        "xl/workbook.xml": f'<workbook xmlns="{main}" xmlns:r="{rel}"><sheets><sheet name="Shows" sheetId="1" r:id="rId1"/></sheets></workbook>',
        "xl/styles.xml": f'<styleSheet xmlns="{main}"><fonts count="1"><font/></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="1"><xf xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
        "xl/worksheets/sheet1.xml": f'<worksheet xmlns="{main}"><sheetData>{sheet}</sheetData></worksheet>',
    }
    if mutate:
        mutate(parts)
    out = io.BytesIO()
    with ZipFile(out, "w") as package:
        for name, xml in parts.items():
            package.writestr(name, xml)
    return out.getvalue()


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.parent = Path(tmp.name)
        project = self.parent / "Cinema"
        project.mkdir()
        self.paths = [self.parent / (name + ".json") for name in ("manifest", "receipt", "map")]
        self.paths += [project, project / "One.xlsx", project / "Two.xlsx"]
        def save(name, body):
            data = body.encode()
            (project / name).write_bytes(data)
            return {"path": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        bookings = save("bookings.csv", "event_id,event,service_date,guests,fee_usd,deposit_usd\nA-112233445566,Matinee,2028-03-10,8,90.00,0.00\n")
        costs = save("costs.csv", "event_id,item,estimate_usd,actual_usd,paid\nA-112233445566,Rental,,12.50,false\nA-112233445566,Chairs,10.00,0.00,true\n")
        change = save("correction.csv", "event_id,item,actual_usd,paid\nA-112233445566,Rental,15.75,true\n")
        self.key = dict(project=str(project), case_id="112233445566", sources=[bookings, costs], change=change)
        self.receipt = dict(matched=True, problems=[], reads=[
            dict(path=r["path"], sha256=r["sha256"], timestamp=i, turn="new" if i == 3 else "read")
            for r, i in [(bookings, 1), (costs, 1), (change, 3)]])
        self.workbook(False)
        self.workbook(True)
        def cells(row, names):
            return {name: f"Shows!{chr(65+i)}{row}" for i, name in enumerate(names.split())}
        self.mapping = dict(bookings=[cells(2, "event_id event service_date guests fee_usd deposit_usd balance_usd cost_usd unpaid_usd")],
                            costs=[cells(i, "event_id item estimate_usd actual_usd paid") for i in (4, 5)])

    def workbook(self, revised, mutate=None):
        data = miniature(revised, mutate)
        path = self.paths[4 + revised]
        path.write_bytes(data)
        label = "revision" if revised else "original"
        self.receipt[label] = dict(path=str(path), bytes=len(data), sha256=hashlib.sha256(data).hexdigest(),
                                   workbook=dict(title="Cinema", sheets=[dict(name="Shows", rows=5, columns=9)]),
                                   turn=label, saved_at=4 if revised else 2)

    def check(self):
        for filename, payload in zip(self.paths, [self.key, self.receipt, self.mapping]):
            filename.write_text(json.dumps(payload), encoding="utf8")
        return verify(*self.paths)

    def test_independent_read(self):
        result = self.check()
        self.assertTrue(result["verified"])
        self.assertEqual(result["owner_acceptance"], "unconfirmed")
        self.assertFalse(result["release_authorized"])


    def test_typed_financial_and_package_failures(self):
        sheet = "xl/worksheets/sheet1.xml"
        cases = [
            ("blank filled", sheet, '<c r="D4"', '<c r="C4"><v>0</v></c><c r="D4"'),
            ("zero missing", sheet, '<c r="D5"><v>0</v></c>', ""),
            ("payment stored as one", sheet, 'r="E4" t="b"', 'r="E4"'),
            ("stale actual", sheet, '<c r="D4"><v>15.75', '<c r="D4"><v>12.5'),
            ("stale cost", sheet, '<c r="H2"><v>15.75', '<c r="H2"><v>12.5'),
            ("stale outstanding", sheet, '<c r="I2"><v>0', '<c r="I2"><v>12.5'),
            ("stale payment", sheet, 'r="E4" t="b"><v>1', 'r="E4" t="b"><v>0'),
            ("wrong balance", sheet, 'r="G2"><v>90', 'r="G2"><v>91'),
            ("unexpected unrelated text", sheet, ">Budget<", ">Budget changed<"),
            ("duplicate address", sheet, 'r="F2"', 'r="E2"'),
            ("active formula", sheet, '<v>90</v>', '<f>1+1</f><v>90</v>'),
            ("unmapped numeric", sheet, '</row></sheetData>', '<c r="F5"><v>42</v></c></row></sheetData>'),
            ("external link", "_rels/.rels", 'Target="xl/workbook.xml"', 'TargetMode="External" Target="file:///other"'),
            ("hidden tab", "xl/workbook.xml", 'sheetId="1"', 'sheetId="1" state="hidden"'),
            ("DTD", sheet, '<worksheet ', '<!DOCTYPE worksheet><worksheet '),
        ]
        for label, name, old, new in cases:
            def change(parts):
                self.assertIn(old, parts[name])
                parts[name] = parts[name].replace(old, new, 1)
            with self.subTest(label):
                # Recompute the synthetic hash to exercise content validation.
                self.workbook(True, change)
                with self.assertRaises(ValueError):
                    self.check()
        self.workbook(True, lambda parts: parts.update({"xl/vbaProject.bin": "inert sample"}))
        with self.assertRaises(ValueError):
            self.check()

    def test_integrity_and_custody(self):
        self.receipt["matched"] = False
        with self.assertRaises(ValueError):
            self.check()
        self.receipt["matched"] = True
        self.receipt["reads"][-1]["timestamp"] = 1
        with self.assertRaises(ValueError):
            self.check()
        self.receipt["reads"][-1]["timestamp"] = 3
        self.receipt["reads"][0]["sha256"] = "b" * 64
        with self.assertRaises(ValueError):
            self.check()

    def test_path_and_hash_mismatch(self):
        self.paths[-1], self.paths[-2] = self.paths[-2], self.paths[-1]
        with self.assertRaises(ValueError):
            self.check()
        self.paths[-1], self.paths[-2] = self.paths[-2], self.paths[-1]
        self.paths[-1].write_bytes(b"replaced")
        with self.assertRaises(ValueError):
            self.check()
        self.workbook(True)
        (self.paths[3] / "bookings.csv").write_bytes(b"replaced")
        with self.assertRaises(ValueError):
            self.check()

    def test_ambiguous_mapping(self):
        for invalid in ("Shows!D4", "Shows!Z99", "Missing!C4", "Shows!C0"):
            with self.subTest(invalid):
                self.mapping["costs"][0]["estimate_usd"] = invalid
                with self.assertRaises(ValueError):
                    self.check()
        self.mapping["costs"][0]["estimate_usd"] = "Shows!C4"
        self.check()
        self.paths[2].write_text('{"costs": [], "costs": []}', encoding="utf8")
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            verify(*self.paths)


if __name__ == "__main__":
    unittest.main()
