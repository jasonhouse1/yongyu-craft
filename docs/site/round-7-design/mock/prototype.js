document.documentElement.classList.add('js');
const menu=document.querySelector('.menu-toggle'),nav=document.querySelector('#main-nav'),header=document.querySelector('.site-header');
function closeMenu(){menu?.setAttribute('aria-expanded','false');header?.classList.remove('is-open');if(nav&&innerWidth<=700)nav.hidden=true;}
function syncMenu(){if(nav)nav.hidden=innerWidth<=700&&menu?.getAttribute('aria-expanded')!=='true';}
syncMenu();addEventListener('resize',syncMenu);
menu?.addEventListener('click',()=>{const open=menu.getAttribute('aria-expanded')==='true';menu.setAttribute('aria-expanded',String(!open));header.classList.toggle('is-open',!open);nav.hidden=open;});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&menu?.getAttribute('aria-expanded')==='true'){closeMenu();menu.focus();}});
nav?.addEventListener('click',e=>{if(e.target.closest('a'))closeMenu();});
const hero=document.querySelector('.hero-art'),params=new URLSearchParams(location.search),reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
function playIntro(force=false){if(!hero)return;hero.classList.remove('playing','finished','is-paused','frame-zero','frame-three');hero.classList.toggle('reduced',reduce&&!force);void hero.offsetWidth;hero.classList.add('playing');document.querySelector('[data-intro="skip"]').textContent='略過開場';const pause=document.querySelector('[data-intro="pause"]');pause.textContent='暫停動畫';pause.disabled=false;}
function finishIntro(){hero.classList.remove('playing','is-paused');hero.classList.add('finished');document.querySelector('[data-intro="skip"]').textContent=reduce?'重播完整開場':'重播開場';const pause=document.querySelector('[data-intro="pause"]');pause.textContent='動畫已結束';pause.disabled=true;}
if(hero){if(params.has('frame')){const frame=params.get('frame');hero.classList.add(frame==='0'?'frame-zero':frame==='3'?'frame-three':'finished');if(frame==='7.2')finishIntro();else{document.querySelector('[data-intro="skip"]').textContent='播放開場';document.querySelector('[data-intro="pause"]').textContent='時間軸靜態樣張';document.querySelector('[data-intro="pause"]').disabled=true;}}else playIntro();hero.addEventListener('animationend',e=>{if(e.animationName==='band-intro'||e.animationName==='gentle')finishIntro();});}
document.querySelector('[data-intro="skip"]')?.addEventListener('click',()=>{if(hero.classList.contains('playing'))finishIntro();else playIntro(true);});
document.querySelector('[data-intro="pause"]')?.addEventListener('click',e=>{if(hero.classList.contains('playing')){hero.classList.toggle('is-paused');e.target.textContent=hero.classList.contains('is-paused')?'繼續動畫':'暫停動畫';}});
const dialog=document.querySelector('.viewer'),opener=document.querySelector('.gallery-open');let angle=0,zoom=1,panX=0,panY=0;
function updateImage(){document.querySelectorAll('.image-count').forEach(n=>n.textContent=`${angle+1} / 2`);document.querySelectorAll('[data-angle]').forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.angle==='side')===Boolean(angle))));document.querySelectorAll('.gallery-open .ring-drawing,.viewer .ring-drawing').forEach(n=>n.setAttribute('transform',angle?'translate(30 130) rotate(-24 350 300) scale(1 .72)':'rotate(-23 350 300)'));}
function setZoom(){const target=document.querySelector('.viewer-image');target?.style.setProperty('--zoom',zoom);target?.style.setProperty('--pan-x',panX+'px');target?.style.setProperty('--pan-y',panY+'px');const b=document.querySelector('[data-viewer="zoom"]');if(b)b.textContent=zoom>1?'縮回':'放大';target?.setAttribute('aria-label',zoom>1?'作品圖片已放大，方向鍵平移':'作品圖片，未放大');}
function nextImage(){angle=1-angle;zoom=1;panX=panY=0;updateImage();setZoom();}
document.querySelectorAll('[data-angle]').forEach(b=>b.addEventListener('click',()=>{angle=b.dataset.angle==='side'?1:0;updateImage();}));
opener?.addEventListener('click',()=>{dialog.showModal();document.querySelector('[data-viewer="close"]').focus();});
document.querySelector('[data-viewer="close"]')?.addEventListener('click',()=>dialog.close());dialog?.addEventListener('close',()=>{zoom=1;panX=panY=0;setZoom();opener.focus();});
document.querySelectorAll('[data-viewer="prev"],[data-viewer="next"]').forEach(b=>b.addEventListener('click',nextImage));
document.querySelector('[data-viewer="zoom"]')?.addEventListener('click',()=>{zoom=zoom>1?1:2.5;panX=panY=0;setZoom();document.querySelector('.viewer-image').focus();});
document.querySelector('.gallery')?.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();nextImage();}});
dialog?.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;if(zoom>1&&e.target.classList.contains('viewer-image')){e.preventDefault();if(e.key==='ArrowLeft')panX-=24;if(e.key==='ArrowRight')panX+=24;if(e.key==='ArrowUp')panY-=24;if(e.key==='ArrowDown')panY+=24;setZoom();}else if(zoom===1&&['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();nextImage();}});
document.querySelector('.favorite')?.addEventListener('click',e=>{const active=e.target.getAttribute('aria-pressed')==='true';e.target.setAttribute('aria-pressed',String(!active));e.target.textContent=active?'收藏作品（原型示範）':'已收藏（僅本頁示範）';});
document.querySelector('.inquiry-demo form')?.addEventListener('submit',e=>{e.preventDefault();document.querySelector('.form-result').textContent='原型預覽完成。資料未傳送，也未建立詢價或訂單。';});
