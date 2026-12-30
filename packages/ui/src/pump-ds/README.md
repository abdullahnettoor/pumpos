# pump-ds

The canonical PumpOS design system. Every primitive lives under this folder;
the few app-aware modules built on it (Page Frame, Statement, Office Record
entry) live beside it in `packages/ui/src`. The UI identity milestone (#515)
moved every page onto these modules; #539 deleted what they replaced.

## Modules

Reach for these before writing markup. Each row names where it lives and the
one thing it decides, so a page never decides it again.

| Module                  | Where                                                                                                                                                                                            | Use it for                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Page Frame**          | `components/page-frame` (`PageFrame`)                                                                                                                                                            | How every page starts: optional top-left `back` link (`BackLink`, never top-right), title + subtitle + actions (one primary, top right), then `tabs`, then `toolbar`. A sidebar page names its `route` and takes the sidebar label as its title. On a tabbed page the tab row alone sticks to the top on scroll; title, subtitle and actions scroll away (#604). A bar too wide scrolls sideways with edge fades. A page without tabs has nothing sticky.                                                                                                                                                                                                                                                                                                                                        |
| **Section header**      | `section-header` (`SectionHeader`)                                                                                                                                                               | The one in-page heading: 12px uppercase muted title, optional `titleAddon` beside it (e.g. `InfoTip`), context line, `trailing` inline slot (e.g. total + action), and link. With `controls` it heads a filtered table and renders a `ControlBar` (layout B).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Control bar**         | `control-bar`, `date-range`, `date-picker`, `filter-chips`, `export`, `segmented`, `tabs`                                                                                                        | The controls of a table or report, in a fixed order: `DateRangeMenu` (one button) or `DatePickerButton` for one day (`Sun 11 Oct 2026` + calendar), search, `FilterChips` (row filters with counts), `SegmentedControl` (2–4 views of the same data), then `ExportMenu` and the info tip at the right end. Tabs are sections of a page. A dropdown (`Select`) for 5+ options. Filters apply instantly: no Apply button.                                                                                                                                                                                                                                                                                                                                                                          |
| **KPI tiles**           | `kpi` (`KpiTile`, `KpiStrip`, `TileSection`)                                                                                                                                                     | At most 4 tiles (`MAX_KPI_TILES`). Periods (#604): a balance (`scope="now"`) is never labelled; when every tile shares one period (Today, This shift, Oct) the strip names it once (`KpiStrip` `scope`), except under a range control, which already names it. The words "In range" never appear: a strip that must state a range shows it (`scope={{ range }}` → `1–15 Oct 2026`, `formatCalendarRange`); a tile carries its own chip only on a strip whose tiles cover different periods. Figures are plain; colour comes only from `alert` (red and amber mean a problem). A ledger's tile never repeats its table's total (Reports pages may).                                                                                                                                               |
| **Data Section**        | `data-section` (`DataSection`)                                                                                                                                                                   | A region that loads its own data: skeleton, refused, "Couldn't load … · Retry", empty, content. See rule 6 below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Status vocabulary**   | `chip` (`Chip`, `ToggleChip`, `StatusChip`, `VarianceChip`, `STATUS_MAP`)                                                                                                                        | Every status word, its icon and its tone, from one map; variance through `VarianceChip` and the one balanced rule (`isBalancedVariance`). Multi-select pills use `ToggleChip`. Never colour a status by hand.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Table**               | `table` (`InteractiveTable`, `GroupedTable`), `statement-table` (`StatementTable`)                                                                                                               | One `TableColumn<T>[]` for all three. `InteractiveTable` sorts and selects; `GroupedTable` groups rows under header rows; `StatementTable` is print-like and reserved for statements/DSR, not the default report-tab table. Report tabs use `<section className="flex flex-col gap-2"><SectionHeader /><Panel flush><InteractiveTable bare dense /></Panel></section>` (or `GroupedTable`). Total rows, stored totals and custom total cells (`cells` / `texts`): see **Tables** below.                                                                                                                                                                                                                                                                                                          |
| **Statement**           | `statement/` (`StatementView`, `buildLedgerStatement`, `statementDocProps`)                                                                                                                      | Every ledger (customer, supplier, cash, bank, a Daily Cash Book account): adapter → `buildLedgerStatement` → `statementLines` → the screen or the PDF, so both read the same rows, opening and closing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Tank gauge**          | `tank-gauge` (`TankGauge`)                                                                                                                                                                       | One tank's level: the stock as the headline (`13,000 L`, kg for CNG) over `of 20,000 L · 65%` (`stockOfCapacity`), and days of cover. The tone comes from the station's tank levels (`deriveTankLevel` + `resolveTankLevelSettings`); the gauge never picks a threshold.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Density display**     | `density` (`DensityReading`, `deriveDensityState`, `formatDensityReading`)                                                                                                                       | One fuel's density at 15 °C, the observed value, change vs yesterday, a sparkline and the "Unexplained jump" / "Not recorded" chips; identical on the Dashboard and Inventory.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Charts**              | `chart` (`ChartContainer`, `ChartTooltip`, `ChartTooltipContent`, `ChartTypeSwitch`, `VarianceChart`, `TrendChart`)                                                                              | Recharts report figures: `VarianceChart` for daily variance (line or bar, defaulting to line) with a cumulative line and abnormal-day bands (stock statement, tank variation), `TrendChart` for multi-series line/bar charts (defaulting to line) with crosshair tooltip and legend (debtors vs payables). Axis numbers use mono/tabular figures and PumpOS CSS tokens. Charts accept `height` and `className`, include a compact Line / Bar `SegmentedControl` switcher, and are lazy-loaded from report call sites. React-PDF charts remain separate.                                                                                                                                                                                                                                          |
| **Office Record entry** | `office-records/` (`OfficeRecordDrawer`, `officeRecordRequest`)                                                                                                                                  | The one drawer that records an expense, income, collection, purchase or supplier payment, from a page, the New menu, a statement or Shifts: a form per kind, a live preview, and a pinned footer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Keyed save**          | `office-records/useKeyedSave.ts`, `office-records/submitKeys.ts` (`useKeyedSave`, `sendKeyed`, `officeSubmitKeys`)                                                                               | Every mutation's Idempotency-Key. `useKeyedSave('<route>:<record>')` in a form (one key per mounted form); `sendKeyed(officeSubmitKeys.session(scope), body, send)` outside a component. An unknown outcome keeps the key, so saving again cannot record twice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Skeleton, Spinner**   | `skeleton` (`Skeleton`, `SkeletonGrid`), `spinner` (`Spinner`)                                                                                                                                   | Placeholders shaped like the content. `SkeletonGrid` only while a whole page's shape is unknown; a spinner only on the boot screen and inside a busy `Button`. Both hold still under reduced motion.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Form controls**       | `button`, `input` (`Input`, `SearchInput`, `Select`), `time-input` (`TimeInput`, `formatTime12h`, `formatTimeRange12h`), `form` (`Form`, `UnsavedChangesBar`); `components/primitives/Field.tsx` | `Button` (one primary per page), the one `Select` (also re-exported by `Field.tsx`), `TimeInput` (locale-independent 12-hour `HH:MM AM/PM` picker emitting canonical 24-hour `HH:MM`, paired with `formatTime12h` and `formatTimeRange12h`), and `Field` for a label (12px, neutral `*` for required), hint and error. An in-page edit form (Station details, Organization profile, station rules) has no standing Save: `UnsavedChangesBar` shows "Unsaved changes · Discard · Save" only while it is dirty (#604); a tab with several forms uses one bar (`UnsavedSectionsProvider`, "2 sections changed"). Forms are React Hook Form + Zod. `useUnsavedChangesGuard` asks before a route, tab or station change or a window close; while dirty the page's other primary demotes to secondary. |

## Rules of the road

1. **Single source of truth for tokens** stays `packages/ui/src/index.css`.
   `pump-ds/tailwind.css` only mirrors those `--*` variables into Tailwind's
   `@theme` namespace. Change a raw value in one place; both the plain CSS
   classes and the Tailwind utilities pick it up. Elevation has tokens too:
   `--shadow-popover`, `--shadow-dialog`, `--shadow-tooltip` and
   `--overlay-scrim` (deeper in dark), used as `shadow-(--shadow-popover)`.
   A dialog or the command palette adds `backdrop-blur-(--overlay-blur)` (4px,
   off under `prefers-reduced-transparency`) on top of its scrim; a drawer
   keeps a plain scrim, no blur (#604).

2. **Every primitive must ship with** default, hover, focus-visible, active,
   disabled, loading, and error states. Motion must honor
   `prefers-reduced-motion`. Keyboard-reachable end-to-end.

3. **No `emerald-*` / `violet-*` / `rose-*` / `sky-*` etc. from Tailwind's
   default palette.** Use the tokenized colors: `bg-brand`, `text-ink-strong`,
   `border-border-soft`, `bg-success-bg`, `text-warning-fg`, etc.

4. **Beste (and any other external UI catalog) is inspiration only.** If a
   piece is worth adopting, extract the shape into a `pump-ds/` primitive
   with our naming, our tokens, and our a11y contract. Do not ship an
   anonymous `Calendar4` or `Browser2` into product screens.

5. **Naming maps to the domain, not the catalog.** `BusinessDayChip`, not
   `DatePill4`. `StatusChip`, not `Badge12`.

6. **Never show an empty state for a failed query.** "No expenses yet" when
   the request failed tells the operator something false. A region that
   loads its own data goes in a `DataSection` (`data-section/`), given the
   query results themselves:
   - **loading** only while `isPending && fetchStatus !== 'idle'` — a skeleton.
     A query paused offline (`fetchStatus: 'paused'`) is still loading, never
     empty. Don't key on `isLoading`: it is false for a paused query.
   - **not yet requested** (`isPending`, `fetchStatus: 'idle'` — disabled or
     waiting on a dependency; TanStack v5 keeps it pending forever) renders
     nothing, or the skeleton when `enabled` is passed `true`.
   - **refused** (403 / `FORBIDDEN`, or `isAccessPolicyError`:
     `CAPABILITY_NOT_ENTITLED`, `LIMIT_REACHED`, `SUBSCRIPTION_RESTRICTED`,
     `ORGANIZATION_SUSPENDED`) shows the server's refusal message and **no
     Retry** — retrying can't change the answer. Only when every failure is a
     refusal.
   - **failed** (any other failure, even mixed with refusals) shows "Couldn't
     load <title> · Retry" (Retry refetches only the failed queries that can be
     retried, never the refused ones). The title reads mid-sentence, so it is
     lowercased word by word, except an acronym (two or more letters, all
     capitals): "Couldn't load the DSR", "Couldn't load GST totals".
   - **empty** only after every query succeeded with nothing to show,
     otherwise the content.

   One section failing never blanks the page. `shape="card"` frames every
   state in a Panel, `shape="cards"` frames only loading/error (for content
   that is itself bordered cards), `shape="bare"` adds no frame for a
   table/list region (`DataTable` does this itself; pass it `title`,
   `error={q.error}` and `onRetry={q.refetch}`). Gate with `enabled`, and give
   the queries the same flag so a hidden section sends no request.

7. **No inline `style`, except a computed position or size.** Classes carry
   every look. The one exception is a value only known at run time: a
   portalled popover's `position: fixed` coordinates (`useAnchoredPopover` in
   `lib/anchoredPopover.ts`, used by `DateRangeMenu` and `DatePickerButton`),
   a gauge's fill height, a grid's column count. Positioning a new popover?
   Use `useAnchoredPopover` (placement, flip, follow on scroll, dismiss on a
   press outside); never hand-roll another `getBoundingClientRect` placer.
   The class guard's `inline-style` rule counts JSX `style={{…}}` objects per
   source file, including computed values, against the committed allow-list.
   Remaining counts are a migration ceiling, not permission for static looks.
   New objects fail; removals require `test:classes:update` to lower the ceiling.

8. **Tooltips need the one `TooltipProvider`.** Each app mounts it once around
   the app (next to `ToastProvider`), and `renderWithProviders` does in tests.
   `Tooltip` and `InfoTip` never bring their own.

## Tables

`table/` and `statement-table/` take one `TableColumn<T>[]`; the column's
`kind` (`money`, `qty`, `date`, `text`, `status`) sets how it reads.

- **Headers** are all the same: 10px, uppercase, weight 500, faint sans. A
  money or qty header is right-aligned over its figures and nothing else.
  Table headers are the only text below 12px in the app (#515).
- **Body text** is 13px in `InteractiveTable` and `GroupedTable`, 12px in
  `StatementTable` (screen and print).
- **Money and qty cells** are right-aligned mono with tabular digits, at
  regular weight. Only the total row is semibold, so it stands out from the
  figures above it; its mono figures stay at 500, since no 600 face ships. Don't set `emphasis` on a column that has a total row.
- **Dates** are sans with tabular digits.
- **Report filters** sit above report content, outside an outer `Panel`, with
  `gap-4` before the first section. Single-day filters use `DatePickerButton`.
- **Integer counts** use `kind: 'text'` or an explicit `cell` formatter; they
  must not use `kind: 'qty'`, which applies quantity units.
- **Quantities** take their unit's decimals (2 for litres). Only meter
  readings take 3 (`decimals: 3`), and they set `total: false`.
- **Total row.** Money adds up in paise. An empty cell adds nothing. A broken
  figure (non-finite) makes the total `—`, never a sum that counted it as 0.
  A qty column with mixed units totals `—`.
- **Stored totals.** `totalRow={{ values, derive: false }}` prints only the
  figures in `values` and never sums a column, for a report whose totals are
  stored (the DSR). A column missing from `values` is blank, and `null`
  prints `—` (a figure that is not added up, such as volumes across L and
  kg). Keep the label `Total` and say why in a note under the table (the DSR
  does). `units` names a qty figure's unit when it is not the rows' own (the
  DSR's shift total takes the day's fuel unit).
- **Custom total cells.** `totalRow.cells` renders a total cell yourself, as a
  column's `cell` does for a row: the Drawers table's variance total is a
  `VarianceChip` (#534). Pair it with `totalRow.texts`, that cell as plain text
  (`Balanced`, `−₹220.00`), as a column pairs `cell` with `text`; without
  `texts`, `totalTexts` prints the figure in `values`. Keep the figure in
  `values` either way, so the totals stay readable to anything that reads them.
- **Sorting** puts empty and broken values last in either direction.
- **`selectedRowId`** (`InteractiveTable`) marks the row whose detail the
  screen shows (a picked Business Day): `aria-current` and the highlight tint,
  without the scroll that `highlightRowId` (a deep link) does.
- **PDF.** `cellText` and `totalTexts` read a cell and the total row as plain
  text, for a PDF that prints the screen's table (the DSR, #580). A column whose
  `cell` changes the words or figures sets `text` too, so both print the same.

### GroupedTable

`GroupedTable` is a read-only working table whose rows fall into groups, each
under a full-width header row: the nozzles of each Drawer under "DU1 · Ravi",
with that Drawer's status and button in the header.

- **Same columns** as `InteractiveTable` and `StatementTable`, and the same
  13px look.
- **Not sortable**: sorting would break the groups apart, so rows keep the
  order given, group by group.
- **Group headers** take any node (`header`); `muted` reads a group's rows
  quieter (figures not in yet).
- **Total row** sums every group's rows, or prints `totalRow.values` when the
  caller decides what counts (Live shift leaves out Drawers still out). The
  label spans the leading columns that add nothing up, so a label that names
  what it leaves out ("Total excl. DU2") has room to read.

## Style check

`classGuard.test.ts` scans every source file in `packages/ui/src` (tests
excluded) and counts, per file:

| Rule                | Flags                                                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `dead-class`        | Tailwind classes that generate no CSS (`bg-line`, `text-accent`)                                                              |
| `undefined-var`     | `var(--x)` where `--x` is defined nowhere                                                                                     |
| `raw-color`         | hex / `rgb(a)` / `hsl(a)` in **any** string literal (see below)                                                               |
| `palette-class`     | Tailwind's default palette (`text-gray-500`, `bg-blue-600`, `text-white`)                                                     |
| `untokenized-depth` | Default radii (`rounded-sm/md/lg/xl`), pixel radii (`rounded-[6px]`), default shadows (`shadow-sm/md/lg`), including variants |
| `inline-style`      | JSX `style={{…}}` objects, including runtime coordinates and sizes; per-file counts may only decrease                         |
| `fill-text-pair`    | a solid fill with the wrong `text-on-*` (`bg-danger-fg text-on-brand`, `hover:` too)                                          |
| `off-scale-text`    | an arbitrary `text-[Npx]` not on the DESIGN.md type scale (see below)                                                         |
| `mono-weight`       | a mono figure at 600+ (only Geist Mono 400/500 ship; see below)                                                               |

**What counts as a class string.** `className` / `class` values and every
argument of `cn()`, `clsx()`, `twMerge()`, `cva()`, `cx()`. Any other string
(a class map like `TONE = { warn: '…' }`, a `labelClassName="…"` prop) counts
when every token is class-shaped (no capitals or trailing punctuation outside
`[…]`) and at least one token has a utility prefix: a colour utility
(`bg-`, `text-`, `border-`, …), a `rounded-` or `shadow-` prefix, a palette class, or a Tailwind variant
(`hover:`, `md:`, `data-[…]:`). Whether the tokens compile does not matter, so
a map of dead tokens is still checked. Copy (`'Shift closed: text-only'`) and
storage keys (`'pumpos:pending-stock-count'`) are not class strings.

**Untokenized depth.** Default and pixel radii and default shadows are rejected,
even in class maps or variant-prefixed strings. Use `rounded-button`,
`rounded-input`, `rounded-card`, `rounded-drawer`, `rounded-chip` or
`rounded-tooltip`, and the `shadow-(--shadow-*)` token for the floating layer.

**Mono weight.** Only Geist Mono 400/500 ship, so mono at 600+ is a faked
bold. The rule flags `font-mono` with `font-semibold`/`font-bold`/`font-extrabold`/`font-black`
on one element (also across `cn()` arguments and variants), CSS rules that set
the mono family with a weight of 600 or more, and style objects whose effective
`fontFamily` is mono and `fontWeight` 600+ (last property wins; same-file
spreads resolve recursively; an unresolvable spread stays quiet). react-pdf
files are exempt (own fonts). `ScanContext.monoClasses` lists the classes that
count as mono: default `['font-mono']`; mobile passes `['font-mono', 'num']`.
A list you pass replaces the default, so include `font-mono`.

**Inline styles.** Every JSX style object literal counts, including computed
positions/sizes and PDF objects; forwarded `style={style}` props do not. The
recorded counts are a migration ceiling, not approval for static looks. Both
`test:classes:update` and `test:classes:baseline` can only lower this rule: neither
can raise an existing file's count or add a new file. New objects must be removed.

**Raw colours.** A hex, `rgb()`/`rgba()` or `hsl()`/`hsla()` in any string
literal in a `.ts`/`.tsx` source counts: classes, style props, constants
(`const C = { a: '#fff' }`), ternaries (`ok ? '#123' : '#456'`), SVG
attributes. Not counted: `url(#id)` references, and a hex inside copy (the
string has capitals outside the hex, as in `'Order #123'`). PDF documents
(`@react-pdf/renderer`, `pdfmake`) may use hex: they have no CSS variables.

**Fill/text pairs across strings.** A `className` / `cn()` value is expanded
into every class string it can produce: ternary branches inside a template
combined with its static parts, all args of one `cn()` call, and local `const`
strings and object maps it names. `${ok ? 'bg-brand' : 'bg-danger-fg'} text-on-brand`
and `cn(base, 'text-on-brand')` are both checked.

**Small text (#602).** Nothing on screen is below 12px. `text-[11px]`,
`text-[0.6rem]`, `text-2xs` (any variant), a style `fontSize` under 12, and in
CSS files a `font-size` or Tailwind `--text-*` token under 12px all count. Only
react-pdf typography is skipped (a `StyleSheet.create` argument, or the `style`
prop of an element imported from `@react-pdf/renderer`): it is a print scale in
points. An HTML element in a PDF-importing file still counts. Use
`text-[12px]` for captions, chips, counts and kbd hints.

**Off-scale text (#700).** An arbitrary `text-[Npx]` / `text-[Nrem]` at 12px or
more must be a `fontSize` from DESIGN.md's front-matter `typography` block
(read at test time, so the scale cannot drift). `text-[12.5px]`,
`text-[16px]` and `text-[17px]` count; `text-[13px]` does not.

Plain CSS classes defined in `index.css` are allowed.

```sh
npm run test:classes -w @pump/ui          # run the check (CI runs it too)
npm run test:classes:update -w @pump/ui   # lower the allow-list after a fix
npm run test:classes:baseline -w @pump/ui # one-off full rebaseline (may raise)
```

Violations are recorded in `class-guard/allowlist.json` as
`rule → file → count`. The check fails when a file gains a violation, when a
file not on the list has one, and when a file has **fewer** than its entry.

The list holds documented exceptions and nothing else:
`theme/config.ts` keeps the canvas colour as literal hex (`THEME_COLORS`),
because the pre-paint script sets `<meta name="theme-color">` before any CSS
loads; `theme/tokens.test.ts` keeps it equal to `--bg-canvas`. Under
`small-text`, the shared 10px table-header constant (`table/columns.tsx`
`HEADER`, also used by `DataTable`) is the only lasting entry. The
off-scale-text and fill/text pair rules have no entries. Any new entry needs the same: a reason in
`classGuard.test.ts` and a test that keeps the literal in step.

**Lowering an entry.** After fixing violations, run `test:classes:update` and
commit the rewritten `allowlist.json`. The command only ever lowers entries and
drops them at zero; it never raises or adds one, so a new violation has to be
fixed, not listed. If two PRs conflict in `allowlist.json`, take either side and
re-run the command on the merged branch.

**Rebaselining (one-off only).** `npm run test:classes:baseline -w @pump/ui`
rewrites `allowlist.json` from the current counts, so it can raise entries and
add files, **except `inline-style`, which can only decrease**. It exists for a deliberate one-off reset (as after the wave-1 merge
in #517), reviewed file by file in its PR. Normal PRs never run it: they fix
new violations and use the lower-only `test:classes:update`.

## Load order (apps must follow this)

```ts
// apps/*/src/main.tsx
import '@pump/ui/src/index.css'; // 1. raw --* variables + the few plain classes (drawer, field, print)
import '@pump/ui/src/pump-ds/tailwind.css'; // 2. Tailwind + @theme bridge over the raw variables
```

Reversing the order breaks the theme bridge — Tailwind's `@theme` block
references CSS variables that must already exist on `:root`.

## Folder shape

```
pump-ds/
  index.ts         — barrel export
  tailwind.css     — Tailwind entry + token bridge (do not edit lightly)
  README.md        — this file
  _smoke/          — verification component that proves the stack is wired
  <primitive>/     — one folder per primitive: <Primitive>.tsx (+ optional .css)
```
