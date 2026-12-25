-- Tom (2026-12-25): the role name should not say "CEO ký duyệt (Ms Thùy)".
update public.roles
   set name_vi = 'Phê duyệt cuối (sau CFO)', name_en = 'Final approver (after CFO)'
 where code = 'ceo_approver';
