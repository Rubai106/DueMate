"""Build the six-slide RC4 deck (python-pptx + Pillow) from verified local screenshots.

Every figure on a slide is traceable to a file in CONGRESS/rc4 or CONGRESS/rc2/evidence.
Run: python3 CONGRESS/rc4/build-deck.py
"""
from io import BytesIO
from pathlib import Path
from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Inches, Pt

base = Path(__file__).resolve().parent
rc2 = base.parent / "rc2" / "evidence"
shots = base / "evidence" / "screens"
deck = Presentation()
deck.slide_width, deck.slide_height = Inches(13.33), Inches(7.5)

NAVY, GOLD, WHITE, MUTED, TEAL = "070D1D", "E9B949", "FFFFFF", "B8C9DA", "8FE2CD"


def label(slide, x, y, w, h, text, size, color, bold=False):
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = box.text_frame
    tf.word_wrap = True
    for i, line in enumerate(text.split("\n")):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.text = line
        p.font.name = "Nirmala UI"
        p.font.size = Pt(size)
        p.font.bold = bold
        p.font.color.rgb = RGBColor.from_string(color)
        p.space_after = Pt(6)


def picture(slide, path, crop=None, box=(6.4, 1.6, 6.4, 4.9)):
    image = Image.open(path).convert("RGB")
    if crop:
        image = image.crop(crop)
    x, y, bw, bh = box
    scale = min(bw / image.width, bh / image.height)
    w, h = image.width * scale, image.height * scale
    stream = BytesIO()
    image.save(stream, format="PNG")
    stream.seek(0)
    slide.shapes.add_picture(stream, Inches(x + (bw - w) / 2), Inches(y + (bh - h) / 2), width=Inches(w), height=Inches(h))


slides = [
    {
        "title": "One balance, two memories",
        "headline": "Distributor ↔ retailer",
        "body": "Distributors in Bangladesh supply shops on credit and chase overdue invoices by phone and khata.\n"
                "The two sides often remember different amounts. DueMate gives both one record: the retailer opens a "
                "one-time link and checks the original invoice, verified payments and the remaining balance, in Bangla or English.",
        "image": (shots / "retailer-en-360.png", (0, 0, 360, 520)),
        "notes": "Problem and users. Screenshot: local v0.21.1 build, demo seed, 360 px.",
    },
    {
        "title": "The retailer sets the terms",
        "headline": "৳25,000 refused · ৳20,000 agreed",
        "body": "The retailer proposes an amount and a date. DueMate reads it back before anything is recorded.\n"
                "A commitment above the weekly limit the retailer set for themselves is refused, and staff never see the limit. "
                "Confirm, dispute, decline and ask-for-a-person are always one tap away.",
        "image": (rc2 / "capacity-refusal.png", (254, 6, 918, 207)),
        "notes": "Demo beat from CONGRESS/lock-refusal-demo.md; screenshot from the RC2 browser rehearsal.",
    },
    {
        "title": "A promise is not a payment",
        "headline": "Pending ≠ verified",
        "body": "Cash a collector reports stays pending until the owner confirms it. Demo payments and write-offs never count as money.\n"
                "Old payment records are reviewed by the owner and corrected by append-only decisions; reopening asks the "
                "retailer to re-confirm only the unverified remainder.",
        "image": (rc2 / "payment-receipt.png", (280, 270, 746, 545)),
        "notes": "Financial invariants: tests/historical-reconciliation-0210.test.ts and tests/financial-invariants-0211.test.ts.",
    },
    {
        "title": "AI where it helps, code where money is",
        "headline": "0 unsafe acceptances*",
        "body": "Bangla AI phrases clarifying questions. Amounts, dates and every authorisation come from deterministic code; "
                "the model can never record a commitment.\n"
                "*On a 60-case SYNTHETIC stress set written by an AI (not independent, not held-out): before fixes 3 unsafe "
                "acceptances, after fixes 0. An independent Bangla held-out review is the next step. "
                "Typed negotiation needs no paid model call.",
        "image": None,
        "notes": "Evidence: CONGRESS/rc4/evidence/synthetic-eval-*.json; cost: CONGRESS/rc4/cost-per-resolution.md.",
    },
    {
        "title": "Self-service, with a human gate",
        "headline": "30 days · 20 shops · 100 invoices",
        "body": "Distributors start a free trial themselves; limits are enforced by the server.\n"
                "No SMS codes: the mobile number is marked unverified until the platform admin records how the owner was "
                "verified. Only then do AI negotiation and bKash links unlock. Every decision is audited.",
        "image": (shots / "platform-approve-form-1280.png", None),
        "notes": "Security fixes S1–S8: CONGRESS/rc4/security-report.md.",
    },
    {
        "title": "Where we are, honestly",
        "headline": "Pilot distributors wanted",
        "body": "Others (e.g. KarbarX) already offer Bangla calls and promise dates. DueMate focuses on the promise-to-payment step.\n"
                "Verified: software, 58 browser checks, financial and tenant-isolation tests.\n"
                "Not yet: distributor price responses, a pilot, independent Bangla review. Price is not set.",
        "image": None,
        "notes": "Scorecard: CONGRESS/rc4/scorecard.md. Competitors: CONGRESS/rc4/competitor-matrix.md.",
    },
]

for s in slides:
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    slide.background.fill.solid()
    slide.background.fill.fore_color.rgb = RGBColor.from_string(NAVY)
    label(slide, .55, .3, 12, .45, "DueMate  /  Team SCREWERS  /  FinSphere", 16, TEAL)
    label(slide, .55, .85, 12.2, .9, s["title"], 36, WHITE, True)
    wide = s["image"] is None
    label(slide, .55, 1.85, 12 if wide else 5.6, 1.3, s["headline"], 32 if wide else 26, GOLD, True)
    label(slide, .55, 3.35, 12 if wide else 5.6, 3.4, s["body"], 20 if wide else 17, "EDF1F8")
    if s["image"]:
        path, crop = s["image"]
        picture(slide, path, crop)
    label(slide, .55, 6.85, 12.2, .4, "Local v0.21.1 build  •  synthetic demo data only  •  no real retailers", 14, MUTED)
    slide.notes_slide.notes_text_frame.text = s["notes"]

deck.save(base / "DueMate-RC4.pptx")
print("saved", base / "DueMate-RC4.pptx")
