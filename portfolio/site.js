(() => {
  const cards=[...document.querySelectorAll('article')]
  const filters=document.querySelector('.filters'),modal=document.querySelector('dialog')
  const inside=modal.querySelector('.inside')
  let previous
  function show(card) {
    previous=card.querySelector('.open')
    inside.replaceChildren(...['.art','.copy','.extra'].map(s=>card.querySelector(s).cloneNode(true)))
    inside.querySelector('h3').id='modal-heading'
    inside.querySelector('img').loading='eager'
    modal.showModal()
    modal.scrollTop=0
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
    modal.onclose=()=>previous?.focus({preventScroll:true})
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
        for(const [selector,key,limit] of [['h3','title',75],['.copy p','summary',210],['.extra p','details',900]]){
          const node=card.querySelector(selector),v=row[key]
          if(typeof v==='string'&&v.trim()&&v.length<=limit&&node.textContent!==v)node.textContent=v
        }
      }
    }catch{/* The page includes a complete local edition of the catalogue. */}
    finally{clearTimeout(timer)}
  }
  update()
})()
