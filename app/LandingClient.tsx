"use client";

import { useEffect } from "react";

// v0.12.0, §16 item 15: three.js loads ONCE, from the vendored local
// file (public/three.min.js, r149) — never from a CDN, so the demo
// never depends on an external host. The dead 13-coin tower component
// (app/CoinTower.tsx) is deleted; this single coin is the only 3D.
const THREE_LOCAL = "/three.min.js";

// Landing-page behaviour from the approved duemate-homepage artifact:
// scroll reveals, the hero card's pointer tilt, and the 3D gold taka coin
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
      camera.position.set(0, 0, 7.2);

      scene.add(new THREE.AmbientLight(0xffe9b0, 0.35));
      const key = new THREE.DirectionalLight(0xfff2c8, 0.9);
      key.position.set(3, 4, 5);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0xd9a441, 0.7);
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
        g.addColorStop(0, "#f7dd8e");
        g.addColorStop(0.55, "#d9a92f");
        g.addColorStop(1, "#9a7414");
        x.fillStyle = g;
        x.beginPath();
        x.arc(256, 256, 256, 0, 7);
        x.fill();
        x.strokeStyle = "rgba(122,92,13,.65)";
        x.lineWidth = 10;
        x.beginPath();
        x.arc(256, 256, 218, 0, 7);
        x.stroke();
        x.lineWidth = 3;
        x.beginPath();
        x.arc(256, 256, 196, 0, 7);
        x.stroke();
        x.fillStyle = "rgba(90,66,8,.8)";
        x.font = `700 250px ${hindFamily}`;
        x.textAlign = "center";
        x.textBaseline = "middle";
        x.fillText("৳", 256, 268);
      };
      drawFace();
      const face = new THREE.CanvasTexture(faceCanvas);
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
          })
          .catch(() => {
            /* keep the first draw */
          });
      }
      const sideMat = new THREE.MeshStandardMaterial({ color: 0xb8860b, metalness: 0.9, roughness: 0.38 });
      const faceMat = new THREE.MeshStandardMaterial({ map: face, metalness: 0.75, roughness: 0.34 });
      const coinGeo = new THREE.CylinderGeometry(1.55, 1.55, 0.22, 72);
      const coin = new THREE.Mesh(coinGeo, [sideMat, faceMat, faceMat]);
      coin.rotation.x = Math.PI / 2;

      const group = new THREE.Group();
      group.add(coin);
      const ringGeo = new THREE.TorusGeometry(1.55, 0.045, 12, 90);
      const ringMat = new THREE.MeshStandardMaterial({ color: 0xe9b949, metalness: 0.95, roughness: 0.25 });
      const r1 = new THREE.Mesh(ringGeo, ringMat);
      r1.position.z = 0.11;
      const r2 = new THREE.Mesh(ringGeo, ringMat);
      r2.position.z = -0.11;
      group.add(r1);
      group.add(r2);
      group.rotation.x = 0.42;
      scene.add(group);

      // Coin height (v0.11.13): the canvas is the full viewport and the
      // camera (42° FOV at z 7.2) sees 2.76 units of half-height at the
      // coin plane. The tilted, spinning rim leans toward the camera,
      // so perspective magnifies its top — hand math underestimates it.
      // Proven with the real three r128 projection (desktop 1920x900,
      // laptop, tablet, mobile, all spins and bob extremes): at the old
      // y of 1.35 the top reached NDC 1.144, i.e. clipped ~65px; at 1.0
      // it still reached 1.007, clipped ~3px. At 0.8 the worst case is
      // NDC 0.929 — clear by ~32px on desktop and ~96px on mobile —
      // while the coin centre still sits behind the headline.
      const COIN_Y = 0.8;

      const layout = () => {
        const w = window.innerWidth;
        const h = window.innerHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        group.position.y = COIN_Y;
        group.position.x = 0;
        const s = w < 640 ? 0.78 : 1;
        group.scale.set(s, s, s);
      };
      layout();
      window.addEventListener("resize", layout);

      let ticking = false;
      const onScroll = () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
          const y = window.scrollY || 0;
          // The coin belongs to the hero only (v0.11.11, review item 1):
          // fade it out fully once the user scrolls past the hero so it
          // never sits behind the section headings below.
          const opacity = Math.max(0, 1 - y / 700);
          canvas.style.opacity = String(opacity);
          canvas.style.visibility = opacity === 0 ? "hidden" : "visible";
          ticking = false;
        });
      };
      window.addEventListener("scroll", onScroll, { passive: true });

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
        window.removeEventListener("scroll", onScroll);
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
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
    />
  );
}
