# Zarządzanie Biblioteką (dawniej Blendy Media Folders) – stan prac

Ostatnia aktualizacja: 2026-12-08 · wersja **2.10.1** · autor: Wiktor Sojda

Wtyczka do segregacji Biblioteki Mediów (katalogi + tagi/kampanie). Szyta pod nasze sklepy, ma działać **we wszystkich**: shav.pl, shavwoman.de, BlendyGo… Bez zależności od motywu.

## Gdzie co jest

| Co | Gdzie |
|---|---|
| Kod (źródło prawdy – rozwój i testy) | `~/Local Sites/shavpl/app/public/wp-content/plugins/blendy-media-gallery-pro/` |
| Aktualna wersja (podmieniana po każdej wersji) | `~/Desktop/Projekty/Wtyczki/blendy-media-gallery-pro/` |
| Archiwum wersji (każda osobno, nie nadpisywać) | `~/Desktop/Projekty/Wtyczki/blendy-media-gallery-pro-wersje/blendy-media-gallery-pro-X.Y.Z.zip` |
| Paczka do wgrania na domeny | `~/Desktop/blendy-media-gallery-pro.zip` (budować bez tego pliku `.md`) |
| Stara wersja 1.0.0 (porzucona, nietknięta) | `~/Local Sites/blendygopol/app/public/wp-content/plugins/blendy-media-gallery-pro/` |
| Repo git | https://github.com/wiktorsojda/WordPress-Media-Plugin (założone przez użytkownika 2026-12-08) |

Pliki: `blendy-media-gallery-pro.php` (główna klasa + operacje wspólne `create_tag/create_folder/move_files/tag_files`), `includes/rest.php` (API dla AI), `assets/admin.js`, `assets/admin.css`. Bez builda. Dokumentacja API: `API-AI.md` (jak `STAN-WTYCZKI.md` – poza paczką).

Wdrożenie: użytkownik sam wgrywa zip (Wtyczki → Dodaj nową → Wyślij → „Zastąp bieżącą”). Produkcja jest read-only dla Claude.

## Założenia (ustalone z użytkownikiem)

1. **Lekko, optymalnie, zdrowo.** Zero interwałów i MutationObserverów; skrypty tylko na `wp_enqueue_media` w adminie; nic na froncie. Dane to zwykłe taksonomie WP (`media_folder`, `media_tag`) – przetrwają wyłączenie wtyczki.
2. **Folder = czym plik jest** (zwykle jeden; od 2.10.0 na życzenie użytkownika plik może leżeć w kilku katalogach naraz). **Tag = cecha przecinająca foldery** (kampania, kolor, urządzenie, kanał) – dowolnie wiele.
3. **Tylko trzy katalogi nadrzędne (domyślne, w tej kolejności): 1. Produkty, 2. Promocje, 3. Banery.** Bez nadmiaru folderów – resztę rozróżniają tagi.
4. Produkt: `Produkty › [produkt] › Warianty / Zdjęcia sklepu / Slidery` (rodzeństwo, nie zagnieżdżone). **Warianty: przy imporcie wybór – osobny katalog na każdy wariant (`Warianty › Czarny`, `Złoty · 3`) albo wszystkie razem w „Warianty”** (od 2.9.0; wcześniej zawsze jeden folder). Slidery i banery łączone z kampaniami **tagami „w locie”** (przeciągnięcie na tag).
5. **Kampania = tag z flagą** (term meta `bmgp_campaign`), nie folder – obejmuje slidery z produktów, banery i grafiki naraz. W drzewie pokazywana pod „Promocje”: wszystkie (najnowsze pierwsze) we własnym przewijanym okienku (~6 wierszy, `max-height:172px`, cień na dole gdy jest więcej), od 9 pozycji pole „Szukaj promocji…” (2.7.3 – zastąpiło „5 najnowszych + Archiwum”). Zwykłe tagi (kolor, kanał) w sekcji „Tagi”.

## Co działa (przetestowane w Chrome/Playwright na lokalnym shav.pl)

