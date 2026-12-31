# sandbox — Field & View Kitchen Sink

Opt-in module for **local hand testing** of every ORM `FieldType`, common field
widgets, and List / Kanban / Chart / Form surfaces. It is **not** demo data and
is **not** installed by `--with-demo`.

## Install

Requires a built `choysum` binary (see root `AGENTS.md`). From the repo root:

```bash
./choysum install sandbox
# or with the usual apps:
./choysum install core base auth document web partner sandbox
./choysum run --config config.yaml
```

Open **Sandbox → Field Kitchen Sink** (`/sandbox/records`), **Sandbox → Categories**
(`/sandbox/categories`), or **Sandbox → Tags** (`/sandbox/tags`). Log in as `admin`
(auth.admin global ACL covers the sandbox models).

Bootstrap seed (always applied on install, not gated by `--with-demo`):

- Categories / tags (Chinese display names)
- **1** kitchen-sink `SandboxRecord`: `SAMPLE` (`record_sample`) with two Lines and tag `ALPHA`
- AppSetting defaults: `demo_flag=0`, `demo_label=`

`--with-demo` additionally loads `SAMPLE-01` … `SAMPLE-10`, `VIRT-LINES` (48 Lines),
and the extra tag joins.

Terminology: `modules/sandbox/i18n/sandbox.pot` + `zh_CN.po`
(`./choysum i18n extract|sync|status sandbox`). Selection option labels
(Draft / Open / Done) stay English until a request-scoped options API exists.

## FieldType matrix (`SandboxRecord`)

| FieldType | Field(s) | Form widget |
| --- | --- | --- |
| char | `NameChar` | `ChoyVarcharField` |
| varchar | `Title` (translate), `Code`, `CompanyNote` (companyDependent) | `ChoyVarcharField` |
| text | `Notes` (translate) | `ChoyTextField` |
| html | `BodyHtml` | `ChoyHtmlField` |
| int | `IntValue`, `Sequence`, `LineCount` (compute) | `ChoyIntField` |
| bigint | `BigintValue` | `ChoyBigintField` |
| number | `NumberValue` | `ChoyNumberField` |
| decimal | `DecimalValue` | `ChoyDecimalField` |
| monetary | `Amount` + `CurrencyId` | `ChoyMonetaryField` |
| boolean | `IsActive` | `ChoyBooleanField` (switch) |
| date | `DateValue` | `ChoyDateField` |
| datetime | `DatetimeValue` | `ChoyDatetimeField` |
| time | `TimeValue` | `ChoyTimeField` |
| selection | `State`, `Progress` | `ChoySelectionField` / `ChoyStatusbarField` |
| binary | `Attachment` | `ChoyBinaryField` |
| image | `Image` | `ChoyImageField` |
| jsonobject | `JsonPayload` | `ChoyJsonField` |
| properties | `Properties` (app-level; schema in `PropertyDefinition`) | `ChoyPropertiesField` |
| ManyToOne | `CategoryId`, `PrimaryLineId` | `ChoyManyToOneField` |
| ManyToOneId | `CurrencyId`, `CompanyId`, `CategoryRefId` | `ChoyManyToOneIdField` |
| ManyToMany | `Tags`, `TagChips`, `Categories` | List / Tags / Tree widgets |
| ManyToManyIds | `TagRefIds`, `CategoryPathIds` | Ids Tags / Ids Tree widgets |
| OneToMany | `Lines` | Table + Kanban widgets |

Companion models: `SandboxCategory`, `SandboxTag`, `SandboxRecordTag`,
`SandboxRecordTagChip`, `SandboxRecordCategory`, `SandboxLine`.

## Depth checklist

- [ ] **translate** — edit `Title` / `Notes`; open field translation action
- [ ] **companyDependent** — edit `CompanyNote`; open Company Values
- [ ] **notNull / help** — clear required fields; hover help on `Code`, `CompanyId`, `IsActive`, `Progress`, …
- [ ] **selection vs statusbar** — `State` combobox vs `Progress` statusbar
- [ ] **relation condition** — `CategoryId` picker hides inactive categories
- [ ] **related** — `CategoryName` tracks `CategoryId`
- [ ] **Compute** — `LineCount` / `PrimaryLineId` update when lines change
- [ ] **M2M list / Tags / Tree** — `Tags` list; `TagChips` chips; `Categories` tree
- [ ] **M2MIds Tags + Tree** — `TagRefIds` chips; `CategoryPathIds` tree checkboxes
- [ ] **O2M table + Kanban** — Lines tab; add/edit/remove in both widgets
- [ ] **ViewSwitcher** — List ↔ Kanban (by State) ↔ Chart (State × IsActive)
- [ ] **Form edit vs display** — save, leave edit mode, confirm display chrome
- [ ] **Import / Export** — List and Kanban title ⋮ menu → Import / Export panels (`action-import` / `action-export`)
- [ ] **Action → Dialog (List)** — List **Open demo dialog** after New (`#secondary-actions`) → `openDialog` global stack
- [ ] **Action → Dialog (Form)** — Form statusbar **Open demo dialog** → same `openDialog` with record context
- [ ] **List selection chrome** — select rows → Search hides; Delete + bulk CTAs (`#selection-actions`) after the selection chip
- [ ] **Field tracking / Comments** — open a SAMPLE row; change Title / State and save; Form Activity (`data-region="comments"`) shows create/record-event entries. auth.admin: Settings → audit → Record Events (`/audit/record-events`) lists the same rows across records.
- [ ] **Category tree** — create a child under an existing category; saving a parent that points at itself or a descendant is rejected
- [ ] **O2M virtualize** — requires `--with-demo`; open `VIRT-LINES` and compare with SAMPLE (2 lines)

## Notes

- Do not name this module `demo` — that collides with the CLI `--with-demo` flag.
- `package.json` `choysum.data` is `data/bootstrap.json`; kitchen-sink sample rows live in `demo/demo.json`.
- `companyDependent` and `translate` are intentionally not combined on one field.
- Form Onchange still previews picker domains, Statusbar disable, and toasts. Persist-time rules (negative `IntValue`, State/Progress, Quantity clamp, category cycles) are Constraints.
