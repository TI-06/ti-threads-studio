import test from 'node:test';
import assert from 'node:assert/strict';
import {describeText,searchResearch} from '../src/research.js';

test('Japanese structural features',()=>{
 const result=describeText('今日の話。\n\nみんなはどう？');
 assert.equal(result.lines,3);
 assert.equal(result.paragraphs,2);
 assert.equal(result.question,true);
 assert.equal(result.closing_question,true);
 assert.equal(result.contains_url,false);
});
test('empty and URL',()=>{
 assert.equal(describeText('').paragraphs,0);
 assert.equal(describeText('https://example.com').contains_url,true);
});
test('invalid keyword rejected before authentication',async()=>{
 await assert.rejects(searchResearch({}, {q:'  '}),/検索語/);
});
