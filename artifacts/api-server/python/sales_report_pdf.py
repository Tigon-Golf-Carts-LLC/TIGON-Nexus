"""Render saved sales analysis only. No network, tools or model execution."""
import io
import json
import re
import sys
from html import escape
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer

data = json.load(sys.stdin)
styles = getSampleStyleSheet()
buffer = io.BytesIO()
story = [
    Paragraph("TIGON NEXUS | AI Sales Team", styles["Title"]),
    Paragraph(escape(str(data["target"])), styles["Heading2"]),
    Paragraph(escape(str(data["createdAt"])), styles["Normal"]),
    Spacer(1, 0.18 * inch),
]
# Escaping forbids model/user markup from becoming ReportLab tags or file URLs.
for line in str(data["report"])[:100000].splitlines():
    line = line.strip()
    if not line:
        story.append(Spacer(1, 0.08 * inch))
        continue
    heading = line.startswith("#")
    text = escape(re.sub(r"^#{1,6}\s*", "", line))
    story.append(Paragraph(text, styles["Heading2"] if heading else styles["BodyText"]))

def footer(canvas, document):
    canvas.setFillColor(colors.grey)
    canvas.setFont("Helvetica", 8)
    canvas.drawString(0.65 * inch, 0.4 * inch, "AI-assisted draft. Verify claims before customer use.")
    canvas.drawRightString(7.6 * inch, 0.4 * inch, str(document.page))

SimpleDocTemplate(buffer, topMargin=0.6*inch, bottomMargin=0.65*inch,
                  leftMargin=0.65*inch, rightMargin=0.65*inch).build(story, onFirstPage=footer, onLaterPages=footer)
sys.stdout.buffer.write(buffer.getvalue())
