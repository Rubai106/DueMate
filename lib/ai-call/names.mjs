// A name typed in English, written in Bangla letters so the Bangla voice can
// say it. Common trade words and names come from a list; anything else is
// spelled by sound. Staff see the result before the call and can change it.
const WORDS = Object.fromEntries(`
store স্টোর|stores স্টোরস|shop শপ|traders ট্রেডার্স|trader ট্রেডার|trading ট্রেডিং|enterprise এন্টারপ্রাইজ|enterprises এন্টারপ্রাইজ|brothers ব্রাদার্স|bros ব্রাদার্স|sons সন্স|and অ্যান্ড|the দ্য
general জেনারেল|variety ভ্যারাইটি|varieties ভ্যারাইটিজ|departmental ডিপার্টমেন্টাল|department ডিপার্টমেন্ট|super সুপার|mart মার্ট|market মার্কেট|bazar বাজার|bazaar বাজার|grocery গ্রোসারি|corner কর্নার|house হাউজ|center সেন্টার|centre সেন্টার
distributor ডিস্ট্রিবিউটর|distributors ডিস্ট্রিবিউটরস|distribution ডিস্ট্রিবিউশন|agency এজেন্সি|agencies এজেন্সিজ|company কোম্পানি|co কোম্পানি|limited লিমিটেড|ltd লিমিটেড|corporation কর্পোরেশন|international ইন্টারন্যাশনাল|group গ্রুপ|foods ফুডস|food ফুড|products প্রোডাক্টস|supply সাপ্লাই|supplies সাপ্লাইজ|suppliers সাপ্লায়ার্স|wholesale হোলসেল|retail রিটেইল|pharmacy ফার্মেসি|medical মেডিকেল|confectionery কনফেকশনারি|bakery বেকারি|hotel হোটেল|restaurant রেস্টুরেন্ট|electronics ইলেকট্রনিক্স|telecom টেলিকম|cosmetics কসমেটিকস|fashion ফ্যাশন
new নিউ|old ওল্ড|modern মডার্ন|city সিটি|star স্টার|royal রয়্যাল|green গ্রিন|national ন্যাশনাল|sample স্যাম্পল|test টেস্ট|demo ডেমো|duemate ডিউমেট|messrs মেসার্স|ms মেসার্স|md মোহাম্মদ|mr মিস্টার|mrs মিসেস|haji হাজী|hazi হাজী|dhaka ঢাকা|chittagong চট্টগ্রাম|chattogram চট্টগ্রাম|sylhet সিলেট|khulna খুলনা|rajshahi রাজশাহী|barishal বরিশাল|barisal বরিশাল|rangpur রংপুর|mirpur মিরপুর|uttara উত্তরা|gulshan গুলশান|bangladesh বাংলাদেশ|bangla বাংলা
ma মা|babar বাবার|baba বাবা|mayer মায়ের|maer মায়ের|doa দোয়া|dowa দোয়া|bhai ভাই|bhandar ভান্ডার|vandar ভান্ডার|bitan বিতান|ghor ঘর|dokan দোকান|mudi মুদি|bismillah বিসমিল্লাহ|allah আল্লাহ|al আল|madina মদিনা|makkah মক্কা|janata জনতা|shapla শাপলা|rupali রূপালী|sonali সোনালী|padma পদ্মা|meghna মেঘনা|jamuna যমুনা|bondhu বন্ধু|bandhu বন্ধু|mitali মিতালি|bhuiyan ভূঁইয়া
rahim রহিম|karim করিম|salam সালাম|jamal জামাল|kamal কামাল|belal বেলাল|hasan হাসান|hassan হাসান|hossain হোসেন|hossen হোসেন|hussain হোসেন|rahman রহমান|islam ইসলাম|ahmed আহমেদ|ahmad আহমদ|ali আলী|khan খান|alam আলম|haque হক|hoque হক|haq হক|uddin উদ্দিন|miah মিয়া|mia মিয়া|molla মোল্লা|sarkar সরকার|sarker সরকার|chowdhury চৌধুরী|choudhury চৌধুরী|talukder তালুকদার|sheikh শেখ|shaikh শেখ|begum বেগম|akter আক্তার|akhter আক্তার|khatun খাতুন|mohammad মোহাম্মদ|muhammad মুহাম্মদ|mohammed মোহাম্মদ|abdul আব্দুল|abdur আব্দুর|abu আবু|nabil নাবিল|rahela রাহেলা|fatema ফাতেমা|ayesha আয়েশা|rashid রশিদ|faruk ফারুক|farooq ফারুক|anwar আনোয়ার|monir মনির|jahangir জাহাঙ্গীর|shahin শাহিন|sumon সুমন|rubel রুবেল|liton লিটন|babul বাবুল|das দাস|roy রায়|saha সাহা|paul পাল|ghosh ঘোষ|dutta দত্ত
`.trim().split(/[|\n]/).map((x) => { const [en, ...b] = x.split(" "); return [en, b.join(" ")]; }));
const LETTER = { a: "এ", b: "বি", c: "সি", d: "ডি", e: "ই", f: "এফ", g: "জি", h: "এইচ", i: "আই", j: "জে", k: "কে", l: "এল", m: "এম", n: "এন", o: "ও", p: "পি", q: "কিউ", r: "আর", s: "এস", t: "টি", u: "ইউ", v: "ভি", w: "ডব্লিউ", x: "এক্স", y: "ওয়াই", z: "জেড" };
const CONS = { chh: "ছ", kh: "খ", gh: "ঘ", ch: "চ", jh: "ঝ", th: "থ", dh: "ধ", ph: "ফ", bh: "ভ", sh: "শ", ng: "ং", ck: "ক", b: "ব", c: "ক", d: "দ", f: "ফ", g: "গ", h: "হ", j: "জ", k: "ক", l: "ল", m: "ম", n: "ন", p: "প", q: "ক", r: "র", s: "স", t: "ত", v: "ভ", w: "ও", x: "ক্স", z: "জ" };
// [on its own, after a consonant]
const VOWEL = { oo: ["উ", "ু"], ee: ["ই", "ি"], ou: ["ঔ", "ৌ"], ow: ["ঔ", "ৌ"], oi: ["ঐ", "ৈ"], ai: ["আই", "াই"], ay: ["আয়", "ায়"], ei: ["এই", "েই"], aa: ["আ", "া"], a: ["আ", "া"], i: ["ই", "ি"], u: ["উ", "ু"], e: ["এ", "ে"], o: ["ও", "ো"], y: ["ই", "ি"] };
function bySound(w) {
  w = w.replace(/([b-df-hj-np-tv-z])\1/g, "$1").replace(/qu(?=[aeio])/g, "q"); // Mollik, Sattar: one sound
  let out = "", prev = "", n = 0;
  for (let i = 0; i < w.length;) {
    const v = [2, 1].map((k) => w.slice(i, i + k)).find((x) => VOWEL[x]), glide = /[yw]/.test(w[i]) && /[aeiou]/.test(w[i + 1] ?? "");
    if (glide && !v?.[1]) { out += (w[i] === "w" ? "ওয়" : prev === "v" ? "য়" : "ইয়").normalize("NFC"); prev = "c"; n++; i++; continue; } // Wahid, Yasin, Sumaiya
    if (v) { out += VOWEL[v][prev === "c" ? 1 : 0]; prev = "v"; n++; i += v.length; continue; }
    const c = [3, 2, 1].map((k) => w.slice(i, i + k)).find((x) => CONS[x]); if (!c) { i++; continue; }
    if (prev === "c" && n === 0 && !out.endsWith("ং")) out += "্"; // Pr…, St…: together at the start
    out += CONS[c]; prev = c === "ng" || c === "w" ? "" : "c"; i += c.length;
  }
  return out;
}
/** Bangla stays as it is. Long numbers are left out: nobody says them in a name. */
export function banglaName(name) {
  const s = String(name ?? "").normalize("NFC").replace(/\bm\s*\/\s*s\b\.?/gi, " messrs ").replace(/&/g, " and ").replace(/['’]/g, "");
  const parts = s.match(/[\u0980-\u09e5\u09f0-\u09ff\u200c\u200d]+|[A-Za-z]+|[0-9০-৯]+/g) ?? [];
  return parts.map((p) => {
    if (/^[0-9০-৯]+$/.test(p)) return p.length > 3 ? "" : p.replace(/[0-9]/g, (d) => "০১২৩৪৫৬৭৮৯"[d]);
    if (!/^[A-Za-z]+$/.test(p)) return p;
    const w = p.toLowerCase();
    if (Object.hasOwn(WORDS, w)) return WORDS[w];
    return w.length === 1 || !/[aeiouy]/.test(w) || (p.length <= 3 && p === p.toUpperCase()) ? [...w].map((l) => LETTER[l]).join(" ") : bySound(w);
  }).filter(Boolean).join(" ").trim();
}
