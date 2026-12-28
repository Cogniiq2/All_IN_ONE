# Briefing für die Anwaltskanzlei: Direktbuchung der BoLaGio GmbH

Stand 28. Dezember 2026. **Kein Rechtsrat, keine Freigabe.** Dieses Blatt beschreibt, was die Website
tut, schlägt Texte zum Prüfen vor und stellt Fragen. Vorschriften sind aus Sekundärquellen
zusammengetragen; bitte in aktueller Fassung lesen. Steuerfragen: `docs/legal/tax-brief.md`.

**So antworten Sie am schnellsten:** je Punkt „so übernehmen“, einen geänderten Text oder „nicht
nötig, weil …“. Jeder freigegebene Text wird mit Version, Datum und Namen der freigebenden Person
eingetragen. Solange die fünf Texte aus §1 bis §5 fehlen, lehnt die Technik jede bezahlte Buchung ab.

## Der Ablauf, den ein Gast erlebt

1. Personen und Zimmeraufteilung, dann Anreise und Abreise. Der Gesamtpreis kommt live aus Beds24.
2. Name, E-Mail, Telefon.
3. Zusammenfassung mit Wohnung, Zeitraum, Personen, Gesamtpreis, Vertragspartner, Stornoregel,
   Hinweis zum Widerruf, Links zu AGB und Datenschutz. Schaltfläche **„Zahlungspflichtig buchen“**.
4. Der Klick reserviert die Nächte für 15 Minuten. Danach bezahlt der Gast bei PayPal oder mit Karte,
   Apple Pay oder Google Pay über Stripe.
5. Nach eingegangener Zahlung bestätigen wir den Aufenthalt im Channel-Manager. Erst dann zeigt die
   Website „Ihre Buchung ist bestätigt“, und die Bestätigung mit den Vertragstexten geht per E-Mail
   hinaus.
6. Bezahlt der Gast nicht, verfällt die Reservierung nach rund 22 Minuten; er schuldet nichts.
7. Selten ist bezahlt, aber noch nicht bestätigt. Die Seite sagt dann „Zahlung erhalten“, ein Mensch
   kümmert sich.

Gespeichert wird je Buchung, welche Textversion der Gast gesehen hat.

---

## 1. Vertragsschluss und AGB — blockiert den Verkauf

**Wo:** `/agb`, verlinkt im letzten Schritt. **Heute:** Die Seite beschreibt nur Anfragen. §§ 2 und 3
passen nicht zu einer verbindlichen Buchung. Gliederung für den neuen Text:
`docs/legal/agb-booking-draft.md`.

**Vorschlag:**

> Die Darstellung der Wohnungen ist kein bindendes Angebot. Mit dem Klick auf „Zahlungspflichtig
> buchen“ geben Sie ein verbindliches Angebot ab. Wir nehmen es an, indem wir Ihre Buchung nach
> Eingang der Zahlung bestätigen. Kommt die Bestätigung nicht zustande, erhalten Sie den gezahlten
> Betrag unverzüglich und vollständig zurück.

Fragen:
- a) Trägt dieser Zeitpunkt, obwohl wir das Geld **vor** der Annahme einziehen? Oder schließt der
  Einzug den Vertrag?
- b) Was gilt, wenn wir nach der Zahlung nicht bestätigen können (Technik, Doppelbuchung)? Schulden wir
  mehr als die Erstattung?
- c) Reichen der Link und die E-Mail für die Einbeziehung und den dauerhaften Datenträger (§ 305
  Abs. 2, § 312f BGB)? Muss die E-Mail die AGB im
  Volltext enthalten? Heute stehen dort Vertragspartner, Stornoregel und Widerrufshinweis im
  Volltext, die AGB nur als **Link**. Ein Link ist womöglich kein dauerhafter Datenträger.
- d) Hausordnung, Kaution, Schäden: vor dem Kauf zeigen, wie?

## 2. Schaltfläche und Pflichtangaben

**Wo:** `components/booking/checkout-summary.tsx` („Zahlungspflichtig buchen“ / „Book and pay“), direkt darüber die Zusammenfassung.

