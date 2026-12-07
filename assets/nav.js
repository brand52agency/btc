// Strategies dropdown in the page nav: click/tap to open, Esc or tap/click outside to close.
(function(){
  const dd=document.querySelector(".sitenav .dd"), b=dd&&dd.querySelector(".ddb"), m=document.getElementById("ddm"); if(!b||!m) return;
  const set=open=>{ b.setAttribute("aria-expanded",String(open)); m.hidden=!open; };
  b.addEventListener("click",e=>{
    e.preventDefault(); e.stopPropagation();
    const open=m.hidden; set(open);
    // Only move focus into the menu when it was opened from the keyboard (detail 0).
    // Phones drop programmatic focus right after a tap, which used to close the menu instantly.
    if(open&&e.detail===0) m.querySelector("a")?.focus();
  });
  // pointerdown fires for taps anywhere on iOS; "click" on non-clickable areas doesn't.
  document.addEventListener("pointerdown",e=>{ if(!m.hidden&&!dd.contains(e.target)) set(false); });
  document.addEventListener("keydown",e=>{ if(e.key==="Escape"&&!m.hidden){ set(false); b.focus(); } });
  // Keyboard users tabbing out of the menu: close only when focus actually lands somewhere else.
  dd.addEventListener("focusout",e=>{ const t=e.relatedTarget; if(t&&!dd.contains(t)) set(false); });
})();
