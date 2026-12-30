import {useId, useLayoutEffect, useRef, useState} from "react";
import {Button} from "../components/Button";
import {downloadBlob} from "../browserDownload";
import {amount, scenario, decimal, reviewText, type readTable} from "./workbookScenario";
import "./WorkbookScenario.css";

// Private review interaction. No command, grant, model request or edit to the source.
export function WorkbookScenario({data}:{data:ReturnType<typeof readTable>}) {
  const [sheet,setSheet]=useState(0);
  const [col,setCol]=useState("");
  const [first,setFirst]=useState("2");
  const [last,setLast]=useState("2");
  const [edits,setEdits]=useState<Record<number,string>>({});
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
        setEdits({...edits,[row]:value});
      }
      setNotice("");setInvalid("");
    }catch{setInvalid(row===undefined?"Paste one valid row number. The range was kept.":"Paste one amount with up to two decimals. The previous value was kept.");}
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
  if(!editing || !initial) return <div className="wb-scenario">
    <p>Choose rows with the same units. Leave out subtotals. This comparison stays local.</p>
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
  const current=result;
  const scale=current?Math.max(1,Math.abs(Number(current.base)),Math.abs(Number(current.next))):1;
  return <div className="wb-scenario">
    <h4 ref={head} tabIndex={-1}><bdi>{tab.name}</bdi> · {initial.items[0].cell}–{initial.items[initial.items.length-1].cell}</h4>
    <p>Temporary estimates. No workbook cells or dependent totals will change.</p>
    <div className="wb-rows"><table>
      <caption>Selected values</caption>
      <thead><tr><th scope="col">Cell</th><th scope="col">Original</th><th scope="col">Scenario</th></tr></thead>
      <tbody>{initial.items.map(({row,cell,label,original})=><tr key={cell}>
        <th scope="row"><bdi>{label}</bdi> <small>{cell}</small></th>
        <td>{decimal(original)}</td>
        <td><input aria-label={"Scenario "+cell} disabled={saving} onDrop={e=>e.preventDefault()} onPaste={e=>paste(e,row)}
          aria-describedby={issue?id:undefined}
          value={edits[row]??decimal(original)} onChange={e=>{
            setInvalid("");setNotice(""); setEdits({...edits,[row]:e.target.value});
          }}/></td>
      </tr>)}</tbody>
    </table></div>
    {invalid&&<p role="alert">{invalid}</p>}
    <div role="status" id={id}>{issue|| (current&&<>
      {[current.base,current.next].map((v,i)=><div key={i} className="wb-total">
        <span>{i?"Scenario":"Original"}</span>
        <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
          <rect x={v<0n?50+Number(v)/scale*49:50} y="2" width={Math.abs(Number(v))/scale*49} height="8" />
          <path d="M50 0 V12" stroke="currentColor"/>
        </svg>
        <strong>{decimal(v)}</strong>
      </div>)}
      <p>Change <strong>{current.change>0n?"+":""}{decimal(current.change)}</strong></p>
    </>)}</div>
    <div className="outputs-actions">
      <Button type="button" size="sm" disabled={!current||saving||!!invalid} onClick={async()=>{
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
        setInvalid("");setEditing(false);setEdits({});setNotice("");
      }}>Reset range</Button>
    </div>
    <p role="status">{notice}</p>
  </div>;
}
