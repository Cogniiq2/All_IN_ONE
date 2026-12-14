"""Galerie 26 — conversation with Milan Marin: one source, two outputs.

    python3 deliverables/Galerie-26-Artist-Conversation/source/build.py
    node    deliverables/Galerie-26-Artist-Conversation/source/render.cjs

Writes build/conversation.html (rendered to the A4 PDF by render.cjs) and
docs/galerie-26/narratives/interview.md (the same questions as text).

Rules for the questions: open, neutral, one visible detail per question at most, never the gallery's
own reading (no harbour, threshold, memory, bird, writing), every answer optional. Facts are asked for
only where the catalogue has none. Croatian diacritics are avoided: the gallery fonts do not carry them.
"""
from __future__ import annotations

import html
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "build"
CAT = json.loads((ROOT / "lib/gallery/data/artworks.json").read_text())
WORKS = {a["id"]: a for a in CAT["artworks"]}

TOPICS = [("Anfang", "Beginning"), ("Entstehung", "Development"), ("Zeichen und Farben", "Signs and colours"),
          ("Oberfläche", "Surface"), ("Überraschung", "Surprise"), ("Heute", "Today")]

SURPRISE = ("Gab es während der Arbeit an diesem Bild einen Moment, der Sie überrascht hat?",
            "Was there a moment while working on this painting that surprised you?")

