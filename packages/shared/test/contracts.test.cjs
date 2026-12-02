const { test } = require('node:test');
const assert = require('node:assert/strict');
const c = require('../dist/index.js');
const id = '11111111-1111-4111-8111-111111111111';
test('pagination defaults and bounded limits', () => {
  assert.equal(c.paginationQuerySchema.parse({}).limit,25);
  for(const limit of [0,-1,101,'x']) assert.equal(c.paginationQuerySchema.safeParse({limit}).success,false);
});
test('task writes forbid tenant/author injection and require nonempty versioned patches', () => {
  assert.equal(c.createTaskSchema.safeParse({title:'Task',organizationId:id}).success,false);
  assert.equal(c.createTaskSchema.safeParse({title:'Task',createdById:id}).success,false);
  assert.equal(c.createTaskSchema.safeParse({title:'  '}).success,false);
  assert.equal(c.updateTaskSchema.safeParse({title:'New',version:1}).success,true);
  assert.equal(c.updateTaskSchema.safeParse({version:1}).success,false);
  assert.equal(c.updateTaskSchema.safeParse({title:'New'}).success,false);
});
test('calendar validates ordering, IANA zone and linked project', () => {
  const event={title:'Call',startsAt:'2026-12-02T10:00:00Z',endsAt:'2026-12-02T11:00:00Z',timeZone:'Europe/Paris'};
  assert.equal(c.createEventSchema.safeParse(event).success,true);
  assert.equal(c.createEventSchema.safeParse({...event,endsAt:event.startsAt}).success,false);
  assert.equal(c.createEventSchema.safeParse({...event,timeZone:'not/a-zone'}).success,false);
  assert.equal(c.createEventSchema.safeParse({...event,taskId:id}).success,false);
});
test('uploads are bounded and reject path traversal/executable types', () => {
  const input={fileName:'note.pdf',mimeType:'application/pdf',sizeBytes:100};
  assert.equal(c.attachmentRequestSchema.safeParse(input).success,true);
  for(const fileName of ['../secret','a\\secret']) assert.equal(c.attachmentRequestSchema.safeParse({...input,fileName}).success,false);
  assert.equal(c.attachmentRequestSchema.safeParse({...input,sizeBytes:11*1024*1024}).success,false);
  assert.equal(c.attachmentRequestSchema.safeParse({...input,mimeType:'text/html'}).success,false);
});
test('invites normalize email and cannot grant owner role', () => {
  assert.equal(c.inviteMemberSchema.parse({email:'User@Example.com',role:'MEMBER'}).email,'user@example.com');
  assert.equal(c.inviteMemberSchema.safeParse({email:'a@b.com',role:'OWNER'}).success,false);
});
test('billing unavailable state is explicit and AI requires confirmation', () => {
  assert.equal(c.billingAvailabilitySchema.safeParse({available:false,reason:'NOT_CONFIGURED'}).success,true);
  assert.equal(c.billingAvailabilitySchema.safeParse({available:false,reason:null}).success,false);
  assert.equal(c.aiSuggestionResponseSchema.safeParse({requestId:id,requiresConfirmation:false,suggestions:[]}).success,false);
});
test('realtime and error envelopes reject unrecognized fields and event types', () => {
  assert.equal(c.realtimeEventSchema.safeParse({eventId:id,type:'task.updated',organizationId:id,resourceId:id,version:1,occurredAt:'2026-12-02T10:00:00Z'}).success,true);
  assert.equal(c.realtimeSubscribeSchema.safeParse({organizationId:id,userId:id}).success,false);
  assert.equal(c.apiErrorSchema.safeParse({error:{code:'FORBIDDEN',message:'Denied',requestId:id}}).success,true);
});

test('move command rejects direct position/tenant writes',()=>{
  assert.equal(c.moveTaskSchema.safeParse({columnId:id,version:1,beforeTaskId:null}).success,true);
  assert.equal(c.moveTaskSchema.safeParse({columnId:id,version:1,position:'2.5'}).success,false);
});
test('recurrence has bounded interval/count and mutually exclusive termination',()=>{
  assert.equal(c.createRecurrenceSchema.safeParse({frequency:'WEEKLY',timeZone:'UTC',interval:1}).success,true);
  assert.equal(c.createRecurrenceSchema.safeParse({frequency:'DAILY',timeZone:'UTC',occurrenceCount:1001}).success,false);
  assert.equal(c.createRecurrenceSchema.safeParse({frequency:'DAILY',timeZone:'UTC',occurrenceCount:2,untilAt:'2026-12-10T10:00:00Z'}).success,false);
});
