# Master data

Every master-data file the business supplies is kept here, in the version it
was supplied in, unmodified. Nothing is edited in place and nothing is
deleted — a refresh is a new file with a new version, so it is always possible
to see what a change actually changed.

Why it lives in the repository rather than in someone's Downloads folder: a
seeded environment has to be reproducible from this repository alone, and a
refresh that cannot be diffed against what came before is a refresh nobody can
check.

| Folder | Dataset | Latest |
|---|---|---|
| `customer-master/` | Customer general data (SAP) | v1, 20-Aug-2026 |
| `hsn-gst/` | HSN codes and GST rates | **not yet supplied** |
| `carrier-forms/` | Delivery Challan and Blue Dart pickup form formats | v1, 10-Sep-2026 (transcribed; original .xls to be dropped in) |

## How a new file is taken on

1. Copy it in unmodified as `<name>_v<n>_<DD-MMM-YYYY>.xlsx`. Never overwrite
   the previous version.
2. Add a row to that dataset's table below saying what arrived and what changed.
3. Regenerate whatever is derived from it and commit the result.
4. Once the master-data import is built, an update goes through the import so
   it diffs, reports partial success and raises exceptions. Until then the
   converter plus seed is the path.

---

## customer-master

Customer general data extracted from SAP: code, name, address, region, GST
number, PAN, account group.

| Version | Received | File | Rows | Notes |
|---|---|---|---|---|
| v1 | 20-Aug-2026 | `Customer_General_Data_Master_v1_2026-08-20.xlsx` | 5,838 (5,724 unique) | First complete extract. Supersedes the partial list used until now, which stopped at 2,419 rows. |

Regenerate the seed from it with:

```bash
python scripts/convert-customer-master.py master-data/customer-master/Customer_General_Data_Master_v1_2026-08-20.xlsx seed/customer-master.json
```

### What the converter has to be careful about

Three things in this extract will produce wrong tax if taken at face value.

**The `GST Number` column holds three different kinds of value.** 2,217 rows
carry a real GSTIN. 2,157 carry `URP`, which is SAP for *unregistered person* —
a classification, not a number. 31 carry a TAN, which is a TDS registration and
not a GST number at all. Only the first is stored as a GSTIN; the second is
recorded as `gstRegistrationStatus = UNREGISTERED`, and the third is reported as
an exception rather than stored.

**`Region` is the SAP two-letter state, not the GST state code.** SAP says
`MH`, GST says `27`. The place-of-supply comparison that decides CGST+SGST
versus IGST reads the GST code, so the abbreviation is translated, never
truncated — taking the first two characters of `MH` gives `MH`.

**114 rows repeat a customer code.** The first occurrence wins and the rest are
counted and skipped, because `sapCustomerCode` is unique.

After conversion, 5,669 of 5,724 customers have a usable GST state code. The
remaining 55 have no region on file and will refuse a challan by name rather
than get a guessed one.

---

## hsn-gst — retired 22-Sep-2026

DIMS no longer takes this file. Everything it carried — the HSN code and
the IGST rate against a catalogue number — is a column of the demo inventory
list, which v3 fills in. Two files answering one question is two files to
check when a challan prints the wrong rate.

The earlier versions stay in this folder, unchanged, because they are what
an environment seeded before that date was loaded from.

The same day, the **daily demo inventory list** was retired as well. It was
a stock list with a remark column, and the remark was the point: "sent to
service room for repair" was how the warehouse took a unit out of service.
Nothing replaces that, and it is worth saying plainly rather than burying:
blocking a unit is now only done from the screen. Ask before rebuilding it —
the file was never actually being sent. `POST /assets/:id/block` is the path
that does it, with a reason code and a note.

---

## asset-register

The business's own list of what may go out on demo. It is not the Finance
extract — that one carries the asset number, the plant and the book value —
and neither is a superset of the other, so the seed matches them rather than
replacing one with the other: on the serial number where there is one, on the
catalogue number where there is not. All 371 rows matched one-to-one.

