# Business rules

Source of truth: Tom's specification (2026-12-18). Where the SOPs (`docs/reference/SOP-PUR-01`, `SOP-PAY-01`, v3.0) or the
Excel forms differ, **the specification wins**; every difference is listed under *Conflicts* below.

## Parties

| Role | Code | Main duty |
|---|---|---|
| Requester / PM | `requester` | creates ĐNMH/ĐNTT, confirms the supplier quotation, resubmits after a return |
| Deputy Director (company) | `deputy_director` | optional preliminary stock/need check (stage present, **disabled**) |
| Factory Accountant | `factory_accountant` | verifies payment documents; records payments (maker) |
| Factory Manager | `factory_manager` | approves every route |
| FPI Team / financial control | `fpi_team` | pre-approval check on Route B; post-review on S and A |
| FPI Director | `fpi_director` | final approval on Route S |
| Đại Phát Director | `dp_director` | final approval on Route B; confirms payments (checker) |
| Storekeeper, QC, Viewer, Auditor | … | read access in scope; storekeeper may record PO issuance; auditor reads audit logs |
| Admin / Super admin | `admin`, `super_admin` | users, organisation, workflow configuration – **no** request access and **no** approval |

## Routing (decided by the server at submission)

| Route | When | Purchase (ĐNMH) | Payment (ĐNTT) | After approval |
|---|---|---|---|---|
| **S** | classification steel, carton or subcontract sewing – any amount | Requester → Factory Manager → FPI Director | Requester → Accountant → Factory Manager → FPI Director | FPI Team post-review |
| **A** | other, total **< 50,000,000 VND** | Requester → Factory Manager | Requester → Accountant → Factory Manager | FPI Team post-review |
| **B** | other, total **≥ 50,000,000 VND** (exactly 50M is B) | Requester → Factory Manager → FPI Team → Đại Phát Director | Requester → Accountant → Factory Manager → FPI Team → Đại Phát Director | none (FPI Team already checked) |

* Amount = VAT-inclusive total payable. Purchase: the selected supplier quotation (goods + freight + other + VAT,
  VAT rounded to whole VND as in the Excel form). Payment: the sum of the lines of **this** payment request – the
  threshold applies per payment request, also for advances.
* Rules are rows in `approval_rules` (priority order: special classifications first, then amount bands); thresholds,
  stages, SLA and role assignments are configurable by an administrator through new workflow versions.
* Currency: VND only, whole đồng for totals.

## Quotations (purchase)

* Below 50M: at least **2** comparable quotations; 50M and above: at least **3** (settings `min_quotations_below`,
  `min_quotations_at_or_above`, `routine_threshold_vnd`).
* The **Requester** selects and confirms the supplier with a reason; any later change to items or quotations clears the
  confirmation.
* Quotation exception (fewer quotations with a written reason ≥ 10 characters) exists but is **disabled** per company
  until management enables it; approvers see it as a flag.

## Required documents (configurable checklist)

| Request | Document | When | Required |
|---|---|---|---|
| Purchase | Supplier quotation file | submission | yes (unless quotation exception) |
| Purchase | Signed purchase request scan | submission | recommended |
| Payment (regular) | VAT invoice | submission | yes |
| Payment | PO, supplier payment request | submission | recommended |
| Payment (advance) | Contract | submission | recommended |
| Payment (regular) | Goods receipt note (GRN) | before the accountant confirms | yes |
| Payment (regular) | Delivery record | before the accountant confirms | recommended |

Files: PDF, Excel, Word, JPG, PNG; max 25 MB; SHA-256 stored; locked at submission; new versions instead of overwrite.

## Return, rejection, resubmission

* The assignee of the current stage may **approve**, **return** (to the previous stage by default, or any earlier enabled
  stage) or **reject**. Return and reject need a reason.
* A return **invalidates every approval** of the request (history kept). Returning to the submission stage reopens the
  request for the requester; returning to an intermediate stage lets that stage's party act again.
* Resubmission creates a new revision; the route is recalculated (e.g. the amount crossed 50M → B).
* Rejection is final for that request; the requester can duplicate it into a new draft.
* Requesters cannot approve their own request (setting `allow_self_approval = false`).
* Unsubmitted drafts are visible only to their requester.

## Payments and post-review

* Payment linked to an approved ĐNMH of the same company; flags (not blocks): payment total above the approved purchase
  amount, possible duplicate invoice, regular payment without ĐNMH, quotation exception.
* Maker–checker: the accountant records a payment, a different user with `payment.confirm` (Đại Phát Director)
  confirms. When confirmed payments reach the approved amount the request moves on to post-review / completion.
* Post-review results: OK or Exception (with note). Exceptions notify the requester and appear on the post-review list.

## Conflicts between the SOPs/forms and the specification (resolved as the specification says)

| # | SOP / form says | Implemented |
|---|---|---|
| 1 | RACI matrix adds consulted/informed parties and the "Trưởng bộ phận" signature on the comparison sheet | RACI ignored; no extra approval levels |
| 2 | Deputy Director compares quotations and proposes the supplier (SOP-PUR step 3) | Requester confirms the supplier |
| 3 | Deputy Director checks stock/need before purchasing (SOP-PUR step 2) | Stage exists, **disabled**; can be enabled by publishing a new workflow version |
| 4 | Wet signatures, scanned approvals, email OK/NG | Online approval in the website; approved forms printed with QR and attached |
| 5 | Threshold per purchase or per contract | 50M threshold applies per payment request |
| 6 | DNTT Excel has a USD column | VND only |
| 7 | Files shared via Google Drive | Private Supabase Storage; Drive not used in the MVP |
| 8 | Accountant "approves" payment execution | Accountant verifies documents (review stage) and records payment (maker); Đại Phát Director confirms (checker) |

## Assumptions (please confirm)

1. Numbering restarts every day per type (`ĐNMH_26/12/18_01`) across both companies.
2. FPI Team post-review happens on Routes S and A only; on Route B the FPI Team check is a pre-approval stage.
3. SLA: accountant 8 h, managers/directors 24 h, FPI Team 48 h; overdue reminders once per task.
4. Approvers cannot change amounts, suppliers or items; they return the request instead. The accountant may fill PO/GRN
   references.
5. The requester (or storekeeper/deputy with `purchase.record_execution`) records the PO number after approval.
6. A payment can be recorded in several partial payments.
7. Email notifications include the amount (setting `email_include_amount`), never an approve button.
8. Đại Phát is the only subsidiary in the MVP; more companies can be added in *Organisation*.
