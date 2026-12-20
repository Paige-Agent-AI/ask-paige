import {build} from 'vite';
import react from '@vitejs/plugin-react';
// Run from repository root with playwright-core, Chromium and ffmpeg. All browser traffic is intercepted.
const {chromium}=await import(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const input='virtual:test.tsx';
const output=await build({configFile:false,plugins:[react(),{name:'demo',resolveId(id){if(id===input)return process.cwd()+'/demo.tsx'},load(id){if(id.endsWith('/demo.tsx'))return `
import {createRoot} from 'react-dom/client';
import {ReadAloud} from './src/voice/ReadAloud';
import {VoiceSettings} from './src/voice/VoiceSettings';
import {VoiceConversation} from './src/voice/VoiceConversation';
import {sharedSpeech} from './src/voice/speech';
window.results = [];
sharedSpeech.subscribe(s=>window.results.push(s.status))
const root=createRoot(document.querySelector('main'));
window.render=(open=false,busy=false,lastAssistant=null)=>root.render(<><ReadAloud text="**Hello**"/><VoiceSettings/><VoiceConversation {...{open,busy,lastAssistant}}/></>);
window.render();
`}}],build:{write:false,rollupOptions:{input}}});
const mp3=execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=2','-f','mp3','pipe:1']);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium'});
try{
const p=await browser.newPage();
p.setDefaultTimeout(4000);
p.on('pageerror',e=>console.log(e.message));
p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,120))});
const csp=readFileSync('website/owner-auth/commercial.mjs','utf8').match(/'Content-Security-Policy': "([^"]+)"/)[1];
let mode=200,requests=[];
await p.route('**/*',async r=>{
 const u=new URL(r.request().url());
 if(u.hostname!=='voice.test')throw Error('external request');
 if(u.pathname==='/')return r.fulfill({contentType:'text/html',headers:{'Content-Security-Policy':csp},body:'<main></main><script src="/js"></script>'});
 if(u.pathname==='/js')return r.fulfill({contentType:'application/javascript',body:output.output.find(x=>x.type==='chunk').code});
 if(u.pathname!=='/api/ask-owner/auth/voice')return r.abort();
 requests.push(r.request().postDataJSON().text);
 if(mode===503)return r.fulfill({status:503,body:""});
 if(mode===202)await new Promise(r=>setTimeout(r,450));
 return r.fulfill({contentType:'audio/mpeg',body:mp3}).catch(()=>{});
});
await p.goto('https://voice.test/');
const btn=name=>p.getByRole('button',{name,exact:true});
await btn('Read aloud').click();
await btn('Pause reading').click();
await btn('Resume reading').click();
await btn('Pause reading').waitFor();
await btn('Stop reading').click();
assert.deepEqual(requests,['Hello']);
mode=503;
await btn('Read aloud').click();
await btn('Use device voice once').waitFor();
mode=202;
await btn('Read aloud').click();
await btn('Stop reading').click();
await p.waitForTimeout(600);
assert.equal(await p.evaluate(()=>window.results.at(-1)),'idle');
mode=200;
await btn('Play sample').click();
await p.waitForFunction(()=>window.results.at(-1)==='speaking');
await p.waitForFunction(()=>window.results.at(-1)==='idle');
await p.evaluate(()=>window.render(true,true,null));
await p.waitForTimeout(80);
await p.evaluate(()=>window.render(true,false,'A fresh reply'));
await p.waitForFunction(()=>window.results.at(-1)==='speaking');
assert.equal(requests.at(-1),'A fresh reply');
console.log('Playback controls, error recovery, cancellation, preview and spoken reply passed.');
}finally{await browser.close()}
