"""Read-only check of two native PAIGE Excel saves against a private manifest.

Run with python -I -B scripts/verify-ashley-workbooks.py KEY RESULT MAP PROJECT ORIGINAL REVISION [COMPANION]
Use explicit absolute paths. RESULT is the matched assessAshley JSON. After
both saves, map cells in each bookings.csv and costs.csv data row, in source
order, as JSON lists under bookings and costs. Keys are the CSV column names.
Values are literal Sheet Name!A1 addresses, including the unknown estimate.
Also map balance_usd, cost_usd and unpaid_usd per booking. An optional totals
object may map sums of fee_usd, deposit_usd, balance_usd, cost_usd and
unpaid_usd. No layout, filename, worksheet order or row numbers are prescribed.
Only the native static OOXML subset is supported. No workbook is ever saved.
"""
import csv
import hashlib
import io
import json
import re
import sys
import warnings
import zipfile
from datetime import date
from decimal import Decimal
from pathlib import Path
from xml.etree import ElementTree as ET

import openpyxl

HEADERS = {
    "bookings.csv": "event_id,event,service_date,guests,fee_usd,deposit_usd",
    "costs.csv": "event_id,item,estimate_usd,actual_usd,paid",
    "correction.csv": "event_id,item,actual_usd,paid",
}
TOTALS = {"fee_usd", "deposit_usd", "cost_usd", "balance_usd", "unpaid_usd"}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "Duplicate JSON keys")
    return obj


def read(path, receipt=None):
    require(path.is_absolute() and path.is_file() and path.resolve(strict=True) == path, "Use exact file paths without links")
    with path.open("rb") as handle:
        data = handle.read(2_000_001)
    require(0 < len(data) <= 2_000_000, "Unexpected file size")
    if receipt is not None:
        require(len(data) == receipt["bytes"] and hashlib.sha256(data).hexdigest() == receipt["sha256"],
                "File size or hash differs from the saved evidence")
    return data


def manifest(data):
    return json.loads(data.decode("utf-8-sig"), object_pairs_hook=unique,
                      parse_constant=lambda _: require(False, "Invalid number"))


def money(value):
    require(re.fullmatch(r"(?:0|[1-9]\d{0,9})\.\d{2}", value, re.ASCII), "Invalid source amount")
    return Decimal(value)


def load_sources(key, result, project):
    require(key["project"] == str(project) and re.fullmatch("[0-9A-F]{12}", key["case_id"]), "Wrong case")
    refs = key["sources"] + [key["change"]]
    require([r["path"] for r in refs] == list(HEADERS), "Unexpected source manifest")
    first, second = result["original"], result["revision"]
    require(result["matched"] is True and result["problems"] == [] and first["turn"] != second["turn"]
            and all(type(v["saved_at"]) is int and v["saved_at"] > 0 and type(v["bytes"]) is int
                    and type(v["turn"]) is str and v["turn"].strip() for v in (first, second))
            and first["sha256"] != second["sha256"] and first["saved_at"] < second["saved_at"],
            "Two distinct matched receipts required")
    require(all(r["path"] in HEADERS and type(r["timestamp"]) is int and 0 < r["timestamp"] < second["saved_at"]
                and type(r["turn"]) is str and r["turn"].strip() for r in result["reads"]), "Unexpected source receipt")
    tables = []
    for filename, ref in zip(HEADERS, refs):
        # Join only fixed filenames, never a path supplied by a chat.
        data = read(project / filename, ref).decode("utf-8")
        reads = [r for r in result["reads"] if r["path"] == filename]
        require(reads and all(r["sha256"] == ref["sha256"] and r["turn"] not in (first["turn"], second["turn"])
                              for r in reads), "Missing or mismatched source receipt")
        earliest = min(r["timestamp"] for r in reads)
        require((first["saved_at"] < earliest < second["saved_at"] if filename == "correction.csv"
                 else 0 < earliest < first["saved_at"]), "Source was inspected out of order")
        header = HEADERS[filename].split(",")
        rows = csv.reader(io.StringIO(data, newline=""), strict=True)
        require(next(rows, None) == header, "Wrong CSV fields")
        table = []
        for row in rows:
            require(len(row) == len(header) and all(value.strip() == value and (value or field == "estimate_usd")
                                                   for value, field in zip(row, header)), "Missing or ambiguous CSV data")
            record = dict(zip(header, row))
            require(record["event_id"].endswith("-" + key["case_id"]), "Wrong event case")
            for name, value in record.items():
                if name.endswith("_usd"):
                    record[name] = money(value) if value else None
                elif name == "paid":
                    require(value in ("true", "false"), "Invalid source payment flag")
                    record[name] = value == "true"
                elif name == "guests":
                    require(re.fullmatch("[1-9][0-9]{0,5}", value), "Invalid source guest count")
                    record[name] = Decimal(value)
                elif name == "service_date":
                    require(date.fromisoformat(value).isoformat() == value, "Invalid service date")
            table.append(record)
        tables.append(table)
    bookings, costs, corrections = tables
    ids = {b["event_id"] for b in bookings}
    items = {(c["event_id"], c["item"].casefold()) for c in costs}
    require(ids and len(ids) == len(bookings) and {c["event_id"] for c in costs} == ids and
            len(items) == len(costs) and len(corrections) == 1, "Duplicate or missing source records")
    change = corrections[0]
    matches = [c for c in costs if (c["event_id"], c["item"]) == (change["event_id"], change["item"])]
    require(len(matches) == 1 and all(matches[0][f] != change[f] for f in ("actual_usd", "paid")),
            "Correction must change exactly one billed item and payment flag")
    return bookings, costs, change