| Version | Received | File | Rows | Notes |
|---|---|---|---|---|
| v2 | 18-Sep-2026 | `Demo_Inventory_List_for_upload_v2_2026-09-18.xlsx` | 371 | First version carrying HSN, the IGST rate and a value for movement. |
| v3 | 22-Sep-2026 | `Demo_Inventory_List_for_upload_v3_2026-09-22.xlsx` | 371 | The gaps filled in. Current. |

**v3 is the one file.** It is now the only demo-inventory file DIMS takes:
`hsn-gst` and the daily stock list are both retired, because everything they
carried is a column of this one. Same sheet, same ten headers, same 371 rows in
the same order — and four columns changed:

- **181 HSN codes and 241 IGST rates filled in.** v2 left most of them blank.
  Eight rows still say `NA`, which the parser reads as nothing said rather than
  as a value; they are the eight nobody has classified yet.
- **Five catalogue numbers respelled**, four of them leading zeros the earlier
  export had dropped — `9010` to `009010`, `595002` to `6722098` — and one
  changed outright, `RD115901` to `8456451`.
- **Fifteen serials keep leading zeros DIMS used to strip** (`274BR93688`,
  `00354`). `normaliseSerial` no longer strips them: the register is the file
  this system takes in and gives back, and a unit that cannot be found by the
  number printed on the page somebody is holding is worse than the tidiness
  that hid it. Finance's own spelling stays beside it as `serialNumberRaw`.

