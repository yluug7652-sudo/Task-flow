const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { TenantDatabaseService } = require('../dist/database/tenant-database.service.js');
const db = new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
after(async()=>{await db.$disconnect();});
const rollback = new Error('ROLLBACK_FIXTURE');
async function scope(tx,org,user) {
  await tx.$queryRaw`SELECT set_config('app.organization_id',${org},true), set_config('app.user_id',${user},true)`;
}
async function fixture(tx){
  const userA=await tx.user.create({data:{email:randomUUID()+'@example.test',displayName:'A'}});
  const userB=await tx.user.create({data:{email:randomUUID()+'@example.test',displayName:'B'}});
  const rows=[];
  for(const user of [userA,userB]){
    const orgId=randomUUID(); await scope(tx,orgId,user.id);
    const org=await tx.organization.create({data:{id:orgId,name:'Test',slug:randomUUID()}});
    const member=await tx.organizationMember.create({data:{organizationId:org.id,userId:user.id,role:'OWNER'}});
    const workspace=await tx.workspace.create({data:{organizationId:org.id,name:'Test',slug:'test'}});
    const wm=await tx.workspaceMember.create({data:{organizationId:org.id,workspaceId:workspace.id,memberId:member.id,role:'ADMIN'}});
    const project=await tx.project.create({data:{organizationId:org.id,workspaceId:workspace.id,name:'Test'}});
    const task=await tx.task.create({data:{organizationId:org.id,projectId:project.id,createdById:member.id,title:'Test'}});
    rows.push({org,member,workspace,wm,project,task,user});
  }
  await scope(tx,rows[0].org.id,userA.id);
  return rows;
}
async function success(fn) {
  await assert.rejects(db.$transaction(async(tx)=>{
    const f=await fixture(tx);await fn(tx,...f);throw rollback;
  },{timeout:15000}),e=>e===rollback);
}
async function constraint(fn,code){
  await assert.rejects(db.$transaction(async(tx)=>{const f=await fixture(tx);await fn(tx,...f);},{timeout:15000}),e=>e.code===code || e.meta?.driverAdapterError?.cause?.originalCode===code);
}
test('runtime DB identity cannot bypass FORCE RLS',async()=>{
  const [role]=await db.$queryRaw`SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user`;
  assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
});
test('RLS sees only scoped tenant and resets after transaction',async()=>{
  await success(async(tx,a,b)=>{
    assert.deepEqual((await tx.task.findMany()).map(t=>t.id),[a.task.id]);
    assert.equal(await tx.task.findUnique({where:{id:b.task.id}}),null);
  });
  assert.deepEqual(await db.task.findMany(),[]);
});
test('RLS blocks cross-tenant writes even with a known UUID',async()=>{
  await constraint((tx,a,b)=>tx.task.create({data:{organizationId:b.org.id,projectId:b.project.id,createdById:b.member.id,title:'Forbidden'}}),'42501');
});
test('compound FK rejects cross-organization project ID',async()=>{
  await constraint((tx,a,b)=>tx.task.create({data:{organizationId:a.org.id,projectId:b.project.id,createdById:a.member.id,title:'Forbidden'}}),'P2003');
});
test('compound FK rejects cross-organization assignee ID',async()=>{
  await constraint((tx,a,b)=>tx.task.update({where:{id:a.task.id},data:{assigneeId:b.member.id}}),'P2003');
});
test('project member must belong to the same workspace',async()=>{
  await constraint(async(tx,a)=>{
    const w=await tx.workspace.create({data:{organizationId:a.org.id,name:'Other',slug:'other'}});
    const p=await tx.project.create({data:{organizationId:a.org.id,workspaceId:w.id,name:'Other'}});
    await tx.projectMember.create({data:{organizationId:a.org.id,workspaceId:w.id,projectId:p.id,memberId:a.member.id}});
  },'P2003');
});
test('task dependency cannot point to itself',async()=>{
  await constraint((tx,a)=>tx.taskDependency.create({data:{organizationId:a.org.id,projectId:a.project.id,taskId:a.task.id,dependsOnTaskId:a.task.id}}),'23514');
});
test('calendar interval CHECK rejects negative interval',async()=>{
  await constraint((tx,a)=>tx.calendarEvent.create({data:{organizationId:a.org.id,workspaceId:a.workspace.id,ownerMemberId:a.member.id,title:'Bad',startsAt:new Date('2026-12-02T11:00Z'),endsAt:new Date('2026-12-02T10:00Z'),timeZone:'UTC'}}),'23514');
});
test('membership uniqueness is enforced',async()=>{
  await constraint((tx,a)=>tx.organizationMember.create({data:{organizationId:a.org.id,userId:a.user.id}}),'P2002');
});
test('audit rows cannot be updated',async()=>{
  await constraint(async(tx,a)=>{
    const log=await tx.auditLog.create({data:{organizationId:a.org.id,actorMemberId:a.member.id,action:'test',resourceType:'Task',resourceId:a.task.id,requestId:randomUUID()}});
    await tx.auditLog.update({where:{id:log.id},data:{action:'tamper'}});
  },'55000');
});
test('user-scoped directory reveals only own active organizations',async()=>{
  await success(async(tx,a,b)=>{
    await tx.$queryRaw`SELECT set_config('app.organization_id','',true),set_config('app.user_id',${a.user.id},true)`;
    assert.deepEqual((await tx.organizationMember.findMany()).map(m=>m.organizationId),[a.org.id]);
    assert.deepEqual((await tx.organization.findMany()).map(o=>o.id),[a.org.id]);
  });
});
test('tenant helper denies a non-member before invoking callback',async()=>{
  await success(async(tx,a,b)=>{
    const facade={$transaction:fn=>fn(tx)};
    const service=new TenantDatabaseService(facade);let called=false;
    await assert.rejects(service.withOrganization({organizationId:b.org.id,userId:a.user.id},async()=>{called=true;}),e=>e.getStatus()===403);
    assert.equal(called,false);
  });
});
test('tenant helper accepts active membership and returns authorized role',async()=>{
  await success(async(tx,a)=>{
    const service=new TenantDatabaseService({$transaction:fn=>fn(tx)});
    const result=await service.withOrganization({organizationId:a.org.id,userId:a.user.id},async(inner,m)=>({id:m.id,role:m.role,count:await inner.task.count()}));
    assert.deepEqual(result,{id:a.member.id,role:'OWNER',count:1});
  });
});

