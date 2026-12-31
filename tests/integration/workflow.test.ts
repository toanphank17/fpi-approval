/**
 * Database-level tests of the workflow engine, permissions and RLS.
 * Requires the local Supabase stack with seed data:  npx supabase db reset  (then npm run test:integration)
 * Tests create their own requests and commit; re-run `supabase db reset` for a clean state.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { Actor, key, superuser } from "./db";

let su: Client;
const actors: Record<string, Actor> = {};
const A = (name: string) => actors[name];
const EMAILS = ["requester", "pm", "deputy", "accountant", "fm", "dpdirector", "fpiteam", "fpidirector", "cfo", "storekeeper", "viewer", "superadmin", "admin", "auditor"];

async function ids() {
  const r = await su.query(`select (select id from companies where code='DAI_PHAT') dp, (select id from companies where code='FPI') fpi,
    (select d.id from departments d join companies c on c.id=d.company_id where c.code='DAI_PHAT' and d.code='PROD') prod,
    (select id from suppliers where code='SUP-OFF-A') s1, (select id from suppliers where code='SUP-OFF-B') s2, (select id from suppliers where code='SUP-OFF-C') s3`);
  return r.rows[0] as Record<string, string>;
}

const lv = async (req: string) => (await su.query("select lock_version from requests where id=$1", [req])).rows[0].lock_version as number;
const rev = async (req: string) => (await su.query("select current_revision from requests where id=$1", [req])).rows[0].current_revision as number;
const status = async (req: string) => (await su.query("select status, route_code from requests where id=$1", [req])).rows[0];
const pendingTask = async (req: string) =>
  (await su.query("select t.id from approval_tasks t join requests r on r.active_instance_id=t.instance_id where t.request_id=$1 and t.status='pending'", [req])).rows[0]?.id as string | undefined;

async function attachDoc(req: string, category: string, email: string) {
  const u = (await su.query("select id from profiles where email=$1", [email])).rows[0].id;
  const d = (await su.query("insert into documents(request_id, category, title, created_by, current_version_no) values ($1,$2,'test',$3,1) returning id", [req, category, u])).rows[0].id;
  await su.query(`insert into document_versions(document_id, request_id, request_revision, version_no, category, original_filename, storage_path, mime_type, file_size, sha256, uploaded_by, status)
    values ($1::uuid,$2::uuid,0,1,$3,'t.pdf', $2::text || '/' || $1::text || '/' || gen_random_uuid()::text,'application/pdf',651,'52570e754b12ac17ab8109f41905b6f275c0e30756cd50fbae0acd1a10a84924',$4,'active')`, [d, req, category, u]);
  return d as string;
}

/** Create a routine purchase request with n quotations at the given unit price (qty 1, VAT 0). */
async function makePurchase(email: string, price: number, nQuotes: number, classification = "other", submit = true) {
  const I = await ids();
  const a = A(email);
  const { create_request: id } = await a.one<{ create_request: string }>("select public.create_request('purchase',$1,$2,$3,$4)", [I.dp, I.prod, "Test PR " + price, classification]);
  await a.q("select public.save_purchase_request($1,$2,$3)", [id, await lv(id), JSON.stringify({
    required_delivery_date: "2027-01-31", delivery_location: "Kho", purpose: "Test",
    items: [{ item_name: "Item", unit: "cái", quantity: 1, unit_price: price }] })]);
  const item = (await su.query("select id from purchase_request_items where request_id=$1", [id])).rows[0].id;
  const sup = [I.s1, I.s2, I.s3];
  let first = "";
  for (let i = 0; i < nQuotes; i++) {
    const r = await a.one<{ save_quotation: string }>("select public.save_quotation($1,$2,$3)", [id, await lv(id), JSON.stringify({
      supplier_id: sup[i], vat_rate: 0, items: [{ pr_item_id: item, unit_price: price + i * 1000 }] })]);
    if (i === 0) first = r.save_quotation;
  }
  await attachDoc(id, "supplier_quotation", `${email}@fpi-demo.test`);
  if (first) await a.q("select public.confirm_supplier_selection($1,$2,$3,$4)", [id, await lv(id), first, "Lowest price"]);
  if (submit) await a.q("select public.submit_request($1,$2,$3)", [id, await lv(id), key()]);
  return id as string;
}

async function decide(email: string, req: string, action: string, comment: string | null = null, returnTo: string | null = null) {
  const t = await pendingTask(req);
  return A(email).one<{ act_on_task: { status: string } }>("select public.act_on_task($1,$2,$3,$4,$5,$6)", [t, action, await rev(req), comment, key(), returnTo]);
}

async function expectError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toThrow(new RegExp(`FPI:${code}`));
}

