import test from 'node:test';
import assert from 'node:assert/strict';
import {validateBody,composePost,utmUrl,parseSchedule,normalizeTopic,validateImage,metricsFromInsights,csvEscape} from '../src/logic.js';
import {encryptToken,decryptToken,issueSession,verifySession} from '../src/security.js';

test('投稿テキストは500文字まで',()=>{assert.equal(validateBody('あ'.repeat(500)).length,500);assert.throws(()=>validateBody('あ'.repeat(501)),/500/);});
test('絵文字のコードポイントを正しく数える',()=>{assert.doesNotThrow(()=>validateBody('😀'.repeat(500)));assert.throws(()=>validateBody('😀'.repeat(501)));});
test('リンクに計測パラメーターが付く',()=>{let url=utmUrl('https://example.jp/foo?q=1','id-123');let obj=new URL(url);assert.equal(obj.searchParams.get('q'),'1');assert.equal(obj.searchParams.get('utm_source'),'threads');assert.equal(obj.searchParams.get('utm_content'),'id-123');});
test('リンクを含めた合計の文字数を検証',()=>{assert.throws(()=>composePost('あ'.repeat(485),'https://example.com','id-123'),/500/);});
test('予約日時は未来のみ',()=>{const now=Date.parse('2026-11-24T10:00:00Z');assert.equal(parseSchedule('2026-11-25T19:00:00+09:00',now),Date.parse('2026-11-25T10:00:00Z'));assert.throws(()=>parseSchedule('2026-11-24T10:00:00Z',now),/1分/);});
test('トピックは#を除去し長すぎるものは拒否',()=>{assert.equal(normalizeTopic(' #Excel '),'Excel');assert.throws(()=>normalizeTopic('a'.repeat(51)),/50/);});
test('画像URLはHTTPSのみ',()=>{assert.equal(validateImage('https://example.jp/a.jpg'),'https://example.jp/a.jpg');assert.throws(()=>validateImage('http://example.jp/a.jpg'),/HTTPS/);});
test('Insightsの2種類の値形式に対応',()=>{assert.deepEqual(metricsFromInsights({data:[{name:'views',values:[{value:120}]},{name:'likes',total_value:{value:11}},{name:'unknown',values:[{value:9}]}]}),{views:120,likes:11,replies:0,reposts:0,quotes:0,shares:0});});
test('CSV内の改行やダブルクォーテーションをエスケープ',()=>{assert.equal(csvEscape('あ"い\nう'),'"あ""い\nう"');});
test('秘密情報のAES暗号化と復元',async()=>{const original='secret-meta-token';const secret='very-long-secret-123';const e=await encryptToken(original,secret);assert.ok(!e.cipher.includes(original));assert.equal(await decryptToken(e.iv,e.cipher,secret),original);await assert.rejects(()=>decryptToken(e.iv,e.cipher,'invalid-secret'));});
test('ログインCookie署名は改ざんできない',async()=>{const s=await issueSession('secret-key-for-session');assert.equal(await verifySession(s,'secret-key-for-session'),true);assert.equal(await verifySession(s.slice(0,-4)+'abcd','secret-key-for-session'),false);});
