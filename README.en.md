# Course Picker — Microsoft Edge / Chromium browser extension

A browser extension that helps students scrape course information from their university's course-selection website, compare it with their own timetable, and pick courses with far fewer surprises.

## Highlights

- **Not tied to one academic system**: a two-track strategy — automatic detection plus column mapping — handles tables, card lists, div grids and other page structures.
- **Complete field extraction**: besides course name, teacher, time and week range, it captures **course type** (general-education required / elective / major course, etc.), **classroom**, **capacity**, **released seats** and **remaining seats**, and distinguishes two identifiers — the **course code** (letters + digits, e.g. `MATH1001`) and the **course number** (digits only, e.g. `20231045`) — as two independent fields.
- **Multi-dimensional filtering and hiding**: filter by course type, classroom, capacity range or released-seat range; hide or grey out items that do not match with one click.
- **Five ways to import "My Timetable"**: manual entry; paste text from the academic system; ICS calendar files; **Excel / CSV** (built-in SheetJS parser); **image import** (zoom and drag the screenshot, then click cells on a grid, or plug in local / cloud OCR); and **PDF import** (text PDFs are parsed directly by built-in pdf.js; scanned PDFs are rendered page by page and sent through the same offline OCR used by the category library).
- **Chinese class-time parsing**: understands forms such as `周一第1,2节{第1-16周}` and `1-16周(单) 周三 08:00-09:40`.
- **Conflict detection**: classifies each course as **definite conflict**, **possible conflict (week or time unknown)** or **no conflict**, and flags items whose time could not be parsed.
- **Weekly timetable overlay**: scraped results are drawn on top of your existing timetable; conflicting slots are outlined in red.
- **Self-conflict check for the course list**: after adding courses to the "course list", it checks whether they conflict with each other.
- **Scraping accumulates across pages**: every scrape **appends and merges** into existing results instead of clearing them; repeated scrapes are de-duplicated by a fingerprint of course name + code + number + classroom + time, so each course appears once (a "Clear scraped results" button still resets everything).
- **Safe period-table editing**: adding or removing periods in Settings first reads back any unsaved edits, so other period times you have typed are never overwritten.
- **Hide by conflict status**: two extra switches in the results filter bar — "Hide time conflicts" and "Hide possible conflicts" — remove matching items from the list; the switch state is remembered the next time you open the extension.
- **Safer timetable import**: every imported course is saved immediately with an "N courses saved" notice; duplicate detection now uses the full fingerprint name + code + number + classroom + time, so only identical courses are skipped — a course with the same name but a different period or time (e.g. another section of the same course) is kept as a separate course.
- **Confirmation before destructive actions**: "Clear scraped results" shows a styled in-page confirmation with the number of courses to be deleted and requires a click on "OK"; the same dialog is reused for "Clear my timetable" and "Clear column-mapping rules".
- **Full timetable grid colouring (fixed in v1.0.6)**: previously a course spanning several periods was drawn only in its first period. Now every period of a course renders a colour block (middle periods continue the same colour) in the timetable, conflict overlay and course list.
- **Timetable grid alignment (fixed in v1.0.7)**: when showing a scraped course on the timetable, the whole grid could be shifted because the CSS grid was hard-coded to 8 columns while hiding weekends left only 6. The column template now follows the number of visible weekday columns (6 without weekends, 8 with), so courses always land in the right weekday and period.
- **Placing courses by actual clock time (fixed in v1.0.8)**: some courses landed in the wrong period because grid lookup used the period number, which could come from a period table different from the user's current one. Courses are now positioned by their actual start time in the user's current period table, falling back to the period number only when the time cannot be placed.
- **Delete a single scraped course (new in v1.0.9)**: each scraped course card has its own "Delete" button, which removes just that record while keeping the rest and your timetable; "Clear all" still asks for confirmation.
- **Multiple timetables (new in v1.1.0)**: "My Timetable" now supports several independent timetables, switchable from a dropdown at the top of the page, with create / rename / delete. The selected timetable is the baseline for conflict detection; data is isolated per timetable; the delete button is disabled when only one remains; legacy single-timetable data is migrated automatically. The dropdown uses a large click area and clear labels for older users.
- **Custom course-category library (new in v2.0.0)**: when a school's course categories only exist in a PDF / Excel attachment and never appear on the selection page, you can import that list and match it to scraped courses as an extra filter dimension:
  - **Four import channels**: Excel / CSV (pick sheet, header row and the code / name / category columns, with live preview); PDF text extraction (recognises heading lines such as "一、xxx类" and the course lines under them); scanned-PDF OCR (page by page, a failed page does not abort the whole file); manual row-by-row entry.
  - **Matching rule**: course code is the primary key (e.g. `MATH1001`), falling back to course name when the code is missing or does not match; matched cards get a purple category badge.
  - **Independent filter dimension**: a "category library" multi-select group sits alongside the page's own "course type" field without overriding it; leaving it empty has no effect.
  - **Multiple named libraries**: keep several libraries (e.g. "General electives: six categories", "Major restricted electives"), switch / create / rename / delete them; included in "Export all data" backup and restored on import.
  - Parsed results are always previewed before saving and can be corrected in the preview table.
