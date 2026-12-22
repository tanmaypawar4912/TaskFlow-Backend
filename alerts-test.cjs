// Run from backend. In-memory test only. No database connection or external calls.
const req=require('module').createRequire(require('path').resolve('package.json'))
const assert=require('node:assert/strict')
const web=req('web-push'),m=req('mongoose')
const {pushTick,focusPush}=req('./dist/Push')
const {completeTask,updateTask}=req('./dist/services/taskService')
const Task=req('./dist/models/Task').default
const owner="123456789012345678901234",id='123456789012345678901239'
const devices=m.model('PushDevice'),sent=[],seen=new Set()
const d={_id:'d',user:owner,focus:true,lead:15,titles:true}
devices.distinct=async()=>[owner]
devices.find=async()=>[d]
req('./dist/models/User').default.exists=async()=>true
req('./dist/notifications').Profile.findOne=async()=>({options:{quiet:0,wake:0}})
m.model('PushPair').findOne=async()=>web.generateVAPIDKeys()
m.model('PushReceipt').updateOne=async q=>{const ok=!seen.has(q._id);seen.add(q._id);return {upsertedCount:Number(ok)}}
web.sendNotification=async(_,payload)=>sent.push(JSON.parse(payload).body)
let t={_id:id,id,title:'Learn Spring Boot',status:'todo'}
Task.find=()=>({select:async()=>[t]})
Task.findOne=q=>{const out=(q.userId===owner&&(q.status==='completed'?t.status==='completed':t.status!=='completed'))?t:null;return {select:async()=>out,then(resolve){resolve(out)}}}
Task.findOneAndUpdate=async(q,data)=>q.userId===owner&&t.status!=='completed'?Object.assign(t,data):null
async function check(){
 const time=Date.now()
 for(const [field,minutes,pattern] of [['start',15,/Starts in 15/],['start',0,/Time to start/],['dueDate',10,/Deadline in 10/],['dueDate',0,/overdue/],['dueDate',-30,/Still pending/]]){
 t.start=undefined;t.dueDate=undefined;t[field]=new Date(time+minutes*60000)
 const count=sent.length
 await pushTick();await pushTick()
 assert.equal(sent.length,count+1);assert.match(sent.at(-1),pattern);assert.match(sent.at(-1),/Spring Boot/)
 }
 d.titles=false
 await Promise.all([completeTask(id,owner),completeTask(id,owner)])
 await new Promise(r=>setImmediate(r))
 assert.equal(sent.length,6);assert.equal(sent.at(-1),'Task completed. Great work!')
 t.dueDate=new Date(time-1800500);await pushTick();assert.equal(sent.length,6)
 await new Promise(r=>setTimeout(r,10))
 t.status='todo';d.titles=true
 await updateTask(id,owner,{status:'completed'})
 await new Promise(r=>setImmediate(r))
 assert.equal(sent.length,7);assert.match(sent.at(-1),/Spring Boot/)
 await focusPush(owner,'session');await focusPush(owner,'session')
 assert.equal(sent.length,8);assert.match(sent.at(-1),/Focus complete/)
 console.log('PASS: start, deadline, follow-up, completion, privacy, deduplication, focus')
}
check().catch(e=>{console.error(e);process.exitCode=1})