- Panel w Bibliotece mediów (siatka) i w **każdym** oknie wp.media opartym o zapytanie (obrazek produktu, galeria, Gutenberg…). Pomijany w edycji galerii.
- Katalogi nadrzędne subtelnie wyróżnione: półgruby tekst + odstęp; trzy domyślne mają wyciszoną ikonę (Produkty `products`, Promocje `megaphone`, Banery `format-image`, filtr `bmgp_root_icons`). Kolejność: nadrzędne wg szkieletu, podfoldery produktu wg `product_subfolders()`, reszta alfabetycznie.
- **Kampanie** pod „Promocje”: „+” przy Promocje = nowa kampania; klik = wszystkie pliki kampanii z każdego folderu (zawężanie klikiem w folder); przeciągnięcie = dopięcie. Tag ↔ kampania przełączane ikoną (megafon / etykieta). **Nowy wpis promocji** (CPT `promocje` shav.pl, `shav_promo` shavwoman – filtr `bmgp_campaign_post_types`, także z MCP/REST) zakłada kampanię o tej samej nazwie, raz na wpis (post meta `_bmgp_campaign_tag`).
- **2.5.0 – promocje z zaznaczenia:** pasek zaznaczenia ma „★ Do promocji…” (tylko promocje, najnowsze pierwsze; „+ Nowa promocja „x”” na górze tylko gdy nic nie pasuje, inaczej na końcu – Enter nie robi duplikatu), „Przenieś…”, „Dodaj tag…” (już tylko zwykłe tagi) + 3 ostatnie promocje jako jednoklikowe pigułki. Opcje wybieraka się zawijają (pełne nazwy), przyciski mają tooltipy. W interfejsie słowo „promocja” zamiast „kampania” (w kodzie dalej `campaign`).
- **Skala (sprawdzone 2026-11-18 na 25 tagach i 100 promocjach):** lista tagów przewija się osobno (min. ~3 wiersze), od 9 tagów wyszukiwarka tagów; lista promocji od 9 pozycji ma pole „Szukaj promocji…” (2.7.3: okienko przewijane, przerysowanie zachowuje miejsce przewinięcia, aktywna promocja przewijana do widoku przy pierwszym rysowaniu); wybierak bez limitu pozycji (filtruje od 1. litery). Lista tagów zajmuje maks. 22% wysokości panelu (min. ~2 wiersze) – reszta dla katalogów. Panel ze 100 promocjami gotowy w ~1 s.
- **Cmd/Ctrl/Shift + klik w siatce** (2.5.4): jeden nasłuch `click` w fazie capture na przeglądarce – gdy jest modyfikator, a tryb „select” nieaktywny, klika natywny `.select-mode-toggle-button`; resztę (toggle / zakres) robi core `toggleSelectionHandler`. Zwykły klik dalej otwiera edycję. Na Macu Ctrl+klik = menu kontekstowe (nie dochodzi), działa Cmd.
- **Menu prawego kliku** (2.6.0): na zaznaczonym pliku = całe zaznaczenie, na innym = tylko ten plik (zaznaczenie nietknięte – ważne w oknach z pojedynczym wyborem). Pozycje: 3 ostatnie promocje (1 klik), „Inna lub nowa promocja…”, „Przenieś do katalogu…”, „Dodaj tag…” (ten sam wybierak co w pasku – `pickHost` = 'bar' | 'menu', nasłuchy wybieraka natywne, bo w menu jest poza elementem panelu), „Zdejmij …” przy aktywnym filtrze, „Edytuj plik” (siatka: natywne okno edycji; okna wp.media: editLink w nowej karcie), „Kopiuj adres URL” (też wiele naraz), „Otwórz w nowej karcie”. **Celowo bez „Usuń”.** Shift + prawy klik = menu przeglądarki. Zamyka: Esc (nie zamyka okna wp.media), klik obok, przewinięcie, resize, blur. Przy krawędzi ekranu odwraca się. Element menu tworzony przy pierwszym użyciu (z-index 200000 – nad wp.media).
- **API dla AI `bmgp/v1`** (2.7.0, opis w `API-AI.md`): stan, lista mediów (folder ścieżką, promocja/tag nazwą), przenieś, dodaj do promocji (tworzy brakującą), tagi, promocje, foldery. Logowanie (od 2.8.0): tylko hasło aplikacji WP. MCP: moduł `~/Desktop/AUTOMATYZACJA I AI /bmgp-media.mjs`.
- **Pobierz** w menu prawego kliku (2.7.0): AJAX `bmgp_download` (nonce) – 1 plik = sam plik (Content-Disposition), wiele = ZIP (ZipArchive, bez kompresji, dubel nazw → `-2`), limit 300 (`bmgp_download_limit`). Pobieranie przez ukryty iframe – strona się nie przeładowuje. Bez ZipArchive pozycja dla wielu plików się nie pokazuje.
- **2.10.1 (2026-12-08):** podfoldery produktu (Warianty / Zdjęcia sklepu / Slidery) przy nowym katalogu w „Produkty” **tylko, gdy nazwa pasuje całymi słowami do produktu WooCommerce** (`find_products()` zwraca `word`). Katalog typu „Strona sklepu” (zdjęcia na shop page) zostaje zwykłym katalogiem. Gdy do takiego katalogu zaczytasz zdjęcia produktu (⬇), podfoldery dokładają się wtedy (`ajax_import_product`). Dotyczy też REST `POST /folders`. Istniejących podfolderów wtyczka nie usuwa.
- **2.10.0 (2026-12-08):** (1) **Naprawiona pusta zakładka „Prześlij pliki”** w oknach wp.media (brak przycisku „Wybierz pliki”, działał tylko drag&drop): `listenTo( this.controller, … )` w Backbone 1.6 – ramka wp.media przekazuje on/off do kolekcji stanów, więc przy sprzątaniu `remove()` panelu rzucał błąd i przerywał przełączenie zakładki. Teraz `controller.on( …, this )` (dispose zdejmuje). (2) **Edycja/tworzenie galerii i playlist, galeria produktu Woo** (`isPickOnly()`: `selection.multiple === 'add'`, stan `*gallery*`/`*playlist*`, `wp.media.frames.product_gallery`): zaznaczanie nie wywołuje paska akcji; prawy klik i przeciąganie działają. W zwykłym oknie wstawiania pasek bez zmian. (3) **Plik w kilku katalogach:** model `bmgpFolders` (+ `bmgpFolder` = pierwszy, zgodność), `move_files( ids, folder, mode )` – `move` / `add` / `remove` (z podkatalogami), AJAX `assign` i REST `/media/move` przyjmują `mode`, REST `/media` zwraca `folders`. UI: przycisk „Też do…” w pasku, „Dodaj też do katalogu…” i „Wyjmij z „X”” (przy aktywnym katalogu) w menu prawego kliku, przeciągnięcie z Alt/⌥ = dodanie (zielony podpis pod kursorem), w szczegółach pliku etykiety katalogów z × + select „+ Dodaj do katalogu…” (ukryte pole `bmgp_folders`). Liczniki z podkatalogami nie liczą pliku dwa razy (`state.multi` = zestawy katalogów plików w >1). Import zdjęć produktu dalej rusza tylko pliki „Bez katalogu”.
- **2.9.1 (2026-11-23):** usunięta sekcja „Wgrywane pliki dostaną tag / trafią do” (zbędna – tagi nadaje agent), lista tagów mniejsza (`max-height` 32% → 22%, `min-height` 84 → 58 px). **Klik w katalog / tag / promocję nie przewija list na górę:** `render()` zapamiętuje `scrollTop` obu list przed przerysowaniem i przywraca na końcu (listy dzielą wysokość panelu – gdy jedna się na chwilę opróżnia, druga rośnie i przeglądarka zeruje jej przewinięcie, więc zapis musi być przed `renderFolders()`); dodatkowo `renderFolders`/`renderTags` trzymają przewinięcie przy samodzielnym wywołaniu.
- **2.9.0 (2026-11-20):** (1) **okienko importu zdjęć produktu** zamiast `confirm()`: lista dopasowań z checkboxami (zaznaczone tylko najlepsze), wyszukiwarka innego produktu (zaznaczenia przeżywają wyszukiwanie), wybór ułożenia wariantów. `find_products()`: fraza jako całe słowa (Shav 2 ≠ Shav 20), dokładna nazwa > opublikowany > krótsza nazwa; bez dopasowań całymi słowami – zwykłe „zawiera”. Przyczyna ostrzy w shav 2 na shav.pl: stary import brał wszystkie tytuły z „shav 2” (Golarka Shav 2, Ostrze foliowe Shav 2 – szkic, Shav 2 Biały, Zestaw Shav 2 + Handler). Nazwy wariantów: `variation_label()` (wartości atrybutów, globalne → nazwa termu). (2) **Filtry: katalog = czysty start** – klik w katalog / promocję / lupkę / select mobilny zdejmuje tag, frazę i natywne filtry WP (w siatce: search, type, uploadedTo, author, year, monthnum; w oknach wp.media tylko search i data – typ bywa narzucony). Zwykły tag klikany po katalogu zawęża. Pigułki z × (zdejmuje pojedynczy filtr). Ponowny klik w aktywny katalog czyści dodatki.
- **2.8.1 (2026-11-20):** nazwa wtyczki „Zarządzanie Biblioteką” (autor Wiktor Sojda). Folder, slug `blendy-media-gallery-pro`, text domain i prefiksy `bmgp` bez zmian – WP rozpoznaje wtyczkę po folderze, więc „Zastąp bieżącą” dalej działa, a dane zostają.
- **2.8.0 (2026-11-20):** usunięty własny token `BMGP_AI_TOKEN` (działał domyślnie jako pierwszy admin i przyjmował token w URL) – API tylko przez standardowe logowanie WP (hasło aplikacji; MCP bierze je z pęku kluczy woo-products). Filtr folderu wspólny dla panelu i API (`folder_clause()` – „Promocje” także w API). API `/media`: hurtowe wczytanie cache (`prime_media()` – 200 plików ≈ 6 zapytań zamiast setek), `search` szuka jak w panelu (flaga `bmgp_search`). JS: `archiveInput` → `promoInput`.
- **„Promocje” = folder + wszystkie pliki z dowolnej promocji** (2.7.2): wcześniej klik i lupka w Promocjach szukały tylko plików fizycznie w folderze Promocje (pusty – pliki promocji leżą w Produktach/Banerach), więc wynik był zawsze pusty. `filter_query` dla `promoRoot` robi `OR` (folder | tag-promocja), `matches()` w JS tak samo. Lupka w Promocjach szuka po nazwie pliku i nazwie promocji („black” → pliki „black ffrieday”). Licznik przy Promocjach dalej liczy tylko pliki w folderze.
- **Lupka przy każdym katalogu nadrzędnym**: pole wyszukiwania pod katalogiem, szuka tylko w nim (natywny prop `search` + filtr folderu); Esc / ponowny klik w lupkę / **klik w sam katalog** / wyjście poza katalog zamyka i czyści frazę. Pole kompaktowe 26 px (mocny selektor `.bmgp-tree input…` – core podbija input[type=search]).
- **Akcje masowe** (pasek zaznaczenia w panelu; w siatce w trybie „Zaznaczanie wielu” już od 1 pliku): „Przenieś do…” (lista katalogów ze ścieżkami + wyszukiwanie) i „Dodaj tag…” (kampanie pierwsze, gdy brak nazwy: **domyślnie (Enter) „Nowy tag „x””**, „Nowa kampania „x” (w Promocjach)” dopiero drugą opcją – w 2.4.0 było odwrotnie i tag „zespół” wpadł do Promocji), strzałki + Enter, Esc zamyka; „Zdejmij #tag” przy aktywnym filtrze tagu. Komunikat potwierdzenia w pasku.
- Katalogi ze szkieletu (Produkty/Promocje/Banery) – bez zmiany nazwy i usuwania z panelu (flaga `core` w stanie).
- Panel równo z natywnym paskiem `wp-filter` i przyklejony (sticky) przy przewijaniu.
- **Przeciągnij na folder = przenieś, na tag = dopnij tag.** Działa dla zaznaczenia wielu plików. „Bez katalogu” przyjmuje upuszczenie (wyjęcie z folderu).
- Filtr folder + tag naraz (pigułki aktywnych filtrów + „Wyczyść”). Folder nadrzędny pokazuje też podfoldery, liczniki sumowane.
- Drzewo zwijane (strzałka, ←/→), stan zapamiętany w localStorage; domyślnie rozwinięty 1. poziom.
- Sekcja „Tagi i kampanie”: tworzenie, zmiana nazwy, usuwanie, wyszukiwarka tagów (gdy > 8), pasek „Zdejmij #tag” dla zaznaczonych.
- Szczegóły pliku: pole „Katalog” (select) + **etykiety tagów** z podpowiedziami i ochroną przed duplikatami wielkości liter. Zapis natywnym `save-attachment-compat` (ukryte pole `attachments[ID][media_tag]`).
- Upload: pliki trafiają do aktywnego folderu (parametr `bmgp_folder` doklejany w plupload `BeforeUpload`). **2.9.1: pole „Wgrywane pliki dostaną tag” usunięte** – tagowaniem zajmuje się agent (MCP); PHP dalej przyjmuje `bmgp_tags` przy uploadzie, ale panel go nie wysyła.
- Sortowanie: data, nazwa, **waga pliku** (meta `_blendy_attachment_filesize`, uzupełniana przy aktywacji/aktualizacji).
- Wyszukiwarka mediów znajduje też: pliki z tagiem o pasującej nazwie, pliki z **folderu o pasującej nazwie (+ podfoldery)**, **zdjęcia produktów WooCommerce o pasującej nazwie** (główne, galeria, warianty).
- **Nowy produkt w „Produkty”** → podfoldery tworzą się same + pytanie „Znalazłem w sklepie: … Wrzucić zdjęcia?” (główne+galeria → Zdjęcia sklepu, warianty → Warianty). Ruszane są **tylko pliki „Bez katalogu”**. Ten sam import pod ikoną ⬇ przy folderze produktu.
- Uprawnienia: zarządzanie folderami / zmiana nazw / usuwanie tagów = `manage_categories` (filtr `bmgp_manage_capability`); przypisywanie, tagowanie, nowy tag = `upload_files` + `edit_post` dla każdego pliku. Nazwy renderowane przez `textContent` (XSS sprawdzony).
- Aktualizacja: `admin_init` porównuje opcję `bmgp_version`; puste foldery domyślne z 2.0.0 są podmieniane na nowy szkielet.
- Migracja 2.3.0 (`migrate_230`, przetestowana lokalnie): dokłada brakujące Produkty/Promocje/Banery; usuwa **tylko puste** stare domyślne (Marketing, Treści, Grafiki UI, Wideo; Akcesoria i Zestawy w Produktach); w każdym produkcie „Packshoty” → „Zdjęcia sklepu” (zmiana nazwy, pliki zostają), pusty „Lifestyle” znika, brakujące podfoldery są dokładane. Niepuste foldery zostają nietknięte.

