//! Excel workbook production (create_excel_workbook).
//!
//! Reconstruction milestone 7a (Tier D-R): rebuilt to the recorded behavior of
//! the destroyed 12-24/25 module - real .xlsx packages (OOXML via the pinned
//! zip crate), typed cells (numbers stay numbers, money/quantities must not be
//! formatted strings), Excel-legal unique sheet names, hard fail-closed bounds,
//! bold row-1 header, and DETERMINISTIC bytes (stored zip entries, fixed
//! timestamps) so a receipt hash is reproducible.

use serde::Serialize;
use std::io::{Cursor, Write};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

pub(crate) const CREATE: &str = "create_excel_workbook";
const MAX_SHEETS: usize = 8;
const MAX_ROWS: usize = 500;
const MAX_COLS: usize = 26;
const MAX_CELL_CHARS: usize = 400;
const MAX_TOTAL_BYTES: usize = 2_000_000;

/// One cell value. Numbers are stored as IEEE doubles; booleans as Excel
/// TRUE/FALSE; everything else inline strings. Empty = skipped.
#[derive(Debug, Clone, PartialEq, Serialize, serde::Deserialize)]
#[serde(untagged)]
pub enum Cell {
    Number(f64),
    Text(String),
    Bool(bool),
}

impl Cell {
    fn blank(&self) -> bool {
        matches!(self, Cell::Text(t) if t.is_empty())
    }
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<Cell>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Workbook {
    pub title: String,
    pub sheets: Vec<Sheet>,
}

#[derive(Serialize)]
pub(crate) struct SheetSummary {
    pub(crate) name: String,
    pub(crate) rows: usize,
    pub(crate) columns: usize,
}

impl Workbook {
    /// Reopen only PAIGE's own deterministic, broker-verified packages.
    /// Cell data comes from the file. The receipt supplies sheet names and
    /// dimensions, including trailing empty columns absent from the XML.
    /// No general XLSX imports, external relationships or formula evaluation.
    pub(crate) fn reopen_native(bytes:&[u8], summary:&serde_json::Value) -> Result<Self,String> {
        use std::io::Read;
        const BAD:&str="The workbook no longer matches its saved version. Open the original file to review it.";
        let title=summary["title"].as_str().ok_or(BAD)?;
        let sheets=summary["sheets"].as_array().filter(|s| !s.is_empty() && s.len()<=MAX_SHEETS).ok_or(BAD)?;
        if bytes.len()>MAX_TOTAL_BYTES {return Err(BAD.into());}
        let mut package=zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_|BAD)?;
        if package.len()!=5+sheets.len() {return Err(BAD.into());}
        let mut restored=Vec::new();
        let mut cells=0usize;
        for (i,sheet) in sheets.iter().enumerate() {
            let height=sheet["rows"].as_u64().filter(|n| (1..=MAX_ROWS as u64).contains(n)).ok_or(BAD)?;
            let width=sheet["columns"].as_u64().filter(|n| *n<=MAX_COLS as u64).ok_or(BAD)? as usize;
            let entry=package.by_name(&format!("xl/worksheets/sheet{}.xml",i+1)).map_err(|_|BAD)?;
            if entry.compression()!=CompressionMethod::Stored || entry.size()>bytes.len() as u64 {
                return Err(BAD.into());
            }
            let mut xml=String::new();
            entry.take(bytes.len() as u64+1).read_to_string(&mut xml).map_err(|_|BAD)?;
            let mut rest=xml.split_once("<sheetData>").ok_or(BAD)?.1;
            let mut rows=Vec::new();
            for line in 1..=height {
                rest=rest.strip_prefix(&format!("<row r=\"{line}\">")).ok_or(BAD)?;
                let mut row=Vec::new();
                for col in 0..width {
                    let address=format!("<c r=\"{}{line}\"",column_letter(col));
                    let Some(after)=rest.strip_prefix(&address) else {
                        row.push(Cell::Text(String::new()));
                        continue;
                    };
                    let after=if line==1 {after.strip_prefix(" s=\"1\"").ok_or(BAD)?} else {after};
                    let (body,next)=after.split_once("</c>").ok_or(BAD)?;
                    let cell=match body {
                        " t=\"b\"><v>0</v>"=>Cell::Bool(false),
                        " t=\"b\"><v>1</v>"=>Cell::Bool(true),
                        _ if body.starts_with("><v>")=>{
                            let number=body.strip_prefix("><v>").and_then(|s|s.strip_suffix("</v>"))
                                .and_then(|s|s.parse::<f64>().ok()).filter(|n|n.is_finite()).ok_or(BAD)?;
                            Cell::Number(number)
                        }
                        _=>{
                            let raw=body.strip_prefix(" t=\"inlineStr\"><is><t xml:space=\"preserve\">")
                                .and_then(|s|s.strip_suffix("</t></is>")).ok_or(BAD)?;
                            // Decode exactly once, so a literal "&lt;" stays literal.
                            Cell::Text(raw.replace("&lt;","<").replace("&gt;",">").replace("&quot;","\"")
                                .replace("&apos;","'").replace("&amp;","&"))
                        }
                    };
                    row.push(cell);
                    cells+=1;
                    rest=next;
                }
                rest=rest.strip_prefix("</row>").ok_or(BAD)?;
                rows.push(row);
            }
            if rest!="</sheetData></worksheet>" {return Err(BAD.into());}
            restored.push(Sheet{name:sheet["name"].as_str().ok_or(BAD)?.to_owned(),rows});
        }
        if (summary.get("check").is_some() || summary.get("checked_cells").is_some())
            && (summary["check"]!="serialized_positions_types_values" || summary["checked_cells"]!=cells) {
            return Err(BAD.into());
        }
        let (book,_) = Self::from_request(serde_json::json!({"title":title,"sheets":restored}))?;
        if book.to_xlsx()?!=bytes {return Err(BAD.into());}
        Ok(book)
    }