beforeAll(async () => {
  su = await superuser();
  for (const e of EMAILS) actors[e] = await Actor.as(`${e}@fpi-demo.test`);
});
afterAll(async () => {
  for (const a of Object.values(actors)) await a.close();
  await su.end();
});

describe("routing (cases 1-4)", () => {
  it("1. special classifications always select Route S", async () => {
    for (const c of ["steel", "carton", "subcontract_sewing"]) {
      for (const amt of [1, 49999999, 50000000, 999000000]) {
        const r = await A("requester").one<{ preview_route: string }>("select public.preview_route('purchase',$1,$2)", [c, amt]);
        expect(r.preview_route).toBe("S");
      }
    }
  });
  it("2-3. routine below 50M -> A, exactly 50M -> B (purchase and payment)", async () => {
    for (const t of ["purchase", "payment"]) {
      expect((await A("requester").one<{ preview_route: string }>("select public.preview_route($1,'other',49999999)", [t])).preview_route).toBe("A");
      expect((await A("requester").one<{ preview_route: string }>("select public.preview_route($1,'other',50000000)", [t])).preview_route).toBe("B");
    }
    const a = await makePurchase("requester", 49999999, 2);
    const b = await makePurchase("requester", 50000000, 3);
    expect((await status(a)).route_code).toBe("A");
    expect((await status(b)).route_code).toBe("B");
  });
  it("4. payment routing uses the individual payment amount, not the purchase amount", async () => {
    const pr = await makePurchase("requester", 80000000, 3); // Route B purchase
    await decide("fm", pr, "approve");
    await decide("cfo", pr, "approve");
    expect((await status(pr)).status).toBe("pending_approval"); // Ms Thùy approves after the CFO
    await decide("dpdirector", pr, "approve");
    expect((await status(pr)).status).toBe("approved");
    const I = await ids();
    const { create_request: pay } = await A("requester").one<{ create_request: string }>("select public.create_request('payment',$1,$2,'Partial payment','other')", [I.dp, I.prod]);
    await A("requester").q("select public.save_payment_request($1,$2,$3)", [pay, await lv(pay), JSON.stringify({
      related_purchase_request_id: pr, payment_purpose: "Đợt 1", payment_type: "regular", invoice_no: "INV-T4-" + Date.now(),
      payment_due_date: "2027-01-10", payment_method: "bank_transfer", beneficiary_name: "NCC", bank_account_no: "123", bank_name: "Bank",
      items: [{ description: "Đợt 1", amount: 20000000 }] })]);
    await attachDoc(pay, "vat_invoice", "requester@fpi-demo.test");
    await A("requester").q("select public.submit_request($1,$2,$3)", [pay, await lv(pay), key()]);
    expect((await status(pay)).route_code).toBe("A");
  });
});

