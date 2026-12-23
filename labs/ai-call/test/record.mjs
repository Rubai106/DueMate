// Films one call for the day the network fails. The frames are real pictures
// of DueMate and the sound is what the calling server carried, but the
// "retailer" is the simulated phone, and the label in the film always says so.
// Never used with a person's voice.
import fs from "node:fs"; import path from "node:path"; import { RUN } from "../src/paths.mjs";
const LABEL = "RECORDING · invented shop · simulated phone · both voices are computers";
export async function startFilm(agent) {
  await agent.evaluate((label) => {
    /* global ctx, out, far, MediaStream, createImageBitmap, FileReader */
    const cv = document.createElement("canvas"); cv.width = 1280; cv.height = 760; const g = cv.getContext("2d"), mix = ctx.createMediaStreamDestination(); let img = null, joined = null;
    ctx.createMediaStreamSource(out.stream).connect(mix);
    const tick = setInterval(() => {
      if (far && far !== joined) { joined = far; ctx.createMediaStreamSource(new MediaStream([far])).connect(mix); }
      g.fillStyle = "#fff"; g.fillRect(0, 0, 1280, 760); if (img) { const k = Math.min(1280 / img.width, 720 / img.height); g.drawImage(img, (1280 - img.width * k) / 2, 40, img.width * k, img.height * k); }
      g.fillStyle = "#7c1f15"; g.fillRect(0, 0, 1280, 40); g.fillStyle = "#fff"; g.font = "bold 20px sans-serif"; g.fillText(label, 16, 27);
    }, 100);
    const parts = [], rec = new MediaRecorder(new MediaStream([...cv.captureStream(10).getTracks(), ...mix.stream.getTracks()]), { mimeType: "video/webm;codecs=vp8,opus", videoBitsPerSecond: 2_000_000 });
    rec.ondataavailable = (e) => parts.push(e.data); rec.start(1000);
    window.film = { frame: async (b64) => { img = await createImageBitmap(await (await fetch("data:image/jpeg;base64," + b64)).blob()); },
      stop: () => new Promise((done) => { rec.onstop = () => { clearInterval(tick); const f = new FileReader(); f.onload = () => done(f.result.split(",")[1]); f.readAsDataURL(new Blob(parts)); }; rec.stop(); }) };
  }, LABEL);
  let page = null, on = true;
  const loop = (async () => { while (on) { if (page) await page.screenshot({ type: "jpeg", quality: 80 }).then((b) => agent.evaluate((x) => window.film.frame(x), b.toString("base64"))).catch(() => {}); await new Promise((k) => setTimeout(k, 150)); } })();
  return { show: (p) => { page = p; }, stop: async () => {
    on = false; await loop; const dir = path.join(RUN, "recording"); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "duemate-ai-call-RECORDING.webm"); fs.writeFileSync(file, Buffer.from(await agent.evaluate(() => window.film.stop()), "base64")); return file;
  } };
}