# Per work: (beginning, development, signs, surface, today) as (de, en); surprise is shared.
Q = {
 "g26-001": [("Was stand am Anfang dieses Bildes?", "What was the starting point for this painting?"),
             ("Die beiden dunklen Formen unten und die helle Bahn dazwischen: Wie hat sich diese Aufteilung ergeben?", "The two dark forms below and the pale passage between them: how did this division come about?"),
             ("Haben das Liniengitter in der Mitte, die schwarze Schlinge links oder die kurzen roten Zeichen für Sie eine Bedeutung?", "Do the lattice of lines in the centre, the black loop on the left or the short red marks carry a meaning for you?"),
             ("Wie sind die Ränder der schwarzen Formen entstanden, an denen hellere Schichten durchscheinen?", "How did the edges of the black forms, where lighter layers show through, come about?"),
             ("Woher kommt der Titel, und was verbindet Sie heute mit diesem Bild?", "Where does the title come from, and what connects you with this painting today?")],
 "g26-002": [("Womit hat dieses Bild begonnen?", "What did this painting begin with?"),
             ("Die Flächen überlagern sich, ohne ganz aufeinanderzupassen. Wie ist diese Anordnung entstanden?", "The planes overlap without quite aligning. How did this arrangement come about?"),
             ("Die lange waagerechte Linie, die dunkel beginnt und hell weiterläuft: Was ist sie für Sie?", "The long horizontal line that begins dark and continues pale: what is it for you?"),
             ("Die Fläche ist überall von Kratzspuren durchzogen. Wie entstehen sie?", "The surface is marked by scratches throughout. How do they come about?"),
             ("Ist dieses Bild für Sie eine Landschaft?", "Is this painting a landscape for you?")],
 "g26-003": [("Was war zuerst auf der Leinwand?", "What was on the canvas first?"),
             ("Wie hat die große dunkle Form rechts der Mitte ihren Umriss gefunden?", "How did the large dark form right of centre find its outline?"),
             ("Die kleinen gelben Zeichen, der lange schwarze Bogen, die weiße Senkrechte mit Querbalken: Haben sie Bedeutungen, oder sind es Entscheidungen der Komposition?", "The small yellow marks, the long black arc, the white vertical with a crossbar: do they have meanings, or are they decisions of composition?"),
             ("Wie unterscheidet sich die dunkle Form in ihrer Oberfläche vom Grau um sie herum, und wie ist das entstanden?", "How does the dark form differ in its surface from the grey around it, and how did that come about?"),
             ("Wenn Sie heute vor dem Bild stehen: Was sehen Sie darin?", "Standing in front of it today, what do you see in it?")],
 "g26-004": [("Begann das Bild mit den langen Linien oder mit dem Grund?", "Did the painting begin with the long lines or with the ground?"),
             ("Der Rahmen aus Linien schließt sich nicht ganz. Wie entscheiden Sie, wo eine Linie endet?", "The frame of lines never quite closes. How do you decide where a line ends?"),
             ("Die gepunktete gelbe Linie und die weißen Kritzel rechts: Wie kamen sie ins Bild?", "The dotted yellow line and the white scribbles on the right: how did they enter the painting?"),
             ("Wie entstehen die langen Linien: gezogen, geritzt, auf andere Weise?", "How are the long lines made: drawn, incised, some other way?"),
             ("War das Bild schon einmal ausgestellt? Wenn ja, wo und wann?", "Has the painting been exhibited before? If so, where and when?")],
 "g26-005": [("Was hat dieses Bild in Gang gesetzt?", "What set this painting in motion?"),
             ("Wie lange haben Sie an diesem Bild gearbeitet, und in welchen Etappen?", "How long did you work on this painting, and in what stages?"),
             ("Das Rot erscheint an mehreren Stellen, rechts unten stehen eine helle Sichel und ein dunkles Kreuz. Haben diese Zeichen für Sie eine Lesart?", "The red appears in several places; at the lower right stand a pale crescent and a dark cross. Do these signs have a reading for you?"),
             ("Wie haben Sie Rot und Weiß auf die Fläche gebracht?", "How did you bring the red and the white onto the surface?"),
             ("Was bedeutet das b im Titel?", "What does the b in the title mean?")],
 "g26-006": [("Womit hat dieses Bild begonnen?", "What did this painting begin with?"),
             ("Oben stehen orangefarbene Zeichen in Reihen, darunter folgen andere Zeichen einer langen Linie. Wie hat sich diese Ordnung ergeben?", "Above, orange signs stand in rows; below, other signs follow a long line. How did this order come about?"),
             ("Sind diese Zeichen für Sie Schrift, Zeichen ohne Bedeutung oder etwas Drittes?", "Are these signs writing for you, marks without meaning, or something else?"),
             ("Wie kommen in diesem Bild Farbe und Ritzung zusammen?", "How do colour and incision come together in this painting?"),
             ("Was verbindet Sie heute mit diesem Bild?", "What connects you with this painting today?")],
 "g26-007": [("Begann dieses Bild mit dem Weiß oder mit den Zeichen?", "Did this painting begin with the white or with the signs?"),
             ("Es enthält nur wenige Zeichen. Wie entscheiden Sie, wann ein Bild genug hat?", "It holds only a few signs. How do you decide when a painting has enough?"),
             ("Das Kobaltblau und das kleine gelbe Zeichen rechts unten: Wie kamen diese Farben ins Bild?", "The cobalt blue and the small yellow sign at the lower right: how did these colours enter the painting?"),
             ("Wie ist die weiße Schicht aufgebaut, und wie kam das Blau in sie hinein?", "How is the white layer built up, and how did the blue get into it?"),
             ("War das Bild in der Ausstellung LETTERS 2023 zu sehen?", "Was the painting shown in the LETTERS exhibition in 2023?")],
 "g26-008": [("Was war der Ausgangspunkt für dieses Bild?", "What was the starting point for this painting?"),
             ("Die dunkle aufrechte Form unten links: Wie ist sie entstanden?", "The dark upright form at the lower left: how did it come about?"),
             ("Die hellen Zeichen im oberen Teil ähneln Buchstaben und Ziffern. Sind es welche?", "The pale signs in the upper part resemble letters and numerals. Are they?"),
             ("Wie viele Schichten liegen in diesem Bild übereinander, und wie sind sie entstanden?", "How many layers lie on top of one another in this painting, and how were they made?"),
             ("Was verbindet Sie heute mit diesem Bild?", "What connects you with this painting today?")],
 "g26-009": [("Wie hat dieses große Format begonnen?", "How did this large format begin?"),
             ("Zwei dunkle Formen links und rechts, viel Raum dazwischen: War diese Aufteilung von Anfang an da?", "Two dark forms left and right, a great deal of space between: was this division there from the start?"),
             ("Die helle Folge von Zeichen oben rechts, die an Ziffern erinnert: Bedeutet sie etwas?", "The pale sequence of signs at the upper right that recalls numerals: does it mean something?"),
             ("Wie arbeiten Sie auf einer Fläche dieser Größe?", "How do you work on a surface of this size?"),
             ("Port 15 und Port 16: Gehören sie für Sie zusammen?", "Port 15 and Port 16: do they belong together for you?")],
 "g26-010": [("Was war zuerst da: das Blau oben oder die Formen unten?", "What came first: the blue above or the forms below?"),
             ("Das gelbe Gitter in der Mitte: Wie hat es seine Richtung gefunden?", "The yellow lattice in the centre: how did it find its direction?"),
             ("Die dünnen roten Linien und Klammern in den Formen unten: Haben sie eine Bedeutung?", "The thin red lines and brackets in the forms below: do they have a meaning?"),
             ("Wie ist das Blau aufgetragen?", "How was the blue applied?"),
             ("Wie sehen Sie dieses Bild neben Port 15?", "How do you see this painting beside Port 15?")],
 "g26-011": [("Was stand am Anfang dieses Bildes?", "What was the starting point for this painting?"),
             ("Das breite schwarze Band oben rechts: Kam es früh oder spät ins Bild?", "The broad black band at the upper right: did it enter early or late?"),
             ("Das rote Knäuel rechts und die gezackten schwarzen Linien: Was bedeuten sie Ihnen?", "The red knot on the right and the jagged black lines: what do they mean to you?"),
             ("Wie entstehen die durchscheinenden, schräg liegenden Flächen im Grund?", "How do the translucent, tilted planes in the ground come about?"),
             ("Was bedeutet das b im Titel, und gibt es ein 16a?", "What does the b in the title mean, and is there a 16a?")],
 "g26-012": [("Womit hat dieses Bild begonnen?", "What did this painting begin with?"),
             ("Das dunkle Knäuel oben rechts und die Linien darunter: In welcher Folge sind sie entstanden?", "The dark cluster at the upper right and the lines below it: in what sequence did they come about?"),
             ("Die kleinen Akzente in Orange und Gelb, die beiden Schlingen links: Haben sie eine Bedeutung?", "The small touches of orange and yellow, the two loops on the left: do they have a meaning?"),
             ("Die feinen hellen Linien im Grau: Wie entstehen sie?", "The fine pale lines in the grey: how do they come about?"),
             ("Warum dieses hohe Format?", "Why this tall format?")],
 "g26-013": [("Was war der Ausgangspunkt für dieses Bild?", "What was the starting point for this painting?"),
             ("Der weiße Bogen: Wie hat er seine Form gefunden?", "The white arc: how did it find its form?"),
             ("Die orangefarbene Form am unteren Rand: Wie kam sie ins Bild, und was ist sie für Sie?", "The orange form at the bottom edge: how did it enter the painting, and what is it for you?"),
             ("Wie haben Sie das Orange aufgetragen, im Unterschied zum dunklen Grund?", "How did you apply the orange, as distinct from the dark ground?"),
             ("Warum steht im Titel eine führende Null?", "Why does the title carry a leading zero?")],
 "g26-014": [("Was stand am Anfang dieses Bildes?", "What was the starting point for this painting?"),
             ("Die blaue Linie ist fast das einzige gerade Zeichen. Kam sie früh oder spät?", "The blue line is almost the only straight mark. Did it come early or late?"),
             ("Der gelbe Balken und die schmale gelbe Linie rechts: Welche Rolle spielen sie für Sie?", "The yellow bar and the narrow yellow line on the right: what role do they play for you?"),
             ("Der Saum aus feinen Strichen rechts der blauen Linie: Wie ist er entstanden?", "The fringe of fine strokes to the right of the blue line: how did it come about?"),
             ("Gibt es zu diesem Bild etwas, das Besucher wissen sollten?", "Is there anything about this painting that visitors should know?")],
 "g26-015": [("Was war 2021 der Ausgangspunkt für dieses Bild?", "What was the starting point for this painting in 2021?"),
             ("Die Zeichen wiederholen sich in Reihen. Wie ist diese Ordnung entstanden?", "The signs repeat in rows. How did this order come about?"),
             ("Die V-Formen, Kreuze und Punkte: Haben sie für Sie eine Bedeutung?", "The V-shapes, crosses and dots: do they have a meaning for you?"),
             ("Wie sind die Zeichen auf oder in die Fläche gekommen?", "How did the signs get onto or into the surface?"),
             ("Wie steht Letter 18 für Sie zu den späteren Bildern der Werkgruppe?", "How does Letter 18 relate, for you, to the later works of the series?")],
}