describe("access control (cases 5-10, 19-20)", () => {
  it("5. users cannot read other companies' or other requesters' restricted records", async () => {
    const I = await ids();
    // temporarily give the auditor a requester role in FPI to create an FPI-only request
    const aud = A("auditor");
    await su.query("insert into company_memberships(user_id, company_id, department_id) select $1, $2, (select id from departments where company_id=$2 and code='FPI') on conflict do nothing", [aud.userId, I.fpi]);
    await su.query("insert into user_roles(user_id, role_id, company_id) select $1, (select id from roles where code='requester'), $2 on conflict do nothing", [aud.userId, I.fpi]);
    const fin = (await su.query("select id from departments where company_id=$1 and code='FPI'", [I.fpi])).rows[0].id;
    const { create_request: fpiReq } = await aud.one<{ create_request: string }>("select public.create_request('purchase',$1,$2,'FPI internal','other')", [I.fpi, fin]);
    expect(await A("storekeeper").q("select id from requests where id=$1", [fpiReq])).toHaveLength(0);
    expect(await A("viewer").q("select request_id from purchase_requests where request_id=$1", [fpiReq])).toHaveLength(0);
    // a requester cannot see another requester's draft
    const pmDraft = await makePurchase("pm", 1000000, 2, "other", false);
    expect(await A("requester").q("select id from requests where id=$1", [pmDraft])).toHaveLength(0);
    // anon sees nothing
    const anon = await Actor.as(null);
    await expect(anon.q("select id from requests limit 1")).rejects.toThrow(/permission denied/);
    await anon.close();
  });

  it("6. requesters cannot edit submitted (locked) requests", async () => {
    const id = await makePurchase("requester", 1000000, 2);
    await expectError(A("requester").q("select public.save_purchase_request($1,$2,$3)", [id, await lv(id), JSON.stringify({ purpose: "changed" })]), "REQUEST_NOT_EDITABLE");
    // direct table writes are not even granted
    await expect(A("requester").q("update purchase_requests set purpose='x' where request_id=$1", [id])).rejects.toThrow(/permission denied/);
  });

  it("7-8. users cannot approve tasks assigned to others or future stages", async () => {
    const id = await makePurchase("requester", 1000000, 2); // pending factory manager
    const t = await pendingTask(id);
    for (const who of ["requester", "accountant", "fpidirector", "dpdirector", "viewer"]) {
      await expect(A(who).q("select public.act_on_task($1,'approve',$2,null,$3,null)", [t, await rev(id), key()])).rejects.toThrow(/FPI:(NOT_AUTHORIZED|NOT_FOUND)/);
    }
    const s = await makePurchase("requester", 1000000, 2, "steel"); // Route S: FM then FPI Director
    await expect(A("fpidirector").q("select public.act_on_task($1,'approve',$2,null,$3,null)", [await pendingTask(s), await rev(s), key()])).rejects.toThrow(/FPI:NOT_AUTHORIZED/);
    await decide("fm", s, "approve");
    const oldFmTask = (await su.query("select id from approval_tasks where request_id=$1 and status='approved'", [s])).rows[0].id;
    await expectError(A("fm").q("select public.act_on_task($1,'approve',$2,null,$3,null)", [oldFmTask, await rev(s), key()]), "TASK_NOT_PENDING");
  });

  it("9. approvers cannot edit financial fields without explicit permission", async () => {
    const id = await makePurchase("requester", 1000000, 2);
    await expectError(A("fm").q("select public.save_purchase_request($1,$2,$3)", [id, await lv(id), JSON.stringify({ items: [] })]), "FIELD_NOT_EDITABLE");
    // payment at accountant verification: GRN reference allowed, amounts not
    const pay = (await su.query("select id from requests where title like 'Thanh toán sửa chữa máy dập (49%'")).rows[0].id;
    await A("accountant").q("select public.save_payment_request($1,$2,$3)", [pay, await lv(pay), JSON.stringify({ grn_reference: "PNK-001" })]);
    await expectError(A("accountant").q("select public.save_payment_request($1,$2,$3)", [pay, await lv(pay), JSON.stringify({ items: [{ description: "x", amount: 1 }] })]), "FIELD_NOT_EDITABLE");
    await expectError(A("accountant").q("select public.save_payment_request($1,$2,$3)", [pay, await lv(pay), JSON.stringify({ bank_account_no: "999" })]), "FIELD_NOT_EDITABLE");
    // configuration cannot delegate sensitive fields to approvers
    await expect(su.query("insert into workflow_field_permissions(stage_id, party, field_key) select id,'assignee','items' from workflow_stages limit 1")).rejects.toThrow(/SENSITIVE_FIELD_NOT_DELEGABLE|WORKFLOW_VERSION_PUBLISHED/);
  });

  it("10. returns reopen only the permitted stage; intermediate returns do not reopen requester editing", async () => {
    const id = await makePurchase("requester", 60000000, 3); // Route B
    await decide("fm", id, "approve");
    const fmStage = (await su.query("select s.id from approval_tasks t join workflow_stages s on s.id=t.stage_id where t.request_id=$1 and s.stage_key='factory_manager'", [id])).rows[0].id;
    await expectError(decide("cfo", id, "return", null, fmStage), "REASON_REQUIRED");
    await decide("cfo", id, "return", "Clarify warranty", fmStage);
    expect((await status(id)).status).toBe("pending_approval");
    await expectError(A("requester").q("select public.save_purchase_request($1,$2,$3)", [id, await lv(id), JSON.stringify({ purpose: "x" })]), "REQUEST_NOT_EDITABLE");
    // FM returns further to the requester: now requester may edit
    await decide("fm", id, "return", "Please fix purpose");
    expect((await status(id)).status).toBe("returned");
    await A("requester").q("select public.save_purchase_request($1,$2,$3)", [id, await lv(id), JSON.stringify({ purpose: "Fixed purpose" })]);
    // an invalid return destination is refused
    const id2 = await makePurchase("requester", 60000000, 3);
    const dpStage = (await su.query("select s.id from workflow_stages s join workflow_instances wi on wi.workflow_version_id=s.version_id where wi.request_id=$1 and s.stage_key='cfo'", [id2])).rows[0].id;
    await expectError(decide("fm", id2, "return", "bad", dpStage), "INVALID_RETURN_DESTINATION");
  });

  it("19. private documents cannot be read without authorization (storage RLS)", async () => {
    const path = (await su.query("select dv.storage_path from document_versions dv join requests r on r.id=dv.request_id where r.title like 'Dụng cụ cầm tay%' limit 1")).rows[0].storage_path;
    expect(await A("requester").q("select name from storage.objects where name=$1", [path])).toHaveLength(0);
    expect(await A("requester").q("select id from document_versions where storage_path=$1", [path])).toHaveLength(0);
    // the requester of that request (pm) can see the metadata
    expect(await A("pm").q("select id from document_versions where storage_path=$1", [path])).toHaveLength(1);
  });

  it("20. administrators without approval assignments cannot approve, and cannot grant themselves roles", async () => {
    const id = await makePurchase("requester", 1000000, 2);
    await expectError(A("superadmin").q("select public.act_on_task($1,'approve',$2,null,$3,null)", [await pendingTask(id), await rev(id), key()]), "(NOT_AUTHORIZED|NOT_FOUND)");
    await expectError(A("superadmin").q("select public.admin_grant_role($1,'factory_manager',null,null)", [A("superadmin").userId]), "CANNOT_CHANGE_OWN_ROLES");
    await expectError(A("admin").q("select public.admin_grant_role($1,'super_admin',null,null)", [A("viewer").userId]), "NOT_AUTHORIZED");
    expect(await A("superadmin").q("select id from requests where id=$1", [id])).toHaveLength(0);
  });
});

