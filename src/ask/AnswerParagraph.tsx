import type { ReactNode } from "react";
import { answerTable } from "./answerTable";
import "./AnswerFile.css";

export function AnswerParagraph({ source, children }: { source: string; children: ReactNode }) {
  const data = answerTable(source);
  if (!data) return <p>{children}</p>;
  const cell = (s: string) => /^\*\*[^*]+\*\*$/.test(s) ? <strong>{s.slice(2,-2)}</strong> : s;
  return <div className="ask-answer-table" role="region" aria-label="Reply table" tabIndex={0}>
    <table><thead><tr>{data.headers.map((h,i) => <th scope="col" key={i} data-align={data.alignment[i]}>{cell(h)}</th>)}</tr></thead>
      <tbody>{data.body.map((row,r) => <tr key={r}>{row.map((s,i) => i===0
        ? <th key={i} scope="row">{cell(s)}</th>
        : <td key={i} data-align={data.alignment[i]}>{cell(s)}</td>)}</tr>)}</tbody></table>
  </div>;
}

