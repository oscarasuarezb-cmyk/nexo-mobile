// Shared by the PWA and the executive report function. Keep Desktop's profile
// intact. A receipt is relevant only to the exact decision it was based on.
;(()=>{
 const uuid=value=>typeof value==='string'&&/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(value)
 const actions=new Set(['reviewed','snoozed','dismissed'])
 function valid(row){
   const b=row?.body
   return row?.kind==='alert'&&/^[a-f0-9]{64}$/.test(row.id)&&Number.isSafeInteger(row.rev)&&row.rev>0&&
     typeof b?.key==='string'&&b.key.length>0&&uuid(b.baseDecisionId)&&uuid(b.decisionId)&&b.baseDecisionId!==b.decisionId&&
     actions.has(b.state)&&Number.isFinite(Date.parse(b.updatedAt))&&
     (b.state==='snoozed'?Date.parse(b.snoozedUntil)-Date.parse(b.updatedAt)===86400000:b.snoozedUntil==='')
 }
 function merge(rules,receipts){
   if(!rules?.states||!receipts?.length)return rules
   const latest=new Map()
   for(const row of receipts){
     if(!valid(row))throw Error('Recibo de alerta inválido')
     if((latest.get(row.body.key)?.rev||0)<row.rev)latest.set(row.body.key,row)
   }
   const changes=new Map()
   const states=rules.states.map(([key,meta])=>{
     const body=latest.get(key)?.body
     if(!body||body.baseDecisionId!==meta.decisionId)return [key,meta]
     const {decisionId,state,updatedAt,snoozedUntil}=body
     const patch={decisionId,state,updatedAt,snoozedUntil}
     changes.set(key,patch)
     return [key,{...meta,...patch}]
   })
   return {...rules,states,summaries:(rules.summaries||[]).map(row=>({...row,...changes.get(row.key)}))}
 }
 function can(row,action){
   return uuid(row.decisionId)&&actions.has(action)&&
     (row.state==='pending'||actions.has(row.state))&&(row.state!==action||action==='snoozed')
 }
 // A failed transport can follow a committed transaction. Recover its exact
 // receipt before reporting a failure. Retrying reuses the same operation id.
 function adapter(owner,authorized,request,accept){
   const pending=new Map()
   const check=()=>{if(!authorized())throw Error('Sesión cambiada')}
   return {can,async execute(row,action){
     check()
     if(!can(row,action))throw Error('Alerta no disponible')
     const previous=pending.get(row.key)
     const id=previous?.expected_decision_id===row.decisionId&&previous.desired_state===action?previous.decision_id:crypto.randomUUID()
     const payload={alert_key:row.key,expected_owner:owner,expected_decision_id:row.decisionId,decision_id:id,desired_state:action}
     pending.set(row.key,payload)
     const matches=r=>valid(r)&&r.body.key===row.key&&r.body.decisionId===id&&r.body.state===action
     let receipt
     try{
       receipt=await request('/rest/v1/rpc/nexo_alert_apply',{method:'POST',body:JSON.stringify(payload)})
       if(!matches(receipt))throw Error('Sin acuse')
     }catch(e){
       check()
       const message=String(e?.message||'')
       if(message.includes('Stale alert'))throw Error('La alerta cambió. Actualiza y revisa su estado')
       if(/Unauthorized|permission denied/i.test(message))throw Error('Sin autorización para esta alerta')
       if(/PGRST202|could not find the function/i.test(message))throw Error('El servicio de alertas requiere una actualización')
       try{
         const received=await request('/rest/v1/nexo_reports?kind=eq.alert&select=id,kind,rev,body&body->>decisionId=eq.'+id)
         receipt=received.find(matches)
       }catch{throw Error('No se pudo comprobar la conexión')}
       if(!receipt)throw Error('El servidor no confirmó el cambio')
     }
     check()
     accept(receipt)
     pending.delete(row.key)
     return {key:row.key,action,persisted:true}
   }}
 }
 globalThis.NexoAlertDecisions={valid,merge,can,adapter}
})()
