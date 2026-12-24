-- Tom (2026-12-24): a recommended supplier that is chosen counts as confirmed, whichever way it was saved.
-- Enforced in the table itself so it holds even where an older version of save_quotation_sheet is installed.
create or replace function app.purchase_selected_is_confirmed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.selected_quotation_id is null then
    new.quotation_confirmed_at := null; new.quotation_confirmed_by := null;
  elsif new.quotation_confirmed_at is null
     or (tg_op = 'UPDATE' and new.selected_quotation_id is distinct from old.selected_quotation_id and new.quotation_confirmed_at = old.quotation_confirmed_at) then
    new.quotation_confirmed_at := now();
    new.quotation_confirmed_by := coalesce(new.quotation_confirmed_by, (select requester_id from public.requests where id = new.request_id));
  end if;
  return new;
end $$;
drop trigger if exists trg_purchase_selected_is_confirmed on public.purchase_requests;
create trigger trg_purchase_selected_is_confirmed before insert or update on public.purchase_requests
  for each row execute function app.purchase_selected_is_confirmed();

-- drafts already saved with a chosen supplier
update public.purchase_requests pr set quotation_confirmed_at = now(), quotation_confirmed_by = r.requester_id
  from public.requests r
 where r.id = pr.request_id and pr.selected_quotation_id is not null and pr.quotation_confirmed_at is null
   and r.status in ('draft', 'returned');
