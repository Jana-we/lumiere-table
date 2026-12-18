const $=id=>document.getElementById(id);
const api=(p,body)=>fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});
const LABEL={ok:'In stock',low:'Running low',out:'Out of stock'};
const stateOf=(stock,th)=>stock<=0?'out':(stock<=th?'low':'ok');
const say=(t)=>{$('status').textContent=t};
function toast(title,sub,kind){                          // small pop-up with an animated checkmark
  const box=$('toasts'),t=document.createElement('div');t.className='toast'+(kind==='bad'?' bad':'');t.setAttribute('role','status');
  const ic=document.createElement('div');ic.className='toast-ic';ic.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const tx=document.createElement('div'),b=document.createElement('b');b.textContent=title;tx.append(b);
  if(sub){const s=document.createElement('span');s.className='t-sub';s.textContent=sub;tx.append(s)}
  const bar=document.createElement('i');t.append(ic,tx,bar);box.prepend(t);
  const bye=()=>{if(t.classList.contains('bye'))return;t.classList.add('bye');setTimeout(()=>t.remove(),320)};
  t.onclick=bye;setTimeout(bye,3400);
}

function confirmBox(o){                                 // styled confirmation pop-up (replaces the grey browser confirm box)
  return new Promise(res=>{
    const prev=document.activeElement,ov=document.createElement('div');ov.className='cm-overlay';
    const m=document.createElement('div');m.className='cm-box'+(o.danger?' danger':'');m.setAttribute('role','alertdialog');m.setAttribute('aria-modal','true');m.setAttribute('aria-labelledby','cm-t');m.setAttribute('aria-describedby','cm-d');
    const ic=document.createElement('div');ic.className='cm-ic';ic.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5"/></svg>';
    const h=document.createElement('h3');h.id='cm-t';h.textContent=o.title;
    const p=document.createElement('p');p.id='cm-d';p.textContent=o.text;
    const nm=document.createElement('div');nm.className='cm-name';nm.textContent=o.name||'';nm.hidden=!o.name;
    const row=document.createElement('div');row.className='cm-row';
    const no=document.createElement('button');no.type='button';no.className='btn cm-no';no.textContent=o.cancel||'Cancel';
    const yes=document.createElement('button');yes.type='button';yes.className='btn cm-yes';yes.textContent=o.ok||'Delete';
    row.append(no,yes);m.append(ic,h,nm,p,row);ov.append(m);document.body.append(ov);document.body.classList.add('cm-lock');
    const done=v=>{document.removeEventListener('keydown',key,true);ov.classList.add('bye');document.body.classList.remove('cm-lock');
      setTimeout(()=>{ov.remove();if(prev&&prev.focus)prev.focus()},180);res(v)};
    const key=e=>{if(e.key==='Escape'){e.preventDefault();done(false)}
      else if(e.key==='Tab'){const f=[no,yes],i=f.indexOf(document.activeElement);e.preventDefault();f[(i+(e.shiftKey?-1:1)+2)%2].focus()}};
    document.addEventListener('keydown',key,true);
    no.onclick=()=>done(false);yes.onclick=()=>done(true);ov.onclick=e=>{if(e.target===ov)done(false)};
    no.focus();
  });
}

function field(label,el){const w=document.createElement('div'),l=document.createElement('label');l.textContent=label;w.append(l,el);return w}
function input(type,val,extra){const e=document.createElement('input');e.type=type;e.value=val??'';Object.assign(e,extra||{});return e}