CONFIRM = {  # only where the catalogue holds no fact; the price-list hints stay internal
 "g26-002": "Jahr, Maße, Technik. Ist das Werk identisch mit Traces 21 aus der Preisliste?",
 "g26-006": "Jahr, Maße, Technik (Preisliste: 2022, 50 × 50 cm). Der Titel Letter 37 ist bestätigt.",
 "g26-008": "Jahr, Maße, Technik (Preisliste führt Letter 89, 2023, 50 × 50 cm).",
 "g26-012": "Jahr, Maße, Technik.",
}

GENERAL = [
 ("Wie beginnt ein Bild bei Ihnen gewöhnlich?", "How does a painting usually begin for you?"),
 ("Für die Technik verwenden wir die Angabe Fresko auf Leinwand. Ist das Ihre Bezeichnung? Was sollen Besucher über Ihre Materialien wissen, und was lieber nicht?", "We give the technique as fresco on canvas. Is that your term? What should visitors know about your materials, and what would you rather keep to yourself?"),
 ("Port, Imaginary Landscape, Letter, The Birds: Wie hängen diese Werkgruppen für Sie zusammen?", "Port, Imaginary Landscape, Letter, The Birds: how do these series relate to one another for you?"),
 ("Wie entstehen Ihre Titel, und was bedeuten die Nummern?", "How do your titles come about, and what do the numbers mean?"),
 ("Steht hinter der Werkgruppe Port ein bestimmter Ort? Haben die Bilder von The Birds mit Vögeln zu tun? Sind die Zeichen der Letter-Bilder Schrift?", "Is there a particular place behind the Port series? Do the paintings of The Birds have to do with birds? Are the signs in the Letter paintings writing?"),
 ("Welche Angaben zu Ihrer Biografie und Ausbildung dürfen wir veröffentlichen, und in welchem Wortlaut?", "Which details of your biography and training may we publish, and in what wording?"),
 ("Gibt es Texte über Ihre Arbeit, etwa von Eugen Borkovsky oder die Monografie von Natasa Lah, aus denen wir mit Quellenangabe zitieren dürfen?", "Are there texts about your work, for instance by Eugen Borkovsky or Natasa Lah's monograph, that we may quote with attribution?"),
]

