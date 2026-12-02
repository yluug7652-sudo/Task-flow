const {test}=require("node:test");const assert=require("node:assert/strict");
const {requireTaskWriter,requireTaskOwner}=require("../dist/modules/tasks/task-policy");
const {taskCursorFingerprint}=require("../dist/modules/tasks/tasks.service");
test("task writes deny GUEST and allow MEMBER/ADMIN/OWNER",()=>{
 assert.throws(()=>requireTaskWriter({id:"a",role:"GUEST"}),/Недостаточно/);
 for(const role of ["MEMBER","ADMIN","OWNER"])assert.doesNotThrow(()=>requireTaskWriter({id:"a",role}));
});
test("task/comment destructive rights require author or org admin",()=>{
 assert.throws(()=>requireTaskOwner({id:"a",role:"MEMBER"},"b"),/автору/);
 assert.doesNotThrow(()=>requireTaskOwner({id:"a",role:"MEMBER"},"a"));
 for(const role of ["OWNER","ADMIN"])assert.doesNotThrow(()=>requireTaskOwner({id:"a",role},"b"));
});
test("pagination fingerprint binds tenant, filters and resource",()=>{
 assert.equal(taskCursorFingerprint({org:"a",q:"x"}),taskCursorFingerprint({org:"a",q:"x"}));
 assert.notEqual(taskCursorFingerprint({org:"a"}),taskCursorFingerprint({org:"b"}));
 assert.notEqual(taskCursorFingerprint({id:"a",kind:"comments"}),taskCursorFingerprint({id:"a",kind:"subtasks"}));
});
