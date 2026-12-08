# Zarządzanie Biblioteką – API dla AI (REST `bmgp/v1`)

Działa na każdej domenie z wtyczką ≥ 2.7.0. Baza: `https://<domena>/wp-json/bmgp/v1`.

## Logowanie

**Hasło aplikacji WordPressa** użytkownika, który zarządza mediami: HTTP Basic `login:hasło-aplikacji`.
MCP bierze je z pęku kluczy woo-products (`<sklep>:wp_user`, `<sklep>:wp_app_password`).
Od 2.8.0 wtyczka nie ma własnego tokenu (`BMGP_AI_TOKEN` usunięty – można go skasować z wp-config).

Uprawnienia jak w panelu: odczyt, przenoszenie, tagowanie, promocje = `upload_files`;
nowe foldery i zmiana nazw tagów = `manage_categories`.

## Konwencje

- **Folder**: ID albo ścieżka `Produkty/shav 2/Slidery` (separator `/` lub `›`, wielkość liter bez znaczenia); `none` lub `0` = bez katalogu.
- **Tag / promocja**: ID albo nazwa (wielkość liter bez znaczenia). Promocja = tag z flagą `promo: true`.
- Odpowiedzi zapisu zwracają `changed`/`moved` i `skipped` (nie załącznik albo brak uprawnień do pliku).

## Endpointy

| Metoda | Ścieżka | Co robi |
|---|---|---|
| GET | `/state` | drzewo folderów (`path`), tagi i promocje (`promo`, `post_id`), liczniki |
| GET | `/media` | lista plików (`folder=Promocje` = też wszystkie pliki promocji; `search` szuka też po nazwie tagu/promocji, folderu i produktu). Parametry: `folder`, `tag`, `promo`, `search`, `orderby` (date/title/size), `order`, `per_page` (≤200), `page` |
| POST | `/media/move` | `{ids:[…], folder, mode}` – `move` (domyślnie) = przenieś, `add` = dodaj do katalogu (plik zostaje też w dotychczasowych), `remove` = wyjmij z katalogu. Pliki z `/media` mają `folders:[{id,path}]` (`folder` = pierwszy) |
| POST | `/media/promo` | `{ids:[…], promo:"Black Friday 2026", mode:"add"/"remove"}` – **dodaj do promocji; brakująca powstanie** |
| POST | `/media/tag` | `{ids:[…], tag, mode:"add"/"remove", create:true, promo:false}` – zwykły tag |
| GET | `/promotions` | promocje, najnowsze pierwsze (`count`, `post_id` wpisu promocji) |
| POST | `/promotions` | `{name}` – utwórz promocję (istniejący tag o tej nazwie zostaje oznaczony) |
| GET | `/promotions/{id}/media` | pliki promocji (do 200) |
| POST | `/tags` | `{name, promo:false}` – utwórz tag |
| POST | `/tags/{id}` | `{promo:true/false}` przełącz; `{name}` zmień nazwę (manage) |
| POST | `/folders` | `{name, parent}` – w `Produkty` same tworzą się Warianty / Zdjęcia sklepu / Slidery |

Element `/media`: `id, title, filename, url, mime, width, height, filesize, alt, date, folder{id,path}|null, tags[{id,name,promo}]`.

## Przykłady

```bash
U='login:haslo-aplikacji'; B=https://shav.pl/wp-json/bmgp/v1
curl -s -u "$U" "$B/media?folder=Banery&promo=Black%20Friday%202026"
curl -s -u "$U" -H "Content-Type: application/json" \
     -X POST "$B/media/promo" -d '{"ids":[123,124],"promo":"Black Friday 2026"}'
```

## MCP (Claude)

Narzędzia `shavpl_media_*` / `shav_media_*` / `blendygo_media_*` (overview, list, add_to_promo, move, tag,
promotions, create_folder) – wspólny moduł `~/Desktop/AUTOMATYZACJA I AI /bmgp-media.mjs`.
Logowanie hasłem aplikacji z pęku kluczy woo-products. Po zmianie kodu serwerów: `/mcp` → reconnect.

## Automatycznie (bez API)

Nowy wpis promocji (`promocje` shav.pl, `shav_promo` shavwoman – też tworzony przez MCP `create`/`clone`)
zakłada promocję w mediach o tej samej nazwie (`post_id` w odpowiedziach wskazuje ten wpis).