- **PDF import for "My Timetable" (new in v2.0.1)**: text PDFs are extracted with pdf.js, scanned PDFs go through local / cloud OCR page by page; extracted text can be edited in place before parsing; preview before import; in v2.0.1 the import preview became editable, the course list grid overlays "My Timetable", and OCR gained local preprocessing (greyscale + binarisation).
- **Multiple course lists (new in v2.0.2)**: the "course list" also supports several independent lists with a dropdown, create / rename / delete, isolated data, disabled delete for the last one, and automatic migration of legacy data.
- **One-click timetable scrape from the academic system (new in v2.0.2)**: a "Scrape timetable from academic system" button in the toolbar popup serialises the whole "personal timetable" page into standard rows — handling `rowspan` cells and the common weekday × period grid — and feeds it into the existing paste-text import pipeline. **Nankai eamis (eamis.nankai.edu.cn) is calibrated against real timetables** and recognises the four-line course block "course name (code) (teacher) (weeks, room)". Parsing, de-duplication and preview behave exactly like manual paste.

## Installation

1. Open Edge and go to `edge://extensions/`.
2. Turn on "Developer mode" and "Allow local extensions".
3. Click "Load unpacked" and select this `course-picker` folder.
4. The Course Picker icon appears in the toolbar.

> The extension requests only `activeTab`, `scripting` and `storage` permissions. It is injected into the course-selection page you currently have open, on demand, and does not read data from all websites by default.

## Sharing it with others

The extension does not need to be published to a store to be shared. The most reliable way is to zip the folder and let the other person load it unpacked.

**As the sender**

- Zip the whole `course-picker` folder, keeping its internal structure.
- The bundle already contains `vendor/xlsx.full.min.js`, `vendor/pdf.min.js` and `vendor/pdf.worker.min.js`, so Excel import and PDF parsing work offline.

**As the receiver**

1. Unzip and note the location of the `course-picker` folder (do not delete it afterwards — the extension loads from there).
2. Go to `edge://extensions/` and turn on "Developer mode".
3. Click "Load unpacked" and choose the `course-picker` folder.
4. An icon in the toolbar means it is installed.

**Other options**

- **Pack as `.crx`**: "Pack extension" under developer mode produces a `.crx` and a `.pem` private key, but Edge blocks external `.crx` installs by default and the receiver still needs developer mode, so it is no easier than a zip.
- **Publish to the Edge Add-ons store**: best for wide distribution; requires a Microsoft Partner Center developer account and a review. This repository can be submitted as the source.

> The unpacked folder must not be moved or deleted, or the extension stops working. To update, send a new zip and ask the receiver to click "Reload" on `edge://extensions`.

## How to use

### 1. Import your timetable

Click the extension icon → "Open full timetable & course list" → choose any of the following:

> Shortcut: while you are on your university's **"personal timetable" page**, you can click **"Scrape timetable from academic system"** in the popup to import the whole page in one click, with no manual copying.

- **Manual entry**: fill in course, teacher, classroom, weekday and period / exact time.
- **Paste text**: copy and paste timetable text or Excel rows from the academic system.
- **Excel / CSV**: upload `.xlsx / .xls / .csv / .tsv`; the extension detects headers and maps columns, and you can correct the mapping before importing.
- **ICS**: upload a calendar file (e.g. exported from Google / Outlook). Enter "Monday of week 1" to convert dates into teaching weeks.
- **Image**: upload a timetable screenshot, zoom and drag it on the left, and click cells on the grid on the right; or click "OCR" to recognise the text locally / in the cloud and then proofread it.
  - **PDF**: upload a timetable PDF. Text PDFs are parsed directly with built-in pdf.js; for scanned / image PDFs enable OCR first in Settings (local tesseract or cloud API) and the extension renders and recognises page by page. Extracted text appears in a text box and can be fixed by hand before clicking "Parse text into courses".

### 2. Scrape the course-selection page

1. Open the course-selection page and click the Course Picker icon.
2. Click "Detect courses on this page".
3. A column-mapping panel appears at the top right of the page.
4. Check which field each column maps to (inferred from headers and content; fix anything that is wrong).
5. Click "Scrape and save".

If detection is inaccurate, use "Pick a row manually": click the row element that represents one course and the extension generalises a row selector from it.

### 3. Review conflicts and the course list

Results are sorted by conflict status:

- ✅ No conflict
- ⚠️ Possible conflict (time or week range not fully parsed)
- ❌ Time conflict

Click "Show on timetable" to see the course in the grid on the right next to your existing classes. Courses added to the "course list" are also checked against each other for conflicts.

### 4. Import a course-category library (optional)

