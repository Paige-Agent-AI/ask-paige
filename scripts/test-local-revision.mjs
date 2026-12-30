import { test } from "node:test";
import assert from "node:assert/strict";
import { addLocalRevision } from "../src/ask/localRevision.ts";
import { readDraftVersions } from "../src/ask/draftVersions.ts";

const original = async (s="Original", name="Notes.md") => readDraftVersions([new File([s],name)],[]);

test("edits are distinct, reversible and stable on re-import", async () => {
  const versions=await original("First\r\nversion");
  const next=await addLocalRevision(versions[0],"Revised\ncafé 🍎",versions);
  assert.equal(versions.length,1);
  assert.equal(await next[0].original.text(),"First\r\nversion");
  assert.equal(await next[1].original.text(),"Revised\ncafé 🍎");
  assert.equal(next[1].format,"markdown");
  const reimport=await readDraftVersions([new File([next[1].original],"Reopened.md")],next);
  assert.deepEqual(reimport.map(x=>x.id),next.map(x=>x.id));
  await assert.rejects(addLocalRevision(next[1],versions[0].body,next),/already open/);
});

test("empty, corrupt, unchanged and stale inputs never append",async()=>{
  const history=await original("one\r\ntwo");
  for(const body of ["","   ","one\ntwo","\0bad","\uD800"])
    await assert.rejects(addLocalRevision(history[0],body,history));
  await assert.rejects(addLocalRevision({...history[0],body:"bad"},"New",history),/Reopen/);
  assert.equal(history.length,1);
});

test("a reply is copied as Markdown, text stays text and websites stay separate",async()=>{
  const source=Object.freeze({id:"reply:original",body:"Title",format:"markdown"});
  const [copy]=await addLocalRevision(source,"# Title",[]);
  assert.equal(source.body,"Title");
  assert.equal(copy.format,"markdown");
  const plain=await original("memo","note.txt");
  assert.equal((await addLocalRevision(plain[0],"updated",plain))[1].format,"text");
  const web=await original("<p>Title</p>","index.html");
  await assert.rejects(addLocalRevision(web[0],"edits",web));
  await assert.rejects(addLocalRevision(source,"# Title",web),/separate/);
});

test("native review file and total byte budgets still apply",async()=>{
  const chunk="é".repeat(1024*1024-1);
  const history=await readDraftVersions(["01","02","03","04"].map(i=>new File([chunk+i],i+".md")),[]);
  await assert.rejects(addLocalRevision(history[0],chunk+"123",history),/2 MB/);
  await assert.rejects(addLocalRevision(history[0],"x",history),/8 MB/);
  assert.equal(history.length,4);
});