function editor(p){                                   // one card = one product (or a blank one for adding)
  const isNew=!p.id;let image=p.image||'img/placeholder.svg';
  const card=document.createElement('div');card.className='pcard';
  const img=document.createElement('img');img.className='pimg';img.alt='';img.src=image;
  const file=input('file','',{accept:'image/png,image/jpeg'});file.value='';
  const blend=input('checkbox','',{checked:p.blend!==false&&!isNew});
  file.onchange=async()=>{
    const f=file.files[0];if(!f)return;if(f.size>2e6){say('That image is over 2 MB.');return}
    const data=await new Promise(r=>{const fr=new FileReader();fr.onload=()=>r(fr.result);fr.readAsDataURL(f)});
    const r=await api('/api/admin/upload-image',{data}),d=await r.json();
    if(r.ok){image=d.image;img.src=image;blend.checked=false;say('Image uploaded. Press Save to keep it.')}else say(d.error||'Upload failed.');
  };
  const name=input('text',p.name,{maxLength:80,placeholder:'Product name'});
  const price=input('number',p.price??'',{min:0,step:'0.01',placeholder:'0.00'});
  const stock=input('number',p.stock??'',{min:0,step:1,placeholder:'0'});
  const th=input('number',p.threshold??5,{min:0,step:1});
  const desc=document.createElement('textarea');desc.rows=3;desc.maxLength=300;desc.value=p.description||'';desc.placeholder='Short description';
  const pill=document.createElement('span');
  const refresh=()=>{
    const s=stateOf(+stock.value,+th.value);
    pill.className='pill '+s;pill.textContent=LABEL[s];
    pill.hidden=isNew&&stock.value==='';                 // no status until a stock number is typed
    card.classList.toggle('isout',s==='out'&&!isNew);
  };
  stock.oninput=th.oninput=refresh;refresh();
  const row=document.createElement('div');row.className='row';
  row.append(field('Price / day',price),field('In stock',stock),field('Alert at',th));
  const bl=document.createElement('label');bl.style.textTransform='none';bl.append(blend,' Image has a plain white background');
  const save=document.createElement('button');save.className='btn';save.style.color='var(--sage)';save.textContent=isNew?'Add product':'Save changes';
  save.onclick=async()=>{
    const r=await api('/api/admin/products/save',{id:p.id,name:name.value,price:price.value,stock:stock.value,threshold:th.value,description:desc.value,image,blend:blend.checked});
    const d=await r.json();
    if(r.ok){say('');toast(isNew?'Product added':'Changes saved',name.value.trim());if(isNew)adding=false;load()}else say(d.error);
  };
  card.append(img,field('Photo (PNG or JPG, max 2 MB)',file),bl,field('Name',name),row,pill,field('Description',desc),save);
  if(!isNew){
    const del=document.createElement('button');del.className='btn';del.style.cssText='color:#8b4a42;border-color:#8b4a42';del.textContent='Delete';
    del.onclick=async()=>{if(!await confirmBox({title:'Delete this product?',name:p.name,text:'It moves to Archived products, where you can restore it later.',ok:'Delete product',danger:true}))return;
      const r=await api('/api/admin/products/delete',{id:p.id}),d=await r.json();if(r.ok){say('');toast('Product deleted',p.name);load()}else say(d.error)};
    card.append(del);
  }
  return card;
}
async function alerts(){
  const r=await fetch('/api/admin/stock-alerts');if(!r.ok)return;const l=await r.json(),b=$('banner');
  b.hidden=!l.length;b.replaceChildren();if(!l.length)return;
  b.append('⚠ '+l.map(x=>x.state==='out'?x.name+': OUT OF STOCK':x.name+': only '+x.stock+' left').join('   ·   '));
}
// ---------- search / filter / sort (hides and re-orders the existing cards, so unsaved edits are never lost) ----------
let cards=[],chip='all',adding=false;
const CHIPS=[['all','All'],['ok','In stock'],['low','Running low'],['out','Out of stock']];
const STATUS_WORDS={ok:'in stock available',low:'low stock running low alert',out:'out of stock sold out'};
const SORTS={name:(a,b)=>a.p.name.localeCompare(b.p.name),'name-desc':(a,b)=>b.p.name.localeCompare(a.p.name),
  'stock-asc':(a,b)=>a.p.stock-b.p.stock,'stock-desc':(a,b)=>b.p.stock-a.p.stock,'price-asc':(a,b)=>a.p.price-b.p.price,'price-desc':(a,b)=>b.p.price-a.p.price};
function drawChips(){
  $('fchips').replaceChildren(...CHIPS.map(([k,t])=>{
    const n=k==='all'?cards.length:cards.filter(c=>c.p.status===k).length;
    const b=document.createElement('button');b.type='button';b.className='inv-chip'+(chip===k?' on':'')+(k!=='all'?' '+k:'');
    b.textContent=t+' ('+n+')';b.setAttribute('aria-pressed',chip===k);b.onclick=()=>{chip=k;drawChips();applyFilter()};return b;
  }));
}
function applyFilter(){
  const q=$('q').value,P=LTSearch.parse(q),sort=$('sort').value;$('qx').hidden=!q;
  const rows=cards.map(c=>({...c,s:LTSearch.match({name:c.p.name,description:c.p.description,price:c.p.price,
    extra:(STATUS_WORDS[c.p.status]||'')+' '+c.p.id+' '+c.p.stock},P)}));
  rows.forEach(r=>{r.el.hidden=!(r.s>0&&(chip==='all'||r.p.status===chip))});
  const vis=rows.filter(r=>!r.el.hidden);
  if(sort!=='default')vis.sort(SORTS[sort]);else if(!P.empty)vis.sort((a,b)=>b.s-a.s);else vis.sort((a,b)=>cards.indexOf(a)-cards.indexOf(b));   // typing = best match first
  const hid=rows.filter(r=>r.el.hidden);
  $('list').append(...vis.map(r=>r.el),...hid.map(r=>r.el));                       // moves the cards, keeps what you typed in them
  $('count').textContent=cards.length?(vis.length===cards.length?cards.length+' products':'Showing '+vis.length+' of '+cards.length+' products'):'';
  const nm=$('nomatch');nm.hidden=!cards.length||vis.length>0;
  if(!nm.hidden)nm.textContent=q.trim()?'No products match “'+q.trim()+'”'+(chip!=='all'?' in this filter':'')+'.':'No products in this filter.';
}
$('q').addEventListener('input',()=>{const v=LTSearch.safe($('q').value);if(v!==$('q').value)$('q').value=v;applyFilter()});$('sort').addEventListener('change',applyFilter);
$('qx').onclick=()=>{$('q').value='';applyFilter();$('q').focus()};
$('q').addEventListener('keydown',e=>{if(e.key==='Escape'&&$('q').value){$('q').value='';applyFilter()}});
document.addEventListener('keydown',e=>{                                            // "/" jumps to the search box
  const t=e.target;if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!(t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable))){e.preventDefault();$('q').focus()}
});