def expected(tables, mapping, revised):
    bookings, costs, change = tables
    costs = [dict(c, **change) if revised and (c["event_id"], c["item"]) == (change["event_id"], change["item"])
             else c for c in costs]
    bookings = [dict(b) for b in bookings]
    for booking in bookings:
        items = [c for c in costs if c["event_id"] == booking["event_id"]]
        booking["balance_usd"] = booking["fee_usd"] - booking["deposit_usd"]
        booking["cost_usd"] = sum((c["actual_usd"] for c in items), Decimal(0))
        booking["unpaid_usd"] = sum((c["actual_usd"] for c in items if not c["paid"]), Decimal(0))
    cells = {}

    def bind(row, addresses):
        require(set(row) == set(addresses), "Map every required field exactly once")
        for name, value in row.items():
            address = addresses[name]
            require(type(address) is str and re.fullmatch(r".+![A-Z][1-9][0-9]{0,2}", address)
                    and address not in cells, "Duplicate or invalid mapped address")
            cells[address] = value

    require(set(mapping) in ({"bookings", "costs"}, {"bookings", "costs", "totals"}), "Invalid mapping sections")
    for section, records in (("bookings", bookings), ("costs", costs)):
        for row, addresses in zip(records, mapping[section], strict=True):
            bind(row, addresses)
    totals = mapping.get("totals", {})
    require(set(totals) <= TOTALS, "Unknown aggregate")
    bind({field: sum(b[field] for b in bookings) for field in totals}, totals)
    return cells

MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
DOC = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG = "{http://schemas.openxmlformats.org/package/2006/relationships}"
CT = "{http://schemas.openxmlformats.org/package/2006/content-types}"