## Ważne decyzje techniczne (żeby nie odkrywać na nowo)

- WP odrzuca nieznane klucze `query[...]` w `query-attachments` → `filter_query()` czyta `$_REQUEST['query']['bmgp_folder'|'bmgp_tag']`.
- Filtr panelu wpięty w natywny walidator kolekcji (`collection.filters.bmgp`) – bez tego WP przywraca do widoku pliki, które przestały pasować.
- Przy „Wszystkie” prop `bmgp_folder` jest **unset**, nie `''` – inaczej WP przestaje dopinać świeże uploady do widoku.
- Sortowanie po wadze przez `orderby=filesizeInBytes` (pole modelu JS → zgodna kolejność po stronie klienta), w PHP meta_query z `OR NOT EXISTS`.
- Siatka: core ma `overflow` na `.media-frame`, `.media-frame-content`, `.attachments-browser` – zdjęte w trybie siatki, bo blokowały sticky.
- `input[type=hidden]` nie ma osobnego `defaultValue` → etykiety używają flagi `data-dirty`.
- Pierwsze wczytanie modelu (`undefined → wartość`) nie jest zmianą – pomijane w nasłuchu `change:bmgpFolder/bmgpTags`.
- Core WP ma regułę `[role="treeitem"] span[aria-hidden] { position:absolute; font-size:20px }` – ikony w drzewie potrzebują selektora `.bmgp-item .bmgp-icon.dashicons`.
- Tryb „Zaznaczanie wielu” w siatce: core (`media-grid.js` `fixPosition`) przypina pasek `position:fixed; right:20px` z inline szerokością całej przeglądarki (z kolumną panelu) – przyciski lądowały pod panelem. Poprawka CSS: `padding-left` + `clip-path` na `.fixed > .media-toolbar` (szerokości nie ruszamy – JS core by ją nadpisał; handler jest `_.bind`-owany w initialize, więc patch prototypu nic nie da).
- `ajax_create` dla tagu: istniejąca nazwa → zwraca jej ID (nie błąd) – wybierak wysyła po prostu wpisaną nazwę.
- Filtry PHP: `bmgp_campaign_post_types`, `bmgp_root_icons`, `bmgp_skeleton`, `bmgp_product_subfolders`, `bmgp_product_image_map`, `bmgp_search_product_images`, `bmgp_manage_capability`.

