// Local-only export. All strings come from the stored snapshot, including board names.
globalThis.ReportFiles=(()=>{
 const names={total:'Total',completed:'Completadas',pending:'Pendientes',overdue:'Vencidas',completionRate:'Cumplimiento',onTimeRate:'A tiempo',averageDelayDays:'Retraso medio (días)',createdDuring:'Creadas',completedDuring:'Completadas en el período',meetings:'Reuniones',commitments:'Compromisos',commitmentsPending:'Compromisos pendientes',criticalAlerts:'Alertas críticas globales'}
 const metrics=r=>Object.entries(r.indicators).map(([k,v])=>[names[k]||k,v==null?'Sin evidencia':String(v)+(k.endsWith('Rate')?' %':'')])
 function scope(r){
  const s=r.snapshot,f=s.filters
  const fields={areas:'Área',boardIds:'Tablero',statuses:'Estado',people:'Responsable',types:'Tipo',priorities:'Prioridad'}
  const values=Object.entries(fields).flatMap(([k,label])=>f[k]?.length?[label+' · '+f[k].map(v=>k==='boardIds'?s.options.boards.find(b=>b.id===v)?.path||v:k==='statuses'?ExecutiveDomain.DASHBOARD_STATUS[v]||v:v).join(', ')]:[])
  return ['Corte '+s.today,(f.from||'Inicio')+' a '+(f.to||'último registro'),...values.length?values:['Sin filtros']].join('  |  ')
 }
 function rows(r,decisions){
  const s=r.snapshot,lines=[[r.name],['Generado',new Date(r.createdAt).toLocaleString('es-BO',{timeZone:'America/La_Paz'})+' · Bolivia'],['Alcance',scope(r)],...(s.legacy?[['','Histórico sin listas de detalle en origen.']]:[]),['Indicadores'],...metrics(r),['Informe'],['',r.content],['',r.analysis]]
  const groups={areas:'Área',people:'Responsable',priorities:'Prioridad',types:'Tipo',statuses:'Estado'}
  for(const [k,title] of Object.entries(groups)){
   if(!s.groups[k]?.length)continue
   lines.push([title],['Grupo','Total','Completadas','Pendientes','Vencidas'])
   for(const g of s.groups[k])lines.push([g.name,g.total,g.completed,g.pending,g.overdue])
  }
  lines.push(['Alertas'])
  for(const a of s.alerts)lines.push(['',a.description])
  lines.push(['Compromisos'])
  for(const c of s.commitments)lines.push([c.title,c.responsible||'',c.dueDate||'',c.state])
  lines.push(['Acciones propuestas'])
  for(const a of r.actions){
   const ack=decisions[a.id]
   lines.push([a.title,a.reason,({priority:'Prioridad',dueDate:'Fecha',responsible:'Responsable'})[a.field],(a.current||'—')+' → '+a.value,ack?.status==='executed'?'Ejecutada · '+ack.value:ack?'Cancelada':'Pendiente'])
  }
  return lines.map(row=>row.map(x=>String(x??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,' ')))
 }
 const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const doc=lines=>'\ufeff<!doctype html><html lang="es"><meta charset="utf-8"><style>body{font:11pt Arial;color:#202522}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{padding:6pt;border-bottom:1px solid #ddd;text-align:left;overflow-wrap:anywhere}th{background:#203d34;color:white}</style><body><h2>NEXO</h2><table>'+lines.map(line=>'<tr>'+line.map((s,i)=>{const tag=line.length===1?'th':'td';return '<'+tag+' colspan="'+(i===line.length-1?6-line.length:1)+'">'+escape(s).replaceAll('\n','<br>')+'</'+tag+'>'}).join('')+'</tr>').join('')+'</table></body></html>'
 function pdf(lines){
  const win=s=>s.replaceAll('→','->').replaceAll('—','-').replaceAll('–','-').replace(/[“”]/g,'"').replace(/[‘’]/g,"'").replaceAll('…','...').replace(/[^\x20-\xff]/gu,'?').replace(/[()\\]/g,'\\$&')
  const pages=[],objects=['','<< /Type /Catalog /Pages 2 0 R >>','','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']
  let y=0,content=''
  const line=(x,y,size,bold,s)=>'BT /F'+(bold?2:1)+' '+size+' Tf '+x+' '+y+' Td ('+win(s)+') Tj ET\n'
  function page(){
   if(content)pages.push(content)
   y=758
   content='0.12 0.24 0.20 rg 0 785 595 57 re f 1 1 1 rg\n'+line(42,808,16,true,'NEXO    /    Informe ejecutivo')+'0.12 0.24 0.20 rg\n'+line(480,28,9,false,'Página '+(pages.length+1))
  }
  for(const row of lines){
   const title=row.length===1
   for(let s of row.filter(Boolean).join('  |  ').split(/\r?\n/)){
    if(!s.trim())continue
    if(title)y-=8
    while(s){
     if(y<(title?92:54))page()
     let end=0,width=0
     while(end<s.length&&width<492){
      const c=s[end++];width+=(/[MW@%]/.test(c)?1:/[A-ZÁÉÍÓÚÑ]/.test(c)?.8:/[ ilI.,:;|]/.test(c)?.32:.61)*(title?13:10)
     }
     if(end<s.length&&s.lastIndexOf(' ',end)>0)end=s.lastIndexOf(' ',end)
     content+=line(42,y,title?13:10,title,s.slice(0,end));s=s.slice(end).trimStart();y-=title?22:15
    }
   }
   y-=3
  }
  if(content)pages.push(content)
  const ids=[]
  for(const data of pages){
   const n=objects.length
   ids.push(n+' 0 R')
   objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+(n+1)+' 0 R >>','<< /Length '+data.length+' >>\nstream\n'+data+'endstream')
  }
  objects[2]='<< /Type /Pages /Count '+ids.length+' /Kids ['+ids.join(' ')+'] >>'
  let output='%PDF-1.4\n',offsets='0000000000 65535 f \n'
  for(let i=1;i<objects.length;i++){offsets+=String(output.length).padStart(10,'0')+' 00000 n \n';output+=i+' 0 obj\n'+objects[i]+'\nendobj\n'}
  output+='xref\n0 '+objects.length+'\n'+offsets+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+output.length+'\n%%EOF\n'
  return Uint8Array.from(output,c=>c.charCodeAt(0))
 }
 function zip(files){
  const encoder=new TextEncoder(),parts=[],index=[]
  const u16=n=>Uint8Array.of(n,n>>>8),u32=n=>Uint8Array.of(n,n>>>8,n>>>16,n>>>24)
  let offset=0,count=0
  for(const [file,xml] of Object.entries(files)){
   const name=encoder.encode(file),bin=encoder.encode(xml)
   let crc=-1
   for(const byte of bin){crc^=byte;for(let k=0;k<8;k++)crc=crc>>>1^(crc&1?0xedb88320:0)}
   const common=[u16(20),u32(0),u16(0),u16(33),u32(~crc),u32(bin.length),u32(bin.length),u16(name.length),u16(0)]
   parts.push(u32(0x04034b50),...common,name,bin)
   index.push(u32(0x02014b50),u16(20),...common,u32(0),u16(0),u32(0),u32(offset),name)
   count++;offset+=30+name.length+bin.length
  }
  return new Blob([...parts,...index,u32(0x06054b50),u32(0),u16(count),u16(count),u32(index.reduce((n,a)=>n+a.length,0)),u32(offset),u16(0)])
 }
 function xlsx(lines){
  const sheet='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const relation=(kind,path)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+kind+'" Target="'+path+'"/></Relationships>'
  const cells=[]
  for(const line of [['NEXO'],...lines]){
   const chunks=line.map(s=>s.match(/[\s\S]{1,75}/gu)||[''])
   for(let i=0;i<Math.max(...chunks.map(c=>c.length));i++)cells.push('<row>'+chunks.map(c=>'<c t="inlineStr"><is><t xml:space="preserve">'+escape(c[i]||'')+'</t></is></c>').join('')+'</row>')
  }
  return zip({
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels':relation('officeDocument','xl/workbook.xml'),
    'xl/workbook.xml':'<workbook xmlns="'+sheet+'" xmlns:r="'+rel+'"><sheets><sheet name="NEXO" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':relation('worksheet','worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+sheet+'"><cols><col min="1" max="5" width="90" customWidth="1"/></cols><sheetData>'+cells.join('')+'</sheetData></worksheet>'
  })
 }
 function make(r,decisions,format){
  const data=rows(r,decisions),[type,build]={pdf:['application/pdf',pdf],doc:['application/msword',doc],xlsx:['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',xlsx]}[format]
  return new File([build(data)],'NEXO-'+r.snapshot.today+'-'+r.id.slice(0,8)+'.'+format,{type})
 }
 return {make,metrics,scope}
})()
