-- HR & Administration department (Hành chính Nhân sự) in every company, with its two positions.
insert into public.departments(company_id, code, name_vi, name_en)
select id, 'HR', 'Hành chính Nhân sự', 'HR & Administration' from public.companies
on conflict (company_id, code) do update set name_vi = excluded.name_vi, name_en = excluded.name_en, is_active = true;

insert into public.positions(company_id, code, name_vi, name_en)
select c.id, p.code, p.vi, p.en from public.companies c cross join (values
  ('HR_MGR', 'Trưởng phòng Hành chính Nhân sự', 'HR & Admin Manager'),
  ('HR_STAFF', 'Nhân viên Hành chính Nhân sự', 'HR & Admin Officer')
) p(code, vi, en)
on conflict (company_id, code) do nothing;