## Znane ograniczenia

- Upload przeciągnięty bezpośrednio na blok Gutenberga (REST) i strona „Media → Dodaj plik” nie znają folderu → „Bez katalogu”.
- Poniżej 900 px panel ukryty; zamiast niego (2.7.1) **jeden natywny select „Katalog / promocja / tag” w pasku filtrów WP** (widok paska `bmgpMobile`, priorytet -72) – jeden wybór = jeden filtr. Przetestowane na iPhone 13 (Playwright). Akcje masowe na telefonie: tylko natywne; menu prawego kliku = długie przytrzymanie na Androidzie (iOS go nie wywołuje).
- Przy wielu powiadomieniach admina dół panelu widać dopiero po lekkim przewinięciu (potem sticky).
- Import zdjęć produktu: galerie zawierają czasem zdjęcia innych produktów (np. myjka w galerii Shav 2) – trafią do folderu produktu, jeśli nie mają folderu wcześniej. Najpierw przypisać akcesoria. Import nie zabiera plików z innych folderów – źle przypisane wcześniej (np. ostrza w shav 2 na shav.pl z 2.8.x) trzeba przenieść ręcznie.
- Folder „fader” usunął ręcznie użytkownik (potwierdzone 2026-11-18). Wcześniejsze zniknięcie „Akcesoria” (id 55) niepotwierdzone – najpewniej też ręcznie; wtyczka kasuje foldery tylko na „Usuń” i przy migracjach (wyłącznie puste domyślne).
- Akcje masowe i kampanie przetestowane w Bibliotece (siatka); w oknach wp.media (np. obrazek produktu) pasek pokazuje się od 2 zaznaczonych – nie testowane ręcznie w 2.4.0.
- Okna dialogowe to natywne `prompt/confirm/alert` – działa, ale do podmiany na ładniejsze, jeśli UX będzie tego wymagał.