    /// Local, inert text for the existing Outputs preview. Quote all strings
    /// to distinguish "0", "false" and literal formula text from typed values.
    pub(crate) fn readback(&self) -> String {
        use std::fmt::Write;
        let mut text=String::new();
        for sheet in &self.sheets {
            if !text.is_empty() {text.push('\n');}
            let _=writeln!(text,"{}",sheet.name);
            for (r,row) in sheet.rows.iter().enumerate() {
                for (c,cell) in row.iter().enumerate() {
                    if c>0 {text.push_str("   ");}
                    let _=write!(text,"{}{} ",column_letter(c),r+1);
                    match cell {
                        Cell::Text(t) if t.is_empty()=>text.push('—'),
                        Cell::Text(t)=>{let _=write!(text,"{t:?}");}
                        Cell::Bool(b)=>text.push_str(if *b {"TRUE"} else {"FALSE"}),
                        Cell::Number(n)=>text.push_str(&fmt_number(*n)),
                    }
                }
                text.push('\n');
            }
        }
        text
    }

    /// Validate the request shape BEFORE any file is produced. Fail-closed:
    /// names must be Excel-legal and unique, bounds are enforced, non-finite
    /// numbers and control characters are rejected.
    pub fn from_request(value: serde_json::Value) -> Result<(Self, Vec<SheetSummary>), String> {
        let title = value["title"].as_str().map(str::trim).filter(|t| !t.is_empty() && t.chars().count() <= 120)
            .ok_or("Name the workbook with a short title.")?;
        if title.chars().any(char::is_control) {
            return Err("The workbook title contains control characters.".into());
        }
        let sheets = value["sheets"].as_array().filter(|a| !a.is_empty() && a.len() <= MAX_SHEETS)
            .ok_or_else(|| format!("Provide 1-{MAX_SHEETS} sheets."))?;
        let mut book = Workbook { title: title.to_string(), sheets: Vec::new() };
        let mut summaries = Vec::new();
        let mut names: Vec<String> = Vec::new();
        let mut total_cells = 0usize;
        for sheet in sheets {
            let name = sheet["name"].as_str().map(str::trim).unwrap_or("");
            validate_sheet_name(name)?;
            if names.iter().any(|n| n.eq_ignore_ascii_case(name)) {
                return Err(format!("Sheet names must be unique: {name} repeats."));
            }
            names.push(name.to_string());
            let rows = sheet["rows"].as_array().ok_or("Each sheet needs an array of rows.")?;
            if rows.is_empty() || rows.len() > MAX_ROWS {
                return Err(format!("Sheet {name} needs 1-{MAX_ROWS} rows."));
            }
            let mut wide: Vec<Vec<Cell>> = Vec::new();
            let mut cols = 0usize;
            for row in rows {
                let cells = row.as_array().ok_or("Each row must be an array of cells.")?;
                if cells.len() > MAX_COLS {
                    return Err(format!("Sheet {name} has a row wider than {MAX_COLS} columns."));
                }
                cols = cols.max(cells.len());
                let mut line = Vec::with_capacity(cells.len());
                for cell in cells {
                    let parsed: Cell = serde_json::from_value(cell.clone())
                        .map_err(|_| "Cells must be numbers, booleans, or strings.".to_string())?;
                    match &parsed {
                        Cell::Number(n) if !n.is_finite() =>
                            return Err(format!("Sheet {name}: non-finite number rejected.")),
                        Cell::Text(t) => {
                            if t.chars().count() > MAX_CELL_CHARS {
                                return Err(format!("Sheet {name}: a cell exceeds {MAX_CELL_CHARS} characters."));
                            }
                            if t.chars().any(char::is_control) {
                                return Err(format!("Sheet {name}: control characters in a cell rejected."));
                            }
                        }
                        _ => {}
                    }
                    // Blank cells occupy a column. Skip only their XML after
                    // assigning coordinates so later values stay aligned.
                    line.push(parsed);
                }
                wide.push(line);
            }
            total_cells += wide.iter().flatten().filter(|cell| !cell.blank()).count();
            if total_cells > 60_000 { return Err("The workbook exceeds the total cell budget.".into()); }
            summaries.push(SheetSummary { name: name.to_string(), rows: wide.len(), columns: cols });
            book.sheets.push(Sheet { name: name.to_string(), rows: wide });
        }
        Ok((book, summaries))
    }

