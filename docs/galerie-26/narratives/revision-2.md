# Galerie 26 — Werktexte, Revision 2 (14. Dezember 2026)

Redaktionelle Überarbeitung aller 30 Texte vor der Freigabe. Bilder, Titel, IDs, URLs, QR-Codes, Preise, Verfügbarkeit
und Etiketten sind unverändert. Am 14. Dezember 2026 von den Eigentümern freigegeben:
alle 15 Datensätze `status: "approved"`, `approvedAt: "2026-12-14T09:29:00.000Z"`. Die vollständigen Texte stehen in
`review.md`.

## Was sich grundsätzlich geändert hat

| | Revision 1 | Revision 2 |
|---|---|---|
| Öffentliche Hinweise auf Lücken („der Katalog nennt“, „nicht dokumentiert“, „kann nur der Künstler sagen“) | 32 Stellen | 0 (nur noch intern: `review.md` → Offene Fragen, `sources.md`) |
| Geschlossene Behauptungen („Nichts hier stellt einen Vogel dar“, „aufgegebene Zeichen“) | 6 | 0, als offene Beobachtung formuliert |
| Abschnitt „Material und Oberfläche“ | 9 Werke | 6 Werke (001, 003, 005, 006, 007, 013): nur wo die Fotografie die Beobachtung trägt |
| Erster Satz | 14 von 15 beginnen mit Farbe oder Position | 15 verschiedene Einstiege: Gedanke, Vergleich, Behauptung, Beobachtung |
| Absatzstruktur | 15 × drei Absätze | 3 × vier, 11 × drei, 1 × zwei |
| Wörter (Deutsch, alle Felder) | 4.107 | 3.545 (−14 %) |

Die Kürzung kommt fast ganz aus der Aufzählung. Jede verbliebene Beobachtung hat eine Aufgabe: Sie zeigt etwas
Übersehenes, schafft Stimmung, trägt einen Gedanken, erklärt eine Beziehung im Bild oder verbindet es mit der Erfahrung
des Betrachters.

## Bewahrt, wörtlich

- Letter 86: *Das Weiß um sie herum ist der beredteste Teil des Briefes.* Jetzt die letzte Zeile des Textes, frei
  stehend; die frühere Schlusszeile entfällt, damit der Satz das letzte Wort hat.
- Port 16: *Ein Horizont ist in diesem Bild weniger eine Linie in der Ferne als der Rand dessen, was noch gebaut werden
  könnte.*
- The Birds 31, Schlusszeile: *Eine Geste muss nicht vollendet sein, um frei gewesen zu sein.*

## Neu, und ebenso tragend

- The Birds 71: *Was nach Ruhe aussieht, ist in Wahrheit Arbeit.*
- Letter 88: *Seine Grautöne liegen übereinander wie Jahre.*
- Imaginary Landscape 21: *… wo Erinnerung noch keine Auskunft ist.*
- Imaginary Landscape 89, Material: *Das Gewichtigste im Bild ist zugleich sein stillster Teil.*

## Je Werk

