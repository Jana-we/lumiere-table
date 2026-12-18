const $=id=>document.getElementById(id);
const STAT=['New','Contacted','Quoted','Confirmed','Delivered','Lost'];
const post=(p,body)=>fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});   // the login cookie is sent automatically
async function alerts(){
  const r=await fetch('/api/admin/stock-alerts');if(!r.ok)return;const l=await r.json(),b=$('banner');
  b.hidden=!l.length;b.replaceChildren();if(!l.length)return;
  b.append('⚠ '+l.map(x=>x.state==='out'?x.name+': OUT OF STOCK':x.name+': only '+x.stock+' left').join('   ·   ')+'   ');
  const a=document.createElement('a');a.href='products.html';a.textContent='Manage stock';b.append(a);
}
const ago=t=>{if(!t)return 'never';const m=Math.round((Date.now()-t)/60000);return m<1?'just now':m<60?m+' min ago':m<1440?Math.round(m/60)+' h ago':Math.round(m/1440)+' days ago'};
async function dbInfo(){
  const r=await fetch('/api/admin/db-status');if(!r.ok)return;const d=await r.json();
  $('dbinfo').textContent=(d.mode==='sqlite'?'SQLite database':'JSON files (update Node.js for the database)')+' · '+d.leads+' leads · last backup '+ago(d.lastBackup)+' · '+d.backups.length+(d.backups.length>=10?'+':'')+' backups kept in '+d.backupDir;
  $('bkdl').hidden=d.mode!=='sqlite';
}
async function load(){
  const r=await fetch('/api/quotes');
  if(r.status===401){$('login').hidden=false;$('dash').hidden=true;return}
  const list=await r.json();$('login').hidden=true;$('dash').hidden=false;alerts();dbInfo();
  $('count').textContent=list.length+(list.length===1?' request':' requests');
  const t=$('tbl');t.replaceChildren();
  const hr=t.insertRow();
  ['What they purchased','Event','Email','Name','Age','Event date','Notes','Received','Status','Internal note','Email sent?'].forEach(c=>{const th=document.createElement('th');th.textContent=c;hr.append(th)});
  list.slice().reverse().forEach(q=>{
    const row=t.insertRow();   // textContent only: nothing a visitor typed is ever run as HTML
    [(q.items||[]).join(', '),q.type,q.email,q.name,q.age,q.date,q.message,(q.received||'').slice(0,16).replace('T',' ')].forEach(v=>{row.insertCell().textContent=v??''});
    const sel=document.createElement('select');STAT.forEach(s=>sel.add(new Option(s,s)));sel.value=q.status||'New';
    sel.onchange=async()=>{const r=await post('/api/quotes/update',{id:q.id,status:sel.value});const d=await r.json();if(d.warnings&&d.warnings.length)alert(d.warnings.join('\n'));alerts()};row.insertCell().append(sel);
    const note=document.createElement('input');note.value=q.internalNote||'';note.placeholder='Add a note…';note.maxLength=500;
    note.onchange=()=>post('/api/quotes/update',{id:q.id,note:note.value});row.insertCell().append(note);
    const ec=row.insertCell();ec.textContent=q.emailStatus||'';
    if(q.emailStatus!=='sent'){const b=document.createElement('button');b.className='btn';b.textContent='Resend';b.style.cssText='display:block;margin-top:.4rem;padding:.2rem .9rem;color:var(--sage)';
      b.onclick=async()=>{b.textContent='Sending…';const r=await post('/api/resend',{id:q.id});const d=await r.json();alert(r.ok?'Email sent.':'Failed: '+d.error);load()};ec.append(b)}
  });
}
$('go').onclick=async()=>{
  const r=await post('/api/login',{key:$('key').value});$('key').value='';
  if(r.ok){$('msg').textContent='';load()}else $('msg').textContent=r.status===429?'Too many attempts. Try again in 15 minutes.':'Wrong key.';
};
$('key').addEventListener('keydown',e=>{if(e.key==='Enter')$('go').click()});
$('rf').onclick=load;
$('out').onclick=async()=>{await post('/api/logout');location.reload()};
$('dl').onclick=async()=>{
  const r=await fetch('/api/export.xlsx');if(!r.ok)return;
  const a=document.createElement('a');a.href=URL.createObjectURL(await r.blob());a.download='lumiere-orders.xlsx';a.click();
};
$('bk').onclick=async()=>{
  $('bk').disabled=true;const r=await post('/api/admin/backup');const d=await r.json();$('bk').disabled=false;
  alert(r.ok?'Backup saved: '+d.name:(d.error||'Backup failed'));dbInfo();
};
$('bkdl').onclick=async()=>{
  const r=await fetch('/api/admin/backup.db');if(!r.ok){alert((await r.json()).error||'Download failed');return}
  const a=document.createElement('a');a.href=URL.createObjectURL(await r.blob());a.download='lumiere-backup.db';a.click();dbInfo();
};
load();
