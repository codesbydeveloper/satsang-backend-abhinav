# Thakorji Shangar catalog keys (stable)

The server knows every Thakorji Shangar item only by this key (migration `043_thakorji_shangar.sql`). The app must use
the same keys when it reads the catalogue, buys an item and saves a look.

**Format:** `<group>:<slug>`, the slug made from the item's English name: lower case, every run of other characters
becomes one hyphen ("Rose & jasmine" → `rose-jasmine`). A key never depends on the item's position in
`ThakorjiShangarCatalog.cs`: adding, removing or reordering items in the app does not change it.

**Rules for new items:** a new item gets a new key the same way. If its slug is already used in its group, add a short
suffix (`-2`, `-3`, …). Never reuse or rename a key that may have been bought or saved; renaming the displayed name
(in the Admin Panel) does not change the key. "None" and the retired jewelry slot are not items; a look without a scene
means a transparent background.

**Duplicates when the list was made (24 Dec 2026):** none. No key needed a suffix.

"Index today" is the item's position in the app group list in `ThakorjiShangarCatalog.cs` on 24 Dec 2026, so the app can
map its current indices to keys once. Do not store it: it is not stable.

108 items in 14 groups.

## Mukut & pagh (`head` → category `headwear`, 15 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `head:suvarna` | Suvarna | સુવર્ણ | 1 |
| `head:ruby` | Ruby | માણેક | 2 |
| `head:lotus` | Lotus | કમળ | 3 |
| `head:rose` | Rose | ગુલાબી | 4 |
| `head:sky` | Sky | આસમાની | 5 |
| `head:kesar` | Kesar | કેસરી | 6 |
| `head:white` | White | સફેદ | 7 |
| `head:mayur` | Mayur | મયૂર | 8 |
| `head:violet` | Violet | જાંબલી | 9 |
| `head:red-dots` | Red dots | લાલ બંધેજ | 10 |
| `head:emerald` | Emerald | લીલો બંધેજ | 11 |
| `head:saffron` | Saffron | કેસરી બંધેજ | 12 |
| `head:kutch` | Kutch | કચ્છી | 13 |
| `head:patola` | Patola | પટોળું | 14 |
| `head:pearl` | Pearl | મોતી | 15 |

## Kalgi (`kalgi` → category `headwear`, 2 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `kalgi:peacock` | Peacock | મોરપીંછ | 1 |
| `kalgi:fan` | Fan | છોગું | 2 |

## Tops (`top` → category `upper_wear`, 15 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `top:suvarna` | Suvarna | સુવર્ણ | 1 |
| `top:ruby` | Ruby | માણેક | 2 |
| `top:lotus` | Lotus | કમળ | 3 |
| `top:rose` | Rose | ગુલાબી | 4 |
| `top:sky` | Sky | આસમાની | 5 |
| `top:kesar` | Kesar | કેસરી | 6 |
| `top:white` | White | સફેદ | 7 |
| `top:mayur` | Mayur | મયૂર | 8 |
| `top:violet` | Violet | જાંબલી | 9 |
| `top:red-dots` | Red dots | લાલ બંધેજ | 10 |
| `top:emerald` | Emerald | લીલો બંધેજ | 11 |
| `top:saffron` | Saffron | કેસરી બંધેજ | 12 |
| `top:kutch` | Kutch | કચ્છી | 13 |
| `top:patola` | Patola | પટોળું | 14 |
| `top:pearl` | Pearl | મોતી | 15 |

## Ghagharo (`skirt` → category `lower_wear`, 15 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `skirt:suvarna` | Suvarna | સુવર્ણ | 1 |
| `skirt:ruby` | Ruby | માણેક | 2 |
| `skirt:lotus` | Lotus | કમળ | 3 |
| `skirt:rose` | Rose | ગુલાબી | 4 |
| `skirt:sky` | Sky | આસમાની | 5 |
| `skirt:kesar` | Kesar | કેસરી | 6 |
| `skirt:white` | White | સફેદ | 7 |
| `skirt:mayur` | Mayur | મયૂર | 8 |
| `skirt:violet` | Violet | જાંબલી | 9 |
| `skirt:red-dots` | Red dots | લાલ બંધેજ | 10 |
| `skirt:emerald` | Emerald | લીલો બંધેજ | 11 |
| `skirt:saffron` | Saffron | કેસરી બંધેજ | 12 |
| `skirt:kutch` | Kutch | કચ્છી | 13 |
| `skirt:patola` | Patola | પટોળું | 14 |
| `skirt:pearl` | Pearl | મોતી | 15 |

