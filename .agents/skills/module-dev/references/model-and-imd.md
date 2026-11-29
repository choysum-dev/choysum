# Models and IMD extend

Part of [`module-dev`](../SKILL.md). Authoritative for declaring and extending
service models (`@Model` / `@Field` / mixin). Public RPC predicates and
envelopes: [service-api](./service-api.md). UI XPath extension:
[web-resources](./web-resources.md).

## Declaring a model

- Annotate the class with `@Model('ShortName', options?)`.
- Fields use `@Field({ type, string, … })`; computed fields pair `@Field` with
  `@Compute`.
- User-visible `string` / `help` use service `_lt` with a stable scope
  (e.g. `partner.model.Partner.fields`). Dual-track i18n details:
  [i18n-and-tests](./i18n-and-tests.md).
- Export every model from `service/models/index.ts` (named re-exports).

Exemplar layout: `modules/partner/service/models/` (`partner.ts`,
`partner_contact.ts`, `index.ts`). Prefer field/constraint/compute on the class;
keep at most one narrow bridge helper file when needed.

## Same-app IMD extend

To add fields to an existing model from another module:

1. Set `choysum.application` to the **same** application as the owning model
   (e.g. `partner_bank` → `"partner"`).
2. Subclass the base model class and re-declare `@Model('SameShortName', …)`.
3. Depend on the owning module in `choysum.depends`.

```ts
// modules/partner_bank/service/models/partner.ts (pattern)
@Model('Partner', { companyField: 'CompanyId' })
export default class Partner extends PartnerBase {
  @Field({ type: 'OneToMany', /* … */ })
  BankAccounts?: BankAccount[];
}
```

Same pattern: `partner_commercial` extends `Partner` under `application: "partner"`.

**P8 / cross-app:** do not value-import another application’s model class into a
different `choysum.application`. Cross-app calls use `dial` /
`createServiceByModel` — see [service-api](./service-api.md).

## Mixin stacking

Mixins compose shared field/behavior sets onto a model. Apply them in the same
module (or an extension under the same `application`) so the merged class stays
one logical model. Prefer following an existing family (partner / base) over
inventing a new composition style.

## Exports

`service/models/index.ts` should re-export public model classes used by the
module entrypoint and by same-app extenders. Keep private helpers
(`_*.ts`) unexported.

## Does not own

- Which methods become gRPC verbs → [service-api](./service-api.md)
- Where RR/RFR/RMA JSON lands → [initdata](./initdata.md)
- Vue Form anchors / XPath → [web-resources](./web-resources.md)
