import {test} from "node:test";
import assert from "node:assert/strict";
import { packagedPage, requireFixture, isolatedFixture, requireGrant, ownPagePort, cancelledTurn, successfulTest } from "./packaged-test-fixture.mjs";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { checkPackaging } from "./verify-packaging.mjs";

const root = "http://tauri.localhost/";
const page = {type:"page", url:root, webSocketDebuggerUrl:"fixture"};
test("a packaged chat can route before the first observation", () => {
  for (const fragment of ["", "#workspace/chat/new", "#workspace/chat/chat-381"]) {
    const actual = {...page, url:root+fragment};
    assert.equal(packagedPage([actual]),actual);
  }
});
test("unrelated pages and ambiguous matches are not selected", () => {
  for (const url of ["about:blank","http://localhost:1420/",root+"other",root+"?work=1","http://tauri.localhost.invalid/"]) {
    assert.equal(packagedPage([{...page,url}]),undefined);
  }
  assert.equal(packagedPage([page,{...page}]),undefined);
  assert.equal(packagedPage([{...page,type:"worker"}]),undefined);
});
const gateway = "test-harness";
const local = {gateway,reachable:true,authenticated:true,catalog_count:3,state:"connected"};
const ready = {gateways:[local],catalog:["alpha-coder","beta-analyst","gamma-mini"].map(m=>({gateway,id:"harness/"+m}))};
test("fixture startup distinguishes a missing application result, image, gateway and catalog", () => {
  assert.throws(()=>requireFixture({__err:"fixture"}),/status returned/);
  assert.throws(()=>requireFixture({gateways:[]}),/missing from/);
  assert.throws(()=>requireFixture({gateways:[{...local,reachable:false}]}),/unavailable/);
  assert.throws(()=>requireFixture({...ready,catalog:[]}),/catalog/);
  requireFixture(ready);
});
test("mixed live selection is refused before the test turn", () => {
  assert.throws(()=>requireFixture({...ready,gateways:[local,{gateway:"other",authenticated:true}]}),/non-fixture/);
});
test("standalone suites have separate disposable projects, settings and browser data", () => {
  const a=isolatedFixture(), b=isolatedFixture();
  const paths=[a,b].flatMap(item=>[item.project,item.env.PAIGE_TEST_CONFIG_DIR,item.env.WEBVIEW2_USER_DATA_FOLDER]);
  assert.equal(new Set(paths).size,6);
  for (const f of [a,b]) {
    assert.deepEqual(fs.readdirSync(f.env.PAIGE_TEST_CONFIG_DIR),[]);
    assert.deepEqual(fs.readdirSync(f.project),["README.md"]);
  }
});

test("root mismatch and partial grants halt before fixture writes",()=>{
  const grant={granted:true,read:true,write:true,root:"fixture"};
  requireGrant(grant,"fixture");
  for (const changed of [{root:"elsewhere"},{granted:false},{read:false},{write:false}])
    assert.throws(()=>requireGrant({...grant,...changed},"fixture"));
});
test("wrong digest, absent process and stale process cannot qualify",()=>{
  assert.throws(()=>checkPackaging({digest:"1".repeat(64)},"0".repeat(64),"release"),/digest/);
  assert.throws(()=>ownPagePort({pid:123,exitCode:0,signalCode:null},"."),/unavailable/);
  assert.throws(()=>ownPagePort({},"."),/unavailable/);
});
test("cancellation must be explicit, for this turn and without a final answer",()=>{
  const row={tool:"turn_ended",outcome:"cancelled",turn_id:"one"};
  assert(cancelledTurn([row],"one"));
  for(const rows of [null,[],[{...row,turn_id:"two"}],[{...row,outcome:"failed"}],[row,{...row,tool:"final_answer"}]])
    assert(!cancelledTurn(rows,"one"));
});
test("a test receipt requires a real passing command",()=>{
  const result={cwd:"fixture",command:"node --test",stdout:"✔ add works (1ms)\nℹ tests 1\nℹ suites 0\nℹ pass 1\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 12",stderr:"",timed_out:false,exit_code:0};
  const ok=overrides=>successfulTest({outcome:"ok",details:JSON.stringify({...result,...overrides})},"fixture");
  assert(ok({}));
  for(const change of [{cwd:"other"},{exit_code:1},{timed_out:true},{command:"node file"},{stdout:"pass 1\nfail 2"},{stdout:"pass 0\nfail 0"}]) assert(!ok(change));
  assert(!successfulTest(undefined));
});

test("continuation keeps protected settings beside the remembered project only in its disposable folder",()=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),"continuation-"));
  const fixture=isolatedFixture(parent,true);
  assert.equal(fixture.env.PAIGE_TEST_CONFIG_DIR,path.join(parent,"settings"));
  assert.equal(fixture.project,path.join(parent,"project"));
  assert.notEqual(fixture.env.USERPROFILE,process.env.USERPROFILE);
  assert.throws(()=>isolatedFixture(undefined,true),/continuation/);
});
test("only matched test and release packaging are eligible for their own checks",()=>{
  const digest="d".repeat(64);
  const normal={digest,customProtocol:true,mode:"cargo:dev=false",frontend:true,appTest:false,libTest:false,testCommand:false,testGateway:false};
  const testImage={...normal,appTest:true,libTest:true,testCommand:true,testGateway:true};
  checkPackaging(normal,digest,"release");
  checkPackaging(testImage,digest,"test");
  assert.throws(()=>checkPackaging(testImage,digest,"release"),/kind/);
  assert.throws(()=>checkPackaging(normal,digest,"test"),/kind/);
  for(const bad of [{customProtocol:false},{mode:"cargo:dev=true"},{frontend:false}])
    assert.throws(()=>checkPackaging({...testImage,...bad},digest,"test"),/packaged/);
});
