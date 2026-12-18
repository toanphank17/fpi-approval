-- Default document checklist (configurable by administrators; derived from SOP-PUR-01 / SOP-PAY-01).
-- is_required=false rows are shown as "recommended" and never block.
insert into public.workflow_document_requirements (request_type, category, stage_key, is_required, condition) values
  ('purchase', 'supplier_quotation',      'submission',              true,  '{"unless_quotation_exception": true}'),
  ('purchase', 'purchase_request',        'submission',              false, '{}'),
  ('payment',  'vat_invoice',             'submission',              true,  '{"payment_type": ["regular"]}'),
  ('payment',  'purchase_order',          'submission',              false, '{}'),
  ('payment',  'contract',                'submission',              false, '{"payment_type": ["advance"]}'),
  ('payment',  'supplier_payment_request','submission',              false, '{}'),
  ('payment',  'goods_receipt_note',      'accountant_verification', true,  '{"payment_type": ["regular"]}'),
  ('payment',  'delivery_record',         'accountant_verification', false, '{"payment_type": ["regular"]}')
on conflict (request_type, category, stage_key) do nothing;