def package_parts(data, sheets):
    """Allow only the native exporter's bounded, passive XML package."""
    require(1 <= len(sheets) <= 8 and len({s["name"].casefold() for s in sheets}) == len(sheets),
            "Invalid sheet list")
    parts = {"xl/workbook.xml": "sheet.main", "xl/styles.xml": "styles"}
    for i in range(1, len(sheets) + 1):
        parts[f"xl/worksheets/sheet{i}.xml"] = "worksheet"
    names = set(parts) | {"[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels"}
    with zipfile.ZipFile(io.BytesIO(data)) as book:
        require(set(book.namelist()) == names and len(book.namelist()) == len(names) and
                all(not entry.flag_bits & 1 and entry.compress_type == zipfile.ZIP_STORED for entry in book.infolist())
                and sum(e.file_size for e in book.infolist()) <= 2_000_000, "Unexpected or active workbook parts")
        raw = {name: book.read(name) for name in names}
    parsed = {}
    for name, content in raw.items():
        xml = content.decode("utf-8")
        body = re.sub(r'^<\?xml version="1.0" encoding="UTF-8" standalone="yes"\?>', "", xml)
        require("<!" not in body and "<?" not in body and "\x00" not in body, "Unsupported XML declaration")
        parsed[name] = ET.fromstring(body)
    ct = parsed["[Content_Types].xml"]
    require(ct.tag == CT + "Types" and len(ct) == len(parts) + 2 and
            [item.attrib for item in ct[:2]] == [
                {"Extension": "rels", "ContentType": "application/vnd.openxmlformats-package.relationships+xml"},
                {"Extension": "xml", "ContentType": "application/xml"}] and
            all(item.tag == CT + "Default" for item in ct[:2]), "Unexpected package types")
    for item, (name, kind) in zip(ct[2:], parts.items(), strict=True):
        require(item.tag == CT + "Override" and item.attrib == {
            "PartName": "/" + name, "ContentType": "application/vnd.openxmlformats-officedocument.spreadsheetml." + kind + "+xml"},
            "Unexpected package part type")
    links = [("worksheet", f"worksheets/sheet{i}.xml") for i in range(1, len(sheets) + 1)]
    for filename, expected_links in [("_rels/.rels", [("officeDocument", "xl/workbook.xml")]),
                                     ("xl/_rels/workbook.xml.rels", links + [("styles", "styles.xml")])]:
        root = parsed[filename]
        require(root.tag == PKG + "Relationships" and len(root) == len(expected_links), "Invalid package links")
        for i, (kind, target) in enumerate(expected_links, 1):
            node = root[i - 1]
            require(node.tag == PKG + "Relationship" and not len(node) and node.attrib == {
                "Id": f"rId{i}", "Type": DOC + "/" + kind, "Target": target}, "Unexpected external or ambiguous link")
    root = parsed["xl/workbook.xml"]
    require(root.tag == MAIN + "workbook" and len(root) == 1 and root[0].tag == MAIN + "sheets" and
            len(root[0]) == len(sheets), "Unsupported workbook structure")
    for i, summary in enumerate(sheets, 1):
        node = root[0][i - 1]
        require(node.tag == MAIN + "sheet" and not len(node) and node.attrib == {
            "name": summary["name"], "sheetId": str(i), "{" + DOC + "}id": f"rId{i}"}, "Wrong or hidden sheet")
    tags = "styleSheet fonts font sz name b fills fill patternFill borders border cellStyleXfs xf cellXfs cellStyles cellStyle"
    require(all(n.tag in {MAIN + t for t in tags.split()} for n in parsed["xl/styles.xml"].iter()), "Unexpected style data")
    return parsed, {name: raw[name] for name in names if not name.startswith("xl/worksheets/")}


def worksheet_values(root, summary):
    name, rows, cols = (summary[k] for k in ("name", "rows", "columns"))
    require(type(rows) is int and type(cols) is int and 1 <= rows <= 500 and 1 <= cols <= 26 and
            root.tag == MAIN + "worksheet" and len(root) == 1 and root[0].tag == MAIN + "sheetData" and
            len(root[0]) == rows, "Unexpected worksheet dimensions")
    values = {}
    for i, row in enumerate(root[0], 1):
        require(row.tag == MAIN + "row" and row.attrib == {"r": str(i)}, "Ambiguous worksheet row")
        prev = 0
        for cell in row:
            ref = cell.get("r", "")
            require(cell.tag == MAIN + "c" and re.fullmatch("[A-Z]" + str(i), ref) and len(cell) == 1 and
                    set(cell.attrib) <= {"r", "s", "t"} and cell.get("s", "0") in ("0", "1"), "Unsupported cell")
            col = ord(ref[0]) - 64
            require(prev < col <= cols, "Duplicate or misplaced cell")
            prev = col
            kind = cell.get("t", "n")
            node = cell[0]
            if kind == "inlineStr":
                require(node.tag == MAIN + "is" and len(node) == 1 and node[0].tag == MAIN + "t"
                        and not len(node[0]) and node[0].text, "Invalid inline text")
                value = node[0].text
            else:
                require(node.tag == MAIN + "v" and not len(node) and node.text, "Formula or unsupported cell content")
                if kind == "b":
                    require(node.text in ("0", "1"), "Invalid Boolean")
                    value = node.text == "1"
                else:
                    require(kind == "n" and re.fullmatch(r"-?[0-9]{1,15}(?:\.[0-9]{1,2})?", node.text),
                            "Invalid numeric cell")
                    value = Decimal(node.text)
            values[name + "!" + ref] = value
    return values


def same_value(a, b):
    return type(a) is type(b) and a == b


