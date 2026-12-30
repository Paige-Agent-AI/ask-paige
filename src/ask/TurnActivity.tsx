import { useId, useState } from "react";
import Markdown from "react-markdown";
import type { ActivityRow } from "./activityProjection";
import "./TurnActivity.css";

type Props = {
  rows: readonly ActivityRow[];
  live?: boolean;
  interrupted?: boolean;
  inspect?: (button: HTMLButtonElement) => void;
};

// A result notification proves a response, not success of the customer's task.
function description(r: ActivityRow) {
  if (r.state !== "Result received") return r.title + " · " + r.state;
  switch (r.title) {
    case "Read file": return "File response received";
    case "File list": return "Directory response received";
    case "File search": return "Search returned a response";
    case "Git status": return "Repository status returned";
    case "Git history": return "Repository history returned";
    case "Project command": return "Command returned · check exit status";
    case "Terminal command": return "Terminal responded · check command status";
    case "Web page": return "Page response received";
    default: return r.title + " · response received";
  }
}

// The owner component keys the disclosure by chat and turn. Inspection only
// opens Workbench. No event, summary or button can reissue a tool call.
export function TurnActivity({rows,live=false,interrupted=false,inspect}: Props) {
  const [expanded,setExpanded]=useState(false);
  const list=useId();
  const latest=rows[rows.length-1];
  if(!latest) return null;
  const conflict=rows.some(r=>r.conflict);
  const attention=rows.filter(r=>r.attention||r.conflict).length;
  const historicalStop=!live && !interrupted && latest.title==="Work" && latest.attention;
  const subjects = [...new Set(rows.map(r=>r.title).filter(title=>title !== "Work"))];
  const subject = subjects.slice(0,2).join(", ")+(subjects.length>2?" +"+(subjects.length-2):"");
  const headline=conflict?"Different results need review":live?description(latest)
    : historicalStop ? (rows.length===1 ? "1 activity record" : rows.length+" activity records")
    : rows.length===1 ? description(latest)
    : (interrupted && latest.title==="Work" && latest.attention ? latest.state+" · " : "")+(subject ? subject+" · " : "")+rows.length+" activity records";
  const cut = live ? Math.max(0,rows.length-6) : rows.length;
  const history=rows.slice(0,cut);
  const earlierAttention=history.some(row=>row.attention||row.conflict);
  const renderRow=(r:ActivityRow)=>r.update ? <li key={r.index} className="pta-update">
    <Markdown skipHtml disallowedElements={["a","img"]} unwrapDisallowed>{r.update}</Markdown>
  </li> : <li key={r.index} className="ask-activity-row">
    <span className={r.conflict||r.attention?"pta-note":"pta-result"}>{r.conflict?"Review · ":""}{description(r)}</span>
  </li>;
  return <div className="paige-turn-activity" data-stream={live?"live":"saved"}>
    <div className="pta-head">
      {!!history.length && <button type="button" aria-expanded={expanded} aria-controls={list}
        onClick={()=>setExpanded(value=>!value)}>
        <span aria-hidden="true" className="pta-chevron"/>
        <span>{live ? expanded?"Hide earlier activity":"Earlier activity" : headline}</span>
        {live && <span className="pta-count">{history.length}</span>}
        {live && earlierAttention && <span className="pta-note">Check details</span>}
        {!live && attention>0 && !conflict && <span className="pta-note">Check details</span>}
      </button>}
      {inspect && <button type="button" className="pta-inspect" onClick={e=>inspect(e.currentTarget)}>View activity</button>}
    </div>
    {live && <span role="status" aria-atomic="true" className={conflict?"pta-note":"pta-status"}>{headline}</span>}
    <ol id={list} className="pta-list" aria-label={live?"Earlier activity":"Saved activity"} hidden={!expanded}>
      {expanded && history.map(renderRow)}
    </ol>
    {live && <ol className="ask-live-activity pta-list" aria-label="Recent tool activity">
      {rows.slice(cut).map(renderRow)}
    </ol>}
  </div>;
}
