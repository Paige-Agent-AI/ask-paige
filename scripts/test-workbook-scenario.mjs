import {test} from "node:test";
import assert from "node:assert/strict";
import {readTable, amount, decimal, scenario, reviewText} from "../src/ask/workbookScenario.ts";
const ref={id:"r",sha256:"a".repeat(64)};
const raw={format:"paige-cells-1",outputId:"r",sha256:ref.sha256,readback:"Text",sheets:[
  {name:"Costs",rows:[["Name","Value"],["A",0.1],["B",0.2],["C",false],["D",""],["E","1"],["F",0],["Total",0.3]]}]};
const source=JSON.stringify(raw);
test("only typed native output matching this exact read can drive the view",()=>{
  assert.deepEqual(readTable(source,ref),raw);
  for(const change of [{sha256:"b".repeat(64)},{outputId:"a"},{format:"html"},{sheets:[]},
    {sheets:[{name:"Forged",rows:[[{}]]}]},{sheets:[{name:"wide",rows:[Array(27).fill(0)]}]}])
    assert.throws(()=>readTable(JSON.stringify({...raw,...change}),ref));
});
test("decimal amounts preserve cents and signed values, never silently round",()=>{
  assert.equal(amount("-0.05"),-5n);
  assert.equal(decimal(-5n),"-0.05");
  for(const x of ["",".", "1.200","1e8","12,000"," 2","2.","+","=7","99999999999999.99","NaN"])
    assert.throws(()=>amount(x));
});
test("the selected range alone is summed, source cells and totals stay unchanged",()=>{
  const data=readTable(source,ref);
  const result=scenario(data,0,1,2,3,{"3":"-0.21"});
  assert.equal(result.base,30n);
  assert.equal(result.next,-11n);
  assert.equal(result.change,-41n);
  assert.equal(result.items[1].cell,"B3");
  assert.equal(JSON.stringify(data),source);
  assert.equal(scenario(data,0,1,7,7,{}).base,0n);
  const note=reviewText(result);
  assert.match(note,/B3.*0.20.*-0.21/);
  assert(note.includes(ref.sha256));
  assert.match(note,/Scenario/);
});
test("only explicit rows count, including a numeric subtotal if deliberately selected",()=>{
  const w=readTable(source,ref);
  assert.equal(scenario(w,0,1,7,8,{}).base,30n);
  assert.equal(scenario(w,0,1,7,7,{}).base,0n);
});
test("no implicit text, boolean, blank or out-of-range coercion",()=>{
  const w=readTable(source,ref);
  for(const row of [1,4,5,6,9,2.5]) assert.throws(()=>scenario(w,0,1,row,row,{}));
  assert.throws(()=>scenario(w,0,1,2,3,{4:"9"}));
  assert.throws(()=>scenario(w,0,1,2,3,{2:""}));
  assert.throws(()=>scenario(w,0,1,3,2,{}));
});
