const $=id=>document.getElementById(id);
const post=(p,body)=>fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});   // the login cookie is sent automatically
function show(ok){
  $('login').hidden=ok;$('dash').hidden=!ok;
  if(ok){const f=$('frame');if(!f.getAttribute('src')){
    f.src='/dash/?embed=true';LTLoad.hold('dash','Opening your dashboard…');
    const t0=Date.now(),poll=setInterval(()=>{                                   // same site, so we can see when the charts page has appeared
      let ready=false;try{ready=!!f.contentDocument.querySelector('.title,[data-testid="stAlert"]')}catch{}
      if(ready||Date.now()-t0>60000){clearInterval(poll);LTLoad.release('dash')}
    },400);
  }}   // same site, same login, nothing extra exposed
  else{$('frame').removeAttribute('src');LTLoad.release('dash')}                                          // never leave the dashboard loaded after logging out
}
async function check(){let ok=false;try{ok=(await (await fetch('/api/dash-session')).json()).ok}catch{}show(ok)}
$('go').onclick=async()=>{
  const r=await post('/api/dash-login',{key:$('key').value});$('key').value='';
  if(r.ok){$('msg').textContent='';show(true)}else $('msg').textContent=r.status===429?'Too many attempts. Try again in 15 minutes.':'Wrong key.';
};
$('key').addEventListener('keydown',e=>{if(e.key==='Enter')$('go').click()});
$('out').onclick=async()=>{await post('/api/dash-logout');location.reload()};
check();
