// rotating announcement banner
const msgs=document.querySelectorAll('.bar span');let i=0;
if(msgs.length){msgs[0].classList.add('on');
setInterval(()=>{msgs[i].classList.remove('on');i=(i+1)%msgs.length;msgs[i].classList.add('on')},3500)}

// products <- backend (home page shows 3, shop page shows all; low = badge, out = greyed card)
const box=document.getElementById('products');
function productCard(p){
  const out=p.status==='out',a=document.createElement(out?'div':'a');a.className='card'+(out?' out':'');a.dataset.id=p.id;
  if(!out)a.href='contact.html?item='+encodeURIComponent(p.name);
  const img=document.createElement('img');img.src=p.image;img.alt=p.name;if(p.blend)img.className='cut';
  const b=document.createElement('b');b.textContent=p.name;a.append(img,b);
  if(p.description&&!box.dataset.limit){const d=document.createElement('span');d.className='desc';d.textContent=p.description;a.append(d)}
  const pr=document.createElement('small');pr.textContent='from $'+(+p.price).toFixed(p.price%1?2:0)+' / day';a.append(pr);
  if(p.status!=='ok'){const t=document.createElement('span');t.className='badge '+p.status;t.textContent=out?'Out of stock':'Only '+p.left+' left';a.append(t)}
  return a;
}
if(box)fetch('/api/products').then(r=>r.json()).then(list=>{
  const n=+box.dataset.limit||list.length;box.replaceChildren(...list.slice(0,n).map(productCard));
  document.dispatchEvent(new Event('products-rendered'));   // lets search.js (shop page filter) know the cards are ready
}).catch(()=>{});

// contact form -> backend
const form=document.getElementById('quote-form');
if(form){
  const chips=document.getElementById('chips'),pre=new URLSearchParams(location.search).get('item');
  fetch('/api/products').then(r=>r.json()).then(list=>list.forEach(p=>{
    const out=p.status==='out',l=document.createElement('label');l.className='chip'+(out?' out':'');
    const c=document.createElement('input');c.type='checkbox';c.name='items';c.value=p.name;c.disabled=out;if(!out&&p.name===pre)c.checked=true;
    const s=document.createElement('span');s.textContent=p.name+(out?' (out of stock)':'');l.append(c,s);chips.append(l);
  })).catch(()=>{chips.textContent='Could not load items. Is the server running?'});

  form.addEventListener('submit',async e=>{
    e.preventDefault();const st=document.getElementById('form-status');
    const fd=new FormData(form),body=Object.fromEntries(fd);body.items=fd.getAll('items');
    if(!body.items.length){st.textContent='Please choose at least one item.';return}
    if(!body.date){st.textContent='Please pick your event date.';return}
    st.textContent='Sending…';
    try{
      const r=await fetch('/api/quote',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const d=await r.json();
      if(r.ok)location.href='thanks.html';else st.textContent=d.error||'Something went wrong.';
    }catch{st.textContent='Could not reach the server. Please try again.'}
  });
}

// smooth custom calendar for the event date
(function(){
  const disp=document.getElementById('event-date-display');if(!disp)return;
  const hid=document.getElementById('event-date'),cal=document.getElementById('cal'),wrap=cal.parentElement;
  const MN=['January','February','March','April','May','June','July','August','September','October','November','December'];
  const t=new Date();t.setHours(0,0,0,0);
  let view=new Date(t.getFullYear(),t.getMonth(),1),sel=null;
  const pad=n=>String(n).padStart(2,'0'),iso=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
  function draw(dir){
    const y=view.getFullYear(),m=view.getMonth(),first=new Date(y,m,1).getDay(),days=new Date(y,m+1,0).getDate();
    const atMin=y===t.getFullYear()&&m===t.getMonth();
    let h='<div class="cal-head"><button type="button" class="cal-nav" data-nav="-1" aria-label="Previous month"'+(atMin?' disabled':'')+'>‹</button><b>'+MN[m]+' '+y+'</b><button type="button" class="cal-nav" data-nav="1" aria-label="Next month">›</button></div><div class="cal-grid'+(dir?(dir>0?' r':' l'):'')+'">';
    ['Su','Mo','Tu','We','Th','Fr','Sa'].forEach(d=>h+='<span>'+d+'</span>');
    for(let k=0;k<first;k++)h+='<i></i>';
    for(let d=1;d<=days;d++){
      const dt=new Date(y,m,d);
      h+='<button type="button" data-d="'+iso(dt)+'" class="'+(+dt===+t?'today ':'')+(iso(dt)===sel?'sel':'')+'"'+(dt<t?' disabled':'')+'>'+d+'</button>';
    }
    cal.innerHTML=h+'</div>';
  }
  const open=()=>{cal.hidden=false;draw(0)},close=()=>{cal.hidden=true};
  disp.addEventListener('click',()=>cal.hidden?open():close());
  disp.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();cal.hidden?open():close()}});
  cal.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.dataset.nav){const n=+b.dataset.nav;view=new Date(view.getFullYear(),view.getMonth()+n,1);draw(n)}
    else if(b.dataset.d){
      sel=b.dataset.d;hid.value=sel;const [y,m,d]=sel.split('-').map(Number);
      disp.value=new Date(y,m-1,d).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'long',year:'numeric'});close();
    }
  });
  document.addEventListener('click',e=>{if(!cal.hidden&&!e.composedPath().includes(wrap))close()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
})();