def check_book(data, summary, expected_cells):
    sheets = summary["sheets"]
    parsed, static = package_parts(data, sheets)
    values = {}
    bounds = {}
    for index, sheet in enumerate(sheets, 1):
        bounds[sheet["name"]] = (sheet["rows"], sheet["columns"])
        values.update(worksheet_values(parsed[f"xl/worksheets/sheet{index}.xml"], sheet))
    require(len(values) <= 60_000, "Unexpected cell count")
    if "check" in summary or "checked_cells" in summary:
        require(summary.get("check") == "serialized_positions_types_values"
                and type(summary.get("checked_cells")) is int
                and summary["checked_cells"] == len(values), "Preflight count disagrees with saved workbook")
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=False, keep_links=False)
        try:
            require(book.sheetnames == list(bounds), "Independent reader disagrees on sheet identity")
            seen = set()
            for sheet in book:
                for row in sheet.rows:
                    for cell in row:
                        if cell.value is None:
                            continue
                        address = sheet.title + "!" + cell.coordinate
                        value = cell.value
                        if type(value) in (int, float):
                            value = Decimal(str(value))
                        require(address in values and same_value(values[address], value), "Reader disagrees on a cell")
                        seen.add(address)
            require(seen == set(values), "Reader missed cells")
        finally:
            book.close()
    for address, value in expected_cells.items():
        sheet, ref = address.rsplit("!", 1)
        require(sheet in bounds and 1 <= int(ref[1:]) <= bounds[sheet][0] and ord(ref[0])-64 <= bounds[sheet][1],
                "Cell map points outside the receipt dimensions")
        require(same_value(values.get(address), value), "Source data, type or total mismatch")
    require(all(address in expected_cells or type(value) is str for address, value in values.items()),
            "Unmapped numbers or payment flags need independent review")
    return static, bounds, {k: v for k, v in values.items() if k not in expected_cells}


# Static parts of the reviewed native local-only report format. Bind the exact
# styles and relationships so new hidden content, links or fields fail closed.
WORD_STATIC = {
    "[Content_Types].xml": "365d0715969b46b83fa5e1492f13ef28a7d17dddab267a4f9587bbf667751c2b",
    "_rels/.rels": "92919269846b31394b6e87d828dcaf06a46db36d3ac8c5d8c115564876fa8440",
    "word/styles.xml": "ac7a87be51d888e836426e57d75def11dc3487191dc8d58b642f73d7ba16fec9",
    "word/_rels/document.xml.rels": "9e57de2015b505c3fbded8db60fc064ff0798579c015689f6c2fceb1496c4784",
}
WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def check_companion(data, row, digest):
    """Read the native report independently. Never evaluate fields or follow links."""
    part = "word/document.xml"
    with zipfile.ZipFile(io.BytesIO(data)) as doc:
        require(set(doc.namelist()) == set(WORD_STATIC) | {part} and len(doc.infolist()) == 5
                and all(not f.flag_bits & 1 and f.compress_type == zipfile.ZIP_STORED for f in doc.infolist())
                and sum(f.file_size for f in doc.infolist()) <= 2_000_000, "Unexpected Word package")
        for name, expected_hash in WORD_STATIC.items():
            require(hashlib.sha256(doc.read(name)).hexdigest() == expected_hash, "Unsupported Word layout or relationship")
        xml = doc.read(part).decode("utf-8")
    require("<!" not in xml and "<?" not in xml and "\x00" not in xml, "Unexpected Word declaration")
    root = ET.fromstring(xml)

    def shape(node, name, children=(), attrs=None):
        require(node.tag == WORD_NS + name and node.attrib == (attrs or {}) and not node.tail
                and (name == "t" or not node.text)
                and [c.tag for c in node] == [WORD_NS + tag for tag in children], "Unexpected Word content")

    count = row["block_count"]
    require(type(count) is int and 1 <= count <= 48 and row["cited_workbook_sha256"] == digest,
            "Wrong workbook citation or block count")
    shape(root, "document", ["body"])
    body = root[0]
    shape(body, "body", ["p"] * (count + 4) + ["sectPr"])
    shape(body[-1], "sectPr", ["pgSz", "pgMar"])
    for node, name, attrs in [(body[-1][0], "pgSz", dict(w="12240", h="15840")),
                              (body[-1][1], "pgMar", dict(top="1080", right="1260", bottom="1080",
                                                         left="1260", header="720", footer="720", gutter="0"))]:
        shape(node, name, attrs={WORD_NS+k: v for k, v in attrs.items()})
    parts = []
    for p in body[:-1]:
        shape(p, "p", ["pPr", "r"])
        shape(p[0], "pPr", ["pStyle"])
        style = p[0][0].get(WORD_NS+"val")
        shape(p[0][0], "pStyle", attrs={WORD_NS+"val": style})
        shape(p[1], "r", ["t"])
        t = p[1][0]
        shape(t, "t", attrs={"{http://www.w3.org/XML/1998/namespace}space": "preserve"})
        require(t.text and t.text == t.text.strip(), "Blank or padded Word text")
        parts.append((style, t.text))
    require(parts[0][0] == "Title" and parts[-3:] == [
        ("Heading1", "Sources"), ("Source", "[1] Selected workbook · version " + digest[:12]),
        ("Source", "SHA-256 " + digest)], "Word report does not cite the revised workbook")
    blocks = []
    for style, line in parts[1:-3]:
        if style == "Bullet":
            require(line.startswith("•  "), "Malformed bullet")
            line = line[3:]
        blocks.append([{"Heading1": "heading", "Normal": "paragraph", "Bullet": "bullet"}[style], line])
    require(any(style == "paragraph" and "[1]" in line for style, line in blocks), "No workbook citation in prose")
    preview = json.dumps([parts[0][1], blocks, digest], ensure_ascii=False, separators=(",", ":"))
    require(hashlib.sha256(preview.encode()).hexdigest() == row["text_sha256"], "Word content differs from review")