PRINCIPLES = [
 ("Erst zuhören, dann zeigen.", "Die Lesarten der Galerie erst am Ende des Gesprächs vorlegen, nie als Frage verkleidet."),
 ("Jede Frage ist ein Angebot.", "Keine Antwort ist nötig. Ein Ich möchte dazu nichts sagen ist eine vollständige Antwort."),
 ("Wörtlich oder sinngemäß.", "Im Notizfeld W für wörtlich mitgeschriebene Sätze, S für sinngemäße Notizen markieren."),
 ("Nichts ohne Freigabe.", "Veröffentlicht wird nur ein Wortlaut, den der Künstler gelesen und freigegeben hat, mit Datum."),
]

CONSENT = ["Gespräch aufgezeichnet, mit Einverständnis", "Sprache des Gesprächs notiert", "Zitate wörtlich zur Freigabe vorgelegt",
           "Übersetzungen zur Freigabe vorgelegt", "Biografische Angaben freigegeben", "Galerietexte zur Durchsicht übergeben"]

e = html.escape


def facts(a: dict) -> str:
    parts = []
    if a.get("year"): parts.append(str(a["year"]))
    if a.get("heightCm"): parts.append(f'{a["heightCm"]:g} × {a["widthCm"]:g} cm')
    if a.get("technique"): parts.append(a["technique"]["de"])
    return " · ".join(parts)


