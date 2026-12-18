-- Pin search_path on the remaining helper/trigger functions (Supabase linter 0011).
-- Every reference inside them is already schema-qualified or in pg_catalog.
alter function app.touch_updated_at() set search_path = '';
alter function app.all_fields(text) set search_path = '';
alter function app.guard_field_permission() set search_path = '';
alter function app.err(text, text) set search_path = '';
alter function app.begin_correlation() set search_path = '';
alter function app.forbid_mutation() set search_path = '';
alter function app.guard_document_versions() set search_path = '';
alter function app.sensitive_fields() set search_path = '';
alter function app.stage_status(text) set search_path = '';
alter function app.mime_extension(text) set search_path = '';
alter function app.uid() set search_path = '';
