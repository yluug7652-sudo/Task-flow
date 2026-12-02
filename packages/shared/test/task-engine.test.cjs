const {test}=require("node:test");
const assert=require("node:assert/strict");
const s=require("../dist");
test("task create trims, bounds title and rejects scope/privileged fields",()=>{
 assert.equal(s.taskEngineCreateSchema.parse({title:"  Задача  "}).title,"Задача");
 for(const value of [{title:" "},{title:"x".repeat(301)},{title:"x",organizationId:crypto.randomUUID()},{title:"x",projectId:crypto.randomUUID()},{title:"x",createdById:crypto.randomUUID()},{title:"x",version:1}])
  assert.equal(s.taskEngineCreateSchema.safeParse(value).success,false);
});
test("task update requires positive revision and at least one allowed change",()=>{
 for(const value of [{version:1},{title:"x"},{title:"x",version:0},{version:1,deletedAt:null}])
  assert.equal(s.taskEngineUpdateSchema.safeParse(value).success,false);
 assert.equal(s.taskEngineUpdateSchema.safeParse({version:2,dueAt:null}).success,true);
});
test("task filters enforce bounded pagination, allowlists and scalar input",()=>{
 const q=s.taskEngineQuerySchema.parse({limit:"10",sort:"due-asc",status:"TODO"});
 assert.equal(q.limit,10);
 for(const value of [{limit:51},{limit:0},{sort:"DROP TABLE"},{status:["TODO","DONE"]},{q:"x".repeat(101)},{cursor:"x".repeat(2049)},{organizationId:"x"}])
  assert.equal(s.taskEngineQuerySchema.safeParse(value).success,false);
});
test("task engine date, status and priority are strict",()=>{
 for(const value of [{title:"x",dueAt:"tomorrow"},{title:"x",status:"APPROVED"},{title:"x",priority:10}])
  assert.equal(s.taskEngineCreateSchema.safeParse(value).success,false);
 assert.equal(s.taskEngineCreateSchema.safeParse({title:"x",dueAt:"2027-01-10T10:00:00+03:00"}).success,true);
});
test("child writes require parent revision and bounded content",()=>{
 assert.equal(s.taskEngineSubtaskSchema.safeParse({version:1,title:"x"}).success,true);
 assert.equal(s.taskEngineCommentSchema.safeParse({version:1,body:" "}).success,false);
 assert.equal(s.taskEngineCommentSchema.safeParse({version:1,body:"x".repeat(4001)}).success,false);
 assert.equal(s.taskEngineTagSchema.safeParse({version:1,name:"x".repeat(61)}).success,false);
 assert.equal(s.taskEngineSubtaskUpdateSchema.safeParse({version:1}).success,false);
});