## Do zrobienia (kolejność do ustalenia z użytkownikiem)

1. **MCP podpięte**: wspólny moduł `~/Desktop/AUTOMATYZACJA I AI /bmgp-media.mjs` → narzędzia `shavpl_media_*`, `shav_media_*`, `blendygo_media_*`. Logowanie hasłem aplikacji z pęku kluczy woo-products (od 2.8.0 jedyna droga; `bmgp-tokens.json` już niepotrzebny). **Do zrobienia przez użytkownika:** wgrać wtyczkę na domeny (stan 2026-11-20: żadna produkcja).
2. Repo git dla wtyczki.
3. Ewentualnie: folder dla uploadów z Gutenberga (REST `rest_after_insert_attachment`), ładniejsze modale zamiast `prompt`, masowe tagowanie z pola tekstowego.

## Jak testować lokalnie

Local by Flywheel, strona **shav.pl** (`https://shavpl.local`, site ID `62pLmwQDS`). Jedyny działający Local. Binaria: PHP `lightning-services/php-8.2.29+0`, MySQL `mysql-8.4.0+2`.

```bash
R="/Applications/Local.app/Contents/Resources/extraResources/lightning-services"
export PATH="$R/mysql-8.4.0+2/bin/darwin-arm64/bin:$PATH"
PHP="$R/php-8.2.29+0/bin/darwin-arm64/bin/php"
WPCLI="/Applications/Local.app/Contents/Resources/extraResources/bin/wp-cli/wp-cli.phar"
# plik w scratchpadzie: <?php define('DB_HOST','localhost:'.getenv('HOME').'/Library/Application Support/Local/run/62pLmwQDS/mysql/mysqld.sock');
"$PHP" -d memory_limit=1024M "$WPCLI" --path="$HOME/Local Sites/shavpl/app/public" --require=<plik-db-host.php> plugin list
```

