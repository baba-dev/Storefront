import test from 'node:test';
import assert from 'node:assert/strict';
import {smtpSend,buildMessage,bareAddress,SmtpError} from '../apps/api/src/smtp.ts';
const cfg={host:'mx.bababuilds.com',port:465,user:'pos@bababuilds.com',password:'s3cret',from:'Storefront <pos@bababuilds.com>'};
const msg={to:'Owner@Example.com',subject:'Verify your Storefront email',text:'Open https://pos.bababuilds.com/verify-email?token=a.b\n.\nline'};
// Scripted SMTP server: `script` maps a client command prefix to the reply it gets.
function fakeServer(script){
 const seen=[];let ctrl,data=false,buf='';
 const readable=new ReadableStream({start(c){ctrl=c;c.enqueue(new TextEncoder().encode('220 mx ready\r\n'));}});
 const reply=t=>ctrl.enqueue(new TextEncoder().encode(t+'\r\n'));
 const writable=new WritableStream({write(chunk){
  buf+=new TextDecoder().decode(chunk);
  if(data){ if(buf.endsWith('\r\n.\r\n')){seen.push(buf);buf='';data=false;reply(script.accepted??'250 queued');} return; }
  let i;while((i=buf.indexOf('\r\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+2);seen.push(line);
   if(line==='DATA'){data=true;reply('354 go');continue;}
   if(line==='QUIT'){reply('221 bye');continue;}
   const key=Object.keys(script).find(k=>line.startsWith(k));reply(key?script[key]:'250 ok');}
 }});
 return {seen,open:()=>({readable,writable,close(){}})};
}
test('delivers via AUTH PLAIN with envelope addresses and a base64 body',async()=>{
 const s=fakeServer({EHLO:'250-mx\r\n250 AUTH PLAIN',AUTH:'235 ok'});
 await smtpSend(cfg,msg,s.open);
 assert.equal(s.seen[0],'EHLO storefront.invalid');
 assert.equal(s.seen[1],'AUTH PLAIN '+Buffer.from('\0pos@bababuilds.com\0s3cret').toString('base64'));
 assert.equal(s.seen[2],'MAIL FROM:<pos@bababuilds.com>');
 assert.equal(s.seen[3],'RCPT TO:<Owner@Example.com>');
 const body=s.seen.find(x=>x.includes('Subject:'));
 assert.match(body,/^From: Storefront <pos@bababuilds\.com>\r\n/);
 assert.match(body,/Content-Transfer-Encoding: base64/);
 const b64=body.split('\r\n\r\n')[1].replace(/\r\n/g,'').replace(/\.$/,'');
 assert.equal(Buffer.from(b64,'base64').toString(),msg.text);
});
test('maps auth rejection to a stage and code without leaking server text or credentials',async()=>{
 const s=fakeServer({AUTH:'535 5.7.8 bad credentials for pos@bababuilds.com'});
 await assert.rejects(smtpSend(cfg,msg,s.open),e=>e instanceof SmtpError&&e.stage==='auth'&&e.reply===535&&!/s3cret|bababuilds/.test(e.message));
});
test('recipient rejection and mid-stream close fail cleanly',async()=>{
 await assert.rejects(smtpSend(cfg,msg,fakeServer({AUTH:'235 ok','RCPT':'550 no such user'}).open),e=>e.stage==='rcpt-to'&&e.reply===550);
 const closed=()=>({readable:new ReadableStream({start(c){c.close();}}),writable:new WritableStream()});
 await assert.rejects(smtpSend(cfg,msg,closed),e=>e instanceof SmtpError);
});
test('times out when the server never answers',async()=>{
 const hang=()=>({readable:new ReadableStream({}),writable:new WritableStream()});
 await assert.rejects(smtpSend(cfg,msg,hang,50),e=>e.stage==='timeout');
});
test('rejects header/command injection in addresses and subject',()=>{
 for(const bad of ['a@b.com\r\nRCPT TO:<x@y.com>','a@b.com>\r\nDATA','a b@c.com','<a@b.com> x','nodomain'])assert.throws(()=>bareAddress(bad),SmtpError,bad);
 const m=buildMessage(cfg,{to:'a@b.com',subject:'Hi\r\nBcc: evil@x.com',text:'x'},new Date(0),'id1');
 assert.ok(!/\r\nBcc:/.test(m));
 assert.match(m,/Subject: Hi Bcc: evil@x\.com\r\n/);
 assert.match(buildMessage(cfg,{to:'a@b.com',subject:'Café',text:'x'}).split('\r\n').find(l=>l.startsWith('Subject')),/=\?UTF-8\?B\?/);
});
