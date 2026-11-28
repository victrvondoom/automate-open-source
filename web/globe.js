// Dotted globe with great-circle arcs from "you" to the things Meridian connects you to.
// Orthographic projection by hand: no libraries. Land dots come from web/land.json (Natural Earth, sampled).
const HUB = { lon: 78, lat: 20 };
const TARGETS = [
  { label: 'Matched project', lon: -0.1, lat: 51.5, side: 'left' },
  { label: 'Mentor session', lon: 55.3, lat: 25.2, side: 'left' },
  { label: 'Mission', lon: 139.7, lat: 35.7, side: 'right' },
  { label: 'Project room', lon: 103.8, lat: 1.3, side: 'right' },
  { label: 'Verified profile', lon: 151.2, lat: -33.9, side: 'right' },
];
const rad = Math.PI / 180;
const vec = (lon, lat) => [Math.cos(lat * rad) * Math.sin(lon * rad), Math.sin(lat * rad), Math.cos(lat * rad) * Math.cos(lon * rad)];

function slerp(a, b, t) {
  const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const om = Math.acos(dot);
  const s = Math.sin(om) || 1;
  const k1 = Math.sin((1 - t) * om) / s;
  const k2 = Math.sin(t * om) / s;
  return [a[0] * k1 + b[0] * k2, a[1] * k1 + b[1] * k2, a[2] * k1 + b[2] * k2];
}