    /// Only for new proposals. Replaying a historical receipt must still
    /// reproduce the original bytes, even if delivery checks have advanced.
    pub(crate) fn checked_xlsx(&self) -> Result<(Vec<u8>, usize), String> {
        let mut seen=std::collections::HashSet::new();
        for (i,sheet) in self.sheets.iter().enumerate() {
            if !seen.insert(sheet.name.to_uppercase()) || sheet.name.encode_utf16().count()>31 {
                return Err("Use distinct worksheet names of at most 31 Excel characters.".into());
            }
            for (r,row) in sheet.rows.iter().enumerate() {
                for (c,cell) in row.iter().enumerate() {
                    let Cell::Number(n)=cell else {continue};
                    let address=format!("sheet {}, {}{}", i+1,column_letter(c),r+1);
                    // Numeric identifiers can be rounded when parsed as f64,
                    // even if the rounded result has many trailing zeros.
                    let digits=n.abs().to_string().replace('.', "");
                    if (n.fract()==0.0 && n.abs()>=1e15)
                        || digits.trim_matches('0').len()>15 || (*n!=0.0 && n.abs()<f64::MIN_POSITIVE) {
                        return Err(format!("Excel may change the value at {address}. Store exact identifiers as text or confirm the intended precision before retrying."));
                    }
                }
            }
        }
        let bytes=self.to_xlsx()?;
        let count=self.check_cells(&bytes)?;
        Ok((bytes,count))
    }

