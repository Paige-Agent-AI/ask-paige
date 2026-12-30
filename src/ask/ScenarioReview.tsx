import {Fragment, useId, useLayoutEffect, useRef, useState} from "react";
import {Button} from "../components/Button";
import {downloadBlob} from "../browserDownload";
import {regionalComparison, amount, scenario, decimal, priceSuggestion, reviewText, type readTable} from "./workbookScenario";
import "./WorkbookScenario.css";

// Private review interaction. No command, grant, model request or edit to the source.
export function WorkbookScenario({data}:{data:ReturnType<typeof readTable>}) {
  const regional=regionalComparison(data);
  if(regional) return "issue" in regional
    ? <div className="wb-scenario"><p role="alert">{regional.issue}</p></div>
    : <RegionalReview key={data.sha256} study={regional}/>;
  return <NumericScenario key={data.sha256} data={data}/>;
}

type Study=Exclude<ReturnType<typeof regionalComparison>,undefined|{issue:string}>;
function RegionalReview({study}:{study:Study}) {
  const [reverse,setReverse]=useState(false);
  const [a,b]=reverse?[study.right,study.left]:[study.left,study.right];
  const sign=(v:string)=>!reverse||/^-?0(?:\.0+)?$/.test(v)?v:v.startsWith("-")?v.slice(1):"-"+v;
  const rounded=sign(study.rounded);
  const diff=sign(study.difference);
  const fmt=(v:number)=>v.toLocaleString("en-US");
  const title=study.indicator==="NY.GDP.PCAP.PP.KD" ? "GDP per person" : "Regional comparison";
  return <div className="wb-scenario wb-region">
    <h4>{title} · {study.year}</h4>
    <p><bdi>{study.units}</bdi></p>
    <div role="status" aria-atomic="true">
      <dl>
        {[a,b].map(item=><div key={item.label}><dt><bdi>{item.label}</bdi></dt><dd>{fmt(item.display)}</dd></div>)}
        <div><dt>Difference</dt><dd>{fmt(Number(rounded))}</dd></div>
      </dl>
      <p><bdi>{a.name}</bdi> minus <bdi>{b.name}</bdi>, rounded after subtraction.</p>
    </div>
    <Button type="button" size="sm" onClick={()=>setReverse(v=>!v)}>Reverse comparison</Button>
    {study.missing.length>0&&<p>Unavailable · <bdi>{study.missing.join(", ")}</bdi></p>}
    <details>
      <summary>Exact figures and source</summary>
      <p><bdi>{a.name}</bdi> · {a.exact}</p>
      <p><bdi>{b.name}</bdi> · {b.exact}</p>
      <p>Exact difference · {diff}</p>
      {a.display-b.display!==Number(rounded)&&
        <p>Subtracting the rounded figures gives {fmt(a.display-b.display)}. This comparison uses the original decimals.</p>}
      <p>Indicator · <bdi>{study.indicator}</bdi></p>
      <p>Source SHA-256 from workbook</p><code>{study.sourceHash}</code>
    </details>
  </div>;
}