Use this when your school's category list only exists in an attachment (PDF / Excel) and cannot be scraped from the page:

1. Open the full timetable page → "Category library" tab at the top.
2. Pick the target library from the dropdown (or click "New" to create one, e.g. "General electives: six categories").
3. Choose an import method:
   - **Excel / CSV**: upload a file → pick the sheet → set the header row → check the mapping to course code / course name / category / note → preview, then save.
   - **PDF**: upload a file → choose "Auto / text only / scanned OCR" → parse. Text PDFs are extracted directly; scanned PDFs need OCR enabled in Settings. Extracted text can be edited before clicking "Parse from text".
   - **Manual entry**: fill rows of "code / name / category" directly in the table.
4. Confirm the preview → pick the target library → "Save to library".
5. Back on the "Scraped results" page, a "Category library" group of tags appears in the filter bar; clicking one shows only that category, and matched course cards show a category badge.

> Matching uses the **course code** as the primary key and the **course name** as a fallback. A library therefore needs at least a code column or a name column, plus the required "category" column. If the code format in scraped results differs from the library (e.g. one has a hyphen and the other does not), match by name or normalise the format first.

## Project layout

```
course-picker/
├── manifest.json                 # Manifest V3 configuration
├── icons/                        # Icons
├── vendor/
│   ├── xlsx.full.min.js          # Spreadsheet parsing (offline)
│   ├── pdf.min.js                # PDF parsing (pdf.js, offline)
│   └── pdf.worker.min.js         # pdf.js worker
├── src/
│   ├── background/sw.js          # Service Worker: opens the result page, install initialisation
│   ├── content/
│   │   ├── detector.js           # Page-structure detection and column mapping
│   │   ├── panel.js              # In-page mapping panel (Shadow DOM)
│   │   ├── injected.js           # Injected controller + message listener
│   │   └── extract-jwxt.js       # Academic-system timetable scraper (DOM → standard row text)
│   ├── lib/
│   │   ├── util.js               # General utilities
│   │   ├── time-parser.js        # Chinese class-time parser
│   │   ├── schedule.js           # Course model + conflict detection + grid
│   │   ├── ics.js                # ICS calendar parser
│   │   ├── spreadsheet.js        # Excel/CSV parser (own CSV parser, SheetJS for xlsx)
│   │   ├── ocr.js                # OCR abstraction (pluggable local / cloud)
│   │   ├── courseDb.js           # Category library: parsing, matching, PDF text and scanned OCR
│   │   ├── jwxt.js               # Pure functions for timetable text extraction (unit-testable)
│   │   └── store.js              # chrome.storage wrapper (multi-timetable / list / library models)
│   ├── popup/
│   │   ├── popup.html            # Toolbar popup
│   │   ├── popup.css
│   │   └── popup.js
│   └── page/
│       ├── timetable.html        # Full timetable page
│       ├── page.css
│       └── page.js
└── README.md
```

## Period timetable

The extension defaults to a "45 minutes × 11 periods" template. If your school's times differ, change it or pick another preset in Settings, otherwise period conversion and conflict detection will be inaccurate.

## FAQ

**Q: Scraping says "no similar rows found".**
Try again after the page has fully loaded; if the course list loads asynchronously, scroll until everything is loaded before clicking detect. If it still fails, use "Pick a row manually".

**Q: Why does a course show "possible conflict" instead of "conflict"?**
Because its time or week range could not be fully parsed (e.g. no week range, or periods without a matching period table). Check the period table in Settings, or complete the course's time information.

**Q: After importing an ICS file all week ranges are unknown.**
You must enter "Monday of week 1" when importing ICS so the extension can derive the teaching week from the date; otherwise weeks are treated as unknown.

**Q: The PDF category table parses into a mess.**
PDFs have no fixed structure, so parsing is best-effort: lines like "一、xxx类" or "第三类" are treated as category headings, and lines containing letters + digits as courses. Results always go to a preview first. If the result is poor, either tidy the text box into "heading line + one line per course" and click "Parse from text" again, or convert the content into an Excel sheet with three columns (code / name / category) and use the Excel channel, which is the most reliable.

**Q: Parsing a scanned PDF asks me to enable OCR first.**
Scanned PDFs have no text layer, so the images must be recognised first. In Settings set the OCR provider to "local tesseract" or "cloud API", fill in the configuration, then choose "scanned OCR" on the category library page. Recognition runs page by page and can be slow for long files.

**Q: The category library is imported but scraped results show no category badge.**
It did not match. Check three things: (1) the "category" column is actually mapped (it is required; rows without it are skipped); (2) course codes in scraped results and in the library are identical (case is ignored, but hyphen / space differences matter); (3) if codes cannot match, give the library a "course name" column and the extension falls back to matching by name.

## Browser compatibility

- Microsoft Edge 96+
- Google Chrome 96+
- Other Chromium-based browsers that support Manifest V3 and `chrome.scripting.executeScript`

## License

[MIT](./LICENSE)