    /// Reopen only our own in-memory, size-bounded, uncompressed output.
    /// Independently walk expected row/column coordinates including blanks.
    /// This checks transcription, never the business meaning of the numbers.
    fn check_cells(&self, bytes:&[u8]) -> Result<usize,String> {
        use std::io::Read;
        let mut package=zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "Workbook could not be reopened.")?;
        let mut count=0;
        for (index,sheet) in self.sheets.iter().enumerate() {
            let mut xml=String::new();
            let part=format!("xl/worksheets/sheet{}.xml",index+1);
            let entry=package.by_name(&part).map_err(|_| "Worksheet is missing.")?;
            if entry.size()>MAX_TOTAL_BYTES as u64 || entry.compression()!=CompressionMethod::Stored {
                return Err("Unexpected worksheet encoding.".into());
            }
            entry.take(MAX_TOTAL_BYTES as u64+1).read_to_string(&mut xml).map_err(|_| "Worksheet read failed.")?;
            let mut data=xml.split_once("<sheetData>").ok_or("Missing worksheet data.")?.1;
            for (r,row) in sheet.rows.iter().enumerate() {
                let line=r+1;
                data=data.strip_prefix(&format!("<row r=\"{line}\">")).ok_or("Worksheet row mismatch.")?;
                for (c,cell) in row.iter().enumerate() {
                    if cell.blank() {continue;}
                    let column=char::from(b'A'+c as u8);
                    let cell_data=data.strip_prefix(&format!("<c r=\"{column}{line}\""))
                        .ok_or("Worksheet column mismatch.")?;
                    let cell_data=if r==0 {cell_data.strip_prefix(" s=\"1\"").ok_or("Missing header style.")?} else {cell_data};
                    let (value,rest)=cell_data.split_once("</c>").ok_or("Incomplete worksheet cell.")?;
                    let valid=match cell {
                        Cell::Number(n)=> value.strip_prefix("><v>").and_then(|s|s.strip_suffix("</v>"))
                            .and_then(|s|s.parse::<f64>().ok())==Some(*n),
                        Cell::Bool(b)=> value==if *b {" t=\"b\"><v>1</v>"} else {" t=\"b\"><v>0</v>"},
                        Cell::Text(text)=> value.strip_prefix(" t=\"inlineStr\"><is><t xml:space=\"preserve\">")
                            .and_then(|s|s.strip_suffix("</t></is>")).is_some_and(|raw| raw==escape_xml(text)),
                    };
                    if !valid {return Err(format!("Workbook value mismatch at {column}{line}."));}
                    count+=1;
                    data=rest;
                }
                data=data.strip_prefix("</row>").ok_or("Unexpected worksheet cell.")?;
            }
            if data!="</sheetData></worksheet>" {return Err("Unexpected worksheet rows.".into());}
        }
        Ok(count)
    }

    /// Produce deterministic .xlsx bytes (stored entries, fixed timestamps).
    pub fn to_xlsx(&self) -> Result<Vec<u8>, String> {
        let opts = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Stored)
            .last_modified_time(zip::DateTime::default());
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        let write = |zip: &mut ZipWriter<Cursor<Vec<u8>>>, path: &str, content: &str| -> Result<(), String> {
            zip.start_file(path, opts).map_err(|e| e.to_string())?;
            zip.write_all(content.as_bytes()).map_err(|e| e.to_string())
        };
        let n = self.sheets.len();
        let overrides: String = (1..=n)
            .map(|i| format!("<Override PartName=\"/xl/worksheets/sheet{i}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"))
            .collect();
        write(&mut zip, "[Content_Types].xml", &format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\u{a}\
<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
<Default Extension=\"xml\" ContentType=\"application/xml\"/>\
<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>\
<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>\
{overrides}</Types>"))?;
        write(&mut zip, "_rels/.rels",
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\u{a}\
<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>\
</Relationships>")?;
        let sheet_entries: String = self.sheets.iter().enumerate()
            .map(|(i, s)| format!("<sheet name=\"{}\" sheetId=\"{}\" r:id=\"rId{}\"/>", escape_xml(&s.name), i + 1, i + 1))
            .collect();
        write(&mut zip, "xl/workbook.xml", &format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\u{a}\
<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">\
<sheets>{sheet_entries}</sheets></workbook>"))?;
        let rel_entries: String = (1..=n)
            .map(|i| format!("<Relationship Id=\"rId{i}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{i}.xml\"/>"))
            .collect();
        write(&mut zip, "xl/_rels/workbook.xml.rels", &format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\u{a}\
<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
{rel_entries}<Relationship Id=\"rId{n1}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>", n1 = n + 1))?;
        // styles.xml: 0 = normal, 1 = bold (row 1 header).
        write(&mut zip, "xl/styles.xml",
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\u{a}\
<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">\
<fonts count=\"2\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font><font><b/><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts>\
<fills count=\"1\"><fill><patternFill patternType=\"none\"/></fill></fills>\
<borders count=\"1\"><border/></borders>\
<cellStyleXfs count=\"1\"><xf/></cellStyleXfs>\
<cellXfs count=\"2\"><xf xfId=\"0\"/><xf fontId=\"1\" applyFont=\"1\" xfId=\"0\"/></cellXfs>\
<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>\
</styleSheet>")?;
        for (i, sheet) in self.sheets.iter().enumerate() {
            let mut xml = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\u{a}<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>");
            for (r, row) in sheet.rows.iter().enumerate() {
                let row_idx = r + 1;
                xml.push_str(&format!("<row r=\"{row_idx}\">"));
                for (c, cell) in row.iter().enumerate() {
                    if cell.blank() { continue; }
                    let col = column_letter(c);
                    let style = if r == 0 { " s=\"1\"" } else { "" };
                    match cell {
                        Cell::Number(n) => xml.push_str(&format!("<c r=\"{col}{row_idx}\"{style}><v>{}</v></c>", fmt_number(*n))),
                        Cell::Bool(b) => xml.push_str(&format!("<c r=\"{col}{row_idx}\"{style} t=\"b\"><v>{}</v></c>", if *b { 1 } else { 0 })),
                        Cell::Text(t) => xml.push_str(&format!("<c r=\"{col}{row_idx}\"{style} t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></c>", escape_xml(t))),
                    }
                }
                xml.push_str("</row>");
            }
            xml.push_str("</sheetData></worksheet>");
            write(&mut zip, &format!("xl/worksheets/sheet{}.xml", i + 1), &xml)?;
        }
        let bytes = zip.finish().map_err(|e| e.to_string())?.into_inner();
        if bytes.len() > MAX_TOTAL_BYTES { return Err("The workbook exceeds the 2 MB budget.".into()); }
        Ok(bytes)
    }
}