describe("revisions, concurrency and terminal states (cases 11-14)", () => {
  it("11. approvals are invalidated by a return and must be given again on the new revision", async () => {
    const id = await makePurchase("requester", 60000000, 3); // Route B
    await decide("fm", id, "approve");
    await decide("cfo", id, "return", "Need new quotation", (await su.query("select s.id from workflow_stages s join workflow_instances wi on wi.workflow_version_id=s.version_id where wi.request_id=$1 and s.seq=0", [id])).rows[0].id);
    const fm = (await su.query("select is_valid, status from approval_tasks t join workflow_stages s on s.id=t.stage_id where t.request_id=$1 and s.stage_key='factory_manager'", [id])).rows[0];
    expect(fm).toEqual({ is_valid: false, status: "approved" }); // history kept, validity revoked
    // requester changes the amount -> new revision, route re-evaluated
    const item = (await su.query("select id from purchase_request_items where request_id=$1", [id])).rows[0].id;
    await A("requester").q("select public.save_purchase_request($1,$2,$3)", [id, await lv(id), JSON.stringify({ items: [{ id: item, item_name: "Item", unit: "cái", quantity: 1, unit_price: 40000000 }] })]);
    const qs = (await su.query("select id from supplier_quotations where request_id=$1 order by created_at", [id])).rows;
    for (const [i, q] of qs.entries()) await A("requester").q("select public.save_quotation($1,$2,$3)", [id, await lv(id), JSON.stringify({ id: q.id, supplier_id: (await su.query("select supplier_id from supplier_quotations where id=$1", [q.id])).rows[0].supplier_id, vat_rate: 0, items: [{ pr_item_id: item, unit_price: 40000000 + i * 1000 }] })]);
    await A("requester").q("select public.confirm_supplier_selection($1,$2,$3,'cheapest')", [id, await lv(id), qs[0].id]);
    const before = await rev(id);
    await A("requester").q("select public.submit_request($1,$2,$3)", [id, await lv(id), key()]);
    expect(await rev(id)).toBe(before + 1);
    expect((await status(id)).route_code).toBe("A"); // 40M routine -> Route A, new instance
    const revRow = (await su.query("select sensitive_changed, changed_fields from request_revisions where request_id=$1 and revision_no=$2", [id, before + 1])).rows[0];
    expect(revRow.sensitive_changed).toBe(true);
    const instances = (await su.query("select status from workflow_instances where request_id=$1 order by started_at", [id])).rows.map((r) => r.status);
    expect(instances).toEqual(["superseded", "active"]);
    // the stale revision number is refused
    await expectError(A("fm").q("select public.act_on_task($1,'approve',$2,null,$3,null)", [await pendingTask(id), before, key()]), "STALE_REVISION");
    await decide("fm", id, "approve"); // ĐNMH A: completed; the document post-review runs on the side
    expect((await status(id)).status).toBe("completed");
  });

  it("12. concurrent approvals cause exactly one transition; repeated idempotency key is a no-op", async () => {
    const id = await makePurchase("requester", 1000000, 2, "steel"); // FM then FPI (FC)
    const t = await pendingTask(id);
    const r = await rev(id);
    const fm2 = await Actor.as("fm@fpi-demo.test");
    const results = await Promise.allSettled([
      A("fm").q("select public.act_on_task($1,'approve',$2,null,$3,null)", [t, r, key()]),
      fm2.q("select public.act_on_task($1,'approve',$2,null,$3,null)", [t, r, key()]),
    ]);
    await fm2.close();
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const tasks = (await su.query("select status from approval_tasks where request_id=$1 order by created_at", [id])).rows.map((x) => x.status);
    expect(tasks).toEqual(["approved", "pending"]);
    const k = key();
    const t2 = await pendingTask(id);
    await A("cfo").q("select public.act_on_task($1,'approve',$2,null,$3,null)", [t2, r, k]);
    const again = await A("cfo").one<{ act_on_task: { status: string } }>("select public.act_on_task($1,'approve',$2,null,$3,null)", [t2, r, k]);
    expect(again.act_on_task.status).toBe("duplicate");
    expect((await su.query("select count(*)::int c from approval_actions where request_id=$1 and action='approve'", [id])).rows[0].c).toBe(2);
  });

  it("13. locked documents cannot be overwritten or deleted", async () => {
    const id = await makePurchase("requester", 1000000, 2);
    const dv = (await su.query("select id, document_id from document_versions where request_id=$1 and is_locked", [id])).rows[0];
    expect(dv).toBeTruthy();
    await expect(su.query("update document_versions set sha256=repeat('0',64) where id=$1", [dv.id])).rejects.toThrow(/DOCUMENT_LOCKED/);
    await expect(su.query("delete from document_versions where id=$1", [dv.id])).rejects.toThrow(/DOCUMENT_LOCKED/);
    await decide("fm", id, "return", "fix docs");
    await expectError(A("requester").q("select public.remove_document($1)", [dv.document_id]), "DOCUMENT_LOCKED");
    // replacement creates a new version; the locked one stays
    const prep = await A("requester").one<{ prepare_document_upload: { version_no: number } }>(
      "select public.prepare_document_upload($1,'supplier_quotation',$2,null,'new.pdf','application/pdf',1000,repeat('a',64))", [id, dv.document_id]);
    expect(prep.prepare_document_upload.version_no).toBe(2);
    await expect(A("requester").q("delete from document_versions where id=$1", [dv.id])).rejects.toThrow(/permission denied/);
  });

  it("14. rejected requests cannot continue through the original workflow", async () => {
    const id = await makePurchase("requester", 1000000, 2);
    const t = await pendingTask(id);
    await expectError(decide("fm", id, "reject", null), "REASON_REQUIRED");
    await decide("fm", id, "reject", "Not needed");
    expect((await status(id)).status).toBe("rejected");
    await expectError(A("fm").q("select public.act_on_task($1,'approve',$2,null,$3,null)", [t, await rev(id), key()]), "TASK_NOT_PENDING");
    await expectError(A("requester").q("select public.submit_request($1,$2,$3)", [id, await lv(id), key()]), "INVALID_STATE");
  });
});

