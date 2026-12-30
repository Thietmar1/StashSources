# StashMarks

StashMarks analysiert ganze Szenen im Hintergrund oder prüft einzelne Ausschnitte. Jeder Vorschlag enthält einen Tag aus Gruppe 4200, einen Start und ein Ende. Du kannst alle drei Angaben vor dem Speichern korrigieren. Vorhandene Marker und Tags werden weder geändert noch gelöscht.

## Einrichtung

1. Füge bei Bedarf unter **Einstellungen → Plugins → Verfügbare Plugins** die [StashSources-Quelle](https://raw.githubusercontent.com/Thietmar1/StashSources/stable/index.yml) hinzu. Aktualisiere die Liste, installiere **StashMarks** und lade Plugins und Browserseite neu.
2. Prüfe, ob Stash im Container Python 3.9 oder neuer mit OpenCV oder dem Befehl `ffmpeg` ausführen kann. Der Decoder liest die erste von Stash gelieferte Videodatei direkt. StashMarks braucht Schreibrechte im Stash-Konfigurationsordner.
3. Prüfe in Stash unter `/tags/4200`, welche Tags zur Gruppe gehören. Ab Version 0.4.0 verwenden Einzel- und Stapelscans ausschließlich alle untergeordneten Tags dieser Gruppe, einschließlich Untergruppen und ihrer Tags. Mehrfach zugeordnete Tags zählen einmal. Die Gruppe selbst und andere Zweige bleiben außen vor. Die frühere Stamm-Tag-ID und die automatische Suche nach „Action“ entfallen. Fehlt die Gruppe oder ist sie leer, stoppt die Analyse. Die Szenenauswahl und die Qualitätsprofile bleiben unverändert.
4. Öffne **Einstellungen → Plugins → StashMarks**. Trage die aus dem Stash-Container erreichbare lokale Ollama-Basisadresse ein, etwa `http://ollama:11434`. Ohne Eintrag wird die Adresse aus Stash Discovery übernommen, sofern vorhanden. Das leere Modellfeld verwendet die in [recognition.py](recognition.py) eingestellte Qwen3-VL-Variante. Für Gemma 4 kannst du beispielsweise `gemma4:12b` eintragen. Das Vision-Modell muss lokal in Ollama installiert sein und strukturierte Antworten unterstützen. Nach Änderungen die Szenenseite neu laden.

**Beim Update auf 0.4.0** können Szenen aus einer anderen Tag-Gruppe erneut eingereiht werden. Alte Ergebnisse mit fremden Tags sind für die Markerprüfung gesperrt. Beim nächsten Scan dieser Szenen werden sie durch neue Vorschläge ersetzt. Bereits gespeicherte Stash-Marker bleiben erhalten.

## Hintergrundanalyse und Prüfung

1. Öffne **StashMarks** in der Hauptnavigation. In der Einzelansicht führt **Warteschlange** zum selben Dialog.
2. Lass beim ersten Versuch **Noch nicht analysiert**, **Low / Fast** und **Limit 5** stehen. Mit **Einreihen** startest du fünf ganze Szenen, sofern genügend passende Szenen vorhanden sind. Mit Limit **0** entfällt die Begrenzung für diesen Auftrag.
3. Schließe das Fenster oder den Browser. Stash führt die laufende Warteschlange selbstständig fort. Das Einlesen der Auswahl läuft als eigene Stash-Aufgabe. Die Übersicht aktualisiert sich alle zehn Sekunden.
4. Öffne später die Ansicht **Offene Vorschläge** und klicke auf einen Szenentitel. Die Szene öffnet sich in einem neuen Tab mit den noch offenen Vorschlägen. **Ansehen** springt zum Start. Korrigiere Tag und Zeiten, dann wähle **Speichern** oder **Verwerfen**. Beide Entscheidungen bleiben für den Stapel gespeichert. Der Ausgangstab zeigt den aktualisierten Zähler beim nächsten Abruf.
5. Sind die Ergebnisse zufriedenstellend, stelle das Limit auf **0** und reihe den Rest ein. Bereits wartende oder laufende Szenen werden nicht doppelt eingereiht.

**Auswahl und Aufgaben.** In der Szenenliste kannst du mehrere Szenen markieren und über **StashMarks · … ausgewählt** einreihen. Beachte auch hier das Limit. Die Aufgaben unter **Einstellungen → Aufgaben** verwenden die Stapelqualität und das Limit aus den Plugin-Einstellungen. Ohne eingetragenes Aufgabenlimit verarbeiten diese Aufgaben alle passenden Szenen.

| Auswahl | Verhalten |
| --- | --- |
| Noch nicht analysiert | Überspringt fertige Stapel und vollständige Einzelscans der aktuellen Datei. Ein kurzer Testausschnitt zählt nicht als vollständiger Scan. |
| Ohne Marker | Prüft zusätzlich direkt vor dem Scan, ob die Szene weiterhin keine Marker hat. |
| Alle Szenen / Auswahl | Bezieht auch Szenen mit Markern oder Einzelscans ein. Fertige Stapel derselben Qualität bleiben erhalten. Bei einem Qualitätswechsel bleiben offene Prüfungen geschützt. |

Die Warteschlange ist für die Stash-Instanz gemeinsam. Pro Szene gibt es ein Stapelergebnis und unabhängig davon einen Einzelscan. Nur die Stapelergebnisse erscheinen in der zentralen Übersicht. **Pausieren** im Dialog greift nach der aktuellen Bildgruppe. **Fortsetzen** hebt die Pause auf. StashMarks belegt nur einen Analyseplatz und gibt ihn nach einer Szene oder nach rund fünf Minuten an die Stash-Aufgabenliste zurück. Eine bereits laufende Modellanfrage kann länger dauern. Nach drei aufeinanderfolgenden Fehlern pausiert der Stapel. Prüfe die Meldung in der Ansicht **Fehler**, korrigiere die Ursache und wähle **Fehler wiederholen** und ggf. **Fortsetzen**.

Die geschätzte Restlaufzeit basiert auf der gemessenen Verarbeitungszeit pro Videosekunde für jede verwendete Qualität. Sie erscheint ab den ersten Fortschrittsdaten und berücksichtigt weder Wartezeiten anderer Stash-Aufgaben noch Pausen außerhalb des Zeitfensters. Sehr frühe Schätzungen und Hochrechnungen bei vielen Bildwechseln können deutlich abweichen. Die laufende Szene zeigt zusätzlich Anzahl und durchschnittliche Dauer der erfolgreichen Modellanfragen.

### Automatik

- **Stapelqualität** hat die Vorgabe `low`. Weitere Werte sind `middle` und `high`. Die Mindestkonfidenz für Stapel ist separat einstellbar und beträgt anfangs 65 %.
- **Neu angelegte Szenen automatisch einreihen** ist zunächst aus. Bei Aktivierung reagiert das Plugin auf [Scene.Create.Post](https://docs.stashapp.cc/in-app-manual/plugins/) für neue Szenen mit verfügbarer Datei und bekannter Dauer. Bereits vorhandene Szenen werden durch das Aktivieren nicht eingereiht.
- **Stapelmarker automatisch speichern** ist zunächst aus. Nur wenn du es ausdrücklich aktivierst, speichert StashMarks beim Abschluss einer Analyse Vorschläge ab dem eingestellten Wert (Vorgabe 95 %). Der Wert ist die höchste Modellbewertung im Abschnitt. Auch hohe Bewertungen können falsch sein. Überschneidungen mit demselben Primärtag bleiben zur Prüfung offen.
- **Zeitfenster** bleibt für ganztägigen Betrieb leer. Beispiele sind `00:00-08:00` oder `22:00-06:00` in der lokalen Zeit des Stash-Containers. Die aktuelle Bildgruppe kann das Ende des Fensters überschreiten.

### Neustart und Nachtbetrieb ohne Browser

Ein aktiver Stapel reiht in Stash selbst die nächsten Arbeitsschritte ein. Nach einem Serverneustart oder zu Beginn eines neuen Zeitfensters braucht er einen Weckruf. Eine geöffnete, sichtbare Stash-Seite sendet diesen beim Laden und etwa alle zwei Minuten. Die [Stash-Hooks](https://github.com/stashapp/stash/blob/develop/pkg/plugin/hook/hooks.go) bieten keinen eigenen Serverstart-Hook.

Für vollautomatischen Betrieb ohne offene Seite kannst du das mitgelieferte `watch.py` als separaten Zeitgeber verwenden. Er prüft lediglich, ob Arbeit ansteht. Er startet keine Bibliotheksauswahl und hebt keine manuelle Pause auf. Beispiel für einen zusätzlichen Docker-Compose-Dienst im selben Netzwerk wie Stash. Kopiere `watch.py` aus dem Plugin-Verzeichnis neben die Compose-Datei. Lege den Stash-API-Schlüssel in einer nur für dich lesbaren lokalen Datei `stash-api-key` ab. Verwende einen vertrauenswürdigen internen Verbindungsweg.

```yaml
services:
  stashmarks-timer:
    image: python:3.13-alpine
    restart: unless-stopped
    command: ["python", "-B", "/watch.py"]
    environment:
      STASH_URL: http://stash:9999
      STASH_KEY_FILE: /run/secrets/stash-key
    volumes:
      - ./watch.py:/watch.py:ro
      - ./stash-api-key:/run/secrets/stash-key:ro
```

Passe Dienstnamen und internen Port an deine Installation an. Ohne Stash-Anmeldung entfallen Schlüsseldatei, ihre Einbindung und `STASH_KEY_FILE`. Alternativ ruft ein vorhandener Zeitplaner alle zwei Minuten `python3 watch.py --once` mit denselben Umgebungsvariablen auf. Der Zeitgeber benötigt weder Medienzugriff noch Ollama-Zugang.

Unter `stashmarks/queue.sqlite` im Stash-Konfigurationsordner liegen Szenentitel, Datei-IDs, Status und Zähler. Die Dateien unter `stashmarks/batch/` enthalten zusätzlich Bewertungen, Tag-Namen und Entscheidungen. Sichere den Ordner gemeinsam mit der Stash-Konfiguration. Der Zeitgeber ist optional. StashMarks verändert die Docker-Konfiguration nicht.

## Erster Einzelscan

Öffne eine Szene und klicke unten links auf **StashMarks**. Kontrolliere die angezeigte Gruppen-ID und die Anzahl der gefundenen Tags. Wähle **Erste 30 s** oder gib einen kurzen Abschnitt in Sekunden an. Wähle die Qualität und klicke auf **Scan starten**. Für lange Videos empfiehlt sich zuerst ein Test mit **Low / Fast**. Ein Scan kann je nach Hardware wesentlich länger dauern als die Wiedergabe des Videos.

| Qualität | Abstand | Lange Bildkante | Bilder je Anfrage | Feinprüfung |
| --- | ---: | ---: | ---: | ---: |
| Low / Fast (Stapel) | 25 s | 224 px | bis zu 8 als Bildtafel | keine |
| Middle (Einzelscan) | 6 s | 320 px | bis zu 4 als Bildtafel | 3 s |
| High / Precise | 2 s | 512 px | bis zu 3 Einzelbilder | 0,5 s |

### Geschwindigkeit ab Version 0.3.0

Für eine 33-minütige Szene mit 100 kurzen Tag-Namen ergibt **Low / Fast** 80 Stichproben in 10 Anfragen. Version 0.2.0 brauchte dafür 396 Stichproben in 132 Anfragen vor der Feinprüfung. Diese Zahlen beschreiben den Arbeitsumfang. Die Laufzeit hängt von Modell, Hardware, Auslastung und Anzahl der Tag-Gruppen ab. Der Einzelscan zeigt vor dem Start die berechnete Zahl der Anfragen für den ersten Durchgang.

Mit **Low / Fast – Sekunden pro Stichprobe** kannst du den Abstand zwischen 5 und 120 Sekunden ändern. Bei 10 Sekunden sind es im Beispiel 25 Anfragen pro Tag-Gruppe, bei 60 Sekunden 5. Für kurze Testausschnitte verkleinert StashMarks das Raster, soweit die bisherigen Mindestabstände von 5, 2 und 1 Sekunde das zulassen.

**Low** eignet sich als grober Überblick. Eine kurze Aktion zwischen zwei Stichproben kann komplett fehlen. Bei einem Wechsel ordnet das Plugin die Grenze der Mitte zwischen den Messpunkten zu. Kontrolliere vor allem bei Low die Zeitangaben vor dem Speichern. Du kannst einen interessanten Abschnitt separat mit **High** nachprüfen. Die Option **Bisherige Profile aus Version 0.2 verwenden** stellt bei Bedarf die alten Zeitabstände, Auflösungen und Einzelbildanfragen wieder her.

Pausiere vor einem Update den Stapel bis zum Ende der aktuellen Anfrage. Bereits fertige Stapelergebnisse bleiben erhalten. Bei der Fortsetzung werden passende Messpunkte aus der bisherigen Version übernommen, soweit sie auf dem neuen Zeitraster liegen. Ein neu gewähltes Raster kann neue Bewertungen erfordern.

Die Stash-Aufgabenliste zeigt den Fortschritt und erlaubt das Abbrechen. Du kannst das Fenster schließen. Öffne StashMarks in derselben Szene erneut, um die Ergebnisse zu sehen. Bei gleicher Datei, Tag-Liste, Modellkonfiguration, Qualität und gleichem Zeitraum setzt ein neuer Start einen unterbrochenen Scan fort. **Neu berechnen** verwirft die bisherigen Bildbewertungen für diese Szene.

## Prüfung und Speicherung im Einzelscan

- **Ansehen** springt im Player an den vorgeschlagenen Start. Beim erneuten Öffnen bleiben die Änderungen auf dieser Seite erhalten.
- Ändere den Tag über die Auswahlliste und korrigiere Start oder Ende in Sekunden. Das Ende muss nach dem Start und innerhalb der Szene liegen.
- **Speichern** erstellt genau einen [Stash-Marker](https://github.com/stashapp/stash/blob/develop/graphql/schema/types/scene-marker.graphql) mit dem gewählten Tag als Primärtag und Titel. Vor dem Anlegen prüft StashMarks erneut, ob bereits ein Marker mit demselben Primärtag im Zeitbereich liegt. Andere Tags können sich zeitlich überlappen. Lade die Seite bei Bedarf neu, um den Marker im Stash-Player zu sehen.
- **Verwerfen** entfernt den Vorschlag aus der aktuellen Ansicht. Beim Neuladen erscheinen die ursprünglichen Vorschläge wieder. Ungespeicherte Änderungen gehen beim Verlassen der Szene verloren.

## Erkennung anpassen

Bei fehlenden Treffern zuerst denselben bekannten Ausschnitt mit **High / Precise**
und **Neu berechnen** prüfen. High verwendet größere Einzelbilder und kürzere
Zeitabstände als Low. Das kann kurze Ereignisse und kleine Details besser erfassen,
kostet aber mehr Rechenzeit. Bei Low lässt sich der Stichprobenabstand auf 5 bis
10 Sekunden verkürzen. Vergleiche die Ergebnisse an manuell geprüften Abschnitten.
Ein niedrigerer Konfidenzwert liefert mehr Vorschläge und kann zugleich mehr
Fehlalarme erzeugen. Ein größeres lokal verfügbares Vision-Modell kann helfen,
muss aber mit denselben Ausschnitten verglichen werden.

### Szenen über Tags ausschließen

Ab 0.4.1 unter **Einstellungen → Plugins → StashMarks** im Feld
**Szenen mit diesen Tags ausschließen** Tag-IDs oder exakte Tag-Namen eintragen,
beispielsweise `1234; StashMarks_Ignore`. Groß-/Kleinschreibung spielt bei Namen
keine Rolle. Ein direkt zugeordneter passender Tag reicht. Untertags werden
nicht automatisch mit ausgeschlossen. Bei Namen mit Komma oder Semikolon die ID
verwenden. Leer lässt alle Szenen zu.

Die Ausschlüsse gelten für alle Einreihungswege und den Einzelscan. Bereits wartende
Szenen werden direkt vor dem Scan erneut geprüft und bei Übereinstimmung als
übersprungen markiert. Eine bereits laufende Analyse wird nicht unterbrochen.
Vorhandene Marker und Ergebnisse bleiben erhalten. Nach Entfernen eines
Ausschluss-Tags kann die Szene erneut eingereiht werden.

StashMarks sendet die Bilder und die Tags aus Gruppe 4200 an die [Ollama-Vision-Schnittstelle](https://docs.ollama.com/capabilities/vision). Low und Middle nummerieren die Einzelbilder auf einer gemeinsamen Bildtafel. Das Modell bewertet jedes Feld separat. Eine Tag-Gruppe enthält bis zu 250 Namen, bei längeren Namen weniger. Große Tag-Listen brauchen mehrere Anfragen pro Bildgruppe. StashMarks speichert auch Teilergebnisse nach jeder Tag-Gruppe. Middle und High prüfen Wechsel zwischen erkannten Tags mit zusätzlichen Bildern. Die Zeitabstände sind keine Genauigkeitsgarantie.

| Einstellung | Vorgabe | Wirkung |
| --- | ---: | --- |
| Mindestkonfidenz | 55 % | Kleinere Werte lassen mehr Treffer zu. Die angezeigte Zahl ist die höchste Modellbewertung im Abschnitt und keine gemessene Trefferquote. |
| Unterbrechungen überbrücken | 1 s | Verbindet benachbarte Treffer desselben Tags bis zur gewählten Pausenlänge. |
| Mindestdauer | 0 s | Filtert nach dem Verbinden kurze Abschnitte heraus. |

Du kannst diese drei Werte ändern und denselben Abschnitt nochmals starten. Die vorhandenen Bewertungen werden weiterverwendet. Gegebenenfalls werden neue Bilder für geänderte Übergänge ausgewertet.

## Daten und Architektur

Verwende nur einen vertrauenswürdigen lokalen Ollama-Dienst. Beim Scan erhält er die ausgewählten Einzelbilder und Tag-Namen. Stash-Zugangsdaten und Dateipfade werden nicht an das Modell übermittelt. StashMarks speichert für die letzte Analyse jeder Szene Zeitpunkte, Tag-IDs, Modellbewertungen und den Scanstatus unter `stashmarks/<Szenen-ID>.json` im Stash-Konfigurationsordner. Die Bilder werden nicht dort gespeichert. Nach Ende eines Auftrags kannst du die zugehörige JSON-Datei löschen, ohne gespeicherte Stash-Marker zu verändern.

Die [Auftragsverwaltung von Stash-AIServer](https://github.com/skier233/Stash-AIServer/blob/main/backend/stash_ai_server/tasks/manager.py) und die [Intervallverarbeitung des AI-Tagging-Plugins](https://github.com/skier233/AIOverhaul_Plugin_Catalog_Official/blob/main/skier_aitagging/marker_handling.py) dienten als Vorbilder. StashMarks setzt die Wiederverwendung von Ergebnissen und das Zusammenführen von Zeitintervallen selbst um und nutzt die Stash-Aufgabenliste. Ein zusätzlicher AI-Server ist nicht erforderlich.
