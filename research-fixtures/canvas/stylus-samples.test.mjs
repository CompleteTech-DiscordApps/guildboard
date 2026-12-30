import assert from 'node:assert/strict';
import test from 'node:test';
import {observePointerTrace} from './stylus-samples.mjs';

test('reused pointer IDs create separate contacts and lift pressure is retained', () => {
  const result=observePointerTrace([
    {type:'pointerdown',pointerId:4,pointerType:'pen',pressure:0.2},
    {type:'pointermove',pointerId:4,pointerType:'pen',pressure:0.7},
    {type:'pointerup',pointerId:4,pointerType:'pen',pressure:0},
    {type:'pointerdown',pointerId:4,pointerType:'pen',pressure:0.4},
    {type:'pointerup',pointerId:4,pointerType:'pen',pressure:0}
  ]);

  assert.equal(result.contacts.length,2);
  assert.deepEqual(result.contacts.map(contact=>contact.status),['complete','complete']);
  assert.deepEqual(result.contacts[0].pressure,{classification:'varied',min:0,max:0.7,samples:3});
  assert.deepEqual(result.contacts[1].pressure,{classification:'varied',min:0,max:0.4,samples:2});
  assert.equal(result.contacts.every(contact=>contact.hardwareSupport==='unknown'),true);
  assert.deepEqual(result.incompleteContacts,[]);
  assert.deepEqual(result.unpairedEvents,[]);
});

test('overlapping touch and mouse contacts remain separate and cancellation is terminal', () => {
  const result=observePointerTrace([
    {type:'pointerdown',pointerId:1,pointerType:'touch',pressure:0.5},
    {type:'pointerdown',pointerId:1,pointerType:'mouse',pressure:0.5},
    {type:'pointercancel',pointerId:1,pointerType:'touch',pressure:0},
    {type:'pointermove',pointerId:1,pointerType:'touch',pressure:0.8},
    {type:'pointerup',pointerId:1,pointerType:'mouse',pressure:0}
  ]);

  assert.deepEqual(result.contacts.map(({pointerType,status})=>({pointerType,status})),[
    {pointerType:'touch',status:'cancelled'},
    {pointerType:'mouse',status:'complete'}
  ]);
  assert.equal(result.unpairedEvents.length,1);
  assert.equal(result.unpairedEvents[0].type,'pointermove');
});

test('constant and missing pen readings are not treated as hardware support', () => {
  const result=observePointerTrace([
    {type:'pointerdown',pointerId:7,pointerType:'pen',pressure:0.25},
    {type:'pointermove',pointerId:7,pointerType:'pen',pressure:0.25},
    {type:'pointerup',pointerId:7,pointerType:'pen'},
    {type:'pointerdown',pointerId:8,pointerType:'pen'},
    {type:'pointerup',pointerId:8,pointerType:'pen'}
  ]);

  assert.deepEqual(result.contacts.map(contact=>contact.pressure.classification),['constant','missing']);
  assert.equal(result.contacts.every(contact=>contact.hardwareSupport==='unknown'),true);
});

test('invalid pressure samples are reported and active contacts remain incomplete', () => {
  const result=observePointerTrace([
    {type:'pointerdown',pointerId:2,pointerType:'pen',pressure:-0.1},
    {type:'pointermove',pointerId:2,pointerType:'pen',pressure:1.1},
    {type:'pointermove',pointerId:2,pointerType:'pen',pressure:NaN}
  ]);

  assert.equal(result.contacts[0].status,'incomplete');
  assert.equal(result.contacts[0].pressure.classification,'missing');
  assert.deepEqual(result.incompleteContacts,[{pointerId:2,pointerType:'pen'}]);
  assert.deepEqual(result.outOfRangeSamples,[
    {pointerId:2,pointerType:'pen',type:'pointerdown',pressure:-0.1},
    {pointerId:2,pointerType:'pen',type:'pointermove',pressure:1.1},
    {pointerId:2,pointerType:'pen',type:'pointermove',pressure:'non-finite'}
  ]);
});

test('unpaired terminal events and malformed event shapes are reported', () => {
  const result=observePointerTrace([
    {type:'pointerup',pointerId:9,pointerType:'pen',pressure:0},
    {type:'pointerdown',pointerId:-1,pointerType:'pen',pressure:0.5},
    {type:'keydown',pointerId:2,pointerType:'pen'}
  ]);

  assert.equal(result.contacts.length,0);
  assert.deepEqual(result.unpairedEvents.map(event=>event.type),['pointerup','pointerdown','keydown']);
});