describe("notifications, audit and quotation rules (cases 15-16 and extras)", () => {
  it("16. email failures are recorded in the outbox without touching the approval", async () => {
    const id = await makePurchase("requester", 1000000, 2);
    await decide("fm", id, "approve");
    // ĐNMH A: no FPI approval step; FC, CFO, Ms Thùy and the CEO are asked (in-app) for the document post-review
    const asked = (await su.query("select array_agg(distinct p.email order by p.email) e from notifications n join profiles p on p.id=n.user_id where n.request_id=$1 and n.event_type='post_review_required'", [id])).rows[0].e;
    expect(asked).toEqual(expect.arrayContaining(["cfo@fpi-demo.test", "fpidirector@fpi-demo.test", "fpiteam@fpi-demo.test"]));
    expect(asked).not.toContain("requester@fpi-demo.test");
    const mail = (await su.query("select id from email_outbox where request_id=$1 and event_type='fully_approved'", [id])).rows[0];
    expect(mail).toBeTruthy();
    // Tom (2026-12-30): the next step's approver gets an email, and the requester gets one at the end
    const sent = (await su.query("select o.event_type, p.email from email_outbox o join profiles p on p.id = o.recipient_user_id where o.request_id=$1 order by o.created_at, p.email", [id])).rows;
    expect(sent).toEqual([{ event_type: "approval_required", email: "fm@fpi-demo.test" }, { event_type: "fully_approved", email: "requester@fpi-demo.test" }]);
    const inApp = (await su.query("select count(*)::int c from notifications where request_id=$1", [id])).rows[0].c;
    expect(inApp).toBeGreaterThan(1);
    await su.query("select public.complete_email($1,false,'mock',null,'SMTP timeout',false)", [mail.id]);
    const row = (await su.query("select status, retry_count, last_error from email_outbox where id=$1", [mail.id])).rows[0];
    expect(row).toMatchObject({ status: "failed", retry_count: 1, last_error: "SMTP timeout" });
    expect((await status(id)).status).toBe("completed");
    // a return emails the requester; the resubmission emails the step's approver again
    await su.query("delete from rate_limits"); // this file submits many requests within a minute
    const r2 = await makePurchase("requester", 1000000, 2);
    await decide("fm", r2, "return", "Thiếu báo giá");
    const sent2 = (await su.query("select o.event_type, p.email from email_outbox o join profiles p on p.id = o.recipient_user_id where o.request_id=$1 order by o.created_at, p.email", [r2])).rows;
    expect(sent2).toEqual([{ event_type: "approval_required", email: "fm@fpi-demo.test" }, { event_type: "request_returned", email: "requester@fpi-demo.test" }]);
  });

  it("ĐNMH A post-review: any of FC, CFO, Ms Thùy, CEO completes it; FPI finance roles record and confirm Đại Phát payments", async () => {
    const id = await makePurchase("requester", 1000000, 2);
    await decide("fm", id, "approve");
    expect((await status(id)).status).toBe("completed"); // the post-review never holds up the signing flow
    const review = (await su.query("select id from post_reviews where request_id=$1 and status='pending'", [id])).rows[0].id;
    await expectError(A("fm").q("select public.complete_post_review($1,'ok',null)", [review]), "NOT_AUTHORIZED");
    const inbox = (await A("cfo").q("select * from public.my_inbox() where kind = 'post_review'")).filter((x) => x.request_id === id);
    expect(inbox).toHaveLength(1);
    await A("cfo").q("select public.complete_post_review($1,'ok','Đủ giấy tờ')", [review]);
    expect((await status(id)).status).toBe("completed");

    // payment records: FPI finance roles (CFO, FC) may confirm a Đại Phát payment recorded by the accountant
    const rec = (await su.query("select rec.id from payment_records rec where rec.status='recorded' limit 1")).rows[0]?.id;
    expect(rec).toBeTruthy();
    for (const who of ["cfo", "fpiteam"]) {
      const tasks = await A(who).q("select task_id from public.my_inbox() where kind = 'payment_confirmation'");
      expect(tasks.map((x) => x.task_id)).toContain(rec);
    }
  });

  it("ĐNMH number DNMH_YYMMDD_CAT_NNN typed by the requester (3 digits, category, unique); PO code optional free text", async () => {
    const I = await ids();
    const day = (await su.query("select to_char((now() at time zone 'Asia/Ho_Chi_Minh')::date, 'YYMMDD') d")).rows[0].d as string;
    const create = (no: string | null, cls = "steel") => A("requester").one<{ create_request: string }>(
      "select public.create_request('purchase',$1,$2,'PR no test',$3,$4)", [I.dp, I.prod, cls, no]);
    await expectError(create(`DNMH_${day}_THEP_12`), "REQUEST_NO_FORMAT");
    await expectError(create(`DNMH_${day}_THEP_000`), "REQUEST_NO_FORMAT");
    await expectError(create(`DNMH_261340_THEP_901`), "REQUEST_NO_FORMAT");
    await expectError(create(`DNMH_${day}_KHAC_901`), "REQUEST_NO_CATEGORY");
    const { create_request: id } = await create(`dnmh_${day}_thep_901`);
    expect((await su.query("select request_no, po_code from requests where id=$1", [id])).rows[0]).toEqual({ request_no: `DNMH_${day}_THEP_901`, po_code: null });
    await expectError(create(`DNMH_${day}_THEP_901`), "REQUEST_NO_TAKEN");
    // the requester may correct it while a draft; nobody else may
    await expectError(A("fm").q("select public.set_request_no($1,$2)", [id, `DNMH_${day}_THEP_902`]), "NOT_AUTHORIZED");
    await A("requester").q("select public.set_request_no($1,$2)", [id, `DNMH_${day}_THEP_902`]);
    // PO code: optional, free text, can be cleared
    await A("requester").q("select public.set_po_code($1,$2)", [id, "PO-2026/123"]);
    expect((await su.query("select po_code from requests where id=$1", [id])).rows[0].po_code).toBe("PO-2026/123");
    await A("requester").q("select public.set_po_code($1,$2)", [id, ""]);
    expect((await su.query("select po_code from requests where id=$1", [id])).rows[0].po_code).toBeNull();
    // without a typed number (copies) the next free number is given
    expect((await su.query("select request_no from requests where id=$1", [await makePurchase("requester", 1000000, 2, "carton", false)])).rows[0].request_no).toMatch(new RegExp(`^DNMH_${day}_THUNG_\\d{3}$`));
  });

  it("needs 2 quotations at any amount, or 1 with a reason; a chosen supplier counts as confirmed", async () => {
    // Tom (2026-12-30): at least 2 quotations whatever the amount
    await makePurchase("requester", 50000000, 2);
    await expect(makePurchase("requester", 1000000, 1)).rejects.toThrow(/QUOTATIONS_INSUFFICIENT:1\/2/);
    // only one supplier: the requester writes why, then it can be submitted
    const single = await makePurchase("requester", 1000000, 1, "other", false);
    await expectError(A("requester").q("select public.set_quotation_exception($1,$2,true,$3)", [single, await lv(single), "short"]), "EXCEPTION_REASON_REQUIRED");
    await A("requester").q("select public.set_quotation_exception($1,$2,true,$3)", [single, await lv(single), "Nhà cung cấp độc quyền linh kiện này"]);
    await A("requester").q("select public.submit_request($1,$2,$3)", [single, await lv(single), key()]);
    const draft = await makePurchase("requester", 1000000, 2, "other", false);
    await A("requester").q("select public.save_purchase_request($1,$2,$3)", [draft, await lv(draft), JSON.stringify({ purpose: "changed only purpose" })]);
    const item = (await su.query("select id from purchase_request_items where request_id=$1", [draft])).rows[0].id;
    await A("requester").q("select public.save_purchase_request($1,$2,$3)", [draft, await lv(draft), JSON.stringify({ items: [{ id: item, item_name: "Item", unit: "cái", quantity: 2, unit_price: 1000000 }] })]);
    // Tom (2026-12-24): choosing the recommended supplier is the confirmation, even after the items change
    await A("requester").q("select public.submit_request($1,$2,$3)", [draft, await lv(draft), key()]);
  });

  it("audit logs are append-only, even for the database owner", async () => {
    await expect(su.query("update audit_logs set action='x' where id=(select id from audit_logs limit 1)")).rejects.toThrow(/IMMUTABLE_RECORD/);
    await expect(su.query("delete from audit_logs")).rejects.toThrow(/IMMUTABLE_RECORD/);
    await expect(A("superadmin").q("delete from audit_logs")).rejects.toThrow(/permission denied/);
    expect((await A("superadmin").q("select id from audit_logs limit 1")).length).toBe(1);
    expect(await A("requester").q("select id from audit_logs limit 1")).toHaveLength(0);
  });

  it("payment execution respects maker-checker", async () => {
    const p1 = (await su.query("select r.id, rec.id rec from requests r join payment_records rec on rec.request_id=r.id where r.title like 'Tạm ứng 30%%'")).rows[0];
    await expectError(A("accountant").q("select public.confirm_payment($1)", [p1.rec]), "NOT_AUTHORIZED");
    await A("dpdirector").q("select public.confirm_payment($1)", [p1.rec]);
    // Tom (2026-12-24): the final FC check is done on paper, so no post-review opens in the system
    expect((await su.query("select count(*)::int c from post_reviews where request_id=$1", [p1.id])).rows[0].c).toBe(0);
    expect((await status(p1.id)).status).toBe("completed");
  });

  it("unsubmitted drafts are private to the requester", async () => {
    const draft = await makePurchase("requester", 2000000, 2, "other", false);
    expect(await A("requester").q("select id from requests where id=$1", [draft])).toHaveLength(1);
    expect(await A("fm").q("select id from requests where id=$1", [draft])).toHaveLength(0);
    expect(await A("fpiteam").q("select id from requests where id=$1", [draft])).toHaveLength(0);
    await A("requester").q("select public.submit_request($1,$2,$3)", [draft, await lv(draft), key()]);
    expect(await A("fm").q("select id from requests where id=$1", [draft])).toHaveLength(1);
  });

  it("submission needs at least one attached file, of any type (Tom, 2026-12-25)", async () => {
    const draft = await makePurchase("requester", 3000000, 2, "other", false);
    await su.query("update documents set is_removed = true where request_id=$1", [draft]);
    await expect(A("requester").q("select public.submit_request($1,$2,$3)", [draft, await lv(draft), key()])).rejects.toThrow(/DOCUMENTS_MISSING:any/);
    await attachDoc(draft, "other", "requester@fpi-demo.test");
    await A("requester").q("select public.submit_request($1,$2,$3)", [draft, await lv(draft), key()]);
  });

  it("PDF exports and downloads are audited only for users who can view the request", async () => {
    const id = await makePurchase("requester", 4000000, 2);
    await A("fm").q("select public.log_pdf_export($1,'form')", [id]);
    expect((await su.query("select count(*)::int c from audit_logs where action='pdf.export' and request_id=$1", [id])).rows[0].c).toBe(1);
    // administrators have no request visibility, so they can neither export nor download
    await expectError(A("superadmin").q("select public.log_pdf_export($1,'form')", [id]), "NOT_FOUND");
  });
});