# One short heading per general question, in GENERAL's order.
GENERAL_TOPICS = [
    ("Arbeitsweise", "Practice"), ("Technik", "Technique"), ("Werkgruppen", "Series"),
    ("Titel", "Titles"), ("Motive", "Motifs"), ("Biografie", "Biography"), ("Texte", "Writing"),
]
assert len(GENERAL_TOPICS) == len(GENERAL)


def qrow(n: int, topic: tuple[str, str], q: tuple[str, str]) -> str:
    return (f'<div class="q"><div class="qt"><span>{n:02d}</span>{e(topic[0])}<i>{e(topic[1])}</i></div>'
            f'<div class="qq"><p>{e(q[0])}</p><p class="en">{e(q[1])}</p></div></div>')


def work_page(i: int, wid: str) -> str:
    a = WORKS[wid]
    b, d, s, f, t = Q[wid]
    qs = [b, d, s, f, SURPRISE, t]
    img = (ROOT / f"public/images/gallery/{wid}/{wid}-800.jpg").as_uri()
    conf = CONFIRM.get(wid)
    rows = "".join(qrow(n + 1, TOPICS[n], q) for n, q in enumerate(qs))
    return f'''<section class="page work">
  <header class="run"><span>Gespräch mit Milan Marin</span><span>{i:02d} / 15</span></header>
  <div class="head">
    <div class="img"><img src="{img}" alt=""></div>
    <div class="meta">
      <p class="id">{e(wid.upper())}</p>
      <h2>{e(a["title"])}</h2>
      <p class="facts">{e(facts(a)) or "&nbsp;"}</p>
      {f'<p class="confirm"><b>Zu bestätigen</b>{e(conf)}</p>' if conf else ''}
    </div>
  </div>
  <div class="qs">{rows}</div>
  <div class="notes"><p class="nl">Notizen <i>W wörtlich · S sinngemäß</i></p></div>
</section>'''


