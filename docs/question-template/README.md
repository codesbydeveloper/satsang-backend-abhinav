# Question template: what the importer expects

| File | Layout | Use |
|------|--------|-----|
| `Satsang-Spark-Question-Template.xlsx` | **New** (client, Dec 2026) | The template to fill. The Admin Panel downloads this file. Rebuild it with `npm run make:question-template`. |
| `Satsang-Spark-Question-Template-old-layout.xlsx` | Old | Still imports exactly as before. Kept for old sheets. |

The importer reads the tab named **Questions**, or else the first tab whose header row matches. It also reads the same columns saved as **CSV**.

## Header row (row 1; data starts in row 2)

Headers are matched by **name**, not by column letter. Upper or lower case, extra spaces and dots do not matter (`Eng Opt 1` = `ENG. OPT. 1`, and `OPTION` = `OPT`). Do not rename columns to anything else.

| Col | Header (exact) | Required | What goes in it |
|-----|----------------|----------|-----------------|
| A | `ENG. QUESTION` | yes | English question |
| B | `GUJ. QUESTION` | yes | Gujarati question |
| C–H | `ENG. OPT. 1` … `ENG. OPT. 6` | yes (the columns) | English options |
| I–N | `GUJ. OPT. 1` … `GUJ. OPT. 6` | yes (the columns) | Gujarati options: the same numbers as the English ones |
| O | `CORRECT ANSWER` | yes | see below |
| P | `MODE` | yes | one or both modes, with commas |
| Q | `QUIZ GROUP / TOPIC` | yes* | one or more groups, with commas |
| R | `AGE GROUPS` | yes | one or more age groups, with commas, or `All Age Groups` |
| S | `DIFFICULTY` | yes | dropdown |
| T | `QUESTION TYPE` | yes | dropdown |
| U | `USE IN` | yes | dropdown |
| V | `IMAGE FILE NAME` | no | e.g. `gita_01.png` (upload the picture in the Admin Panel) |
| W | `WRITTEN BY` | no | stored with the question |
| X | `STATUS` | yes | dropdown |
| Y | `NOTES` | no | stored with the question |
| Z | `Q NO.` | no | auto, ignored |
| AA | `CHECK` | no | auto, ignored |

\* The column must be there. A value is needed unless USE IN is `Games`.

Optional extra columns, not in the client template: `ENG. EXPLANATION` and `GUJ. EXPLANATION`. The Admin Panel export adds them, and the importer reads them when present.

## Accepted values

Matching ignores upper and lower case and extra spaces.

| Column | Accepted values |
|--------|-----------------|
| `MODE` | `Satsang`, `Sanatan`, or both: `Satsang, Sanatan` (commas, as Google Sheets multi-select chips export them). One question in both modes is **one row**. |
| `QUIZ GROUP / TOPIC` | Names of groups that **exist in the Admin Panel** (Question Bank → Quiz groups), with commas, e.g. `Sabha 1-10, Festivals`. Each must belong to one of the row's modes. Starting list: Satsang `Sabha 1-10`, `Sabha 11-20`, `Sabha 21-30`, `Sabha 31-40`, `Sabha 41-50`; Sanatan `Bhagavad Gita`, `Ramayana`, `Mahabharata`, `Festivals`, `Avatars`, `Vedas & Upanishads`, `General Sanatan`. |
| `AGE GROUPS` | `All Age Groups` (= all 8), or any of `Shishu (0-4)`, `Bals / Balikas A (5-7)`, `Bals / Balikas B (8-9)`, `Bals / Balikas C (10-12)`, `Kishor / Kishori (13-25)`, `Yuvak / Yuvati A (26-39)`, `Yuvak / Yuvati B (40-55)`, `Vadil (56+)`, with commas (8 groups since 12 Dec 2026). Spaces around "/", the dash type (- or –), the bracket text and singular / plural do not matter, so `Bals/Balikas A`, `Shishu (4 & below)`, `Kishors/Kishoris` and `Yuvaks/Yuvatis A` also work. Sheets made for the old 9 groups still import: `Kishors / Kishoris A (13-15)` and `Kishors / Kishoris B (16-18)` both mean Kishor / Kishori, and `Yuvaks / Yuvatis A (19-35)` / `B (36-55)` mean the Yuvak groups (with their new ages). |
| `DIFFICULTY` | `Easy`, `Medium`, `Hard` |
| `QUESTION TYPE` | `Multiple Choice`, `Multi-Select`, `True / False`, `Arrange in Order` (spaces, "/" and "-" do not matter: `True/False`, `multi select` work) |
| `USE IN` | `Quizzes`, `Games`, `Both` |
| `STATUS` | `Draft`, `Ready for review`, `Reviewed - Ready to Import`, `EXAMPLE - delete before import`. **Only `Reviewed - Ready to Import` is imported** ("-" or "–", any case). Every other row is listed as skipped. |
| `CORRECT ANSWER` | Multiple Choice: one number, `2`. Multi-Select: numbers with commas, `1,3,4`. True / False: `1` (True) or `2` (False); `True` / `False` also work. Arrange in Order: `IN ORDER`. |

## Rules per row (each one gives a clear row error)

- Both `ENG. QUESTION` and `GUJ. QUESTION` must be filled.
- Options come in pairs: if `ENG. OPT. 3` is filled, `GUJ. OPT. 3` must be too, and the other way round. Fill them from 1 with no gaps.
- **Length:** a question has at most **120 characters** and each option at most **75 characters**, in English and in Gujarati (each language on its own). Longer texts are row errors under their own column, e.g. `GUJ. OPT. 3`: "Gujarati option 3 is 82 characters (max 75)". The same limits apply to the old layout and to the Admin Panel. Explanations keep their limit of 2000 characters.
  - Counted as Unicode characters (code points after NFC), not bytes. Spaces and punctuation count. In Gujarati every vowel sign and halant counts as one: `સ્વામી` is 6 (સ ્ વ ા મ ી). Spaces at the start and end are not counted.
  - In Google Sheets or Excel, `=LEN(A2)` gives the same number for English and Gujarati text.
- Every number in `CORRECT ANSWER` must point to a filled option. Multiple Choice and True / False take exactly one number.
- Multiple Choice and Multi-Select need 2–6 options. Arrange in Order needs 2–6 items in the sheet (up to 8 in the Admin Panel), written in the **correct** order. The app always shows them shuffled.
- True / False: leave all options blank (True / સાચું and False / ખોટું are added), or write exactly 2 options.
- Unknown values in MODE, QUESTION TYPE, DIFFICULTY, USE IN or AGE GROUPS are errors, and so is an unknown group or a group of another mode.
- If MODE has both modes but every group belongs to one mode, the row still imports, with a **warning** that the question will not be in the other mode's quizzes.
- A question already in the bank is skipped, so the same sheet can be uploaded again. That means the same English or Gujarati text in a mode the two share.
- Imported questions arrive as **drafts**.
