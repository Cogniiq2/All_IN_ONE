# Briefing für die Steuerberatung: Direktbuchung der BoLaGio GmbH

Stand 28. Dezember 2026. **Keine Steueraussage ist hier freigegeben.** Die Software rechnet keine
Umsatzsteuer aus dem Buchungspreis aus und stellt keine Rechnung, bevor Sie die Sätze festlegen.
Rechtsfragen: `docs/legal/lawyer-brief.md`.

## So fließt das Geld

| Weg | Wer kassiert | Was bei uns ankommt | Heute im System |
|---|---|---|---|
| Direktbuchung (noch geschlossen) | BoLaGio über PayPal oder Stripe, voller Betrag bei Buchung | Auszahlung **abzüglich Gebühr**, oft Wochen vor der Anreise | Brutto, Gebühr und Netto getrennt; eine unbekannte Gebühr bleibt „unbekannt“ und wird nicht als 0 € gebucht |
| Booking.com, Airbnb | je nach Vertrag | je nach Vertrag | Import; Provision und Auszahlung nur, wenn belegt |

## 1. Umsatzsteuer je Leistung — blockiert den Verkauf

Bitte Satz und Begründung eintragen:

| Leistung | Unsere ungeprüfte Annahme | Ihr Satz |
|---|---|---|
| kurzfristige Beherbergung | 7 % (§ 12 Abs. 2 Nr. 11 UStG) | |
| Endreinigung, verpflichtend, im Preis enthalten | wie die Beherbergung | |
| zusätzliche Reinigung auf Wunsch | 19 % | |
| Parkplatz | 19 % | |
| Minibar, Verpflegung | je Ware | |
| Stornoentschädigung, Nichtanreise | kein Entgelt oder steuerbar? | |
| Kaution (derzeit keine) | – | |
| Vermietung über längere Zeit | steuerfrei? ab wann? | |

Außerdem: Ist die BoLaGio Regelbesteuerer? Eine USt-IdNr. ist veröffentlicht. Gibt es Folgen für den
Vorsteuerabzug, wenn kurz- und langfristige Vermietung gemischt sind?

## 2. Der Satz unter dem Gesamtpreis — blockiert den Verkauf

**Wo:** letzter Schritt der Buchung, und in der Bestätigung.

> Gesamtpreis einschließlich gesetzlicher Umsatzsteuer und Endreinigung. Vor Ort fallen keine
> weiteren Pflichtkosten an.

Bitte bestätigen oder ändern. Die Geschäftsführung bestätigt getrennt, dass Beds24 die Reinigung
wirklich im Gesamtbetrag führt.

## 3. Anzahlung und Zeitpunkt

Der Gast zahlt alles sofort, der Aufenthalt folgt später.

- a) Entsteht die Umsatzsteuer mit dem Zahlungseingang (Mindest-Istbesteuerung)? Ist- oder
  Sollversteuerung?
- b) Welches Datum gilt: Zahlung beim Anbieter oder Gutschrift auf der Bank?
- c) Brauchen wir eine Anzahlungsrechnung und eine Schlussrechnung, oder genügt eine Rechnung?
- d) Aufenthalt über den Jahreswechsel: Abgrenzung?

## 4. Rechnung

**Heute:** Die Buchungsbestätigung nennt den bezahlten Betrag, aber keine Umsatzsteuer. Sie ist
**keine** Rechnung; das steht bisher nicht darin. Soll es ergänzt werden? Die Rechnungsfunktion ist da,
aber aus (`docs/invoicing.md`).

- a) Pflicht gegenüber Privatgästen, oder nur auf Wunsch?
- b) Firmenkunden: Pflicht zur E-Rechnung, ab wann für uns? Empfangen können wir sie wie?
- c) Nummernkreis: eigener für Direktbuchungen?
- d) Zahlungsgebühren werden nicht auf den Gast umgelegt. Hat das Folgen für die Rechnung?

## 5. Gebühren, Provisionen, Auszahlungen

- a) PayPal und Stripe: steuerfreie Finanzleistung oder Leistung aus dem Ausland mit
  Steuerschuldnerschaft (§ 13b UStG)? Welche Gesellschaft stellt die Belege aus?
- b) Provision von Booking.com und Airbnb: § 13b?
- c) Konten: Verrechnungskonto je Anbieter, Brutto im Erlös, Gebühr im Aufwand. Einverstanden?
  Kontenrahmen SKR03 oder SKR04?
- d) Welche monatlichen Berichte der Anbieter brauchen Sie?

## 6. Stornierung, Erstattung, Rückbuchung

- a) Teilweise Erstattung: Rechnungskorrektur nötig? Aufteilung zwischen Beherbergung und Reinigung?
- b) Rückbuchung und Gebühr des Anbieters: wohin?
- c) Eine Erstattung bucht das System erst, wenn der Anbieter sie bestätigt. Passt das Datum?

## 7. Örtliches und Register

- a) Tourismusabgabe in Bayreuth: beschlossen? Wer schuldet sie, gehört sie in den Gesamtpreis?
- b) PStTG: Melden Booking.com und Airbnb unsere Umsätze, und stimmen sie mit unseren überein?
- c) Aufbewahrung: Buchungsbelege 8, Bücher 10 Jahre? Gilt das auch für die gespeicherten Meldungen
  der Zahlungsanbieter?
- d) Umzug auf eine neue Datenbank: Alle Finanzdaten ziehen unverändert um, das alte System bleibt
  zunächst lesbar. Was brauchen Sie als Nachweis (GoBD, Verfahrensdokumentation)?

## Antwortblatt

| Punkt | Antwort | Name, Datum |
|---|---|---|
| 1 Sätze | | |
| 2 Preissatz | | |
| 3 Zeitpunkt | | |
| 4 Rechnung | | |
| 5 Gebühren, § 13b, Konten | | |
| 6 Erstattung | | |
| 7 Abgabe, Aufbewahrung, Umzug | | |