export async function mountGlobe(host, onLeave) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = document.createElement('canvas');
  canvas.className = 'globe-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const labels = document.createElement('div');
  labels.className = 'globe-labels';
  host.append(canvas, labels);
  const ctx = canvas.getContext('2d');

  const flat = await fetch('/land.json').then((r) => r.json()).catch(() => []);
  const dots = [];
  for (let i = 0; i < flat.length; i += 2) dots.push(vec(flat[i], flat[i + 1]));

  const hub = vec(HUB.lon, HUB.lat);
  const arcs = TARGETS.map((t) => {
    const end = vec(t.lon, t.lat);
    const pts = [];
    for (let i = 0; i <= 48; i++) {
      const u = i / 48;
      const p = slerp(hub, end, u);
      const lift = 1 + 0.22 * Math.sin(Math.PI * u);
      pts.push([p[0] * lift, p[1] * lift, p[2] * lift]);
    }
    return { t, end, pts, phase: Math.random() };
  });

  const pills = [];
  const mkPill = (text, cls) => {
    const el = document.createElement('span');
    el.className = `pill ${cls}`;
    el.textContent = text;
    labels.append(el);
    return el;
  };
  const hubPill = mkPill('You', 'pill-hub');
  for (const a of arcs) pills.push(mkPill(a.t.label, 'pill-target'));

  let w = 0, h = 0, dpr = 1;
  const resize = () => {
    const r = host.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = r.width; h = r.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    draw(performance.now());
  };

  // view state; drag offsets ease back to zero so labels stay readable
  let dragYaw = 0, dragPitch = 0, dragging = false, lastX = 0, lastY = 0;
  canvas.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dragYaw += (e.clientX - lastX) * 0.006;
    dragPitch = Math.max(-0.7, Math.min(0.7, dragPitch + (e.clientY - lastY) * 0.006));
    lastX = e.clientX; lastY = e.clientY;
    if (reduced) draw(performance.now());
  });
  const release = () => { dragging = false; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  function project(p, cy, sy, cp, sp, R, cx0, cy0) {
    const x1 = p[0] * cy + p[2] * sy;
    const z1 = -p[0] * sy + p[2] * cy;
    const y2 = p[1] * cp - z1 * sp;
    const z2 = p[1] * sp + z1 * cp;
    return [cx0 + R * x1, cy0 - R * y2, z2];
  }

  function draw(now) {
    if (!w) return;
    if (!dragging) { dragYaw *= 0.94; dragPitch *= 0.94; }
    const wobble = reduced ? 0 : Math.sin(now * 0.00022) * 0.42;
    const yaw = -HUB.lon * rad + wobble + dragYaw - 0.1;
    const pitch = HUB.lat * rad - 0.12 + dragPitch;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const R = Math.min(w, h) * 0.4;
    const cx0 = w / 2, cy0 = h / 2;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // body
    const body = ctx.createRadialGradient(cx0 - R * 0.35, cy0 - R * 0.4, R * 0.1, cx0, cy0, R * 1.02);
    body.addColorStop(0, '#0a1230'); body.addColorStop(0.7, '#04070f'); body.addColorStop(1, '#010206');
    ctx.save();
    ctx.shadowColor = 'rgba(70,110,255,.45)'; ctx.shadowBlur = R * 0.28;
    ctx.beginPath(); ctx.arc(cx0, cy0, R, 0, Math.PI * 2); ctx.fillStyle = body; ctx.fill();
    ctx.restore();

    // land dots
    for (const d of dots) {
      const [x, y, z] = project(d, cy, sy, cp, sp, R, cx0, cy0);
      if (z <= 0) continue;
      ctx.globalAlpha = 0.18 + 0.72 * Math.pow(z, 0.8);
      ctx.fillStyle = '#b9c7ea';
      ctx.fillRect(x - 0.7, y - 0.7, 1.4 + z * 0.5, 1.4 + z * 0.5);
    }
    ctx.globalAlpha = 1;

    // arcs
    const hubS = project(hub, cy, sy, cp, sp, R, cx0, cy0);
    arcs.forEach((a, i) => {
      ctx.beginPath();
      let started = false;
      for (const p of a.pts) {
        const [x, y, z] = project(p, cy, sy, cp, sp, R, cx0, cy0);
        if (z <= 0.1) { started = false; continue; }
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = '#ff6a1f'; ctx.lineWidth = 1.8; ctx.shadowColor = 'rgba(255,106,31,.6)'; ctx.shadowBlur = 8; ctx.stroke(); ctx.shadowBlur = 0;

      // a slow pulse travelling hub -> target
      if (!reduced) {
        const u = ((now * 0.00009 + a.phase) % 1);
        const p = a.pts[Math.min(a.pts.length - 1, Math.floor(u * a.pts.length))];
        const [px, py, pz] = project(p, cy, sy, cp, sp, R, cx0, cy0);
        if (pz > 0.1) { ctx.beginPath(); ctx.arc(px, py, 2.6, 0, 7); ctx.fillStyle = '#ffd2b8'; ctx.fill(); }
      }

      const [ex, ey, ez] = project(a.end, cy, sy, cp, sp, R, cx0, cy0);
      const pill = pills[i];
      const visible = ez > 0.22;
      pill.style.opacity = visible ? '1' : '0';
      const pw = pill.offsetWidth || 96;
      const px0 = a.t.side === 'left' ? ex - 14 - pw : ex + 14;
      pill.style.transform = `translate(${Math.max(4, Math.min(w - pw - 4, px0))}px, ${Math.max(16, Math.min(h - 16, ey))}px) translate(0, -50%)`;
      if (ez > 0.05) { ctx.beginPath(); ctx.arc(ex, ey, 5, 0, 7); ctx.fillStyle = '#ff6a1f'; ctx.fill(); }
    });

    // hub
    if (hubS[2] > 0) {
      const pulse = reduced ? 0 : (now * 0.0012) % 1;
      ctx.beginPath(); ctx.arc(hubS[0], hubS[1], 9 + pulse * 22, 0, 7); ctx.strokeStyle = `rgba(255,106,31,${0.5 * (1 - pulse)})`; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(hubS[0], hubS[1], 8, 0, 7); ctx.fillStyle = '#ff6a1f'; ctx.fill();
    }
    hubPill.style.opacity = hubS[2] > 0.22 ? '1' : '0';
    hubPill.style.transform = `translate(${Math.max(4, Math.min(w - hubPill.offsetWidth - 4, hubS[0] - hubPill.offsetWidth / 2))}px, ${hubS[1] + 18}px)`;
  }

  let raf = 0;
  let onScreen = true;
  const loop = (now) => { draw(now); raf = requestAnimationFrame(loop); };
  const start = () => { if (!raf && !reduced && onScreen && !document.hidden) raf = requestAnimationFrame(loop); };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };

  const ro = new ResizeObserver(resize);
  ro.observe(host);
  const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; onScreen ? start() : stop(); });
  io.observe(host);
  const vis = () => (document.hidden ? stop() : start());
  document.addEventListener('visibilitychange', vis);

  resize();
  start();
  onLeave(() => { stop(); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', vis); });
  return { dots: dots.length };
}
