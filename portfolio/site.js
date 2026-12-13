(() => {
  const cards=[...document.querySelectorAll('article')]
  const filters=document.querySelector('.filters'),modal=document.querySelector('dialog')
  const el=selector=>modal.querySelector(selector)
  const viewport=el('.window'),zoom=el('.zoom'),image=el('.zoom img')
  let previous,slides=[],position=0,swipe,ignoreTap=0
  function setZoom(on,x=.5,y=.5) {
    zoom.setAttribute('aria-pressed',String(on))
    zoom.setAttribute('aria-label',on?'Уменьшить снимок':'Увеличить снимок')
    viewport.scrollLeft=on?x*viewport.scrollWidth-viewport.clientWidth/2:0
    viewport.scrollTop=on?y*viewport.scrollHeight-viewport.clientHeight/2:0
  }
  function display(index) {
    position=(index+slides.length)%slides.length
    const slide=slides[position]
    setZoom(false)
    image.alt=slide.textContent
    image.src=slide.href
    el('.enlarge').href=slide.href
    el('output').textContent=(position+1)+' / '+slides.length+' · '+slide.textContent
  }
  function show(card) {
    previous=card.querySelector('.open')
    slides=[...card.querySelectorAll('.images a')]
    el('h3').textContent=card.querySelector('h3').textContent
    el('small').textContent=card.querySelector('small').textContent
    el('.viewer').hidden=!slides.length
    el('.plugin').hidden=!!slides.length
    const links=card.querySelector('.links')
    el('.actions').replaceChildren(...(links.children.length?[links.cloneNode(true)]:[]))
    if(slides.length)display(0)
    modal.showModal()
    modal.scrollTop=0
    el('.close').focus({preventScroll:true})
  }
  if(modal.showModal){
    document.body.classList.add('enhanced')
    cards.forEach(card=>card.querySelector('.open').onclick=e=>{
      if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return
      e.preventDefault();show(card)
    })
    modal.onclick=e=>{
      if(e.target===modal||e.target.closest('.close'))modal.close()
    }
    modal.onclose=()=>{swipe=null;previous?.focus({preventScroll:true})}
    el('.prev').onclick=()=>display(position-1)
    el('.next').onclick=()=>display(position+1)
    modal.onkeydown=e=>{
      if(!slides.length||!['ArrowLeft','ArrowRight'].includes(e.key))return
      if(zoom.getAttribute('aria-pressed')==='true'){
        viewport.scrollLeft+=e.key==='ArrowRight'?80:-80
      }else display(position+(e.key==='ArrowRight'?1:-1))
      e.preventDefault()
    }
    zoom.onclick=e=>{
      if(performance.now()<ignoreTap)return
      const r=image.getBoundingClientRect()
      setZoom(zoom.getAttribute('aria-pressed')!=='true',e.detail?(e.clientX-r.left)/r.width:.5,e.detail?(e.clientY-r.top)/r.height:.5)
    }
    zoom.addEventListener('touchstart',e=>{
      swipe=e.touches.length===1&&zoom.getAttribute('aria-pressed')==='false'?e.touches[0]:null
    },{passive:true})
    zoom.addEventListener('touchend',e=>{
      if(!swipe)return
      const dx=e.changedTouches[0].clientX-swipe.clientX,dy=e.changedTouches[0].clientY-swipe.clientY
      swipe=null
      if(Math.abs(dx)>40&&Math.abs(dx)>1.5*Math.abs(dy)){
        ignoreTap=performance.now()+400
        display(position+(dx<0?1:-1))
      }
    },{passive:true})
    const deepLink=cards.find(c=>location.hash==='#'+c.id)
    if(deepLink)show(deepLink)
  }
  filters.hidden=false
  for(const btn of filters.children)btn.onclick=()=>{
    for(const item of filters.children)item.setAttribute('aria-pressed',String(item===btn))
    for(const card of cards)card.hidden=btn.textContent!=='Все'&&btn.textContent!==card.dataset.category
    document.querySelector('sup').textContent=cards.filter(c=>!c.hidden).length
  }
  async function update(){
    if(!/^https?:$/.test(location.protocol))return
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),3500)
    try{
      const response=await fetch('https://zonrkvsibojyalhnqutd.supabase.co/rest/v1/portfolio_projects?select=slug,title,summary,details',{
        headers:{apikey:'sb_publishable_WyJ9PYWg8s4kizqn9E0OJQ_iuDgGdbs'},signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer'
      })
      if(!response.ok)return
      const rows=await response.json()
      if(!Array.isArray(rows))return
      for(const card of cards){
        const row=rows.find(r=>r?.slug===card.id)
        if(!row)continue
        for(const [selector,key,limit] of [['h3','title',75],['.copy p','summary',65],['.extra small','details',60]]){
          const node=card.querySelector(selector),v=row[key]
          if(typeof v==='string'&&v.trim()&&v.length<=limit&&node.textContent!==v)node.textContent=v
        }
      }
    }catch{/* The page includes a complete local edition of the catalogue. */}
    finally{clearTimeout(timer)}
  }
  update()
})()
