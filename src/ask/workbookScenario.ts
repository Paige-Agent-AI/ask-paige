// Workbench calculations are local estimates. Only the existing broker can
// admit a source, approve a revision or write a workbook.
type Cell = number | string | boolean;
type Table = {format:"paige-cells-1";outputId:string;sha256:string;readback:string;
  sheets:{name:string;rows:Cell[][]}[]};
export function readTable(raw:string, expected:{id:string;sha256:string}):Table {
  const data=JSON.parse(raw);
  if(data?.format!=="paige-cells-1" || !expected.id || data.outputId!==expected.id ||
    !/^[0-9a-f]{64}$/.test(expected.sha256) || data.sha256!==expected.sha256 ||
    typeof data.readback!=="string" || !Array.isArray(data.sheets) ||
    !data.sheets.length || data.sheets.length>8 || data.sheets.some((s:Table["sheets"][number])=>
      typeof s?.name!=="string" || !s.name.trim() || !Array.isArray(s.rows) ||
      !s.rows.length || s.rows.length>500 || s.rows.some(row=>!Array.isArray(row) || row.length>26 ||
        row.some(v=>typeof v!=="boolean" && typeof v!=="string" && !Number.isFinite(v)))))
    throw Error("Refresh Outputs to check this workbook again.");
  return data;
}
export function amount(text:string):bigint {
  if(typeof text!=="string" || !/^-?(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(text))
    throw Error("Use a number with up to 13 whole digits and two decimal places.");
  const [whole,part=""]=text.replace(/^-/,"").split(".");
  return BigInt(whole+part.padEnd(2,"0"))*(text.startsWith("-")?-1n:1n);
}
export function decimal(n:bigint) {
  const a=n<0n?-n:n;
  return (n<0n?"-":"")+String(a/100n)+"."+String(a%100n).padStart(2,"0");
}

export function scenario(view:Table, sheet:number, column:number, first:number, last:number,
  edits:Readonly<Record<number,string>>) {
  const tab=view.sheets[sheet];
  if(!tab || ![sheet,column,first,last].every(Number.isSafeInteger) || column<0 || column>=26 ||
    first<2 || last<first || last>tab.rows.length || Object.keys(edits).some(key=>
      !/^[1-9]\d{0,2}$/.test(key) || +key<first || +key>last))
    throw Error("Choose consecutive data rows from one column.");
  const letter=String.fromCharCode(65+column);
  let base=0n,next=0n;
  const items=[];
  for(let row=first;row<=last;row++) {
    const value=tab.rows[row-1][column],cell=letter+row;
    if(typeof value!=="number")throw Error(cell+" is blank or nonnumeric. Adjust the range.");
    let original:bigint;
    try {original=amount(String(value));}
    catch {throw Error(cell+" needs different precision. The original is unchanged.");}
    const updated=Object.prototype.hasOwnProperty.call(edits,row)?amount(edits[row]):original;
    base+=original;
    next+=updated;
    const label=tab.rows[row-1][0];
    items.push({row,cell,original,updated,label:column!==0&&typeof label==="string"?label:""});
  }
  return {base,next,change:next-base,items,sha256:view.sha256,sheet:sheet+1};
}
export function reviewText(r:ReturnType<typeof scenario>) {
  // Do not copy untrusted workbook strings into the review document.
  return ["Scenario comparison","Temporary estimate. The workbook is unchanged.",
    "Source SHA-256 "+r.sha256,"Sheet "+r.sheet,"","Cell   Original   Scenario",
    ...r.items.map(x=>x.cell+"   "+decimal(x.original)+"   "+decimal(x.updated)),
    "","Selected total   "+decimal(r.base)+"   "+decimal(r.next),
    "Change   "+decimal(r.change),"No dependent cells have been recalculated.",""].join("\n");
}
