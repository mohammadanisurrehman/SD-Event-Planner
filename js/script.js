(function(){
  var $=function(s,r){return (r||document).querySelector(s)};
  var $$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
  var reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // header shadow + mobile menu
  var header=$('#header'),burger=$('#burger'),menu=$('#menu');
  window.addEventListener('scroll',function(){header.classList.toggle('scrolled',window.scrollY>10)},{passive:true});
  burger.addEventListener('click',function(){var o=menu.classList.toggle('open');burger.setAttribute('aria-expanded',o)});
  $$('#menu a').forEach(function(a){a.addEventListener('click',function(){menu.classList.remove('open');burger.setAttribute('aria-expanded',false)})});

  // typing effect in the headline
  var typed=$('#typed');
  if(typed&&!reduce){
    var words=['Mehndi night','birthday party','Nikah and Valima','baby shower','office event'];
    var w=0,n=words[0].length,back=true;
    var tick=function(){
      n+=back?-1:1;
      typed.textContent=words[w].slice(0,n);
      var wait=back?45:90;
      if(back&&n===0){back=false;w=(w+1)%words.length;wait=300}
      else if(!back&&n===words[w].length){back=true;wait=1800}
      setTimeout(tick,wait);
    };
    setTimeout(tick,2000);
  }

  // scroll reveal
  var items=$$('.reveal');
  if('IntersectionObserver' in window && !reduce){
    var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}})},{threshold:.1});
    items.forEach(function(el){io.observe(el)});
  }else{items.forEach(function(el){el.classList.add('in')})}

  // sliding rows with dots
  $$('.carousel').forEach(function(root){
    var strip=$('.strip',root),dots=$('.dots',root),timer,visible=false;
    function step(){var c=strip.children;return c.length>1?c[1].offsetLeft-c[0].offsetLeft:strip.clientWidth}
    function pages(){return Math.max(1,Math.round((strip.scrollWidth-strip.clientWidth)/step())+1)}
    function current(){return Math.round(strip.scrollLeft/step())}
    function mark(){var i=current();$$('button',dots).forEach(function(d,k){d.classList.toggle('on',k===i)})}
    function go(i){strip.scrollTo({left:i*step(),behavior:reduce?'auto':'smooth'})}
    function build(){
      dots.innerHTML='';
      for(var k=0;k<pages();k++){(function(k){var d=document.createElement('button');d.type='button';d.setAttribute('aria-label','Go to slide '+(k+1));d.addEventListener('click',function(){go(k)});dots.appendChild(d)})(k)}
      mark();
    }
    function stop(){clearInterval(timer)}
    function start(){stop();if(!reduce&&visible)timer=setInterval(function(){go((current()+1)%pages())},+root.getAttribute('data-auto')||4000)}
    strip.addEventListener('scroll',mark,{passive:true});
    window.addEventListener('resize',build);
    root.addEventListener('mouseenter',stop);
    root.addEventListener('mouseleave',start);
    root.addEventListener('touchstart',stop,{passive:true});
    root.addEventListener('touchend',start,{passive:true});
    if('IntersectionObserver' in window){new IntersectionObserver(function(es){visible=es[0].isIntersecting;start()}).observe(root)}
    build();
  });

  // any button with data-type pre-selects the event type in the booking form
  function pickType(t){var s=$('#oType');if(s&&t)s.value=t}
  $$('a[data-type]').forEach(function(a){a.addEventListener('click',function(){pickType(a.getAttribute('data-type'))})});

  // quick date check on WhatsApp
  var occ=$$('#qOcc button'),qDate=$('#qDate');
  var now=new Date(),pad=function(v){return v<10?'0'+v:''+v};
  qDate.min=now.getFullYear()+'-'+pad(now.getMonth()+1)+'-'+pad(now.getDate());
  occ.forEach(function(b){b.addEventListener('click',function(){
    occ.forEach(function(x){x.classList.toggle('on',x===b);x.setAttribute('aria-pressed',x===b)});
  })});
  $('#qGo').addEventListener('click',function(){
    var b=$('#qOcc button.on');
    var msg='Hello Standard Event Planner, I want to check a date.\nOccasion: '+b.textContent+
      (qDate.value?'\nDate: '+qDate.value.split('-').reverse().join('-'):'');
    window.open('https://wa.me/923293098069?text='+encodeURIComponent(msg),'_blank','noopener');
  });

  // hide the floating WhatsApp button once the footer comes into view
  var wa=$('.wa'),foot=$('footer');
  if(wa&&foot&&'IntersectionObserver' in window){
    new IntersectionObserver(function(es){wa.style.visibility=es[0].isIntersecting?'hidden':''}).observe(foot);
  }

  // footer year (the booking form is handled by js/order.js)
  $('#yr').textContent=new Date().getFullYear();
})();