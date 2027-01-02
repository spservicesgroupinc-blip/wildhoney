const one = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const header = one('header')
const menu = one('.menu')
function setMenu(open) {
  header.classList.toggle('open',open)
  menu.setAttribute('aria-expanded',String(open))
  menu.setAttribute('aria-label',open?'Close menu':'Menu')
}
menu.onclick = () => setMenu(!header.classList.contains('open'))
document.addEventListener('click',e=>{
  if (!menu.contains(e.target)) setMenu(false)
})
document.addEventListener('keydown',e=>{
  if (e.key==='Escape' && header.classList.contains('open')) {
    setMenu(false)
    menu.focus()
  }
})
document.addEventListener('focusin',e=>{if(!header.contains(e.target)) setMenu(false)})
menu.addEventListener('click',()=>{if(header.classList.contains('open')) one('nav a').focus()})
function updateHeader(){header.classList.toggle('solid',scrollY>36)}
addEventListener('scroll',updateHeader,{passive:true})
updateHeader()
const groups=all('.group')
const search=one('#query')
const clear=one('#reset')
const statusLine=one('#result')
const normalize = s => s.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
const services=one('#services')
const categories=one('.categories')
const catalogBody=one('.catalog-body')
const back=one('.back')
const options=all('.categories button')
function loadPhoto(image){
  if(!image.hasAttribute('src')) image.src=image.dataset.src
}

// Native lazy loading can fetch the next section before the first frame.
const sectionPhotos=all('main img[data-src]:not(.film img)')
if('IntersectionObserver' in window){
  const nearby=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(!entry.isIntersecting) continue
      loadPhoto(entry.target)
      nearby.unobserve(entry.target)
    }
  },{rootMargin:'0px 0px -1px 0px'})
  sectionPhotos.forEach(image=>nearby.observe(image))
}else sectionPhotos.forEach(loadPhoto)

const spreads=all('.lookbook img')
function featureOption(button){
  const index=Math.max(0,options.indexOf(button))
  if(spreads[index]?.getClientRects().length) loadPhoto(spreads[index])
  spreads.forEach((image,i)=>image.classList.toggle('chosen',i===index))
}
// Derive ranges from the price rows so summaries cannot drift from the menu.
for (const group of groups) {
  const summary=group.querySelector('summary')
  const prices=[...group.querySelectorAll('.price > span')].map(span=>span.textContent)
  const amounts=prices.filter(v=>v.includes('$')).map(v=>Number(v.split('$')[1]))
  const low=Math.min(...amounts)
  const high=Math.max(...amounts)
  const label=document.createElement('small')
  label.className='range'
  label.textContent=group.id==='t3' ? 'Consult $'+low+' · Treatments from $'+Math.min(...amounts.slice(1)) :
    (prices.some(v=>v.startsWith('From'))?'From ':'')+'$'+low+(low===high?'':'–$'+high)
  summary.append(label)
}
let category=null
function filter(){
  const query=normalize(search.value)
  const overview=!query && !category
  const ids=category?.dataset.items.split(' ') || []
  services.classList.toggle('searching',!!query)
  categories.hidden=!overview
  clear.hidden=!search.value
  back.hidden=overview
  let count=0
  for(const group of groups){
    const title=group.querySelector('summary').firstChild.textContent
    let found=0
    for(const row of group.querySelectorAll('.price')){
      if(row.firstElementChild.textContent==='Duration') continue
      const key=normalize(title+' '+row.firstElementChild.textContent)
      row.hidden=!query.split(' ').every(term=>key.includes(term))
      if(!row.hidden) found++
    }
    group.hidden=query ? !found : !ids.includes(group.id)
    group.open=!group.hidden && (query.length>0 || ids.length===1)
    count+=found
  }
  statusLine.textContent=query ? (count ? count+' matching treatment'+(count===1?'':'s') : 'No matches. Try “facial” or clear the search.') : ''
  const firstMatch=groups.find(group=>!group.hidden)
  featureOption(query ? options.find(option=>option.dataset.items.split(' ').includes(firstMatch?.id)) : category)
  catalogBody.scrollTop=0
}
options.forEach(button=>{
  button.onpointerenter=()=>featureOption(button)
  button.onfocus=()=>featureOption(button)
  button.onclick=()=>{
    category=button
    filter()
    back.focus({preventScroll:true})
  }
})
groups.forEach(group=>group.addEventListener('toggle',()=>{
  if(!group.open || normalize(search.value)) return
  groups.forEach(other=>{if(other!==group) other.open=false})
  group.querySelector('summary').scrollIntoView({block:'nearest',behavior:'instant'})
}))
search.addEventListener('input',filter)
clear.onclick=()=>{search.value='';filter();search.focus()}
back.onclick=()=>{
  const origin=category || search
  category=null
  search.value=''
  filter()
  origin.focus({preventScroll:true})
}
function openServices(){
  if(services.open) return
  if(header.classList.contains('open')){
    setMenu(false)
    menu.focus({preventScroll:true})
  }
  category=null
  search.value=''
  filter()
  services.showModal()
  featureOption(category)
  pauseForServices()
}
if('ResizeObserver' in window) new ResizeObserver(([entry])=>{
  if(services.open && entry.contentRect.width) loadPhoto(one('.lookbook .chosen'))
}).observe(one('.lookbook'))
all('a[href="#services"]').forEach(link=>link.onclick=e=>{
  e.preventDefault()
  openServices()
})
one('.close').onclick=()=>services.close()
services.onclick=e=>{
  if(e.target===services || e.target.closest('a[href^="#"]')) services.close()
}
function showPolicy(){
  if(location.hash==='#cancellation')one('#cancellation').open=true
}
one('a[href="#cancellation"]').addEventListener('click',()=>one('#cancellation').open=true)
addEventListener('hashchange',showPolicy)
showPolicy()

