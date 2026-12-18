import { getTranslations } from "next-intl/server";
import { requirePerm, hasPerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { getRefData } from "@/server/queries";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { SupplierDialog } from "@/components/supplier-dialog";

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const sp = await searchParams;
  const session = await requirePerm("supplier.manage", "request.create", "request.view_all");
  const t = await getTranslations("supplier");
  const tc = await getTranslations("catalog");
  const tcom = await getTranslations("common");
  const ref = await getRefData();
  const supabase = await createClient();
  let q = supabase.from("suppliers").select("id, company_id, code, name, tax_code, contact_name, phone, email, address, bank_account_no, bank_name, is_active").order("name").limit(500);
  if (sp.q) { const s = sp.q.replace(/[%_\\,()]/g, ""); q = q.or(`name.ilike.%${s}%,code.ilike.%${s}%,tax_code.ilike.%${s}%`); }
  const { data } = await q;
  const companies = ref.companies.filter((c) => session.memberships.some((m) => m.companyId === c.id));
  const canEdit = hasPerm(session, "supplier.manage", "request.create");
  const code = (id: string) => ref.companies.find((c) => c.id === id)?.code ?? "";
  return (
    <>
      <PageHeader title={t("title")} description={tc("suppliersDesc")} actions={canEdit && companies.length ? <SupplierDialog companies={companies.map((c) => ({ id: c.id, code: c.code }))} /> : null} />
      <Card>
        <form className="flex gap-2 border-b border-border p-3" action="/suppliers">
          <Input name="q" defaultValue={sp.q} placeholder={tc("searchSupplier")} aria-label={tcom("search")} className="w-72" />
          <Button type="submit" variant="outline" size="sm">{tcom("search")}</Button>
        </form>
        {!data?.length ? <EmptyState title={t("empty")} /> : (
          <Table>
            <THead><TR><TH>{t("code")}</TH><TH>{t("name")}</TH><TH>{t("taxCode")}</TH><TH>{t("contactName")}</TH><TH>{t("bankAccount")}</TH><TH>{tcom("company")}</TH><TH /></TR></THead>
            <TBody>
              {data.map((s) => (
                <TR key={s.id}>
                  <TD className="tabular text-sm">{s.code}</TD>
                  <TD className="font-medium">{s.name}{!s.is_active ? <Badge tone="slate" className="ml-2">{tcom("inactive")}</Badge> : null}</TD>
                  <TD>{s.tax_code ?? "—"}</TD>
                  <TD className="text-sm">{s.contact_name ?? "—"}<p className="text-xs text-muted-foreground">{[s.phone, s.email].filter(Boolean).join(" · ")}</p></TD>
                  <TD className="text-sm">{s.bank_account_no ?? "—"}<p className="text-xs text-muted-foreground">{s.bank_name}</p></TD>
                  <TD><Badge tone="slate">{code(s.company_id)}</Badge></TD>
                  <TD>{hasPerm(session, "supplier.manage") && companies.some((c) => c.id === s.company_id) ? <SupplierDialog companies={[{ id: s.company_id, code: code(s.company_id) }]} supplier={s} /> : null}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
