"use client";

import { useEffect } from "react";

// v0.12.0, §16 item 15: three.js loads ONCE, from the vendored local
// file (public/three.min.js, r149) — never from a CDN, so the demo
// never depends on an external host. The dead 13-coin tower component
// (app/CoinTower.tsx) is deleted; this single coin is the only 3D.
const THREE_LOCAL = "/three.min.js";

// Landing-page behaviour: scroll reveals, the hero card's pointer
// tilt, and the 3D taka coin — deep green with a paper taka sign,
// beside the "A promise is not a payment" workflow (v0.28.0)
// (Three.js, with a static fallback coin when WebGL is unavailable).
// The coin cannot be verified spinning in the sandbox — WebGL is only
// exercised in a real browser.
export default function LandingClient() {
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // --- scroll reveals: content is visible by default; the rise plays once
    const items = document.querySelectorAll(".rv");
    if (reduced || !("IntersectionObserver" in window)) {
      items.forEach((el) => el.classList.add("in"));
    } else {
      const io = new IntersectionObserver(
        (entries) => {
          entries.forEach((e) => {
            if (e.isIntersecting) {
              e.target.classList.add("in");
              io.unobserve(e.target);
            }
          });
        },
        { threshold: 0.12 }
      );
      items.forEach((el) => io.observe(el));
    }

    // --- hero card tilt follows the pointer, desktop only
    const card = document.getElementById("figCard");
    const fine = window.matchMedia("(pointer: fine)").matches;
    let onMove: ((ev: PointerEvent) => void) | null = null;
    let onLeave: (() => void) | null = null;
    if (card && fine && !reduced) {
      const stage = card.parentElement;
      onMove = (ev: PointerEvent) => {
        const r = card.getBoundingClientRect();
        const x = (ev.clientX - r.left) / r.width - 0.5;
        const y = (ev.clientY - r.top) / r.height - 0.5;
        card.style.transform = `rotateX(${7 - y * 5}deg) rotateY(${x * 5}deg)`;
      };
      onLeave = () => {
        card.style.transform = "rotateX(7deg)";
      };
      stage?.addEventListener("pointermove", onMove);
      stage?.addEventListener("pointerleave", onLeave);
    }

    // --- 3D coin
    let raf = 0;
    let renderer: any = null;
    let disposed = false;
    let coinCleanup: (() => void) | null = null;
    const fail = () => document.body.classList.add("no-webgl");

    const initCoin = () => {
      const THREE = (window as any).THREE;
      if (!THREE) {
        fail();
        return;
      }
      const canvas = document.getElementById("gl") as HTMLCanvasElement | null;
      if (!canvas) {
        fail();
        return;
      }
      try {
        renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
      } catch {
        fail();
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
      camera.position.set(0, 0, 4.9);

      scene.add(new THREE.AmbientLight(0xf7f4ec, 0.55));
      const key = new THREE.DirectionalLight(0xffffff, 0.9);
      key.position.set(3, 4, 5);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0xdcebe0, 0.7);
      rim.position.set(-4, -2, 3);
      scene.add(rim);

      const faceCanvas = document.createElement("canvas");
      faceCanvas.width = faceCanvas.height = 512;
      // Hind Siliguri comes from next/font/google (v0.11.15) — its
      // family name is hashed, so read it from the
      // --font-hind-siliguri variable on <html> (set in layout.tsx).
      const hindFamily =
        getComputedStyle(document.documentElement)
          .getPropertyValue("--font-hind-siliguri")
          .trim() || "'Hind Siliguri', sans-serif";
      const drawFace = () => {
        const c = faceCanvas;
        const x = c.getContext("2d")!;
        const g = x.createRadialGradient(190, 170, 40, 256, 256, 260);
        g.addColorStop(0, "#2e7d52");
        g.addColorStop(0.55, "#136a4f");
        g.addColorStop(1, "#0d3b2d");
        x.fillStyle = g;
        x.beginPath();
        x.arc(256, 256, 256, 0, 7);
        x.fill();
        x.strokeStyle = "rgba(220,235,224,.65)";
        x.lineWidth = 10;
        x.beginPath();
        x.arc(256, 256, 218, 0, 7);
        x.stroke();
        x.lineWidth = 3;
        x.beginPath();
        x.arc(256, 256, 196, 0, 7);
        x.stroke();
        x.fillStyle = "#f4f6f5";
        x.font = `700 250px ${hindFamily}`;
        x.textAlign = "center";
        x.textBaseline = "middle";
        x.fillText("৳", 256, 268);
      };
      drawFace();
      const face = new THREE.CanvasTexture(faceCanvas);
      // v0.28.0: a cylinder's cap maps the picture a quarter turn round, so the
      // taka sign lay on its side. Turn it back upright (both faces).
      face.center.set(0.5, 0.5);
      face.rotation = Math.PI / 2;
      // The ৳ on the coin face uses Hind Siliguri (v0.11.15) — load
      // that face explicitly and redraw once it is ready, so the coin
      // does not keep a system-font fallback glyph if init ran before
      // the webfont finished loading. If the load fails, the first
      // draw stands. The family name is hashed by next/font, so load
      // the first entry of the --font-hind-siliguri stack.
      if (document.fonts?.load) {
        void document.fonts
          .load(`700 250px ${hindFamily.split(",")[0].trim()}`, "৳")
          .then(() => {
            drawFace();
            face.needsUpdate = true;
            if (reduced && !disposed) renderer.render(scene, camera);
          })
          .catch(() => {
            /* keep the first draw */
          });
      }
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x123524, metalness: 0.35, roughness: 0.45 });
      const faceMat = new THREE.MeshStandardMaterial({ map: face, metalness: 0.25, roughness: 0.42 });
      const coinGeo = new THREE.CylinderGeometry(1.55, 1.55, 0.22, 72);
      const coin = new THREE.Mesh(coinGeo, [sideMat, faceMat, faceMat]);
      coin.rotation.x = Math.PI / 2;

      const group = new THREE.Group();
      group.add(coin);
      const ringGeo = new THREE.TorusGeometry(1.55, 0.045, 12, 90);
      const ringMat = new THREE.MeshStandardMaterial({ color: 0xb9d6c2, metalness: 0.6, roughness: 0.3 });
      const r1 = new THREE.Mesh(ringGeo, ringMat);
      r1.position.z = 0.11;
      const r2 = new THREE.Mesh(ringGeo, ringMat);
      r2.position.z = -0.11;
      group.add(r1);
      group.add(r2);
      group.rotation.x = 0.42;
      scene.add(group);

      // The coin sits in the hero flow in its own 140px canvas
      // (design apply, Dec 2026) — it scrolls away with the hero,
      // so there is no scroll fade and no viewport math. Camera at
      // z 4.9 with a 42° FOV frames the tilted coin inside the
      // square canvas at every spin angle.
      const COIN_Y = 0;
      // v0.28.0: with reduced motion there is no frame loop, so the one still
      // picture is redrawn after a resize, a late webfont, or coming into view
      // (setSize clears the canvas and the coin used to vanish).
      const still = () => { if (!disposed) renderer.render(scene, camera); };

      const layout = () => {
        const w = canvas.clientWidth || 140;
        const h = canvas.clientHeight || 140;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        group.position.y = COIN_Y;
        group.position.x = 0;
        group.scale.set(1, 1, 1);
        if (reduced) still();
      };
      layout();
      window.addEventListener("resize", layout);

      const clock = new THREE.Clock();
      // v0.12.0, §16 item 15(c): pause rendering when the coin is
      // offscreen or the tab is hidden — the old loop rendered
      // unconditionally even scrolled-past or in a background tab.
      // The frame loop keeps its RAF slot (cheap) but skips the GPU
      // render and the animation advance while not visible.
      let inView = true;
      let io: IntersectionObserver | null = null;
      if ("IntersectionObserver" in window) {
        io = new IntersectionObserver(
          (entries) => {
            inView = entries[0]?.isIntersecting ?? true;
            if (reduced && inView) still();
          },
          { threshold: 0 }
        );
        io.observe(canvas);
      }
      const frame = () => {
        if (disposed) return;
        if (!document.hidden && inView) {
          const t = clock.getElapsedTime();
          group.rotation.y = t * 0.45;
          group.position.y = COIN_Y + Math.sin(t * 0.6) * 0.07;
          renderer.render(scene, camera);
        }
        if (!reduced) raf = requestAnimationFrame(frame);
      };
      frame();

      coinCleanup = () => {
        window.removeEventListener("resize", layout);
        io?.disconnect();
      };
    };

    const loadThree = () => {
      if ((window as any).THREE) {
        initCoin();
        return;
      }
      const script = document.createElement("script");
      // Vendored local file (v0.12.0, §16 item 15b) — no CDN. A load
      // timeout shows the static fallback instead of waiting forever:
      // the old CDN load had no timeout at all.
      script.src = THREE_LOCAL;
      script.async = true;
      const timer = window.setTimeout(() => {
        script.remove();
        fail();
      }, 5000);
      script.onload = () => {
        window.clearTimeout(timer);
        initCoin();
      };
      script.onerror = () => {
        window.clearTimeout(timer);
        fail();
      };
      document.head.appendChild(script);
    };
    loadThree();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      if (onMove || onLeave) {
        const stage = card?.parentElement;
        if (onMove) stage?.removeEventListener("pointermove", onMove);
        if (onLeave) stage?.removeEventListener("pointerleave", onLeave);
      }
      coinCleanup?.();
      try {
        renderer?.dispose?.();
      } catch {
        /* already gone */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <canvas
      id="gl"
      aria-hidden="true"
      className="pointer-events-none mx-auto block h-[140px] w-[140px]"
    />
  );
}
