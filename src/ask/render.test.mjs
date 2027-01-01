// In-memory TSX loading and static rendering only. Uses the installed frontend dependencies.
import {createRequire,registerHooks} from "node:module";
import {readFileSync} from "node:fs";
import {pathToFileURL,fileURLToPath} from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
const root=process.env.PAIGE_FRONTEND||"C:/Users/tonig/paige/work/combined52/source";
const native=createRequire(root+"/package.json");
const {transformSync}=await import(pathToFileURL(native.resolve("rolldown/utils")).href);
const {createElement}=native("react");
const {renderToStaticMarkup}=native("react-dom/server");
const runtime=pathToFileURL(native.resolve("react/jsx-runtime")).href;registerHooks({
  resolve(s,ctx,next) {
    if(s.endsWith(".css"))return {shortCircuit:true,url:"data:text/javascript,export default null"};
    if(s==="react/jsx-runtime")return {shortCircuit:true,url:runtime};
    if(s==="../components/Button")return {shortCircuit:true,url:pathToFileURL(root+"/src/components/Button.tsx").href};
    if(s==="./conversationActivity")return next("./conversationActivity.ts",ctx);
    return next(s,ctx);
  },
  load(url,ctx,next) {
    if(!url.endsWith(".tsx"))return next(url,ctx);
    const code=transformSync(fileURLToPath(url),readFileSync(new URL(url),"utf8"),{lang:"tsx",jsx:{runtime:"automatic"}}).code;
    return {shortCircuit:true,format:"module",source:code};
  }
});
const {ConversationActivity,ConversationListResult}=await import("./ConversationActivityRow.tsx");
const key={tenant:"org",actor:"owner",chat_id:"a",turn_id:"turn",attempt:"1",work_id:"work",
  workspace:"project-a",grant:"epoch-1",mode:"build",pin:"auto",route:"sovereign",model:"model",session:"s"};
function draw(phase,scope=key) {
  const link={key:scope,id:"receipt-private-id"};
  return renderToStaticMarkup(createElement(ConversationActivity,{
    expected:key,title:"Orders & returns",snapshot:{key:scope,revision:2,phase,receipts:[link],ticket:link,cancel:link,checkpoint:link}
  }));
}
test("native button semantics, scoped labels, status and no raw evidence identifiers",()=>{
  const html=draw("approval");
  assert.match(html,/aria-label="Review request — Orders &amp; returns"/);
  assert.match(html,/role="status"/);
  assert.match(html,/type="button"/);
  assert.match(html,/View evidence \(1\)/);
  assert.doesNotMatch(html,/receipt-private-id|<form/);
});
test("distinct render for withdrawal, progress, recovery and stale scope",()=>{
  assert.match(draw("queued"),/Withdraw/);
  assert.doesNotMatch(draw("queued"),/Working|Cancel/);
  assert.match(draw("active"),/Working/);
  assert.match(draw("paused"),/Review saved work/);
  assert.doesNotMatch(draw("interrupted"),/Cancel|Review request/);
  assert.doesNotMatch(draw("active",{...key,turn_id:"other"}),/<button/);
});

test("the compact result action renders a keyboard-operable button with a named owner",()=>{
  assert.equal(typeof ConversationListResult,"function");
  const title="Orders & returns";
  const html=renderToStaticMarkup(createElement(ConversationListResult,{
    title,result:{key,revision:2,id:"receipt-private-id",sha256:"a".repeat(64)},
  }));
  assert.match(html,/^<button /);
  assert.match(html,/type="button"/);
  assert.match(html,/aria-label="Open result — Orders &amp; returns"/);
  assert.match(html,/>Open result<\/button>$/);
  assert.doesNotMatch(html,/receipt-private-id|project-a|a{64}/);
});

test("result button activation rechecks the bound snapshot before opening",()=>{
  const verifiedResult={key,id:"receipt-private-id",sha256:"a".repeat(64)};
  const result={...verifiedResult,revision:2};
  const snapshot={key,revision:2,phase:"complete",receipts:[],verifiedResult};
  let latest=snapshot;
  const opened=[];
  const stale=[];
  const button=ConversationListResult({title:"Orders",result,
    latest:()=>latest,onOpenResult:(intent)=>opened.push(intent),onStale:(scope)=>stale.push(scope)});
  button.props.onClick();
  latest={...snapshot,verifiedResult:{...verifiedResult,sha256:"b".repeat(64)}};
  button.props.onClick();
  assert.deepEqual(opened,[result]);
  assert.deepEqual(stale,[key]);
});
