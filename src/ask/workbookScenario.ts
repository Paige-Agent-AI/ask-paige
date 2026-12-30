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

// Presentation only. A workbook label cannot establish authorization or
// verify a source. Require both the research schema and its explicit unit key.
function researchFields(view:Table, sheet:number) {
  const tabs=view.sheets;
  const columns=["Record","Readiness","Field","Type","State","Verified value","Evidence IDs","Qualified alternatives"];
  if(sheet!==0 || tabs.length!==5 ||
     !["Findings","Evidence","Sources","Changes","Provenance"].every((name,i)=>tabs[i].name===name) ||
     tabs[0].rows[0].length!==columns.length ||
     !columns.every((key,i)=>tabs[0].rows[0][i]===key)) return;
  return tabs[0].rows;
}

function declaresCents(view:Table) {
  const units=view.sheets[4].rows.filter(row=>row[0]==="Units");
  return units.length===1 && units[0][1]==="usd_cents values are integer cents. Blank values retain their evidence state.";
}

function verifiedPrice(row:Cell[]) {
  return row[3]==="usd_cents" && row[4]==="verified" &&
    typeof row[5]==="number" && Number.isSafeInteger(row[5]) && Math.abs(row[5])<1e15;
}

export function priceSuggestion(view:Table,sheet:number) {
  const rows=researchFields(view,sheet);
  if(!rows || !declaresCents(view))return;
  const prices=rows.flatMap((r,i)=>i>0 && verifiedPrice(r)?[i+1]:[]);
  if(prices.length!==1)return;
  const row=prices[0],cells=rows[row-1],label=cells[2];
  if(typeof label!=="string"||!label.trim())return;
  return {row,label,usd:decimal(BigInt(cells[5] as number))};
}

export function scenario(view:Table, sheet:number, column:number, first:number, last:number,
  edits:Readonly<Record<number,string>>) {
  if(regionalComparison(view))throw Error("Review the exact regional values and units before using a total.");
  const tab=view.sheets[sheet];
  if(!tab || ![sheet,column,first,last].every(Number.isSafeInteger) || column<0 || column>=26 ||
    first<2 || last<first || last>tab.rows.length || Object.keys(edits).some(key=>
      !/^[1-9]\d{0,2}$/.test(key) || +key<first || +key>last))
    throw Error("Choose consecutive data rows from one column.");
  const letter=String.fromCharCode(65+column);
  const findings=column===5 && researchFields(view,sheet);
  // A damaged research export must not fall back to showing cents as a
  // unitless number. A label alone in an ordinary worksheet is not a unit.
  if(!findings) {
    const header=tab.rows[0], type=header.indexOf("Type");
    const identified=header[column]==="Verified value" && type>=0;
    if(tab.rows.slice(first-1,last).some(row=>
      (identified && row[type]==="usd_cents") ||
      (tab.name==="Findings" && column===5 && row[3]==="usd_cents")))
      throw Error("Confirm the currency units in the original research workbook before comparing.");
  }
  const usd=!!findings && findings[first-1][3]==="usd_cents";
  let base=0n,next=0n;
  const items=[];
  for(let row=first;row<=last;row++) {
    const value=tab.rows[row-1][column],cell=letter+row;
    if(findings) {
      switch(findings[row-1][4]){
        case "revoked":case "denied":case "expired":
          throw Error(cell+" is unavailable in this version. Check source access before comparing.");
        case "missing":
          throw Error(cell+" has no selected source. Review the sources for this version.");
        case "failed":
          throw Error(cell+" could not be verified. Check its source before comparing.");
      }
    }
    if(typeof value!=="number")throw Error(cell+" is blank or nonnumeric. Adjust the range.");
    if(findings) {
      const field=findings[row-1];
      if(field[3]!==findings[first-1][3])throw Error("Choose rows with the same unit.");
      if(usd && !declaresCents(view))throw Error("Confirm the currency units before comparing these findings.");
      const comparable=usd ? verifiedPrice(field) :
        field[3]==="integer" && field[4]==="verified" && Number.isSafeInteger(value);
      if(!comparable)
        throw Error(cell+" has no comparable value in these findings.");
    }
    let original:bigint;
    try {original=usd?BigInt(value):amount(String(value));}
    catch {throw Error(cell+" needs different precision. The original is unchanged.");}
    const updated=Object.prototype.hasOwnProperty.call(edits,row)?amount(edits[row]):original;
    base+=original;
    next+=updated;
    const label=tab.rows[row-1][findings?2:0];
    items.push({row,cell,original,updated,label:column!==0&&typeof label==="string"?label:""});
  }
  return {base,next,change:next-base,usd,items,sha256:view.sha256,sheet:sheet+1};
}
export function reviewText(r:ReturnType<typeof scenario>) {
  // Do not copy untrusted workbook strings into the review document.
  return ["Scenario comparison","Temporary estimate. The workbook is unchanged.",
    ...(r.usd?["Amounts in USD. The source stores integer cents."]:[]),
    "Source SHA-256 "+r.sha256,"Sheet "+r.sheet,"","Cell   Original   Scenario",
    ...r.items.map(x=>x.cell+"   "+decimal(x.original)+"   "+decimal(x.updated)),
    "","Selected total   "+decimal(r.base)+"   "+decimal(r.next),
    "Change   "+decimal(r.change),"No dependent cells have been recalculated.",""].join("\n");
}