fn validate_sheet_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.chars().count() > 31 {
        return Err("Sheet names must be 1-31 characters.".into());
    }
    if name.contains([':', '\\', '/', '?', '*', '[', ']']) || name.starts_with('\'') || name.ends_with('\'') {
        return Err(format!("Illegal sheet name: {name}"));
    }
    if name.chars().any(char::is_control) { return Err("Control characters in a sheet name rejected.".into()); }
    Ok(())
}

fn column_letter(index: usize) -> String {
    // 0 -> A ... 25 -> Z (bounded by MAX_COLS)
    char::from(b'A' + (index.min(MAX_COLS - 1)) as u8).to_string()
}

/// Plain decimal without scientific notation or trailing-zero drift.
fn fmt_number(n: f64) -> String {
    if n == n.trunc() && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

fn escape_xml(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
        .replace('"', "&quot;").replace('\'', "&apos;")
}

pub(crate) fn definition() -> serde_json::Value {
    serde_json::json!({"type":"function","function":{
        "name":CREATE,
        "description":"Create an editable Excel workbook (.xlsx) with real sheets and typed cells, then open owner review. Row 1 is a bold header. Use numbers for money and quantities (up to 15 significant digits). Use text for exact identifiers and an empty string for missing values. A zero is a value. Check your arithmetic separately.",
        "parameters":{"type":"object","required":["path","title","sheets"],"additionalProperties":false,"properties":{
            "path":{"type":"string","description":"New .xlsx filename relative to the pinned project"},
            "title":{"type":"string","description":"Short workbook title"},
            "sheets":{"type":"array","minItems":1,"maxItems":8,"description":"Sheets: [{name, rows:[[number|string|boolean,...],...]}]","items":{"type":"object","required":["name","rows"],"additionalProperties":false,"properties":{
                "name":{"type":"string","minLength":1,"maxLength":31,"description":"Unique Excel worksheet name of 1 to 31 characters"},
                "rows":{"type":"array","maxItems":500,"items":{"type":"array","maxItems":26,"items":{}}}}}
            }}}
    }})
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn request() -> serde_json::Value {
        serde_json::json!({
            "title": "Q4 budget",
            "sheets": [{
                "name": "Budget",
                "rows": [
                    ["Line", "Planned", "Actual"],
                    ["Infrastructure", 12500.50, 11874.2],
                    ["Research", 30000, 28500],
                    ["Variance OK", true, ""],
                    ["Notes", "under budget", -1500]
                ]
            }, {
                "name": "Assumptions",
                "rows": [["growth", 0.03]]
            }]
        })
    }

    #[test]
    fn refuse_silent_numeric_loss_in_new_workbooks_but_keep_text_ids_and_historical_replay() {
        let book = |cell: serde_json::Value| Workbook::from_request(serde_json::json!({
            "title":"Inventory", "sheets":[{"name":"Stock","rows":[["SKU","Price"],["",cell]]}]
        })).unwrap().0;
        for value in [serde_json::json!(12345678901234567_u64),serde_json::json!(1.234567890123456_f64),
                      serde_json::json!(1e-310),serde_json::json!(1.1e308)] {
            let b=book(value);
            assert!(b.to_xlsx().is_ok(), "historical deterministic replay remains available");
            assert!(b.checked_xlsx().unwrap_err().contains("B2"));
        }
        for value in [serde_json::json!("0012345678901234567"),serde_json::json!(0),
            serde_json::json!(-1234567890123.45),serde_json::json!(false)] {
            assert_eq!(book(value).checked_xlsx().unwrap().1,3);
        }
    }

    #[test]
    fn verify_serialized_cell_positions_types_and_values() {
        let (mut b,_)=Workbook::from_request(serde_json::json!({
            "title":"Rooms", "sheets":[{"name":"List","rows":[["Key","Base","Paid"],["A&B","",true],["",19.9,0]]}]
        })).unwrap();
        let (bytes,count)=b.checked_xlsx().unwrap();
        assert_eq!(count,7);
        assert!(b.check_cells(&bytes[..bytes.len()/2]).is_err());
        let original=b.sheets[0].rows.clone();
        for change in [vec![Cell::Text("A&B".into()),Cell::Bool(true)],
            vec![Cell::Text("A&B".into()),Cell::Text("".into()),Cell::Number(1.0)],
            vec![Cell::Text("A&B".into()),Cell::Text("".into()),Cell::Bool(false)]] {
            b.sheets[0].rows[1]=change;
            assert!(b.check_cells(&bytes).is_err());
        }
        b.sheets[0].rows=original;
        b.sheets[0].rows[2].pop();
        assert!(b.check_cells(&bytes).is_err());
    }

    #[test]
    fn reopen_exact_cells_and_revise_a_separate_copy_after_serialization() {
        use serde_json::json;
        let (book,sheets)=Workbook::from_request(json!({"title":"Stock",
            "sheets":[{"name":"Counts & stock","rows":[["SKU","Prior","Count","Posted"],
                ["001","","",false],["002","",0,true],[],["A<&lt;>\"'","",12.5]]},
                {"name":"Notes","rows":[["Original"],["=inert"],["🚚"]]}]})).unwrap();
        let (original,n)=book.checked_xlsx().unwrap();
        let receipt=json!({"title":book.title,"sheets":sheets,"checked_cells":n,
            "check":"serialized_positions_types_values"});
        drop(book);
        let prior=Workbook::reopen_native(&original,&receipt).unwrap();
        assert_eq!(prior.sheets[0].rows[4][0],Cell::Text("A<&lt;>\"'".into()));
        assert_eq!(prior.sheets[0].rows[2][2],Cell::Number(0.0));
        assert_eq!(prior.sheets[0].rows[1][2],Cell::Text(String::new()));
        assert_eq!(prior.sheets[0].rows[2][3],Cell::Bool(true));
        let mut update=serde_json::to_value(&prior).unwrap();
        assert_eq!(update["sheets"][0]["rows"][4][2],12.5);
        update["sheets"][0]["rows"][4][2]=json!(19.25);
        let (revised,_)=Workbook::from_request(update).unwrap();
        let (revision,changed_count)=revised.checked_xlsx().unwrap();
        assert_ne!(original,revision);
        assert_eq!(n,changed_count);
        let mut read_again=Workbook::reopen_native(&revision,&receipt).unwrap();
        assert_eq!(read_again.sheets[0].rows[4][2],Cell::Number(19.25));
        read_again.sheets[0].rows[4][2]=Cell::Number(12.5);
        assert_eq!(read_again.to_xlsx().unwrap(),original);
        assert_eq!(prior.to_xlsx().unwrap(),original);
    }

    #[test]
    fn reject_inconsistent_or_repacked_workbook_before_preview() {
        use serde_json::json;
        let (book,sheets)=Workbook::from_request(request()).unwrap();
        let (mut bytes,n)=book.checked_xlsx().unwrap();
        let proof=json!({"title":book.title,"sheets":sheets,"checked_cells":n,
            "check":"serialized_positions_types_values"});
        assert!(Workbook::reopen_native(&bytes,&proof).is_ok());
        for (name,invalid) in [("rows",json!(501)),("columns",json!(27)),("name",json!("Other"))] {
            let mut wrong=proof.clone();
            wrong["sheets"][0][name]=invalid;
            assert!(Workbook::reopen_native(&bytes,&wrong).is_err());
        }
        let mut wrong=proof.clone();
        wrong["checked_cells"]=json!(n+1);
        assert!(Workbook::reopen_native(&bytes,&wrong).is_err());
        bytes.push(0);
        assert!(Workbook::reopen_native(&bytes,&proof).is_err());
        assert!(Workbook::reopen_native(&bytes[..16],&proof).is_err());
    }

    #[test]
    fn catering_quote_preserves_columns_after_blanks() {
        let request=serde_json::json!({
            "title":"Saturday catering",
            "sheets":[{"name":"Quote","rows":[
                ["Service","Estimate","Actual","Paid","Notes"],
                ["Meals","",1250.75,false,""],
                ["","",0,true,"=literal"],
                ["","","","",""],
                ["Delivery",50,"",false,"Local"]
            ]}]
        });
        let (book, summaries)=Workbook::from_request(request).unwrap();
        assert_eq!((summaries[0].rows, summaries[0].columns),(5,5));
        let bytes=book.to_xlsx().unwrap();
        let mut archive=zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut xml=String::new();
        archive.by_name("xl/worksheets/sheet1.xml").unwrap().read_to_string(&mut xml).unwrap();
        assert!(xml.contains(r#"<c r="C2"><v>1250.75</v></c>"#), "Actual moved out of C2");
        assert!(xml.contains(r#"<c r="C3"><v>0</v></c>"#));
        assert!(xml.contains(r#"<c r="D2" t="b"><v>0</v></c>"#));
        assert!(xml.contains(r#"<c r="D3" t="b"><v>1</v></c>"#));
        assert!(xml.contains(r#"<c r="E3" t="inlineStr""#) && xml.contains("=literal"));
        assert!(xml.contains(r#"<row r="4"></row>"#));
        assert!(xml.contains(r#"<c r="E5" t="inlineStr""#));
        for blank in ["B2","E2","A3","B3","C5"] {
            assert!(!xml.contains(&format!(r#"<c r="{blank}""#)));
        }
        let mut styles=String::new();
        archive.by_name("xl/styles.xml").unwrap().read_to_string(&mut styles).unwrap();
        assert!(styles.contains(r#"<cellStyle name="Normal" xfId="0" builtinId="0"/>"#));
    }

    #[test]
    fn sparse_rows_preserve_the_existing_populated_cell_budget() {
        let make = |v: &str| {
            let mut row=vec![v;26];
            row[25]="last";
            let sheets:Vec<_>=(1..=5).map(|i|serde_json::json!({
                "name":format!("Sheet{i}"),"rows":vec![&row;500]
            })).collect();
            Workbook::from_request(serde_json::json!({"title":"Capacity","sheets":sheets}))
        };
        assert!(make("").is_ok());
        assert!(matches!(make("x"),Err(msg) if msg.contains("cell budget")));
    }

    #[test]
    fn builds_real_xlsx_package_with_typed_cells() {
        let (book, summaries) = Workbook::from_request(request()).unwrap();
        assert_eq!(summaries[0].columns, 3);
        assert_eq!(summaries[0].rows, 5);
        let xlsx = book.to_xlsx().unwrap();
        assert_eq!(xlsx, book.to_xlsx().unwrap(), "deterministic bytes");
        let mut zip = zip::ZipArchive::new(Cursor::new(xlsx)).unwrap();
        assert!(zip.by_name("xl/worksheets/sheet1.xml").is_ok());
        let mut sheet = String::new();
        zip.by_name("xl/worksheets/sheet1.xml").unwrap().read_to_string(&mut sheet).unwrap();
        // Numbers stay numbers; strings are inline; bold header style on row 1.
        assert!(sheet.contains("<v>12500.5</v>"), "float kept typed: {sheet}");
        assert!(sheet.contains("<v>30000</v>"), "integer clean");
        assert!(sheet.contains("under budget"), "text present");
        assert!(sheet.contains(" s=\"1\" t=\"inlineStr\""), "row 1 bold header");
        assert!(sheet.contains("t=\"b\""), "boolean typed");
        let mut wb = String::new();
        zip.by_name("xl/workbook.xml").unwrap().read_to_string(&mut wb).unwrap();
        assert!(wb.contains("name=\"Budget\"") && wb.contains("name=\"Assumptions\""));
    }

    #[test]
    fn fail_closed_bounds_and_names() {
        assert!(Workbook::from_request(serde_json::json!({"title":"", "sheets":[{"name":"A","rows":[["x"]]}]})).is_err());
        assert!(Workbook::from_request(serde_json::json!({"title":"t","sheets":[]})).is_err());
        assert!(Workbook::from_request(serde_json::json!({"title":"t","sheets":[
            {"name":"A","rows":[["x"]]}, {"name":"a","rows":[["y"]] }] })).is_err(), "duplicate case-insensitive");
        assert!(Workbook::from_request(serde_json::json!({"title":"t","sheets":[{"name":"bad:name","rows":[["x"]]}]})).is_err());
        assert!(Workbook::from_request(serde_json::json!({"title":"t","sheets":[{"name":"A","rows":[[null]]}]})).is_err(), "null cell rejected");
        assert!(Workbook::from_request(serde_json::json!({"title":"t","sheets":[{"name":"A","rows":[["x\u{1}"]]}]})).is_err(), "control char");
        let wide = vec![serde_json::json!("c"); 27];
        assert!(Workbook::from_request(serde_json::json!({"title":"t","sheets":[{"name":"A","rows":[wide]}]})).is_err(), "27 columns");
    }

    #[test]
    fn definition_advertises_the_recorded_contract() {
        let d = definition();
        assert_eq!(d["function"]["name"].as_str().unwrap(), CREATE);
        assert_eq!(d["function"]["parameters"]["required"].as_array().unwrap().len(), 3);
    }
}