all('[data-book-service],[data-book-tab]').forEach(link=>{
  link.addEventListener('click',e=>{
    if(typeof window.openBookingModule!=='function') return
    e.preventDefault()
    if(services.open) services.close()
    window.openBookingModule({
      serviceName:link.dataset.bookService || '',
      tab:link.dataset.bookTab || 'book'
    })
  })
})

// Preserve vertical scrolling and pinch zoom on both photo surfaces.
function swipe(el, change) {
  let start
  el.addEventListener('touchstart', e=>{
    start=e.touches.length===1 && !e.target.closest('a,button') ? e.touches[0] : null
  },{passive:true})
  el.addEventListener('touchend',e=>{
    if(!start) return
    const dx=e.changedTouches[0].clientX-start.clientX
    const dy=e.changedTouches[0].clientY-start.clientY
    start=null
    if(Math.abs(dx)>48 && Math.abs(dx)>Math.abs(dy)*1.6) change(dx<0 ? 1 : -1)
  },{passive:true})
  el.addEventListener('touchcancel',()=>start=null)
}

const motionPreference=matchMedia('(prefers-reduced-motion: reduce)')
let pauseForServices
function setupHero(){
  const hero=one('.hero')
  const images=all('.film img')
  const controls=one('.reel')
  const selectors=all('.reel [aria-pressed]')
  const play=one('.playback')
  let active=0, requested=0, visible=true, paused=motionPreference.matches
  let clock
  function sync(){
    const running=!paused && visible && !document.hidden && !services.open
    hero.classList.toggle('still',!running)
    play.setAttribute('aria-label',paused?'Play slideshow':'Pause slideshow')
    play.classList.toggle('paused',paused)
    if(!clock) return
    if(running){
      loadPhoto(images[(active+1)%images.length])
      clock.play()
    }
    else clock.pause()
  }
  function startClock(){
    clock?.cancel()
    const line=selectors[active].querySelector('i')
    clock=line.animate([{transform:'scaleX(0)'},{transform:'scaleX(1)'}],
      {duration:5600,fill:'both'})
    clock.onfinish=()=>show((active+1)%images.length)
    sync()
  }
  async function show(index){
    requested=index
    const next=images[index]
    loadPhoto(next)
    try { await next.decode() } catch {
      if(requested!==index) return
      selectors[index].disabled=true
      const alternate=selectors.findIndex((button,i)=>i!==active && !button.disabled)
      if(alternate<0) { controls.hidden=true; clock?.cancel(); return }
      return show(alternate)
    }
    if(requested!==index) return
    if(index!==active){
      // Keep an opaque layer under the new exposure throughout the dissolve.
      images.forEach((photo,i)=>{
        photo.classList.toggle('previous',i===active)
        photo.classList.toggle('current',i===index)
        selectors[i].setAttribute('aria-pressed',String(i===index))
      })
      active=index
    }
    startClock()
  }
  selectors.forEach((button,i)=>button.onclick=()=>show(i))
  play.onclick=()=>{paused=!paused;sync()}
  swipe(hero,dir=>show((requested+dir+images.length)%images.length))
  motionPreference.addEventListener('change',e=>{paused=e.matches;sync()})
  document.addEventListener('visibilitychange',sync)
  if('IntersectionObserver' in window){
    new IntersectionObserver(([entry])=>{
      visible=entry.isIntersecting
      sync()
    },{rootMargin:'-85px 0px 0px'}).observe(hero)
  }
  pauseForServices=sync
  services.addEventListener("close",sync)
  controls.hidden=false
  // Begin the first interval only after the opening photo is ready.
  show(0)
}
setupHero()
if(location.hash==='#services') openServices()
addEventListener('hashchange',()=>{ if(location.hash==='#services') openServices() })

const buttons=all('.switch button')
const photos=all('.deck img')
let product=0
function showProduct(index){
  product=(index+photos.length)%photos.length
  photos.forEach((photo,i)=>{
    const slot=(i-product+photos.length)%photos.length
    photo.className=['front','right','left'][slot]
    photo.setAttribute('aria-hidden',String(slot!==0))
    buttons[i].setAttribute('aria-pressed',String(slot===0))
  })
}
buttons.forEach((button,i)=>button.onclick=()=>showProduct(i))
swipe(one('.deck'),dir=>showProduct(product+dir))
photos.forEach((img,i)=>img.onclick=()=>showProduct(i===product?product+1:i))

// Stage the art independently from the links and form fields.
if('IntersectionObserver' in window){
  const entrances=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting) continue
      target.classList.add('entered')
      entrances.unobserve(target)
    }
  })
  all('.reveal, .portrait, .gallery, .present, .flowers, #faq details, #faq>div:first-child, footer').forEach(el=>{
    el.classList.add('stage')
    entrances.observe(el)
  })
}