async function loadArchive(){
  const r=await fetch('/api/admin/products/archived');if(!r.ok)return;const l=await r.json();
  $('arch').hidden=!l.length;$('purgeall').hidden=!l.length;
  $('archlist').replaceChildren(...l.map(p=>{
    const c=document.createElement('div');c.className='pcard';c.style.background='rgba(221,221,221,.6)';
    const body=document.createElement('div');body.style.cssText='display:grid;gap:.6rem;filter:grayscale(1);opacity:.6';   // only the details are greyed out, the button stays clear
    const img=document.createElement('img');img.className='pimg';img.alt='';img.src=p.image;
    const n=document.createElement('b');n.textContent=p.name;
    const i=document.createElement('span');i.textContent='$'+p.price+' / day · stock '+p.stock+' · archived '+p.archivedAt.slice(0,10);
    const d=document.createElement('span');d.textContent=p.description;
    body.append(img,n,i,d);
    const back=document.createElement('button');back.className='btn';back.style.color='var(--sage)';back.textContent='Restore product';back.setAttribute('aria-label','Restore '+p.name);
    back.onclick=async()=>{
      back.disabled=true;
      const r=await api('/api/admin/products/restore',{id:p.id});let d2={};try{d2=await r.json()}catch{}
      if(r.ok){say('');toast('Product restored',p.name+' · back with '+d2.stock+' in stock');load()}
      else{toast('Could not restore',d2.error||'Something went wrong.','bad');back.disabled=false}
    };
    const gone=document.createElement('button');gone.className='btn';gone.style.cssText='color:#8b4a42;border-color:#8b4a42;margin-top:.5rem';gone.textContent='Delete permanently';gone.setAttribute('aria-label','Permanently delete '+p.name);
    gone.onclick=async()=>{
      if(!await confirmBox({title:'Delete permanently?',name:p.name,text:'This cannot be undone. Past leads keep its name, but the product, its stock details and its uploaded photo are gone for good.',ok:'Delete forever',danger:true}))return;
      gone.disabled=true;const r=await api('/api/admin/products/purge',{id:p.id});let d2={};try{d2=await r.json()}catch{}
      if(r.ok){toast('Permanently deleted',p.name);loadArchive()}else{toast('Could not delete',d2.error||'Something went wrong.','bad');gone.disabled=false}
    };
    c.append(body,back,gone);return c;
  }));
}
async function load(){
  const r=await fetch('/api/admin/products');
  if(r.status===401){$('need').hidden=false;$('main').hidden=true;return}
  const list=await r.json();$('need').hidden=true;$('main').hidden=false;
  const empty=!list.length;if(!empty)adding=false;
  $('empty').hidden=!empty;$('inv').hidden=empty;$('addwrap').hidden=empty&&!adding;     // no products: show "Empty inventory" with a + button
  $('addfab').classList.toggle('open',adding);$('addfab').setAttribute('aria-expanded',adding);
  $('newbox').replaceChildren(editor({}));
  cards=list.map(p=>({p,el:editor(p)}));
  $('list').replaceChildren(...cards.map(c=>c.el));
  drawChips();applyFilter();                                                        // keeps your search and filter after saving
  alerts();loadArchive();
}
$('addfab').onclick=()=>{
  adding=!adding;$('addwrap').hidden=!adding;$('addfab').classList.toggle('open',adding);$('addfab').setAttribute('aria-expanded',adding);
  if(adding){$('addwrap').scrollIntoView({behavior:'smooth',block:'start'});const n=$('newbox').querySelector('input[type=text]');if(n)setTimeout(()=>n.focus({preventScroll:true}),350)}
};
load();
$('purgeall').onclick=async()=>{
  if(!await confirmBox({title:'Delete ALL archived products?',text:'They will be permanently deleted. This cannot be undone.',ok:'Delete all forever',danger:true}))return;
  const r=await api('/api/admin/products/purge',{all:true});let d={};try{d=await r.json()}catch{}
  if(r.ok){toast('Archive emptied',d.count+(d.count===1?' product':' products')+' permanently deleted');loadArchive()}else toast('Could not delete',d.error||'Something went wrong.','bad');
};