describe("one payment request for several purchase requests (Tom, 2026-12-31)", () => {
  it("pays part of each ĐNMH by amount and blocks going over what is left", async () => {
    const I = await ids();
    const p1 = await makePurchase("requester", 10000000, 2); // Route A: FM approves, done
    const p2 = await makePurchase("requester", 20000000, 2);
    for (const p of [p1, p2]) await decide("fm", p, "approve");
    const base = { payment_purpose: "Đợt 1", payment_type: "regular", payment_due_date: "2027-01-10", payment_method: "bank_transfer",
      beneficiary_name: "NCC", bank_account_no: "123", bank_name: "Bank" };
    const newPay = async (title: string) => (await A("requester").one<{ create_request: string }>("select public.create_request('payment',$1,$2,$3,'other')", [I.dp, I.prod, title])).create_request;

    // 30% of the first, 5M of the second
    const pay = await newPay("Multi payment");
    await A("requester").q("select public.save_payment_request($1,$2,$3)", [pay, await lv(pay), JSON.stringify({ ...base, invoice_no: "INV-M1-" + Date.now(),
      purchase_ids: [p1, p2], items: [
        { description: "Thanh toán theo ĐNMH 1", amount: 3000000, notes: "Đợt 1, 30%", purchase_request_id: p1 },
        { description: "Thanh toán theo ĐNMH 2", amount: 5000000, notes: "Đã về 200/500", purchase_request_id: p2 }] })]);
    const links = await su.query("select purchase_request_id from payment_purchase_links where payment_request_id=$1 order by position", [pay]);
    expect(links.rows.map((r) => r.purchase_request_id)).toEqual([p1, p2]);
    expect((await su.query("select related_purchase_request_id from payment_requests where request_id=$1", [pay])).rows[0].related_purchase_request_id).toBe(p1);
    await attachDoc(pay, "vat_invoice", "requester@fpi-demo.test");
    await A("requester").q("select public.submit_request($1,$2,$3)", [pay, await lv(pay), key()]);
    expect((await status(pay)).status).not.toBe("draft");
    const rem = await A("requester").q("select * from public.purchases_remaining($1::uuid[], null)", [[p1, p2]]);
    expect(Object.fromEntries(rem.map((r) => [String(r.purchase_id), Number(r.used)]))).toEqual({ [p1]: 3000000, [p2]: 5000000 });

    // the pending one counts: 8M of what is left of the first ĐNMH (7M) is too much
    const pay2 = await newPay("Too much");
    await A("requester").q("select public.save_payment_request($1,$2,$3)", [pay2, await lv(pay2), JSON.stringify({ ...base, invoice_no: "INV-M2-" + Date.now(),
      purchase_ids: [p1], items: [{ description: "Thanh toán theo ĐNMH 1", amount: 8000000, purchase_request_id: p1 }] })]);
    await attachDoc(pay2, "vat_invoice", "requester@fpi-demo.test");
    const check = await A("requester").one<{ submission_check: { errors: string[] } }>("select public.submission_check($1)", [pay2]);
    expect(check.submission_check.errors.join(";")).toMatch(/PAYMENT_EXCEEDS_REMAINING:DNMH_/);
    await expectError(A("requester").q("select public.submit_request($1,$2,$3)", [pay2, await lv(pay2), key()]), "VALIDATION_FAILED");

    // once the first payment is rejected its amount is free again
    const t = await pendingTask(pay);
    expect(t).toBeTruthy();
    await decide("accountant", pay, "reject", "Sai hóa đơn");
    expect((await status(pay)).status).toBe("rejected");
    const after = await A("requester").one<{ submission_check: { errors: string[] } }>("select public.submission_check($1)", [pay2]);
    expect(after.submission_check.errors.join(";")).not.toMatch(/PAYMENT_EXCEEDS_REMAINING/);
  });

  it("rejects purchase requests with different suppliers on one payment", async () => {
    const I = await ids();
    const p1 = await makePurchase("requester", 1000000, 2);
    await decide("fm", p1, "approve");
    // a second ĐNMH whose chosen supplier is the second one
    const p2 = await makePurchase("requester", 2000000, 2);
    const q2 = (await su.query("select id from supplier_quotations where request_id=$1 and supplier_id=$2", [p2, I.s2])).rows[0].id;
    await su.query("update purchase_requests set selected_quotation_id=$2 where request_id=$1", [p2, q2]);
    await decide("fm", p2, "approve");
    const { create_request: pay } = await A("requester").one<{ create_request: string }>("select public.create_request('payment',$1,$2,'Mixed','other')", [I.dp, I.prod]);
    await A("requester").q("select public.save_payment_request($1,$2,$3)", [pay, await lv(pay), JSON.stringify({ payment_purpose: "x", purchase_ids: [p1, p2],
      items: [{ description: "a", amount: 100, purchase_request_id: p1 }, { description: "b", amount: 100, purchase_request_id: p2 }] })]);
    const check = await A("requester").one<{ submission_check: { errors: string[] } }>("select public.submission_check($1)", [pay]);
    expect(check.submission_check.errors).toContain("PURCHASES_SUPPLIER_MIXED");
  });
});