Uwaga: `CLAUDE.md` motywu opisuje inną maszynę (`shavtest`, `/Users/jakubjamroz`) – tutaj obowiązują ścieżki z tego pliku.

Ciasteczka logowania do testów (zapisz wynik jako JSON i dodaj oba do kontekstu Playwrighta, domena `shavpl.local`, `secure: true`):

```bash
"$PHP" "$WPCLI" --path=… --require=… eval '$e=time()+3*3600; echo json_encode([
 ["name"=>SECURE_AUTH_COOKIE,"value"=>wp_generate_auth_cookie(1,$e,"secure_auth")],
 ["name"=>LOGGED_IN_COOKIE,"value"=>wp_generate_auth_cookie(1,$e,"logged_in")]]);'
```

Przeglądarka: `playwright-core` z `node_modules` motywu shavPL + systemowy Chrome (`channel: 'chrome'`). Logowanie: ciasteczka z `wp_generate_auth_cookie()` (secure_auth + logged_in) dla admina (ID 1) wygenerowane przez `wp eval`, dodane do kontekstu. Wordfence blokuje payloady XSS w żądaniach (403) – testy XSS przez `wp eval`. Błędy JS z `scss-wp-editor` (CodeMirror) i „Unexpected token ')'” na stronie produktu są obce (występują bez wtyczki).

Po testach sprzątać tylko własne dane testowe (folder „fader” w głównym poziomie należy do użytkownika).

Wydanie wersji (po podbiciu `Version` i `VERSION`; potem commit + push do repo):
```bash
cd plugins && W=~/Desktop/Projekty/Wtyczki
rm -f ~/Desktop/blendy-media-gallery-pro.zip
zip -rq ~/Desktop/blendy-media-gallery-pro.zip blendy-media-gallery-pro -x '*.DS_Store' '*/STAN-WTYCZKI.md' '*/API-AI.md' '*/README.md' '*/.gitignore' '*/.git/*'
cp -n ~/Desktop/blendy-media-gallery-pro.zip "$W/blendy-media-gallery-pro-wersje/blendy-media-gallery-pro-X.Y.Z.zip"   # archiwum – każda wersja osobno
rsync -a --delete --exclude .DS_Store --exclude .git blendy-media-gallery-pro/ "$W/blendy-media-gallery-pro/"                       # aktualna wersja
```
