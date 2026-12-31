-- BỎ BƯỚC "FPI duyệt" khỏi ĐNMH tuyến S và B (Tom, 31/12/2026). Chạy 1 lần trong Supabase SQL Editor.
-- Cách làm: tạo phiên bản luồng mới (không có bước FPI duyệt) và đưa vào dùng. Phiếu cũ giữ nguyên phiên bản
-- của nó, nên phiếu đã qua chị Vân duyệt vẫn hiện ô "FPI duyệt" trên mẫu như cũ.
-- Luồng mới: Người đề nghị > Giám đốc nhà máy > CFO (ẩn) > Ms Thùy phê duyệt > thông báo CEO.
-- ĐNTT giữ nguyên bước FPI duyệt. Phiếu ĐNMH đang dở dang (đã gửi trước khi chạy file) đi tiếp theo luồng cũ.
do $$
declare t record; src public.workflow_versions; v_new uuid; s record; v_sid uuid; v_map jsonb;
begin
  for t in select * from public.workflow_templates where code in ('PR_S', 'PR_B') loop
    select * into src from public.workflow_versions where template_id = t.id and status = 'active';
    if not found then raise exception 'Không thấy luồng đang dùng của %', t.code; end if;
    -- đã bỏ rồi thì thôi (chạy lại không sao)
    if not exists (select 1 from public.workflow_stages where version_id = src.id and stage_key = 'fc_approval' and is_enabled) then
      raise notice '%: bước FPI duyệt đã được bỏ từ trước', t.code; continue;
    end if;
    delete from public.workflow_versions where template_id = t.id and status = 'draft';
    insert into public.workflow_versions(template_id, version_no, status, post_review_enabled, post_review_role_id, notes)
    values (t.id, (select max(version_no) + 1 from public.workflow_versions where template_id = t.id), 'draft',
            src.post_review_enabled, src.post_review_role_id, 'Bỏ bước FPI duyệt (Tom, 31/12/2026), sao từ v' || src.version_no)
    returning id into v_new;
    v_map := '{}'::jsonb;
    for s in select * from public.workflow_stages where version_id = src.id order by seq loop
      v_sid := gen_random_uuid();
      insert into public.workflow_stages
        select (jsonb_populate_record(null::public.workflow_stages,
                to_jsonb(s) || jsonb_build_object('id', v_sid, 'version_id', v_new,
                                                   'is_enabled', case when s.stage_key = 'fc_approval' then false else s.is_enabled end))).*;
      v_map := v_map || jsonb_build_object(s.id::text, v_sid);
      insert into public.workflow_stage_permissions(stage_id, party, permission)
        select v_sid, party, permission from public.workflow_stage_permissions where stage_id = s.id;
      insert into public.workflow_field_permissions(stage_id, party, field_key)
        select v_sid, party, field_key from public.workflow_field_permissions where stage_id = s.id;
    end loop;
    insert into public.workflow_transitions(version_id, from_stage_id, action, to_stage_id, is_default)
      select v_new, (v_map->>tr.from_stage_id::text)::uuid, tr.action, (v_map->>tr.to_stage_id::text)::uuid, tr.is_default
      from public.workflow_transitions tr where tr.version_id = src.id;
    update public.workflow_versions set status = 'retired' where id = src.id;
    update public.workflow_versions set status = 'active', published_at = now() where id = v_new;
    raise notice '%: luồng mới v% đã dùng', t.code, (select version_no from public.workflow_versions where id = v_new);
  end loop;
end $$;

-- Kết quả: các bước của luồng đang dùng
select t.code as luong, v.version_no as phien_ban, s.seq, s.name_vi as buoc, case when s.is_enabled then 'có' else 'BỎ' end as dung
from public.workflow_stages s join public.workflow_versions v on v.id = s.version_id and v.status = 'active'
join public.workflow_templates t on t.id = v.template_id
where t.code in ('PR_S', 'PR_B') order by 1, 3;

-- Phiếu ĐNMH S/B còn đang dở dang theo luồng cũ (nếu có); các phiếu này vẫn đi qua bước FPI duyệt
select r.request_no, r.status, st.name_vi as buoc_hien_tai
from public.workflow_instances wi join public.requests r on r.id = wi.request_id
join public.workflow_versions v on v.id = wi.workflow_version_id and v.status = 'retired'
join public.workflow_templates t on t.id = v.template_id and t.code in ('PR_S', 'PR_B')
left join public.workflow_stages st on st.id = wi.current_stage_id
where wi.status = 'active';