def verify(key_path, result_path, map_path, project, original, revision, companion=None):
    require(project.is_absolute() and project.is_dir() and project.resolve(strict=True) == project,
            "An explicit local project directory is required")
    inputs = [read(p) for p in (key_path, result_path, map_path)]
    key, result, mapping = map(manifest, inputs)
    tables = load_sources(key, result, project)
    require(original != revision and not original.samefile(revision), "Versions must be separate files")
    signatures = []
    for filename, label in ((original, "original"), (revision, "revision")):
        version = result[label]
        require(filename.is_relative_to(project) and str(filename) == version["path"] and filename.suffix.lower() == ".xlsx",
                "Workbook differs from the operator path or is outside the project")
        cells = expected(tables, mapping, label == "revision")
        signatures.append(check_book(read(filename, version), version["workbook"], cells))
    require(signatures[0] == signatures[1], "Unrelated workbook content changed")
    # Legacy workbook-only receipts have none of these fields. Reject partial new receipts.
    word = result.get("companion")
    fields = {"companion_status", "companion_inspection", "companion", "companion_problems", "workbooks_matched"}
    if fields.intersection(result):
        status, inspection = (("not requested", "not requested") if word is None
                              else ("receipts matched", "required separately"))
        require(fields.issubset(result) and result["companion_status"] == status
                and result["companion_inspection"] == inspection and result["companion_problems"] == []
                and result["workbooks_matched"] is True, "Incomplete or inconsistent companion evidence")
    require((word is None) == (companion is None), "Supply the separate Word file for a companion receipt")
    if companion is not None:
        require(result["companion_status"] == "receipts matched" and result["workbooks_matched"] is True
                and not result["companion_problems"] and companion.is_relative_to(project)
                and str(companion) == word["path"] and companion.suffix.lower() == ".docx"
                and type(word["turn"]) is str and word["turn"].strip() and type(word["saved_at"]) is int
                and all(not companion.samefile(p) and word["turn"] != r["turn"] and word["saved_at"] > r["saved_at"]
                        for p, r in [(original, result["original"]), (revision, result["revision"])]),
                "A separate, later Word companion in the same project is required")
        check_companion(read(companion, word), word, result["revision"]["sha256"])
    return {"verified": True, "versions": 2, "mapped_cells_per_version": len(cells),
            "scope": "Static data, types, totals and correction. Report meaning requires separate review.",
            "word_verified": word is not None, "companion_sha256": word["sha256"] if word else None,
            "manifest_sha256": hashlib.sha256(inputs[0]).hexdigest(),
            "matched_result_sha256": hashlib.sha256(inputs[1]).hexdigest(),
            "map_sha256": hashlib.sha256(inputs[2]).hexdigest(),
            "original_sha256": result["original"]["sha256"], "revision_sha256": result["revision"]["sha256"],
            "owner_acceptance": "unconfirmed", "independent_review": "required", "release_authorized": False}


if __name__ == "__main__":
    try:
        require(len(sys.argv) in (7, 8), "Supply KEY RESULT MAP PROJECT ORIGINAL REVISION [COMPANION]")
        print(json.dumps(verify(*map(Path, sys.argv[1:])), indent=2))
    except Exception:
        # OS, CSV and date parsing exceptions can include private paths or values.
        reason = "Missing, malformed or unsupported evidence"
        print(json.dumps({"verified": False, "reason": reason, "release_authorized": False}))
        sys.exit(1)