test('audit rows cannot be deleted',async()=>{
  await constraint(async(tx,a)=>{
    const log=await tx.auditLog.create({data:{organizationId:a.org.id,actorMemberId:a.member.id,action:'test',resourceType:'Task',requestId:randomUUID()}});
    await tx.auditLog.delete({where:{id:log.id}});
  },'55000');
});
test('a suspended member cannot enter a tenant transaction',async()=>{
  await success(async(tx,a)=>{
    await tx.organizationMember.update({where:{id:a.member.id},data:{status:'SUSPENDED'}});
    const service=new TenantDatabaseService({$transaction:fn=>fn(tx)});
    await assert.rejects(service.withOrganization({organizationId:a.org.id,userId:a.user.id},async()=>assert.fail('callback must not run')),e=>e.getStatus()===403);
  });
});
test('a soft-deleted organization cannot enter a tenant transaction',async()=>{
  await success(async(tx,a)=>{
    await tx.organization.update({where:{id:a.org.id},data:{deletedAt:new Date()}});
    const service=new TenantDatabaseService({$transaction:fn=>fn(tx)});
    await assert.rejects(service.withOrganization({organizationId:a.org.id,userId:a.user.id},async()=>assert.fail('callback must not run')),e=>e.getStatus()===403);
  });
});
test('tag links cannot cross projects within an organization',async()=>{
  await constraint(async(tx,a)=>{
    const project=await tx.project.create({data:{organizationId:a.org.id,workspaceId:a.workspace.id,name:'Other'}});
    const tag=await tx.tag.create({data:{organizationId:a.org.id,projectId:project.id,name:'Other',color:'#ffffff'}});
    await tx.taskTag.create({data:{organizationId:a.org.id,projectId:a.project.id,taskId:a.task.id,tagId:tag.id}});
  },'P2003');
});

test('real helper transaction resets pooled context after commit',async()=>{
  const userId=randomUUID(),organizationId=randomUUID();let seeded=false;
  await db.user.create({data:{id:userId,email:randomUUID()+'@example.test',displayName:'Scoped test'}});
  try {
    await db.$transaction(async(tx)=>{
      await scope(tx,organizationId,userId);
      await tx.organization.create({data:{id:organizationId,name:'Scoped test',slug:randomUUID()}});
      await tx.organizationMember.create({data:{organizationId,userId,role:'OWNER'}});
    });seeded=true;
    const service=new TenantDatabaseService(db);
    const result=await service.withOrganization({organizationId,userId},async(tx,m)=>({ids:(await tx.organization.findMany()).map(x=>x.id),role:m.role}));
    assert.deepEqual(result,{ids:[organizationId],role:'OWNER'});
    assert.deepEqual(await db.organization.findMany(),[]);
  } finally {
    if(seeded) await db.$transaction(async(tx)=>{
      await scope(tx,organizationId,userId);
      await tx.organizationMember.deleteMany({where:{organizationId}});
      await tx.organization.delete({where:{id:organizationId}});
    });
    await db.user.delete({where:{id:userId}});
  }
});