// WDI's two-sheet regional comparison uses exact decimal *text*. Never add
// display-rounded observations, years, derived totals or evidence metadata.
const scale = 10n**18n;
function scaled(value:Cell) {
  if(typeof value!=="string" || !/^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,18})?$/.test(value))return;
  const [whole,part=""]=value.replace(/^-/,"").split(".");
  return BigInt(whole+part.padEnd(18,"0"))*(value.startsWith("-")?-1n:1n);
}
function whole(value:bigint) {
  return (value+(value<0n?-scale:scale)/2n)/scale;
}

export function regionalComparison(data:Table) {
  const [comparison,evidence]=data.sheets;
  const header=comparison?.rows[0];
  // A damaged pair of value headers must not turn rounded observations
  // into generic amounts. Also check the other column roles and provenance.
  const evidenceTab=data.sheets.find(s=>s.name==="Evidence");
  const paired=data.sheets.some(s=>s.name==="Comparison") && !!evidenceTab;
  const signature=paired && ["Reporting year","Units","Source SHA-256","Indicator"]
    .every(field=>evidenceTab.rows.some(row=>row[0]===field));
  const looksRegional=signature || data.sheets.some(({name,rows})=>{
    const keys=rows[0];
    if(paired && ["Geography","Code","Year","Evidence state"].every(k=>keys?.includes(k)))return true;
    return keys && (name==="Comparison" || evidenceTab ||
      (keys.includes("Display as whole number") && keys.includes("Evidence state"))) &&
      (keys.includes("Exact decimal") || keys.includes("Display as whole number")) &&
      (keys.includes("Geography") || keys.includes("Evidence state"));
  });
  if(!looksRegional)return;
  const invalid={issue:"Check the original observations, units and calculation in this version before comparing."} as const;
  const columns=["Geography","Code","Year","Exact decimal","Display as whole number","Evidence state"];
  if(comparison.name!=="Comparison" || data.sheets.length!==2 || evidence?.name!=="Evidence" ||
    header.length!==6 || columns.some((name,i)=>header[i]!==name))return invalid;
  const label=(v:Cell|undefined):v is string=>typeof v==="string" && !!v.trim() &&
    v===v.trim() && v.length<=180 && /[\p{L}\p{N}]/u.test(v) && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v);
  if(evidence.rows[0][0]!=="Field"||evidence.rows[0][1]!=="Value")return invalid;
  const fields=new Map<string,Cell>(),seen=new Set<string>();
  for(const row of evidence.rows) {
    if(row.length!==2 || !label(row[0]))return invalid;
    const key=row[0].normalize("NFKC").toLowerCase().replace(/\s+/gu," ");
    if(seen.has(key))return invalid;
    seen.add(key);
    fields.set(row[0],row[1]);
  }
  const units=fields.get("Units"),year=fields.get("Reporting year"),indicator=fields.get("Indicator");
  const sourceHash=fields.get("Source SHA-256");
  if(!label(units)||!label(indicator)||typeof year!=="number"||!Number.isInteger(year)||year<1||year>9999
    ||typeof sourceHash!=="string"||!/^[a-f0-9]{64}$/.test(sourceHash))return invalid;
  if(indicator==="NY.GDP.PCAP.PP.KD" &&
    units!=="Constant 2021 international dollars per person, at purchasing power parity")return invalid;
  const observed:{name:string;label:string;value:bigint;exact:string;display:number}[]=[];
  const missing:string[]=[], codes=new Set<string>(),names=new Set<string>();
  const last=comparison.rows[comparison.rows.length-1];
  for(const row of comparison.rows.slice(1,-1)) {
    const [name,code,date,exact,display,state]=row;
    if(row.length!==6 || date!==year || !label(name) || typeof code!=="string" ||
      !/^[A-Z]{3}$/.test(code) || codes.has(code)||names.has(name.toLowerCase()))return invalid;
    codes.add(code);names.add(name.toLowerCase());
    const caption=name+" ("+code+")";
    if(state==="Unavailable" && exact==="" && display===""){missing.push(caption);continue;}
    const value=scaled(exact);
    if(state!=="Observed" || value===undefined || typeof exact!=="string" ||
      typeof display!=="number" || Number(whole(value))!==display)return invalid;
    observed.push({name,label:caption,value,exact,display});
  }
  if(observed.length!==2 || last.length!==6 || last[1]!=="" || last[2]!==year ||
    typeof last[3]!=="string" || last[5]!=="Derived")return invalid;
  const [a,b]=observed;
  const matches=(x:typeof a,y:typeof a)=>last[0]===x.name+" less "+y.name;
  if(!matches(a,b)&&!matches(b,a))return invalid;
  const [left,right]=matches(a,b)?[a,b]:[b,a];
  const result=left.value-right.value;
  if(scaled(last[3])!==result || last[4]!==Number(whole(result)))return invalid;
  return {units,year,indicator,sourceHash,missing,left,right,difference:last[3],rounded:String(whole(result))};
}