Fragen:
- a) Genügt der Text (§ 312j Abs. 3 BGB; EuGH C-249/21), auch wenn die Zahlung selbst danach bei PayPal
  oder in Apple Pay ausgelöst wird?  Und genügt der englische Text „Book and pay“?
- b) Stehen alle wesentlichen Angaben nach § 312j Abs. 2 BGB unmittelbar über der Schaltfläche?
- c) Betrifft uns die elektronische Widerrufsfunktion, die seit Juni 2026 für Fernabsatzverträge gilt?
  Nach unserem Verständnis nicht, wenn kein Widerrufsrecht besteht.

## 3. Kein Widerrufsrecht, längster Aufenthalt — blockiert den Verkauf

**Wo:** Zusammenfassung und E-Mail.

> Ein Widerrufsrecht besteht nicht. Nach § 312g Abs. 2 Nr. 9 BGB gilt das gesetzliche Widerrufsrecht
> nicht für Verträge über die Beherbergung zu anderen als Wohnzwecken, wenn – wie hier – ein
> bestimmter Zeitraum vereinbart ist. Es gelten unsere Stornierungsbedingungen.

Fragen:
- a) Text in Ordnung?
- b) **Bis zu wie vielen Nächten** ist das sicher Beherbergung und keine Wohnraummiete? Diese Zahl wird
  zur festen Grenze; längere Aufenthalte bleiben Anfrage. Frühere Arbeitszahl: 28, nicht freigegeben.
- c) Ändert sich etwas bei Geschäftsreisenden oder wenn eine Firma bucht?

## 4. Stornierung und Nichtanreise — blockiert den Verkauf

**Wo:** Zusammenfassung, E-Mail, AGB. Entwurf in Deutsch und Englisch:
`docs/legal/checkout-wording-for-approval.md` §1: kostenfrei bis 7 Tage vorher, danach 80 %,
Nichtanreise 90 %, ersparte Aufwendungen und Weitervermietung angerechnet, Gegenbeweis offen. Die
Geschäftsführung bestätigt diese Zahlen im Entscheidungsblatt neu.

Fragen:
- a) Halten die Pauschalen (§ 308 Nr. 7, § 309 Nr. 5 BGB) für eine Wohnung ohne Verpflegung?
- b) Pauschale oder besser der gesetzliche Anspruch (§ 537 BGB)?
- c) Wer weist die Weitervermietung nach, und bis wann rechnen wir ab?
- d) Ist „14 Tage bis zur Erstattung“ zulässig und nötig?

## 5. Gesamtpreis — blockiert den Verkauf

**Wo:** Zeile unter dem Gesamtpreis.

> Gesamtpreis einschließlich gesetzlicher Umsatzsteuer und Endreinigung. Vor Ort fallen keine
> weiteren Pflichtkosten an.

Fragen: Entspricht das der PAngV? Muss die Reinigung getrennt ausgewiesen werden? Ab wann muss der
Gesamtpreis sichtbar sein? Heute steht er ab der Wahl des Zeitraums. *Die Aussage selbst muss die
Steuerberatung zuerst bestätigen.*

## 6. Datenschutz — blockiert den Verkauf

**Wo:** `/datenschutz`; Rollen in `lib/legal/processors.ts`.

| Dienst | Daten | Unsere Annahme zur Rolle | Offen |
|---|---|---|---|
| Cloudflare | jede Anfrage, IP-Adresse | Auftragsverarbeiter | Vertragspartner, AVV, Drittland |
| Supabase (Frankfurt) | Buchungen, Kontakt, Zahlungsstatus | Auftragsverarbeiter | wie oben. **Neues Projekt im Namen der BoLaGio geplant** |
| Beds24 | Name, Kontakt, Zeitraum | Auftragsverarbeiter | Sitz, AVV |
| PayPal | Betrag, Buchungsnummer, Zahlungsdaten | eigener Verantwortlicher | Bestätigung |
| Stripe | Betrag, Buchungsnummer, Kartendaten (nie bei uns) | eigener Verantwortlicher, teils Auftragsverarbeiter? | Rolle, Gesellschaft, USA |
| Resend | E-Mail-Adresse, Name, Inhalt der Buchungspost, Zustellstatus | Auftragsverarbeiter | AVV, USA |
| n8n (Cogniiq) | Anfragen, interne Hinweise ohne Kontaktdaten der Buchungsgäste | Auftragsverarbeiter | **eigener AVV zwischen BoLaGio und Cogniiq** |
| Microsoft 365 | Postfach `info@` | Auftragsverarbeiter | AVV |
| Turnstile (aus) | IP-Adresse, Gerätemerkmale | Auftragsverarbeiter | § 25 TDDDG: ohne Einwilligung zulässig? |
| Booking.com, Airbnb | Gastdaten von dort | eigene Verantwortliche | Art. 14: genügt der Link in der ersten Nachricht? |