**DIMS keeps the demo inventory now** (Jorja's round, 24-Sep-2026), so this
file is where an environment *starts*, not what it is held to. The seed loads
it into an empty environment and never again: an existing unit is never
overwritten, because a serial the desk corrected on Master data would come
back wrong on the next deploy. After that the inventory is kept on Master
data -- add, correct, delete a unit never booked, retire one with a history --
and by the import, which checks a file before anything is written.

**A unit's key is its catalogue number and serial**, one active unit per pair
(the partial unique index `UX_DemoAsset_ProductSerial`). A unit with no serial
-- 125 of v3's 371 -- is known by DIMS's own number, `DemoAsset.unitNumber`,
shown as `DIMS-00042`. The Finance asset number is kept where Finance has one,
and a unit added in DIMS has none.

**v3 carries one pair that breaks the key**: `1961518 · 624BR860787` is on two
of Finance's assets. Asset **169000199** keeps the serial -- its Finance
spelling matches the register's -- and **169000041** is refused by the seed
(Finance spells its serial `.861BR483065`; cost ₹1,26,265 against ₹1,42,473).
Which of the two is really that unit is Finance's question; until it is
answered the second is simply not on the list. An environment seeded before
the key existed has the second retired by the migration that brought the key
in (`20260924120000_units_are_ours`), by the same rule.

### What a row can say, and what it cannot

DIMS imports this file (`ASSET_REGISTER`), and both halves of the import are
built from one definition in `src/domain/demo-inventory-sheet.ts`: the export
writes those columns and the parser reads them, so downloading the master and
sending it back is editing a spreadsheet rather than reconstructing one. The
headers keep the business's own spelling — `Product Catalouge no`, the trailing
space on `Value for Movement `, the sheet called `Demo Asset `.

**The file DIMS hands out carries one column more than the business's ten**:
`DIMS Unit No`, after `Value for Movement `, so a row without a serial finds its
unit on the way back. A file without it -- the business's own -- still reads.

**An import is three steps**: the file is read and every row judged (types,
formats, the closed lists, a key repeated in the file or colliding with DIMS);
the rows that passed are accepted, and the batch says `PARTIALLY_APPLIED` when
some did not; the refused rows come back as a workbook in the same columns
with a `Why` beside each (`GET /imports/:id/rejected`), to be corrected and
sent again. Discarding says no to the lot.

**What a row does depends on what it names.** A DIMS number names one unit
exactly, and the row may change anything about it, even the catalogue number
it is filed under. A catalogue number with a serial names one unit too -- and
a pair DIMS has not got is a **new unit**, of a new catalogue number as well
where that is new (made through the same writer as Master data's Add sheet).
A row with neither speaks for its catalogue number only.

**What a row may change depends on what it identifies**, and the file decided
that, not the code. Of its 189 catalogue numbers, 85 appear on more than one
row, and those rows disagree:

| Column | Catalogue numbers whose rows disagree (v3) |
|---|---|
| HSN | 0 |
| iGST Rate | 0 |
| Category | 4 (both `Accessories` and `Instrument`) |
| Value for Movement | 14 (5,000 against 10,000 against a book value) |
| Net Book Value | 12 |

So a row carrying a serial names one unit and may set everything. A row without
one — 125 of 371, and 71 of those sharing a catalogue number with another row —
speaks only for the product: the HSN and the rate, the two columns every row of
a catalogue number agrees about.

### The gap the round trip measures

`test/asset-register-import.spec.ts` exports the master, sends it straight back
and asserts that nothing is applied **and nothing is refused**. It used to
refuse two rows: **serial `4136`**, which the register gives to two units on two
catalogue numbers -- two units, both right, now that the key is the pair --
and **`624BR860787`**, which no longer reaches DIMS twice (above). Every row
carries its DIMS number on the way out, so a unit with no serial is named as
exactly as one with.

It used to be nine. Eight units had no catalogue number and no inventory number
either, so the file could not name them at all — a DG-700 digital PCR
System, an LC-100 Quest 100 Plus, a Blot-Transfer Turbo among them. v3 gives every row
a catalogue number, and the test is what said so, by failing when the count went
from eight to nought.

The Category column round-trips now too. It used to set `isAccessory`, a
boolean, which can hold two of the register's three values — so the one
`Software` row came back out of DIMS calling itself an accessory. It is
`DemoAsset.category` now.

**`Value for Movement` is now the only answer.** It replaces
`NIL_SUBSTITUTE_INSTRUMENT` / `NIL_SUBSTITUTE_COMPONENT`, two settings that
picked a figure by whether the thing was an accessory. Every row has one; the
business owns it; nothing is derived. Where the list does not cover an asset,
a challan is refused rather than a made-up figure printed on a tax document.

**`iGST Rate` is the inter-state rate.** An intra-state movement splits it in
half as CGST plus SGST at challan time (`domain/tax.ts`); the sheet never
carries the split and must not be read as if it did.

**The sheet was half-filled and now is not.** v2 left 90 of the 190 catalogue
numbers without an HSN; v3 fills all but eight, which say `NA`. Those eight are
still filled per line at the review, with a reason, which is where a gap in the
master belongs. A catalogue number repeated across units takes its rates from
the first row that has them, not simply the first row — the list does not always
fill every copy.

**`Category` is Accessories, Instrument or Software**, and it sets
`DemoAsset.category`. It no longer decides any value.

It used to set `isAccessory`, a boolean, which holds two of those three. The
register carries 211 Accessories, 159 Instrument and 1 Software; DIMS gave the
Software row back as an accessory, and — worse — every unit loaded before this
column existed kept the column's default and came back as an instrument. That
is what UAT was showing on 22-Sep-2026: 371 instruments and no accessories at
all. Fixed in three places, because it was wrong in three: the column is now
`AssetCategory`, the seed refreshes the category whether or not the row also
carries a movement value, and the round-trip test no longer excuses Software.

---

## approval-matrix

| Version | Received | File | Rows | Notes |
|---|---|---|---|---|
| v1 | 18-Sep-2026 | `Approval_Matrix_v1_2026-09-18.xlsx` | 56 | 55 distinct requesters; one person appears in two regions. |
| v2 | 22-Sep-2026 | `Approval_Matrix_v2_2026-09-22.xlsx` | 61 | +5 Marketing rows (Chavvi Hare approves, no extension approver); Jairaj Ware's missing reviewer filled in; the last header renamed. 69 distinct people. |
| v3 | 24-Sep-2026 | `Approval_Matrix_v3_2026-09-24.xlsx` | 61 | The Sales Admin column is `sa_india@example.com` on every row, where v2 had Jorja's address. Nothing else changed. |

**v3 was made here, not sent.** The business asked for one change on the
24-Sep round — "replace the Sales Admin column email from Jorja's to
sa_india@example.com" — rather than sending a new file, so v3 is v2 with the 61
cells of column G rewritten and every other cell as v2 had it. `sa_india@` is a
**group mailbox**: nobody signs in as it. The seed keeps it as an account
marked as a group ("Sales Admin India", holding SALES_ADMIN), with Jorja as its
first member; the people who read it sign in as themselves and act for it, and
IT adds or takes out members in User Management › Group mailboxes. Mail to it
goes to the address itself. See `CLAUDE.md` on group mailboxes.

**Every column is consumed from v3.** The sheet is the approval chain: a
request is for the person in column E, cross-checked by their FAS reviewer,
checked by the desk, and approved by their Sales Manager; the last column
decides an extension once a demo overruns, and a blank one (the Marketing
rows) falls back to the manager. It is read by one definition of its nine
columns (`src/domain/approval-matrix-sheet.ts`) and written by one writer
(`src/imports/approval-matrix.dataset.ts`) that both the `APPROVAL_MATRIX`
import (IT only) and the seed use.

**Each version is applied once.** The seed applies the newest file here and
records it as an import batch under its hash; a hash already applied is left
alone, so routes edited in User Management survive a re-seed and a new version
still reaches every environment. A requester the file no longer carries has
their route retired, not deleted, and keeps their access until IT decides
otherwise.

**People it names get accounts.** Every address becomes a user, lower-cased,
with a name guessed from the address (`l_stacey_joshi` → "L Stacey Joshi")
and no `entraObjectId`, which is the mark Graph reconciles against. Roles
follow the columns: requester, FAS reviewer, Sales Admin, approver.

**Addresses in this sheet use underscores** (`jairaj_ware@example.com`). The
earlier seeded cast used dots. Both are present; the dotted ones belong to the
invented demo personas and the underscored ones to real people.

---

## letterhead

| Version | Received | File | Notes |
|---|---|---|---|
| v1 | 24-Sep-2026 | `Chennai_Office_Letterhead_v1_2026-09-24.docx` | The Chennai office letterhead, from Jorja: "the Delivery Challans should come from the Acme letterhead". |
| v1 | 24-Sep-2026 | `iso-9001-mark_v1_2026-09-24.png` | Cut from that file's header picture: the TÜV Rheinland ISO 9001:2015 badge, its certificate id and QR code. Not sent separately. |

**The letterhead is two pictures and no text.** Its header (a 1878×399 PNG)
carries the lockup, "Acme Life Sciences (India) Private Limited (A wholly
owned subsidiary)", the warehouse address, telephone, e-mail, tech support,
website, CIN, GST number and drug licences, the certification badge, and a
green rule; its footer (a JPEG) asks for payment advice at India_Ar@ and says
ACME is a trademark in India. So what it says was read off the picture and
is kept as **data** on the Chennai location (Master data › Our locations:
the "Letterhead ·" fields), seeded where empty and never overwritten. The
street became the letterhead's spelling — "Door No. 116, Devaneri Village
Road, Sholavaram Village" — where the seeded one had not been corrected.

A challan copies the letterhead into its snapshot when its number is drawn, so
it prints the letterhead that stood that day; one issued before there was a
letterhead prints plain, as issued. The only picture a challan carries is the
certification badge (`src/Dims.Api/src/domain/letterhead-mark.ts`, generated
from the PNG here), because a certifier's mark is artwork, not data. The
footer's payment-advice line is left off: a delivery challan asks for no
payment, and the line belongs to the invoices that share the letterhead.
