import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { compileFixture } from "./fixture-compiler.mjs";

const code = await compileFixture(await readFile(new URL("../src/ask/desktopReading.ts", import.meta.url), "utf8"), "esm");
const { rememberReading, restoreReading } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));

function fixture(count = 210) {
  const chat = { id: "test", updated_at: 10, messages: Array.from({length: count},
    (_, i) => ({role: i % 2 ? "user" : "assistant", turn_id: "turn" + Math.floor(i / 2), text: "private content"})) };
  const storage = new Map();
  globalThis.localStorage = { setItem: (k,v) => storage.set(k,v), getItem: k => storage.get(k), removeItem: k => storage.delete(k) };
  const view = {
    dataset: { workspaceScroll: "thread-test" }, clientHeight: 456, scrollTop: 0, spacing: 100,
    querySelectorAll: () => rows,
    querySelector: selector => rows[Number(selector.match(/"(\d+)"/)[1])],
  };
  let measured = 0;
  const rows = chat.messages.map((_,i) => ({
    get offsetHeight() { return view.spacing; },
    getBoundingClientRect() {
      ++measured;
      const top = 49 + i * view.spacing - view.scrollTop;
      return { top, bottom: top + view.spacing };
    }
  }));
  view.getBoundingClientRect = () => ({ top: 49 });
  view.scrollTop = 5422;
  rememberReading(view, chat, false);
  view.scrollTop = 0;
  return {view, chat, storage, measured: () => measured};
}
test("return to the same message across reflow without persisting text", () => {
  const {view,chat,storage} = fixture();
  assert(!JSON.stringify([...storage]).includes("private content"));
  view.spacing = 159;
  assert(restoreReading(view,chat));
  assert.equal(view.scrollTop,54*159+22);
});
test("follow latest clears the old anchor", () => {
  const {view,chat,storage} = fixture();
  rememberReading(view,chat,true);
  assert.equal(storage.size,0);
  assert(!restoreReading(view,chat));
});
test("history cannot switch to a different chat or changed turn", () => {
  const {view,chat} = fixture();
  assert(!restoreReading(view,{...chat,id:"another"}));
  view.dataset.workspaceScroll="thread-another";
  assert(!restoreReading(view,chat));
  view.dataset.workspaceScroll="thread-test";
  chat.messages[54].turn_id="superseded";
  assert(!restoreReading(view,chat));
  assert.equal(view.scrollTop,0);
});
test("legacy row requires the same revision", () => {
  const {view,chat} = fixture();
  delete chat.messages[54].turn_id;
  view.scrollTop=5422;
  rememberReading(view,chat,false);
  view.scrollTop=0;
  assert(restoreReading(view,chat));
  assert(!restoreReading(view,{...chat, updated_at:11}));
});
test("blocked storage and corrupt anchors leave the reader usable", () => {
  const {view,chat,storage} = fixture();
  storage.set([...storage.keys()][0],"{");
  assert(!restoreReading(view,chat));
  globalThis.localStorage = new Proxy({}, {get(){throw new Error("disabled")}});
  rememberReading(view,chat,false);
  assert(!restoreReading(view,chat));
});
test("hidden panel never replaces a bookmark and long histories bound layout reads", () => {
  const {view,chat,measured} = fixture(10000);
  assert(measured() <= 16);
  view.clientHeight=0;
  rememberReading(view,chat,true);
  view.clientHeight=456;
  assert(restoreReading(view,chat));
});


test("a narrower saved reply reopens inside the same message when it shrinks", () => {
  const {view,chat,storage}=fixture();
  const [key,raw]=[...storage][0];
  const bookmark=JSON.parse(raw);
  storage.set(key, JSON.stringify({...bookmark,height:1000,offset:-750}));
  assert(restoreReading(view,chat));
  assert.equal(view.scrollTop,5475);
  delete bookmark.height;
  storage.set(key, JSON.stringify({...bookmark,offset:-750}));
  assert(restoreReading(view,chat));
  assert.equal(view.scrollTop,5468);
  view.clientHeight=0;
  assert(!restoreReading(view,chat));
});
