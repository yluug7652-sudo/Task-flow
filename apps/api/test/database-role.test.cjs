const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PrismaService } = require('../dist/prisma.service.js');
test('API refuses a superuser/BYPASSRLS connection',async()=>{
  const prisma=new PrismaService({getOrThrow:()=>'postgresql://unused:unused@127.0.0.1/unused'});
  prisma.$connect=async()=>{};prisma.$disconnect=async()=>{};
  prisma.$queryRaw=async()=>[{rolsuper:true,rolbypassrls:false}];
  await assert.rejects(prisma.onModuleInit(),/NOSUPERUSER NOBYPASSRLS/);
});

test('API refuses a BYPASSRLS role',async()=>{
  const prisma=new PrismaService({getOrThrow:()=> 'postgresql://unused:unused@127.0.0.1/unused'});
  prisma.$connect=async()=>{};prisma.$disconnect=async()=>{};
  prisma.$queryRaw=async()=>[{rolsuper:false,rolbypassrls:true}];
  await assert.rejects(prisma.onModuleInit(),/NOSUPERUSER NOBYPASSRLS/);
});
