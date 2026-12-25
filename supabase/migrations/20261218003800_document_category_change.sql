-- Tom (2026-12-25): no document type to choose when uploading - "chỉ cần up lên là được". Submitting a ĐNMH or a
-- ĐNTT only needs at least one attached file; approval stages no longer require specific document types.
-- Files already uploaded stay as they are (their stored type is kept, just no longer asked for).
-- Payment proof (ủy nhiệm chi) for a bank-transfer payment record is unchanged.
create or replace function app.missing_documents(p_request uuid, p_stage_key text) returns text[]
language sql stable security definer set search_path = '' as $$
  select case
    when p_stage_key = 'submission' and not exists (
      select 1 from public.documents d join public.document_versions v on v.document_id = d.id and v.status = 'active'
       where d.request_id = p_request and not d.is_removed) then array['any']
    else '{}'::text[] end
$$;
