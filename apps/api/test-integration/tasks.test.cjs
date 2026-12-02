const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const {spawn}=require("node:child_process");const {once}=require("node:events");
const {randomUUID}=require("node:crypto");const {readdir,readFile}=require("node:fs/promises");const {resolve}=require("node:path");
const {PrismaClient}=require("@prisma/client");const {PrismaPg}=require("@prisma/adapter-pg");
const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
const base="http://127.0.0.1:4200",origin="http://127.0.0.1:3000";
let server,output="",a,b,guest,member,admin,task;
const identities=[];
function client(){
 const jar=new Map();
 return {async call(path,method="GET",body,extra={}){
  const headers={...extra};
  if(method!=="GET"){
   const c=await this.call("auth/csrf");headers.origin=origin;headers["x-csrf-token"]=c.data.token;headers["content-type"]="application/json";
  }
  headers.cookie=[...jar].map(([k,v])=>k+"="+v).join("; ");
  const response=await fetch(base+"/"+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
  for(const v of response.headers.getSetCookie()){const pair=v.split(";")[0],at=pair.indexOf("=");jar.set(pair.slice(0,at),pair.slice(at+1));}
  return {status:response.status,data:await response.json()};
 }};
}
async function signup(){
 const c=client(),email=randomUUID()+"@example.test",password="Task engine security password!";
 assert.equal((await c.call("auth/register","POST",{email,password,displayName:"Task test"})).status,202);
 identities.push(email);
 const files=await readdir(resolve("../../.local/mail"));
 let mail;
 for(const f of files){const m=JSON.parse(await readFile(resolve("../../.local/mail",f),"utf8"));if(m.to===email&&m.purpose==="verify")mail=m;}
 assert.ok(mail);
 const token=new URLSearchParams(new URL(mail.link).hash.slice(1)).get("token");
 assert.equal((await c.call("auth/verify-email","POST",{token})).status,200);
 assert.equal((await c.call("auth/login","POST",{email,password})).status,200);
 const me=(await c.call("auth/me")).data;
 return {c,user:me.user,org:me.organizations[0].organization.id,memberId:me.organizations[0].id};
}
async function scoped(org,user,work){
 return db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT set_config('app.organization_id',${org},true),set_config('app.user_id',${user},true)`;
  return work(tx);
 });
}
function path(x,id=""){return `organizations/${x.org}/tasks${id?"/"+id:""}`;}
async function fresh(title="Task "+randomUUID(),fields={}){
 const response=await a.c.call(path(a),"POST",{title,...fields});assert.equal(response.status,201,JSON.stringify(response.data));return response.data;
}
async function current(id){const response=await a.c.call(path(a,id));assert.equal(response.status,200);return response.data;}
before(async()=>{
 server=spawn(process.execPath,["--env-file=../../.env","dist/main.js"],{cwd:process.cwd(),env:{
  ...process.env,API_PORT:"4200",AUTH_RATE_NAMESPACE:"taskflow:test:tasks:"+randomUUID(),
  AUTH_MEMBER_READ_LIMIT:"2000",AUTH_GLOBAL_IP_LIMIT:"2000",AUTH_LOGIN_IP_LIMIT:"100",AUTH_REGISTER_IP_LIMIT:"100",AUTH_MAIL_IP_LIMIT:"100",
 }});
 await new Promise((ok,fail)=>{const timeout=setTimeout(()=>fail(Error(output)),15000);const read=b=>{output+=b;if(output.includes("TASKFLOW API ready")){clearTimeout(timeout);ok();}};server.stdout.on("data",read);server.stderr.on("data",read);server.once("exit",()=>{clearTimeout(timeout);fail(Error(output));});});
 a=await signup();b=await signup();guest=await signup();member=await signup();admin=await signup();
 for(const [x,role] of [[guest,"GUEST"],[member,"MEMBER"],[admin,"ADMIN"]]){
  x.ownOrg=x.org;x.org=a.org;
  x.memberId=(await scoped(a.org,a.user.id,tx=>tx.organizationMember.create({data:{organizationId:a.org,userId:x.user.id,role}}))).id;
 }
 task=await fresh("Исходная задача");
});
after(async()=>{
 for(const email of identities){const u=await db.user.findUnique({where:{email}});if(u){await db.session.updateMany({where:{userId:u.id},data:{revokedAt:new Date()}});await db.user.update({where:{id:u.id},data:{deletedAt:new Date()}});}}
 if(server){server.kill("SIGTERM");await once(server,"close");}await db.$disconnect();
});
test("task HTTP CRUD, version, completedAt and soft delete are real",async()=>{
 let row=await fresh("Реальная задача",{description:"Описание",priority:"HIGH",dueAt:"2027-01-01T09:00:00Z"});
 let response=await a.c.call(path(a,row.id),"PATCH",{version:row.version,title:"Обновлено",status:"DONE"});
 assert.equal(response.status,200);row=response.data;assert.equal(row.version,2);assert.ok(row.completedAt);
 response=await a.c.call(path(a,row.id),"PATCH",{version:row.version,status:"TODO",dueAt:null});
 assert.equal(response.status,200);assert.equal(response.data.completedAt,null);assert.equal(response.data.dueAt,null);row=response.data;
 assert.equal((await a.c.call(path(a,row.id),"DELETE",{version:row.version})).status,200);
 assert.equal((await a.c.call(path(a,row.id))).status,404);
 const stored=await scoped(a.org,a.user.id,tx=>tx.task.findUnique({where:{id:row.id}}));assert.ok(stored.deletedAt);
});
test("cross-organization scope and task IDOR fail without data leak",async()=>{
 assert.equal((await b.c.call(path(a))).status,403);
 assert.equal((await b.c.call(path(b,task.id))).status,404);
 assert.equal((await b.c.call(path(b,task.id),"PATCH",{version:1,title:"stolen"})).status,404);
 assert.equal((await b.c.call(path(b,task.id)+"/comments")).status,404);
});
test("GUEST can read but cannot mutate parent or child",async()=>{
 assert.equal((await guest.c.call(path(a,task.id))).status,200);
 for(const [suffix,method,body] of [["","PATCH",{version:1,title:"x"}],["","DELETE",{version:1}],["/comments","POST",{version:1,body:"x"}],["/subtasks","POST",{version:1,title:"x"}],["/tags","POST",{version:1,name:"x"}]])
  assert.equal((await guest.c.call(path(a,task.id)+suffix,method,body)).status,403);
 assert.equal((await guest.c.call(path(a),"POST",{title:"x"})).status,403);
});
test("MEMBER can edit shared task, cannot delete another author's task; ADMIN can",async()=>{
 let row=await fresh();
 let response=await member.c.call(path(a,row.id),"PATCH",{version:row.version,priority:"URGENT"});assert.equal(response.status,200);row=response.data;
 assert.equal((await member.c.call(path(a,row.id),"DELETE",{version:row.version})).status,403);
 assert.equal((await admin.c.call(path(a,row.id),"DELETE",{version:row.version})).status,200);
 const own=await member.c.call(path(a),"POST",{title:"Member task"});assert.equal(own.status,201);
 assert.equal((await member.c.call(path(a,own.data.id),"DELETE",{version:own.data.version})).status,200);
});
test("strict payload validation prevents mass assignment and invalid queries",async()=>{
 for(const body of [{title:" "},{title:"x",organizationId:b.org},{title:"x",projectId:randomUUID()},{title:"x",createdById:member.memberId},{title:"x",status:"FAKE"},{title:"x",dueAt:"tomorrow"}])
  assert.equal((await a.c.call(path(a),"POST",body)).status,400);
 for(const q of ["limit=999","sort=title;DROP","cursor=broken","unknown=x","status=TODO&status=DONE"])
  assert.equal((await a.c.call(path(a)+"?"+q)).status,400);
});
test("optimistic revisions and concurrent writes prevent lost updates",async()=>{
 const row=await fresh();
 const results=await Promise.all(["First","Second"].map(title=>a.c.call(path(a,row.id),"PATCH",{version:row.version,title})));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal((await current(row.id)).version,2);
});
test("subtask CRUD is bounded by parent, cannot IDOR another parent",async()=>{
 let row=await fresh(),other=await fresh();
 let response=await a.c.call(path(a,row.id)+"/subtasks","POST",{version:row.version,title:"Шаг"});assert.equal(response.status,201);row=response.data;
 let children=(await a.c.call(path(a,row.id)+"/subtasks")).data;assert.equal(children.data.length,1);const child=children.data[0];
 assert.equal((await a.c.call(path(a,other.id)+"/subtasks/"+child.id,"PATCH",{version:other.version,status:"DONE"})).status,404);
 response=await a.c.call(path(a,row.id)+"/subtasks/"+child.id,"PATCH",{version:row.version,title:"Новый шаг",status:"DONE"});assert.equal(response.status,200);row=response.data;
 assert.equal((await a.c.call(path(a,row.id)+"/subtasks")).data.data[0].status,"DONE");
 assert.equal((await a.c.call(path(a,row.id)+"/subtasks/"+child.id,"DELETE",{version:row.version})).status,200);
 assert.equal((await a.c.call(path(a,row.id)+"/subtasks")).data.data.length,0);
});
test("comment CRUD is author/admin-only and XSS content remains plain data",async()=>{
 let row=await fresh();
 let response=await member.c.call(path(a,row.id)+"/comments","POST",{version:row.version,body:"<script>alert(1)</script>"});assert.equal(response.status,201);row=response.data;
 const comment=(await a.c.call(path(a,row.id)+"/comments")).data.data[0];assert.equal(comment.body,"<script>alert(1)</script>");
 assert.equal((await guest.c.call(path(a,row.id)+"/comments/"+comment.id,"DELETE",{version:row.version})).status,403);
 const second=await signup();second.org=a.org;
 await scoped(a.org,a.user.id,tx=>tx.organizationMember.create({data:{organizationId:a.org,userId:second.user.id,role:"MEMBER"}}));
 assert.equal((await second.c.call(path(a,row.id)+"/comments/"+comment.id,"PATCH",{version:row.version,body:"stolen"})).status,403);
 response=await member.c.call(path(a,row.id)+"/comments/"+comment.id,"PATCH",{version:row.version,body:"Исправлено"});assert.equal(response.status,200);row=response.data;
 assert.ok((await a.c.call(path(a,row.id)+"/comments")).data.data[0].editedAt);
 assert.equal((await admin.c.call(path(a,row.id)+"/comments/"+comment.id,"DELETE",{version:row.version})).status,200);
});
test("tags reuse case-insensitive org scope, filter and detach correctly",async()=>{
 let row=await fresh(),other=await fresh();
 let response=await a.c.call(path(a,row.id)+"/tags","POST",{version:row.version,name:"Дизайн"});assert.equal(response.status,201);row=response.data;
 response=await a.c.call(path(a,other.id)+"/tags","POST",{version:other.version,name:"дизайн"});assert.equal(response.status,201);
 assert.equal(response.data.tags[0].id,row.tags[0].id);
 const filtered=await a.c.call(path(a)+"?tag="+encodeURIComponent("Дизайн"));assert.equal(filtered.status,200);assert.ok(filtered.data.data.some(t=>t.id===row.id));
 assert.equal((await a.c.call(path(a,row.id)+"/tags/"+row.tags[0].id,"DELETE",{version:row.version})).status,200);
 assert.equal((await current(row.id)).tags.length,0);
});
test("keyset pagination supports chronology/deadlines, filters/search, cursor scope",async()=>{
 const marker=randomUUID();
 await fresh(marker+" Alpha",{status:"TODO",priority:"HIGH",dueAt:"2020-01-01T00:00:00Z"});
 await fresh(marker+" Beta",{status:"IN_PROGRESS",dueAt:"2028-01-01T00:00:00Z"});
 await fresh(marker+" Gamma",{description:"Needle-"+marker,status:"BACKLOG"});
 const prefix=path(a)+"?q="+marker+"&limit=1&sort=";
 for(const sort of ["created-desc","created-asc","due-asc"]){
  let response=await a.c.call(prefix+sort);const ids=[response.data.data[0].id];
  for(let i=0;i<2;i++){assert.ok(response.data.pageInfo.nextCursor);response=await a.c.call(prefix+sort+"&cursor="+encodeURIComponent(response.data.pageInfo.nextCursor));assert.equal(response.status,200);ids.push(response.data.data[0].id);}
  assert.equal(new Set(ids).size,3);assert.equal(response.data.pageInfo.hasMore,false);
 }
 let response=await a.c.call(prefix+"created-desc");
 assert.equal((await a.c.call(path(a)+"?status=DONE&cursor="+encodeURIComponent(response.data.pageInfo.nextCursor))).status,400);
 for(const query of ["status=TODO","priority=HIGH","due=overdue","due=upcoming"])
  assert.equal((await a.c.call(path(a)+"?q="+marker+"&"+query)).data.data.length,1);
 assert.equal((await a.c.call(path(a)+"?q=Needle-"+marker)).data.data.length,1);
 assert.equal((await a.c.call(path(a)+"?q="+encodeURIComponent("' OR 1=1 --"))).data.data.length,0);
});
test("child pagination returns no duplicates and binds parent/kind",async()=>{
 let row=await fresh();
 for(let i=0;i<3;i++){const response=await a.c.call(path(a,row.id)+"/subtasks","POST",{version:row.version,title:"Step "+i});assert.equal(response.status,201);row=response.data;}
 const first=await a.c.call(path(a,row.id)+"/subtasks?limit=2");assert.equal(first.data.data.length,2);assert.ok(first.data.pageInfo.nextCursor);
 const last=await a.c.call(path(a,row.id)+"/subtasks?limit=2&cursor="+encodeURIComponent(first.data.pageInfo.nextCursor));assert.equal(last.data.data.length,1);
 assert.equal((await a.c.call(path(a,row.id)+"/comments?cursor="+encodeURIComponent(first.data.pageInfo.nextCursor))).status,400);
});
test("soft-deleted parent hides child data and forbids new children",async()=>{
 let row=await fresh();row=(await a.c.call(path(a,row.id)+"/comments","POST",{version:row.version,body:"retained"})).data;
 assert.equal((await a.c.call(path(a,row.id),"DELETE",{version:row.version})).status,200);
 assert.equal((await a.c.call(path(a,row.id)+"/comments")).status,404);
 assert.equal((await a.c.call(path(a,row.id)+"/subtasks","POST",{version:row.version,title:"late"})).status,404);
});
test("private project tasks are excluded from standalone API even for org OWNER",async()=>{
 const privateTask=await scoped(a.org,a.user.id,async tx=>{
  const workspace=await tx.workspace.create({data:{organizationId:a.org,name:"Private",slug:randomUUID(),visibility:"PRIVATE"}});
  const project=await tx.project.create({data:{organizationId:a.org,workspaceId:workspace.id,name:"Private project",visibility:"PRIVATE"}});
  return tx.task.create({data:{organizationId:a.org,projectId:project.id,createdById:a.memberId,title:"Private task"}});
 });
 assert.equal((await a.c.call(path(a,privateTask.id))).status,404);
 const response=await a.c.call(path(a)+"?q=Private%20task");assert.equal(response.data.data.length,0);
});
test("nullable task-tag scope retains cross-tenant database FK invariant",async()=>{
 const foreign=(await b.c.call(path(b),"POST",{title:"Other tenant"})).data;
 let row=await fresh();row=(await a.c.call(path(a,row.id)+"/tags","POST",{version:row.version,name:"FK-"+randomUUID()})).data;
 await assert.rejects(()=>scoped(a.org,a.user.id,tx=>tx.taskTag.create({data:{organizationId:a.org,taskId:foreign.id,tagId:row.tags[0].id}})),e=>/foreign key|23503|P2003/i.test(JSON.stringify(e)+e.message));
});
test("task audit/outbox revisions persist atomically without content payload",async()=>{
 const row=await fresh("Sensitive title");
 const proof=await scoped(a.org,a.user.id,async tx=>({
  audit:await tx.auditLog.findMany({where:{resourceId:row.id}}),outbox:await tx.outboxEvent.findMany({where:{resourceId:row.id}}),
 }));
 assert.equal(proof.audit.length,1);assert.equal(proof.outbox.length,1);assert.equal(proof.outbox[0].resourceVersion,1);
 assert.ok(!JSON.stringify(proof).includes("Sensitive title"));
});
test("unauthenticated and missing-CSRF task writes fail closed",async()=>{
 const anon=client();assert.equal((await anon.call(path(a))).status,401);
 const response=await fetch(base+"/"+path(a),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({title:"no csrf"})});
 assert.equal(response.status,403);
});

test("task JSON body bounds admit valid multilingual descriptions, reject oversized bodies",async()=>{
 const row=await fresh("多言語",{description:"界".repeat(8000)});
 assert.equal(row.description.length,8000);
 const response=await a.c.call(path(a),"POST",{title:"x",description:"x".repeat(70000)});
 assert.equal(response.status,413);
});

test("task user Redis limiter is real120/min and rejects spoofed forwarding without affecting another user",async()=>{
 const isolated=await signup();
 for(let i=0;i<120;i++)assert.equal((await isolated.c.call(path(isolated))).status,200);
 assert.equal((await isolated.c.call(path(isolated))).status,429);
 assert.equal((await isolated.c.call(path(isolated),"GET",undefined,{"x-forwarded-for":"203.0.113.77"})).status,429);
 const another=await signup();
 assert.equal((await another.c.call(path(another))).status,200);
});
