// Strategies dropdown in the page nav: click/tap to open, Esc or click outside to close.
(function(){
  const b=document.querySelector(".sitenav .ddb"), m=document.getElementById("ddm"); if(!b||!m) return;
  const set=open=>{ b.setAttribute("aria-expanded",open); m.hidden=!open; };
  b.addEventListener("click",e=>{ e.stopPropagation(); const open=m.hidden; set(open); if(open) m.querySelector("a")?.focus(); });
  document.addEventListener("click",e=>{ if(!m.hidden&&!m.contains(e.target)) set(false); });
  document.addEventListener("keydown",e=>{ if(e.key==="Escape"&&!m.hidden){ set(false); b.focus(); } });
  m.addEventListener("focusout",e=>{ if(!m.contains(e.relatedTarget)&&e.relatedTarget!==b) set(false); });
})();