function NumericScenario({data}:{data:ReturnType<typeof readTable>}) {
  const [sheet,setSheet]=useState(0);
  const [col,setCol]=useState("");
  const [first,setFirst]=useState("2");
  const [last,setLast]=useState("2");
  const [edits,setEdits]=useState<Record<number,string>>({});
  const [rejected,setRejected]=useState<ReadonlySet<number>>(new Set());
  const [editing,setEditing]=useState(false);
  const [notice,setNotice]=useState("");
  const [saving,setSaving]=useState(false);
  const head=useRef<HTMLHeadingElement>(null);
  const submit=useRef<HTMLSelectElement>(null);
  const mounted=useRef(false);
  const generation=useRef(0);
  const id=useId();
  useLayoutEffect(()=>()=>{generation.current++;},[]);
  useLayoutEffect(()=>{
    if(editing)head.current?.focus();
    else if(mounted.current)submit.current?.focus();
    mounted.current=true;
  },[editing]);
  const tab=data.sheets[sheet];
  const cols=Array.from({length:Math.max(...tab.rows.map(r=>r.length))},(_,i)=>i)
    .filter(i=>tab.rows.some((r,k)=>k>0&&typeof r[i]==="number"));
  const [invalid,setInvalid]=useState("");
  const inputId=(row:number)=>id+"-value-"+row;
  const change=(row:number,value?:string)=>{
    setEdits(previous=>{
      const next={...previous};
      if(value===undefined)delete next[row];
      else next[row]=value;
      return next;
    });
    setRejected(previous=>{
      if(!previous.has(row))return previous;
      const next=new Set(previous);
      next.delete(row);
      return next;
    });
    setNotice("");
  };
  const paste=(e:React.ClipboardEvent<HTMLInputElement>,row?:number)=>{
    e.preventDefault();
    const text=e.clipboardData.getData("text/plain");
    const field=e.currentTarget;
    const value=field.value.slice(0,field.selectionStart??0)+text+field.value.slice(field.selectionEnd??0);
    try {
      if(!text || /\s/.test(text))throw Error();
      if(row===undefined){
        if(!/^[1-9]\d{0,2}$/.test(value)||+value<2||+value>tab.rows.length)throw Error();
        (field.name==="first"?setFirst:setLast)(value);
      } else {
        amount(value);
        change(row,value);
      }
      setNotice("");setInvalid("");
    }catch{
      setNotice("");
      if(row===undefined)setInvalid("Paste one valid row number. The range was kept.");
      else setRejected(previous=>new Set(previous).add(row));
    }
  };
  const range=[sheet,Number(col),Number(first),Number(last)] as const;
  let initial, result, issue="";
  if(col!=="") {
    try {
      if(![first,last].every(x=>/^[1-9]\d{0,2}$/.test(x)))throw Error("Enter a valid first and last row.");
      initial=scenario(data,...range,{});
      result=scenario(data,...range,edits);
    } catch(error) { issue=(error as Error).message; }
  }
  const suggestion=col==="" && !invalid ? priceSuggestion(data,sheet) : undefined;
  if(!editing || !initial) return <div className="wb-scenario">
    <p>Choose rows with the same units. Leave out subtotals. This comparison stays local.</p>
    {suggestion&&<div className="wb-price">
      <p><bdi>{suggestion.label}</bdi> · <strong>${suggestion.usd}</strong></p>
      <Button size="sm" type="button" onClick={()=>{
        setCol("5");setFirst(String(suggestion.row));setLast(String(suggestion.row));setEditing(true);
      }}>Compare F{suggestion.row} in USD</Button>
    </div>}
    {invalid&&<p role="alert">{invalid}</p>}
    <div className="wb-fields">
      {data.sheets.length>1&&<label>Sheet<select value={sheet} onChange={e=>{
        setInvalid("");setSheet(+e.target.value);setCol("");setFirst("2");setLast("2");
      }}>{data.sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</select></label>}
      <label>Column<select ref={submit} value={col} onChange={e=>{setInvalid("");setCol(e.target.value);}}>
        <option value="">Choose a column</option>
        {cols.map(i=><option key={i} value={i}>{String.fromCharCode(65+i)} · {String(tab.rows[0][i]??"")}</option>)}
      </select></label>
      <div className="wb-row-pair">{[first,last].map((v,i)=><label key={i}>{i?"Last row":"First row"}
        <input inputMode="numeric" name={i?"last":"first"} onDrop={e=>e.preventDefault()} onPaste={e=>paste(e)} value={v} onChange={e=>{
          setInvalid("");(i?setLast:setFirst)(e.target.value);
        }}/></label>)}</div>
    </div>
    <p role="status">{cols.length?issue:"No numeric data rows in this sheet."}</p>
    <Button type="button" size="sm" disabled={!result||!!invalid} onClick={()=>setEditing(true)}>Compare values</Button>
  </div>;
  const current=rejected.size ? undefined : result;
  const problems=new Map<number,string>();
  const canKeep=new Set<number>();
  for(const {row,cell} of initial.items){
    if(edits[row]!==undefined){
      try {amount(edits[row]);}
      catch {
        const message=/^-?(?:0|[1-9]\d{0,12})\.\d{3,}$/.test(edits[row])
          ? " accepts up to 2 decimal places."
          : " needs a number with up to 13 whole digits and 2 decimal places.";
        problems.set(row,cell+message);
        continue;
      }
    }
    if(rejected.has(row)){
      canKeep.add(row);
      problems.set(row,cell+" kept its previous value. Paste one amount with up to two decimals.");
    }
  }
  const firstProblem=initial.items.find(item=>problems.has(item.row));
  const hasChanges=rejected.size>0 || initial.items.some(({row,original})=>
    edits[row]!==undefined && edits[row]!==decimal(original));
  const wide=initial.items.some(({row,original})=>
    decimal(original).length>9 || (edits[row]?.length??0)>9);
  const scale=current?Math.max(1,Math.abs(Number(current.base)),Math.abs(Number(current.next))):1;
  return <div className="wb-scenario">
    <h4 ref={head} tabIndex={-1}><bdi>{tab.name}</bdi> · {initial.items[0].cell}{initial.items.length>1&&"–"+initial.items[initial.items.length-1].cell}{initial.usd&&" · USD"}</h4>
    <p>{initial.usd?"Enter dollars. The workbook keeps its original values in cents.":"Estimates only. The workbook and its formulas stay unchanged."}</p>
    {initial.items.length>8&&<a className="wb-skip" href={"#"+id} onClick={e=>{
      e.preventDefault();document.getElementById(id)?.focus();
    }}>Skip to totals</a>}
    <div className={"wb-rows"+(initial.items.length>8?" wb-scroll":"")+(wide?" wb-wide":"")}><table>
      <caption>Selected values</caption>
      <thead><tr><th scope="col">Cell</th><th scope="col">Original</th><th scope="col">Scenario</th></tr></thead>
      <tbody>{initial.items.map(({row,cell,label,original})=>{
        const error=problems.get(row);
        const edited=edits[row]!==undefined && edits[row]!==decimal(original);
        const keep=canKeep.has(row);
        const field=inputId(row);
        const restore=(value?:string)=>{
          change(row,value);
          document.getElementById(field)?.focus();
          setNotice(cell+(value===undefined?" restored to "+decimal(original)+".":" kept its previous value."));
        };
        return <Fragment key={cell}>
          <tr>
            <th scope="row"><bdi>{label}</bdi> <small>{cell}</small></th>
            <td><span aria-hidden="true" className="wb-inline-key">Original</span>{initial.usd&&"$"}{decimal(original)}
              {edited&&<button type="button" className="wb-restore" disabled={saving}
                onClick={()=>restore()}>Restore {cell}</button>}
            </td>
            <td><span aria-hidden="true" className="wb-inline-key">Scenario</span><input id={field} aria-label={"Scenario "+cell+(initial.usd?" in USD":"")} disabled={saving}
              onDrop={e=>e.preventDefault()} onPaste={e=>paste(e,row)}
              aria-invalid={error?true:undefined} aria-describedby={error?field+"-error":undefined}
              value={edits[row]??decimal(original)} onChange={e=>change(row,e.target.value)}/></td>
          </tr>
          {error&&<tr className="wb-error"><td colSpan={3}>
            <span id={field+"-error"}>{error}</span>
            {keep&&<button type="button" className="wb-restore" disabled={saving}
              onClick={()=>restore(edits[row]??decimal(original))}>Keep {cell}</button>}
          </td></tr>}
        </Fragment>;
      })}</tbody>
    </table></div>
    <div id={id} tabIndex={-1} role="group" aria-label="Comparison totals" className="wb-summary">
    <div role="status" aria-atomic="true">{!current ? <>
      <div className="wb-original">Original <strong>{decimal(initial.base)}</strong></div>
      {firstProblem ? <button type="button" className="wb-restore" onClick={()=>
        document.getElementById(inputId(firstProblem.row))?.focus()}>Check {firstProblem.cell} to update totals</button> : issue}
    </> : <>
      {[current.base,current.next].map((v,i)=><div key={i} className="wb-total">
        <span>{i?"Scenario":"Original"}</span>
        <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
          <rect x={v<0n?50+Number(v)/scale*49:50} y="2" width={Math.abs(Number(v))/scale*49} height="8" />
          <path d="M50 0 V12" stroke="currentColor"/>
        </svg>
        <strong>{decimal(v)}</strong>
      </div>)}
      <p>Change <strong>{current.change>0n?"+":""}{decimal(current.change)}</strong></p>
    </>}</div></div>
    <div className="outputs-actions">
      <Button type="button" size="sm" disabled={!current||!!invalid} aria-disabled={saving||undefined} onClick={async()=>{
        if(!current||saving)return;
        const token=++generation.current;
        setSaving(true);setNotice("Preparing comparison…");
        try{
          const msg=await downloadBlob(new Blob([reviewText(current)],{type:"text/plain;charset=utf-8"}),
            "Scenario comparison.txt",()=>token===generation.current);
          if(token===generation.current)setNotice(msg);
        }catch{if(token===generation.current)setNotice("Download failed. Try again.");}
        finally{if(token===generation.current)setSaving(false);}
      }}>Download comparison</Button>
      <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={()=>{
        setInvalid("");setEditing(false);setEdits({});setRejected(new Set());setNotice("");
      }}>{hasChanges?"Discard estimates":"Change range"}</Button>
    </div>
    <p role="status">{notice}</p>
  </div>;
}