## Churidar (`lengha` → category `lower_wear`, 9 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `lengha:suvarna` | Suvarna | સુવર્ણ | 1 |
| `lengha:ruby` | Ruby | માણેક | 2 |
| `lengha:lotus` | Lotus | કમળ | 3 |
| `lengha:rose` | Rose | ગુલાબી | 4 |
| `lengha:sky` | Sky | આસમાની | 5 |
| `lengha:kesar` | Kesar | કેસરી | 6 |
| `lengha:white` | White | સફેદ | 7 |
| `lengha:mayur` | Mayur | મયૂર | 8 |
| `lengha:violet` | Violet | જાંબલી | 9 |

## Khes (`khes` → category `bracelets`, 3 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `khes:suvarna` | Suvarna | સુવર્ણ | 1 |
| `khes:ruby` | Ruby | માણેક | 2 |
| `khes:rose` | Rose | ગુલાબી | 3 |

## Haar (`haar` → category `accessories`, 6 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `haar:sun` | Sun | સૂર્ય | 1 |
| `haar:ruby` | Ruby | માણેક | 2 |
| `haar:turquoise` | Turquoise | ફીરોઝી | 3 |
| `haar:pearls` | Pearls | મોતી | 4 |
| `haar:emerald` | Emerald | પન્ના | 5 |
| `haar:ruby-pearls` | Ruby pearls | માણેક મોતી | 6 |

## Flowers (`flowers` → category `accessories`, 6 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `flowers:rose-jasmine` | Rose & jasmine | ગુલાબ મોગરો | 1 |
| `flowers:marigold` | Marigold | ગલગોટા | 2 |
| `flowers:lotus` | Lotus | કમળ | 3 |
| `flowers:jasmine` | Jasmine | મોગરો | 4 |
| `flowers:rose` | Rose | ગુલાબ | 5 |
| `flowers:mixed` | Mixed | મિશ્ર | 6 |

## In hand (`hand` → category `accessories`, 9 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `hand:rose` | Rose | ગુલાબ | 1 |
| `hand:lotus` | Lotus | કમળ | 2 |
| `hand:gold-staff` | Gold staff | સોનાની છડી | 3 |
| `hand:daisy` | Daisy | ડેઝી | 4 |
| `hand:sunflower` | Sunflower | સૂરજમુખી | 5 |
| `hand:bouquet` | Bouquet | ગુચ્છો | 6 |
| `hand:peacock-staff` | Peacock staff | મોર છડી | 7 |
| `hand:silver-staff` | Silver staff | ચાંદીની છડી | 8 |
| `hand:ruby-staff` | Ruby staff | માણેક છડી | 9 |

## Ornaments (`jewelry` → category `bracelets`, 4 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `jewelry:hathphool` | Hathphool | હાથફૂલ | 2 |
| `jewelry:gold-belt` | Gold belt | સોનેરી કંદોરો | 3 |
| `jewelry:turquoise-belt` | Turquoise belt | ફીરોઝી કંદોરો | 4 |
| `jewelry:pink-belt` | Pink belt | ગુલાબી કંદોરો | 5 |

## Mojaris (`shoes` → category `shoes`, 6 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `shoes:suvarna` | Suvarna | સુવર્ણ | 1 |
| `shoes:ruby` | Ruby | માણેક | 2 |
| `shoes:turquoise` | Turquoise | ફીરોઝી | 3 |
| `shoes:white` | White | સફેદ | 4 |
| `shoes:lotus` | Lotus | કમળ | 5 |
| `shoes:rose` | Rose | ગુલાબી | 6 |

## Earrings (`earrings` → category `earrings`, 6 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `earrings:jhumka` | Jhumka | ઝુમખાં | 1 |
| `earrings:mayur` | Mayur | મોર | 2 |
| `earrings:lotus` | Lotus | કમળ | 3 |
| `earrings:ruby` | Ruby | માણેક | 4 |
| `earrings:jasmine` | Jasmine | મોગરો | 5 |
| `earrings:rose` | Rose | ગુલાબ | 6 |

## Background (`scene` → category `backgrounds`, 9 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `scene:mandir` | Mandir | મંદિર | 0 |
| `scene:vrindavan` | Vrindavan | વૃંદાવન | 1 |
| `scene:himalayas` | Himalayas | હિમાલય | 2 |
| `scene:sharad-purnima` | Sharad Purnima | શરદ પૂનમ | 3 |
| `scene:waterfall` | Waterfall | ધોધ | 4 |
| `scene:diwali` | Diwali | દિવાળી | 5 |
| `scene:emerald` | Emerald | લીલો મખમલ | 6 |
| `scene:magenta` | Magenta | રાણી મખમલ | 7 |
| `scene:pink` | Pink | ગુલાબી મખમલ | 8 |

## Gadi (`gadi` → category `accessories`, 3 items)

| Key | English name | Gujarati name | Index today |
|---|---|---|---|
| `gadi:ruby` | Ruby | માણેક | 1 |
| `gadi:emerald` | Emerald | લીલો બંધેજ | 2 |
| `gadi:blue` | Blue | વાદળી | 3 |