| Werk | Untertitel vorher → nachher | Was sich geändert hat |
|---|---|---|
| 001 The Port 13 | Zwischen Anlegen und Ablegen → **Zwischen Ankunft und Aufbruch** · *Between making fast and casting off → Between arrival and departure* | Untertitel wie gewünscht. Einstieg gestrafft, Material als Eindruck der Fotografie statt als Katalogzitat. |
| 002 Imaginary Landscape 21 | Eine Karte aus dem Gedächtnis (unverändert) | Neuer Einstieg über Orte, die man kennt, ohne sie verorten zu können. *Ob ein bestimmter Ort gemeint ist, lässt das Bild offen* statt einer Verneinung. |
| 003 Imaginary Landscape 89 | Eine Form, die keinen Namen annimmt → **Gegenwart ohne Namen** | Kürzerer Untertitel. Schlusszeile neu: *Manche Gegenwart will nicht verstanden, nur lange genug angesehen werden.* |
| 004 Imaginary Landscape 90 | Gerüst für eine ungewisse Ordnung → **Ordnung im Entwurf** | Einstieg *Das Bild beginnt mit einem System.* Materialabschnitt entfernt (er bestand vor allem aus Vorbehalten). |
| 005 Letter 2b | … vorausläuft → **… vorauseilt** | Idiomatischer Untertitel. Einstieg *Dieses Bild hat es eilig.* Material vorsichtig formuliert. |
| 006 Letter 37 | Eine Nachricht, bewahrt, nicht entziffert → **Bewahrt, nicht entziffert** | Titel unverändert Letter 37. Einstieg als These, vier Absätze. Material ohne Angabe zu Jahr, Maß oder Technik. |
| 007 Letter 86 | Was ungeschrieben bleibt (unverändert) | Einstieg über den Vergleich mit Letter 2b. Schlusszeile entfällt (siehe oben). |
| 008 Letter 88 | Eine Fläche, die sich erinnert (unverändert) | Einstieg über Flächen, die lange in Gebrauch sind, statt über die Grauzonen. |
| 009 Port 15 | Der Abstand zwischen zwei Ufern → **Die Weite der Überfahrt** | Vier Absätze, Trennung *und* Überfahrt. Materialabschnitt entfernt. |
| 010 Port 16 | Raum für das, was kommt (unverändert) · *Room for what comes next → Room for what is to come* | Einstieg im Bezug zu Port 15. Horizont-Satz bewahrt. |
| 011 The Birds 16b | Auftrieb gegen das Gewicht → **Auftrieb unter dem Gewicht** | *Wer hier einen Vogel sucht, findet eher eine Bewegung als eine Gestalt* statt *Nichts hier stellt einen Vogel dar*. |
| 012 The Birds 31 | Flug als unvollendete Linie → **Flug als offene Linie** | *Manche scheinen ihr Ziel zu erreichen, andere halten inne* statt aufgegebener Zeichen. Schlusszeile bewahrt. |
| 013 The Birds 054 | Eine kleine Wärme am Rand (unverändert) | Zwei Absätze. Einstieg über das Orange, das man zuerst sieht und erst danach als klein begreift. |
| 014 The Birds 71 | Gleichgewicht als vorübergehender Zustand → **Gleichgewicht auf Zeit** · *Balance held for a moment* | Vier Absätze, Gleichgewicht als Arbeit statt als Stillstand. |
| 015 Letter 18 | Eine Sprache im Entstehen (unverändert) · *A language taking shape* | Einstieg über Wiederholung. *Kann nur der Künstler sagen* entfernt, Materialabschnitt entfernt. |

## Strengere Hausregeln, automatisch geprüft

`lib/gallery/editorial.ts` sperrt jetzt zusätzlich, in beiden Sprachen: Verweise auf den Katalog, Aussagen über fehlende
Dokumentation, Verweise auf den Bericht des Künstlers, *Nichts hier stellt/beschreibt/zeigt*, *aufgegeben/abandoned*
und Aussagen über die Reihenfolge des Farbauftrags. `tests/gallery-editorial.test.ts` prüft außerdem, dass die 15 Texte
nicht einer Schablone folgen: 15 verschiedene Satzanfänge je Sprache, mindestens drei verschiedene Absatzzahlen,
15 verschiedene Untertitel.

## Darstellung (ohne Umbau)

- **Weiterlesen / Read on** liest sich auf dem Telefon jetzt als Link: Tintenfarbe, dauerhafte Unterstreichung,
  44 px Tippfläche.
- **Kennzeichnung** „Eine kuratorische Lesart der Galerie 26“ sitzt wie eine Fußnote unter einer kurzen Haarlinie,
  sichtbar, aber zurückhaltend.
- **Silbentrennung**: kurze Wörter werden auf schmalen Bildschirmen nicht mehr getrennt (`hyphenate-limit-chars`).

## Gespräch mit dem Künstler

`deliverables/Galerie-26-Artist-Conversation/Galerie-26-Gespraech-Milan-Marin.pdf` (Quelle: `source/build.py`, das
auch `interview.md` erzeugt). Die Fragen nennen nur sichtbare Einzelheiten, nie eine Deutung der Galerie.