def build_html() -> str:
    order = [f"g26-{n:03d}" for n in range(1, 16)]
    fonts = (ROOT / "app/(gallery)/gallery/fonts").as_uri()
    general = "".join(qrow(n + 1, GENERAL_TOPICS[n], q) for n, q in enumerate(GENERAL))
    principles = "".join(f'<li><span><b>{e(h)}</b> {e(t)}</span></li>' for h, t in PRINCIPLES)
    consent = "".join(f'<li><span class="box"></span>{e(c)}</li>' for c in CONSENT)
    works = "".join(work_page(i + 1, w) for i, w in enumerate(order))
    return f'''<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Galerie 26 — Gespräch mit Milan Marin</title>
<style>
@font-face {{ font-family: N; src: url("{fonts}/newsreader-roman.woff2"); font-weight: 300 400; font-style: normal; }}
@font-face {{ font-family: N; src: url("{fonts}/newsreader-italic.woff2"); font-weight: 300 400; font-style: italic; }}
@font-face {{ font-family: A; src: url("{fonts}/archivo.woff2"); font-weight: 300 700; }}
@page {{ size: A4; margin: 0; }}
:root {{ --ink: #131416; --graphite: #5c5d5f; --hair: rgba(19,20,22,.16); --paper: #f4f2ed; --mat: #e7e4dd; }}
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
body {{ font-family: N, Georgia, serif; color: var(--ink); background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
.page {{ width: 210mm; height: 297mm; padding: 16mm 18mm 15mm; position: relative; page-break-after: always; overflow: hidden; background: var(--paper); display: flex; flex-direction: column; }}
.run {{ display: flex; justify-content: space-between; font: 500 6.6pt/1 A, sans-serif; letter-spacing: .14em; text-transform: uppercase; color: var(--graphite); padding-bottom: 4mm; border-bottom: .3mm solid var(--hair); }}
.cap {{ font: 500 6.8pt/1.3 A, sans-serif; letter-spacing: .14em; text-transform: uppercase; }}
/* cover */
.cover {{ justify-content: space-between; }}
.cover .mark {{ font: italic 400 15pt/1 N; }} .cover .mark b {{ font: 500 13pt/1 A; font-style: normal; margin-left: .15em; }}
.cover h1 {{ font: italic 330 44pt/1.02 N; letter-spacing: -.01em; max-width: 12ch; }}
.cover .sub {{ margin-top: 7mm; font: 350 13pt/1.45 N; max-width: 30em; color: var(--graphite); }}
.cover .foot {{ display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6mm; border-top: .3mm solid var(--hair); padding-top: 4mm; }}
.cover .foot p {{ font: 400 8pt/1.5 A; color: var(--graphite); }} .cover .foot .line {{ border-bottom: .3mm solid var(--hair); height: 9mm; }}
/* how */
h3 {{ font: italic 350 22pt/1.1 N; margin: 9mm 0 6mm; }}
.how ol {{ list-style: none; padding: 0; display: grid; gap: 4.2mm; counter-reset: p; }}
.how li {{ counter-increment: p; display: grid; grid-template-columns: 9mm 1fr; font: 350 10.5pt/1.5 N; }}
.how li::before {{ content: counter(p, decimal-leading-zero); font: 500 7pt/2 A; letter-spacing: .1em; color: var(--graphite); }}
.how li b {{ font-weight: 400; font-style: italic; }}
.how .use {{ margin-top: 9mm; padding-top: 4mm; border-top: .3mm solid var(--hair); font: 400 8.4pt/1.6 A; color: var(--graphite); max-width: 52em; }}
.consent {{ margin-top: auto; border-top: .3mm solid var(--hair); padding-top: 4mm; }}
.consent ul {{ list-style: none; columns: 2; column-gap: 8mm; margin-top: 3.5mm; }}
.consent li {{ font: 400 8.6pt/1.4 A; display: flex; gap: 3mm; align-items: center; margin-bottom: 2.6mm; break-inside: avoid; }}
.box {{ width: 3.2mm; height: 3.2mm; border: .3mm solid var(--ink); flex: none; }}
.sign {{ display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6mm; margin-top: 5mm; }}
.sign div {{ border-top: .3mm solid var(--ink); padding-top: 1.6mm; font: 400 7pt/1 A; letter-spacing: .08em; text-transform: uppercase; color: var(--graphite); margin-top: 9mm; }}
/* questions */
.q {{ display: grid; grid-template-columns: 34mm 1fr; gap: 0 5mm; padding: 2.6mm 0 2.8mm; border-top: .3mm solid var(--hair); }}
.qt {{ font: 500 6.6pt/1.35 A; letter-spacing: .13em; text-transform: uppercase; padding-top: 1.1mm; }}
.qt span {{ display: block; color: var(--graphite); margin-bottom: 1mm; letter-spacing: .08em; }}
.qt i {{ display: block; font-style: normal; color: var(--graphite); margin-top: .8mm; font-weight: 400; }}
.qq p {{ font: 380 10.4pt/1.42 N; }}
.qq p.en {{ font: italic 350 8.8pt/1.4 N; color: var(--graphite); margin-top: .8mm; }}
/* work pages */
.work .head {{ display: grid; grid-template-columns: 62mm 1fr; gap: 7mm; margin: 6mm 0 5mm; }}
.work .img {{ height: 62mm; background: var(--mat); display: flex; align-items: center; justify-content: center; padding: 4mm; }}
.work .img img {{ max-width: 100%; max-height: 100%; object-fit: contain; display: block; }}
.work .id {{ font: 500 7pt/1 A; letter-spacing: .14em; color: var(--graphite); }}
.work h2 {{ font: italic 330 27pt/1.05 N; margin: 3mm 0 2.5mm; letter-spacing: -.005em; }}
.work .facts {{ font: 400 8.6pt/1.4 A; color: var(--graphite); }}
.work .confirm {{ margin-top: 5mm; font: 400 8.2pt/1.45 A; border-left: .5mm solid var(--ink); padding-left: 3mm; max-width: 62mm; }}
.work .confirm b {{ display: block; font-weight: 500; font-size: 6.6pt; letter-spacing: .13em; text-transform: uppercase; margin-bottom: 1mm; }}
/* Writing lines: one rule every 7.9 mm, always starting below the label, never under it. */
.notes {{ flex: 1; position: relative; border-top: .3mm solid var(--ink); margin-top: 1mm; padding-top: 2.4mm; }}
.notes::after, .statement {{ background-image: repeating-linear-gradient(to bottom, transparent 0 7.6mm, var(--hair) 7.6mm 7.9mm); }}
.notes::after {{ content: ''; position: absolute; left: 0; right: 0; top: 4mm; bottom: 0; }}
.nl {{ font: 500 6.6pt/1 A; letter-spacing: .13em; text-transform: uppercase; }} .nl i {{ font-style: normal; color: var(--graphite); margin-left: 3mm; letter-spacing: .08em; }}
.closing .statement {{ margin-top: 1mm; height: calc(7.9mm * var(--lines, 9)); }}
.closing p.body {{ font: 350 10.5pt/1.55 N; max-width: 40em; }}
.closing p.body + p.body {{ margin-top: 3mm; }}
</style></head><body>
<section class="page cover">
  <p class="mark">Galerie<b>26</b></p>
  <div>
    <p class="cap" style="color:var(--graphite);margin-bottom:8mm">Für das persönliche Gespräch · intern</p>
    <h1>Gespräch mit Milan Marin</h1>
    <p class="sub">Fünfzehn Bilder, je sechs Fragen: wie ein Werk begann, wie es sich entwickelte, was seine Zeichen und Farben bedeuten, wie die Oberfläche entstand, was überraschte, und wie der Künstler das Bild heute sieht.</p>
    <p class="sub" style="margin-top:3mm;font-style:italic;font-size:10.5pt">A conversation with Milan Marin. Fifteen paintings, six questions each. English versions accompany every question.</p>
  </div>
  <div class="foot"><div><p>Datum</p><div class="line"></div></div><div><p>Ort</p><div class="line"></div></div><div><p>Sprache des Gesprächs</p><div class="line"></div></div></div>
</section>
<section class="page how">
  <header class="run"><span>Gespräch mit Milan Marin</span><span>Zur Gesprächsführung</span></header>
  <h3>Wie wir fragen</h3>
  <ol>{principles}</ol>
  <p class="use">Die Werkseiten tragen bereits eine Lesart der Galerie, ausdrücklich als solche gekennzeichnet. Dieses Gespräch soll ihr später die Stimme des Künstlers zur Seite stellen: als eigenen, gekennzeichneten Abschnitt mit seinem freigegebenen Wortlaut und Datum. Die Fragen nennen deshalb nur sichtbare Einzelheiten und nie unsere Deutung. Was er erzählt, ersetzt keine Lesart und wird nicht in sie hineingeschrieben.</p>
  <div class="consent"><p class="cap">Am Ende des Gesprächs</p><ul>{consent}</ul>
    <div class="sign"><div>Datum</div><div>Künstler</div><div>Galerie 26</div></div></div>
</section>
<section class="page general">
  <header class="run"><span>Gespräch mit Milan Marin</span><span>Allgemein</span></header>
  <h3>Über die Arbeit</h3>
  <div class="qs">{general}</div>
  <div class="notes" style="margin-top:4mm"><p class="nl">Notizen <i>W wörtlich · S sinngemäß</i></p></div>
</section>
{works}
<section class="page closing">
  <header class="run"><span>Gespräch mit Milan Marin</span><span>Ein eigener Satz</span></header>
  <h3>Ein Satz des Künstlers</h3>
  <p class="body">Gibt es zu einem der Bilder einen Satz, den Sie Besuchern selbst mitgeben möchten? Wir übernehmen ihn wörtlich, mit Ihrem Namen und dem Datum, und nur in dem Wortlaut, den Sie freigeben.</p>
  <p class="body" style="font-style:italic;color:var(--graphite)">Is there a sentence of your own you would like visitors to take away from any of these paintings? We print it verbatim, with your name and the date, and only in the wording you approve.</p>
  <p class="cap" style="margin-top:8mm">Werk</p><div class="statement" style="--lines:1"></div>
  <p class="cap" style="margin-top:9mm">Wortlaut</p><div class="statement" style="--lines:12"></div>
  <div class="sign"><div>Datum</div><div>Freigegeben vom Künstler</div><div>Übersetzung freigegeben</div></div>
</section>
</body></html>'''


