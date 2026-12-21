// A static, procedurally lit surface with a small animated layer of network routes.
function noise(x: number, y: number) {
  function random(i: number, j: number) {
    let n = Math.imul(i, 374761393) + Math.imul(j, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  const i = Math.floor(x), j = Math.floor(y);
  const u = x-i, v = y-j;
  return (1-v)*((1-u)*random(i,j)+u*random(i+1,j)) + v*((1-u)*random(i,j+1)+u*random(i+1,j+1));
}

function landscape(w: number, h: number, curve: number) {
  const layer = document.createElement('canvas');
  layer.width = w;
  layer.height = h;
  const ctx = layer.getContext('2d')!;
  const pixels = ctx.createImageData(w,h);
  for (let i = 0; i < w; ++i) {
    const x = 2*i/w-1;
    const center = Math.exp(-x*x*4);
    const rim = .68 + curve*x*x;
    const sun = Math.exp(-Math.abs(x)*6);
    for (let j = 0; j < h; ++j) {
      const y = j/h;
      const d = y-rim;
      const grain = (Math.random()-.5)*4;
      let r=3, g=4, b=9;
      if (d < 0) {
        const bloom = Math.exp(d*6) * (.52+.48*center);
        const haze = Math.exp(d*20);
        const light = Math.exp(d*60)*(.25+center*.7);
        const white = Math.exp(d*360)*(.55+.45*center)+sun*Math.exp(d*25);
        r += 22*bloom + 34*haze + 40*light + 175*white;
        g += 44*bloom + 44*haze + 121*light + 155*white;
        b += 130*bloom + 125*haze + 158*light + 130*white;
      } else if (d < .3) {
        const z = Math.sqrt(d);
        const a = x*9/(1+z), c = z*36;
        const terrain = noise(a,c)*.42 + noise(a*3,c*3)*.28 + noise(a*8,c*8)*.18 + noise(a*23,c*23)*.12;
        const blue = Math.exp(-d*21)*(.55+.45*center)*(.18+terrain*terrain*1.9);
        const edge = Math.exp(-d*420);
        const lights = Math.pow(Math.max(0,terrain-.48)*2,3)*Math.random()*Math.exp(-d*14);
        r += 32*blue+175*edge+lights*1400;
        g += 97*blue+204*edge+lights*1600;
        b += 201*blue+210*edge+lights*1900;
      }
      const p = 4*(w*j+i);
      pixels.data[p]=r+grain;
      pixels.data[p+1]=g+grain;
      pixels.data[p+2]=b+grain;
      pixels.data[p+3]=255;
    }
  }
  ctx.putImageData(pixels,0,0);
  for (let n=0;n<w*.55;n++) {
    const u = Math.random(), v = Math.random();
    if (v > .67+curve*(2*u-1)**2 || (Math.abs(u-.5)<.27 && v<.55 && n%5)) continue;
    ctx.fillStyle = 'rgba(211,227,255,' + (.15+Math.random()*.63) + ')';
    ctx.beginPath();
    ctx.arc(u*w,v*h,Math.max(.55,Math.random()**4*h*.0015),0,Math.PI*2);
    ctx.fill();
  }
  return layer;
}

export function horizon(canvas: HTMLCanvasElement, control: HTMLButtonElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  let paused = preference.matches, visible = true, frame = 0, last = 0, time = 0;
  let layer: HTMLCanvasElement, w=0, h=0, curve=0, pointer=0, offset=0;
  const routes = [
    [.035,.32,.28], [.13,.48,.19], [.24,.61,.14], [.39,.82,.16],
    [.61,.94,.27], [.7,1.08,.32], [-.08,.21,.39], [.02,.16,.09], [.83,.98,.09]
  ];
  function draw() {
    if (!layer || !ctx) return;
    ctx.drawImage(layer,0,0);
    ctx.save();
    ctx.globalCompositeOperation='lighter';
    const glow = ctx.createRadialGradient(w*(.5+offset),h*.68,0,w*(.5+offset),h*.68,h*.24);
    glow.addColorStop(0,'#609bff65');
    glow.addColorStop(1,'#293fc100');
    ctx.fillStyle=glow;
    ctx.fillRect(0,h*.4,w,h*.6);
    const y = (x:number) => h*(.695+curve*(2*x-1)**2);
    routes.forEach(([a,b,lift],i) => {
      const top = (y(a)+y(b))/2-h*lift;
      const point = (t:number) => [w*(a+(b-a)*t),y(a)*(1-t)**2+2*top*t*(1-t)+y(b)*t*t] as const;
      ctx.beginPath();
      ctx.moveTo(w*a,y(a));
      ctx.quadraticCurveTo(w*(a+b)/2,top,w*b,y(b));
      ctx.lineWidth=Math.max(1,h*.00085);
      ctx.strokeStyle='rgba(152,194,255,.42)';
      ctx.stroke();
      const t = (time/(6800+i*310)+i*.41)%1;
      for (const s of [0,1,i%2 ? t : 1-t]) {
        const [x,v]=point(s);
        const size = Math.max(1.5,h*.002);
        ctx.fillStyle='#c1deff';
        ctx.shadowColor='#51baff';
        ctx.shadowBlur=size*5;
        ctx.beginPath();
        ctx.arc(x,v,size,0,Math.PI*2);
        ctx.fill();
        ctx.shadowBlur=0;
      }
    });
    ctx.restore();
  }
  function loop(now: number) {
    if (now-last >= 32) {
      time+=Math.min(50,now-last);
      last=now;
      offset+=(pointer-offset)*.065;
      draw();
    }
    frame=requestAnimationFrame(loop);
  }
  function update() {
    cancelAnimationFrame(frame);
    control.classList.toggle('play',paused);
    control.setAttribute('aria-label',paused?'Play animation':'Pause animation');
    if (visible && !paused && !document.hidden) frame=requestAnimationFrame(loop);
  }
  const resize = new ResizeObserver(() => {
    const scale = Math.min(devicePixelRatio, 2, 1920/canvas.clientWidth, 1400/canvas.clientHeight);
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    w=canvas.width=Math.round(canvas.clientWidth*scale);
    h=canvas.height=Math.round(canvas.clientHeight*scale);
    curve=Math.min(.24,.12*w/h);
    layer=landscape(w,h,curve);
    draw();
  });
  const observer = new IntersectionObserver(([entry]) => {visible=entry.isIntersecting;update();});
  const events = new AbortController();
  const options={signal:events.signal};
  control.hidden=false;
  control.addEventListener('click',()=>{paused=!paused;update();},options);
  preference.addEventListener('change',()=>{paused=preference.matches;update();},options);
  document.addEventListener('visibilitychange',update,options);
  canvas.parentElement!.addEventListener('pointermove',event=>{
    pointer=(event.clientX/canvas.clientWidth-.5)*.68;
  },options);
  canvas.parentElement!.addEventListener('pointerleave',()=>pointer=0,options);
  resize.observe(canvas);
  observer.observe(canvas);
  update();
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    observer.disconnect();
    events.abort();
  };
}
