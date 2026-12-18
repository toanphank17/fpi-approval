-- Audit of read-type events that matter for compliance: PDF exports, document downloads, CSV exports.
create or replace function public.log_pdf_export(p_request uuid, p_kind text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_rev int;
begin
  perform app.require_user();
  if not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  if p_kind not in ('form','comparison','history','package') then perform app.err('INVALID_ACTION'); end if;
  select current_revision into v_rev from public.requests where id = p_request;
  perform app.audit('pdf.export', 'request', p_request, p_request, v_rev, null, null, jsonb_build_object('kind', p_kind));
end $$;

create or replace function public.log_document_download(p_version uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  perform app.require_user();
  select dv.id, dv.version_no, d.request_id, d.id as document_id into v
  from public.document_versions dv join public.documents d on d.id = dv.document_id where dv.id = p_version;
  if not found or not app.can_view_request(v.request_id) then perform app.err('NOT_FOUND'); end if;
  perform app.audit('document.download', 'document_version', v.id, v.request_id, null, null, null,
                    jsonb_build_object('document_id', v.document_id, 'version_no', v.version_no));
end $$;

create or replace function public.log_report_export(p_report text, p_rows int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_user();
  if not app.has_permission('request.export') then perform app.err('NOT_AUTHORIZED'); end if;
  perform app.audit('report.export', 'report', null, null, null, null, null, jsonb_build_object('report', left(p_report, 50), 'rows', p_rows));
end $$;

revoke all on function public.log_pdf_export(uuid, text), public.log_document_download(uuid), public.log_report_export(text, int) from public, anon;
grant execute on function public.log_pdf_export(uuid, text), public.log_document_download(uuid), public.log_report_export(text, int) to authenticated;
