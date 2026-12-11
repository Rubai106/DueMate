"""Build the six-slide offline deck from captured RC2 screenshots (python-pptx and Pillow)."""
from io import BytesIO
from pathlib import Path
from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Inches, Pt

base = Path(__file__).resolve().parent
deck = Presentation()
deck.slide_width, deck.slide_height = Inches(13.33), Inches(7.5)
slides = [
    ("The retailer checks the bill", "৳40,000", "STAGE-250 begins with a balance the retailer can verify or dispute.", "retailer-360.png", (16, 0, 344, 280)),
    ("The shared limit refuses the request", "৳25,000 refused", "Two authorized relationships share a ৳50,000 weekly limit. Existing commitments leave ৳20,000 available. Staff see the refusal.", "capacity-refusal.png", (254, 6, 918, 207)),
    ("The retailer chooses the date", "৳20,000 promised", "The commitment reference records the amount and date. The bill still has ৳40,000 outstanding.", "agreement-receipt.png", (18, 265, 343, 603)),
    ("The owner allocates received cash", "৳5,000 allocated", "A lost response prompts a retry. One payment reference is issued for the allocation. The balance falls to ৳35,000.", "payment-receipt.png", (280, 270, 746, 545)),
    ("The retailer pauses collection", "৳35,000 on hold", "Staff see the hold in the queue. A subsequent commitment attempt is blocked.", "queue-hold.png", (255, 305, 1245, 530)),
    ("Can the workflow resolve real invoices?", "One permissioned pilot", "Compare eligible invoices across agreed baseline and pilot windows. Count verified allocations, staff time, disputes and wrong-party contacts. Ask the distributor for a dated price decision.", None, None),
]

def label(slide, x, y, w, h, text, size, color, bold=False):
    box=slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    box.text_frame.word_wrap=True
    p=box.text_frame.paragraphs[0]
    p.text=text
    p.font.name="Nirmala UI"
    p.font.size=Pt(size)
    p.font.bold=bold
    p.font.color.rgb=RGBColor.from_string(color)

for title, amount, description, screenshot, crop in slides:
    slide=deck.slides.add_slide(deck.slide_layouts[6])
    slide.background.fill.solid()
    slide.background.fill.fore_color.rgb=RGBColor.from_string("0D172A")
    label(slide,.55,.3,12,.45,"DueMate  /  Team SCREWERS  /  FinSphere",18,"8FE2CD")
    label(slide,.55,.95,12.1,.9,title,36,"FFFFFF",True)
    label(slide,.55,2.05,5.35,1.35,amount,39,"F4C857",True)
    label(slide,.55,3.58,5.35 if screenshot else 10,2.85,description,24,"EDF1F8")
    if screenshot:
        image=Image.open(base/"evidence"/screenshot).convert("RGB").crop(crop)
        scale=min(6.55/image.width,4/image.height)
        w,h=image.width*scale,image.height*scale
        stream=BytesIO()
        image.save(stream,format="PNG")
        stream.seek(0)
        slide.shapes.add_picture(stream,Inches(6.23+(6.55-w)/2),Inches(1.95+(4-h)/2),width=Inches(w),height=Inches(h))
    label(slide,.55,6.78,12.1,.44,"Local RC2 build   •   Synthetic retailer and distributor data",18,"B8C9DA")
    slide.notes_slide.notes_text_frame.text=description
deck.save(base/"DueMate-RC2.pptx")