Fragen:
- a) Bitte `/datenschutz` freigeben oder ändern, einschließlich Stripe und Resend.
- b) Rechtsgrundlagen: Art. 6 Abs. 1 lit. b für Buchung und Buchungspost. Einverstanden?
- c) Das PayPal- und das Stripe-Skript werden erst im Zahlungsschritt geladen. Reicht das nach § 25 Abs. 2
  TDDDG ohne Einwilligung? Stripe prüft dabei auf Betrug.
- d) Wir lassen Öffnungs- und Klickmessung in E-Mails aus. Den Zustellstatus speichern wir. In
  Ordnung?
- e) Übermittlung in die USA: Data Privacy Framework oder Standardvertragsklauseln, je Dienst?
- f) Aufbewahrung: Vorschlag in `docs/data-retention.md`.

## 7. Impressum und Hinweise

**Wo:** `/impressum`; Angaben in `lib/legal/company.ts`. Firma, Anschrift, Geschäftsführung, Register
und USt-IdNr. sind seit 8. Dezember 2026 vollständig.

- a) **VSBG.** Müssen wir uns zur Streitbeilegung erklären (Zahl der Beschäftigten am 31. Dezember des
  Vorjahres)? Vorschlag, falls ja oder freiwillig: „Wir sind nicht bereit und nicht verpflichtet, an
  Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.“
- b) **MStV.** Braucht das Journal eine verantwortliche Person nach § 18 Abs. 2? Wenn ja: wer?
- c) **BFSG.** Gilt die Ausnahme für Kleinstunternehmen bei Dienstleistungen (§ 3 Abs. 3: unter 10
  Beschäftigte und höchstens 2 Mio. € Umsatz oder Bilanzsumme)? Wenn nein: Umfang und Erklärung zur
  Barrierefreiheit.

## 8. Betrieb der Wohnungen in Bayreuth

Unabhängig von der Website, aber Voraussetzung des Geschäfts. Bitte klären, wer fragt.

- a) Gilt in Bayreuth heute eine Zweckentfremdungssatzung? Die Quellen widersprechen sich (BayVGH 2021
  gegen BayernPortal).
- b) Ist die Ferienvermietung je Wohnung (Schulstraße, Opernstraße) baurechtlich genehmigt?
- c) Gibt es eine örtliche Tourismusabgabe, die Gäste mitzahlen?
- d) Meldeschein: seit 2025 nur ausländische Gäste. Wie führen wir ihn, wie lange bewahren wir ihn auf?
- e) Gewerbeanmeldung und Brandschutz vorhanden und ausreichend?

## 9. Gästepost und Sprache

**Wo:** `lib/messaging/templates.ts` (Bestätigung, Zahlung erhalten, Zahlung fehlgeschlagen,
Reservierung verfallen, Stornierung, Erstattung, Anreise).

- a) Bitte die Bestätigung und die Stornierung lesen. Fehlt etwas nach § 312f BGB?
- b) Welche Sprachfassung gilt bei Abweichung? Vorschlag: die deutsche, soweit gegenüber
  Verbrauchern zulässig.
- c) Bewertungsbitten sind aus und bleiben es ohne Ihre Freigabe.

## Antwortblatt

| Punkt | Freigegeben / geändert / entfällt | Name, Datum |
|---|---|---|
| 1 AGB | | |
| 2 Schaltfläche | | |
| 3 Widerruf, Höchstdauer in Nächten | | |
| 4 Stornierung | | |
| 5 Preissatz | | |
| 6 Datenschutz | | |
| 7 Impressum, VSBG, MStV, BFSG | | |
| 8 Betrieb | | |
| 9 Gästepost | | |