def build_md() -> str:
    out = ["# Galerie 26 — Gespräch mit Milan Marin", "",
           "Interne Textfassung des Gesprächsbogens. Die gestaltete Druckfassung (A4, eine Seite pro Bild, mit Abbildung",
           "und Notizfeld) liegt unter `deliverables/Galerie-26-Artist-Conversation/Galerie-26-Gespraech-Milan-Marin.pdf`;",
           "beide werden aus `deliverables/Galerie-26-Artist-Conversation/source/build.py` erzeugt.", "",
           "## Wie wir fragen", ""]
    out += [f"{n}. **{h}** {t}" for n, (h, t) in enumerate(PRINCIPLES, 1)]
    out += ["", "Antworten werden nicht in die Galerietexte hineingeschrieben. Ein Satz des Künstlers erscheint nur als eigener",
            "Abschnitt (`artistStatement`), wörtlich, mit Datum, nach seiner Freigabe (`approvedByArtist: true`).", "",
            "## Allgemein", ""]
    out += [f"{n}. {de}  \n   *{en}*" for n, (de, en) in enumerate(GENERAL, 1)]
    for wid in [f"g26-{n:03d}" for n in range(1, 16)]:
        a = WORKS[wid]
        b, d, s, f, t = Q[wid]
        out += ["", f"## {wid} · {a['title']}" + (f" ({facts(a)})" if facts(a) else ""), ""]
        if wid in CONFIRM: out += [f"**Zu bestätigen:** {CONFIRM[wid]}", ""]
        for (td, te), (de, en) in zip(TOPICS, [b, d, s, f, SURPRISE, t]):
            out.append(f"- **{td}** · {de}  \n  *{en}*")
    out += ["", "## Ein Satz des Künstlers", "",
            "Gibt es zu einem der Bilder einen Satz, den Sie Besuchern selbst mitgeben möchten? Wir übernehmen ihn wörtlich,",
            "mit Ihrem Namen und dem Datum, und nur in dem Wortlaut, den Sie freigeben.", "",
            "## Am Ende des Gesprächs", ""]
    out += [f"- [ ] {c}" for c in CONSENT]
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "conversation.html").write_text(build_html(), encoding="utf-8")
    (ROOT / "docs/galerie-26/narratives/interview.md").write_text(build_md(), encoding="utf-8")
    print("wrote", OUT / "conversation.html", "and docs/galerie-26/narratives/interview.md")
