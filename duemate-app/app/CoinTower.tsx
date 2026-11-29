"use client";
import { useEffect, useRef } from "react";
import Script from "next/script";

// The one 3D job of the page: a tower of gold taka coins, center-stage.
// Scroll dollies the camera and turns the tower. If WebGL or the library
// fails, the canvas simply never appears — the hero text stands on the
// CSS gradient fallback.
export default function CoinTower() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const started = useRef(false);
  const cleanupRef = useRef<(() => void) | undefined>(undefined);

  function init() {
    if (started.current) return;
    // three.min.js is loaded as a classic script (public/three.min.js);
    // it is intentionally not an npm dependency, so it is typed loosely.
    const THREE = (window as unknown as { THREE?: any }).THREE;
    const canvas = canvasRef.current;
    if (!THREE || !canvas) return;
    started.current = true;

    let renderer: any;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
    camera.position.set(0, 0.4, 8.6);

    // Image-based lighting from a tiny procedural room (same trick as the
    // concept page) so the gold actually reflects.
    {
      const s = new THREE.Scene();
      const room = new THREE.Mesh(
        new THREE.BoxGeometry(24, 24, 24),
        new THREE.MeshBasicMaterial({ side: THREE.BackSide })
      );
      room.material.color.setRGB(0.04, 0.06, 0.12);
      s.add(room);
      const panel = (
        w: number, h: number, c: [number, number, number],
        x: number, y: number, z: number, rx: number, ry: number
      ) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial());
        m.material.color.setRGB(c[0], c[1], c[2]);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, 0);
        s.add(m);
      };
      panel(10, 6, [2.6, 2.0, 0.7], 0, 11.9, 0, Math.PI / 2, 0);
      panel(8, 10, [0.4, 0.7, 1.6], -11.9, 2, 0, 0, Math.PI / 2);
      panel(8, 10, [1.8, 1.2, 0.3], 11.9, 1, 0, 0, -Math.PI / 2);
      const pm = new THREE.PMREMGenerator(renderer);
      scene.environment = pm.fromScene(s, 0.08).texture;
      pm.dispose();
    }

    const group = new THREE.Group();
    group.position.y = 1.25;
    group.scale.setScalar(0.82);
    scene.add(group);

    const gold = new THREE.MeshStandardMaterial({
      color: 0xd9a441, roughness: 0.28, metalness: 0.95,
    });
    const goldDark = new THREE.MeshStandardMaterial({
      color: 0xb9862f, roughness: 0.36, metalness: 0.95,
    });
    const coinGeo = new THREE.CylinderGeometry(1.05, 1.05, 0.15, 44);

    // Main tower: 13 coins, deterministic slight offsets so it feels stacked by hand.
    const offsets = [0, 0.05, -0.04, 0.07, -0.06, 0.03, -0.02, 0.06, -0.05, 0.04, -0.03, 0.02, 0];
    offsets.forEach((ox, i) => {
      const c = new THREE.Mesh(coinGeo, i % 3 === 2 ? goldDark : gold);
      c.position.set(ox, -1.15 + i * 0.165, (i % 4) * 0.02 - 0.03);
      c.rotation.y = i * 0.55;
      group.add(c);
    });
    // Side stack: 5 coins.
    for (let i = 0; i < 5; i++) {
      const c = new THREE.Mesh(coinGeo, i % 2 ? goldDark : gold);
      c.position.set(1.75, -1.15 + i * 0.165, -0.35);
      c.rotation.y = i * 0.8 + 0.4;
      c.scale.setScalar(0.82);
      group.add(c);
    }
    // Orbiting coins.
    const orbiters: any[] = [];
    for (let i = 0; i < 6; i++) {
      const c = new THREE.Mesh(coinGeo, gold);
      c.scale.setScalar(0.34);
      c.userData.a = (i / 6) * Math.PI * 2;
      group.add(c);
      orbiters.push(c);
    }
    // Dust particles.
    {
      const N = 200;
      const pos = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 13;
        pos[i * 3 + 1] = (Math.random() - 0.5) * 8;
        pos[i * 3 + 2] = -2.5 - Math.random() * 4;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      scene.add(
        new THREE.Points(
          g,
          new THREE.PointsMaterial({ color: 0xd9a441, size: 0.04, transparent: true, opacity: 0.55 })
        )
      );
    }

    const key = new THREE.DirectionalLight(0xffffff, 1.3);
    key.position.set(4, 6, 6);
    scene.add(key);
    scene.add(new THREE.AmbientLight(0x33415e, 1.1));

    function fit() {
      const el = canvasRef.current;
      if (!el) return;
      const w = el.clientWidth || window.innerWidth;
      const h = el.clientHeight || 520;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    fit();
    window.addEventListener("resize", fit);

    let visible = true;
    const onVis = () => (visible = !document.hidden);
    document.addEventListener("visibilitychange", onVis);

    const clock = new THREE.Clock();
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!visible) return;
      const t = clock.getElapsedTime();
      const sy = window.scrollY;
      group.rotation.y = t * 0.25 + sy * 0.0009;
      group.rotation.x = Math.sin(t * 0.3) * 0.05;
      camera.position.z = 8.6 - Math.min(sy * 0.0005, 0.9);
      camera.lookAt(0, 0.6, 0);
      orbiters.forEach((c, i) => {
        const a = c.userData.a + t * (0.3 + i * 0.015);
        c.position.set(Math.cos(a) * 2.45, Math.sin(a * 1.4) * 0.55 - 0.1, Math.sin(a) * 1.05);
        c.rotation.set(t * 0.9 + i, t * 0.7, 0);
      });
      renderer.render(scene, camera);
    };
    tick();

    const cleanup = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fit);
      document.removeEventListener("visibilitychange", onVis);
      renderer.dispose();
    };
    cleanupRef.current = cleanup;
    return cleanup;
  }

  useEffect(() => {
    // If the script loaded before hydration, start immediately.
    if ((window as unknown as { THREE?: unknown }).THREE) init();
    // Cancel the animation loop and listeners on unmount — init()'s
    // cleanup used to be returned to nobody.
    return () => cleanupRef.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <Script src="/three.min.js" strategy="afterInteractive" onLoad={init} />
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 h-full w-full opacity-90"
      />
    </>
  );
}
