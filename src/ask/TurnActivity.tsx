import { useId, useState } from "react";
import type { ActivityRow } from "./activityProjection";
import "./TurnActivity.css";

type Props = {
  rows: readonly ActivityRow[];
  live?: boolean;
  interrupted?: boolean;
  inspect?: (button: HTMLButtonElement) => void;
};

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
  const headline=conflict?"Different results need review":live?latest.title+" · "+latest.state
    : historicalStop ? (rows.length===1 ? "1 activity record" : rows.length+" activity records")
    : rows.length===1 ? latest.title+" · "+latest.state
    : (interrupted && latest.title==="Work" && latest.attention ? latest.state+" · " : "")+rows.length+" activity records";
  const history=live?rows.slice(0,-3):rows;
  const renderRow=(r:ActivityRow)=><li key={r.index} className="ask-activity-row">
    <span className="pta-title">{r.title}</span>
    <span className={r.conflict||r.attention?"pta-note":"pta-result"}>{r.conflict?"Review · ":""}{r.state}</span>
  </li>;
  return <div className="paige-turn-activity" data-stream={live?"live":"saved"}>
    <div className="pta-head">
      {!!history.length && <button type="button" aria-expanded={expanded} aria-controls={list}
        onClick={()=>setExpanded(value=>!value)}>
        <span aria-hidden="true" className="pta-chevron"/>
        <span>{live ? expanded?"Hide earlier activity":"Earlier activity" : headline}</span>
        {live && <span className="pta-count">{history.length}</span>}
        {!live && attention>0 && !conflict && <span className="pta-note">Check details</span>}
      </button>}
      {inspect && <button type="button" className="pta-inspect" onClick={e=>inspect(e.currentTarget)}>View activity</button>}
    </div>
    {live && <span role="status" aria-atomic="true" className={conflict?"pta-note":"pta-status"}>{headline}</span>}
    <ol id={list} className="pta-list" aria-label={live?"Earlier activity":"Saved activity"} hidden={!expanded}>
      {expanded && history.map(renderRow)}
    </ol>
    {live && <ol className="ask-live-activity pta-list" aria-label="Recent tool activity">
      {rows.slice(-3).map(renderRow)}
    </ol>}
  </div>;
}
