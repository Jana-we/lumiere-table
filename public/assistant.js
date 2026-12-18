// Floating shopping assistant for the public pages
(function(){
  const KEY='lt_chat',GREETING='Hello! I\'m the Lumière Table shopping assistant. Tell me about your event (a wedding, tea party, birthday…) and I\'ll suggest the perfect pieces ✦';
  let log=[];try{log=JSON.parse(sessionStorage.getItem(KEY)||'[]')}catch{}
  const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};
  const fab=el('button','chat-fab','✦ Ask our assistant');fab.setAttribute('aria-expanded','false');
  const box=el('div','chat');box.hidden=true;box.setAttribute('role','dialog');box.setAttribute('aria-label','Shopping assistant');
  const head=el('div','chat-head');head.append(el('span','chat-title','Shopping assistant'));
  const close=el('button','chat-x','×');close.setAttribute('aria-label','Close chat');head.append(close);
  const body=el('div','chat-log');body.setAttribute('aria-live','polite');
  const sug=el('div','chips2');
  ['Something for a wedding','Tea party for 10','Gifts under $20','Best sellers'].forEach(t=>{const b=el('button',null,t);b.type='button';b.onclick=()=>send(t);sug.append(b)});
  const form=el('form','chat-form');const inp=el('input');inp.type='text';inp.maxLength=500;inp.placeholder='Describe your event…';inp.setAttribute('aria-label','Your message');
  const go=el('button','btn','Send');go.type='submit';go.style.color='var(--sage)';form.append(inp,go);
  const note=el('p','chat-note','AI assistant: please don\'t share personal details here.');
  box.append(head,body,sug,form,note);document.body.append(fab,box);

  const save=()=>{try{sessionStorage.setItem(KEY,JSON.stringify(log.slice(-20)))}catch{}};
  function card(p){
    const c=el('div','mini');const img=el('img');img.src=p.image;img.alt=p.name;if(p.blend)img.className='cut';
    const info=el('div');info.append(el('b',null,p.name),el('small',null,'$'+(+p.price).toFixed(p.price%1?2:0)+' / day'+(p.status==='low'?' · only '+p.left+' left':'')));
    const a=el('a','btn','Request this');a.href='contact.html?item='+encodeURIComponent(p.name);
    c.append(img,info,a);return c;
  }
  function add(m){
    body.append(el('div','msg '+(m.role==='user'?'me':'bot'),m.text));
    (m.products||[]).forEach(p=>body.append(card(p)));
    body.scrollTop=body.scrollHeight;
  }
  function render(){body.replaceChildren();add({role:'assistant',text:GREETING});log.forEach(add)}
  async function send(text){
    text=text.trim();if(!text)return;sug.hidden=true;
    const history=log.slice(-6).map(m=>({role:m.role,text:m.text}));
    const me={role:'user',text};log.push(me);add(me);inp.value='';
    const typing=el('div','msg bot','…');body.append(typing);body.scrollTop=body.scrollHeight;go.disabled=true;
    try{
      const r=await fetch('/api/assistant',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:text,history})});
      const d=await r.json();typing.remove();
      const bot=r.ok?{role:'assistant',text:d.reply,products:d.products}:{role:'assistant',text:d.error||'Sorry, something went wrong.'};
      log.push(bot);add(bot);
    }catch{typing.remove();const bot={role:'assistant',text:'Sorry, I could not reach the shop right now. Please try again.'};log.push(bot);add(bot)}
    go.disabled=false;save();inp.focus();
  }
  const toggle=open=>{box.hidden=!open;fab.setAttribute('aria-expanded',String(open));fab.hidden=open;if(open){inp.focus();body.scrollTop=body.scrollHeight}};
  fab.onclick=()=>toggle(true);close.onclick=()=>toggle(false);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!box.hidden)toggle(false)});
  form.onsubmit=e=>{e.preventDefault();send(inp.value)};
  sug.hidden=log.length>0;render();
})();
