-- GST report: outward supplies and credit notes for a period, by tax rate and by HSN,
-- plus B2B invoices (customer GSTIN) for GSTR-1 preparation.
--
-- * Outward supplies are every invoice dated in the period, including invoices cancelled
--   later: the invoice stays issued and the cancellation is a credit note.
-- * Credit notes are dated when they are issued: partial refunds use their own line-level
--   tax split (refund_items); a cancellation reverses every line of its sale.
-- * Net = outward - credit notes. This is a preparation aid for the business's accountant,
--   not a filed return.

create or replace function public.report_gst(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.report_require_financial();
  t uuid := v_user.tenant_id;
begin
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception using errcode = '22023', message = 'INVALID_RANGE', detail = 'The end of the period must be after the start.';
  end if;
  return (
    with outward as (
      select i.gst_rate, i.hsn_sac, i.product_name, i.unit, i.quantity qty,
             i.taxable_value tv, i.cgst_amount c, i.sgst_amount s, i.igst_amount ig, s.document_type
      from public.sale_items i join public.sales s on s.id = i.sale_id
      where s.tenant_id = t and s.sold_at >= p_from and s.sold_at < p_to
    ), credits as (
      select i.gst_rate, i.hsn_sac, i.product_name, i.unit, ri.quantity qty,
             ri.taxable_value tv, ri.cgst_amount c, ri.sgst_amount s, ri.igst_amount ig
      from public.refund_items ri
      join public.refunds r on r.id = ri.refund_id
      join public.sale_items i on i.id = ri.sale_item_id
      where r.tenant_id = t and r.created_at >= p_from and r.created_at < p_to
      union all
      select i.gst_rate, i.hsn_sac, i.product_name, i.unit, i.quantity,
             i.taxable_value, i.cgst_amount, i.sgst_amount, i.igst_amount
      from public.cancellations x
      join public.sale_items i on i.sale_id = x.sale_id
      where x.tenant_id = t and x.created_at >= p_from and x.created_at < p_to
    ), rates as (
      select gst_rate,
             sum(o_tv) o_tv, sum(o_c) o_c, sum(o_s) o_s, sum(o_ig) o_ig,
             sum(c_tv) c_tv, sum(c_c) c_c, sum(c_s) c_s, sum(c_ig) c_ig
      from (
        select gst_rate, tv o_tv, c o_c, s o_s, ig o_ig, 0 c_tv, 0 c_c, 0 c_s, 0 c_ig from outward
        union all
        select gst_rate, 0, 0, 0, 0, tv, c, s, ig from credits
      ) z group by gst_rate
    ), hsn as (
      select coalesce(nullif(hsn_sac, ''), '—') hsn, min(product_name) description, min(unit) unit,
             sum(qty) qty, sum(tv) tv, sum(c) c, sum(s) s, sum(ig) ig
      from (
        select hsn_sac, product_name, unit, qty, tv, c, s, ig from outward
        union all
        select hsn_sac, product_name, unit, -qty, -tv, -c, -s, -ig from credits
      ) z group by 1
    )
    select jsonb_build_object(
      'from', p_from, 'to', p_to,
      'by_rate', (select coalesce(jsonb_agg(jsonb_build_object(
          'rate', gst_rate,
          'outward_taxable', o_tv, 'outward_cgst', o_c, 'outward_sgst', o_s, 'outward_igst', o_ig,
          'credit_taxable', c_tv, 'credit_cgst', c_c, 'credit_sgst', c_s, 'credit_igst', c_ig,
          'net_taxable', o_tv - c_tv, 'net_cgst', o_c - c_c, 'net_sgst', o_s - c_s, 'net_igst', o_ig - c_ig
        ) order by gst_rate), '[]') from rates),
      'hsn', (select coalesce(jsonb_agg(jsonb_build_object(
          'hsn', hsn, 'description', description, 'unit', unit, 'quantity', qty,
          'taxable', tv, 'cgst', c, 'sgst', s, 'igst', ig, 'total_tax', c + s + ig
        ) order by hsn), '[]') from hsn),
      'b2b', (select coalesce(jsonb_agg(jsonb_build_object(
          'invoice_number', s.invoice_number, 'sold_at', s.sold_at, 'customer_name', s.customer_name,
          'customer_gstin', s.customer_gstin, 'place_of_supply', s.place_of_supply, 'is_inter_state', s.is_inter_state,
          'taxable', s.taxable_total, 'cgst', s.cgst_total, 'sgst', s.sgst_total, 'igst', s.igst_total,
          'invoice_value', s.grand_total, 'status', s.status
        ) order by s.sold_at), '[]')
        from public.sales s
        where s.tenant_id = t and s.sold_at >= p_from and s.sold_at < p_to and s.customer_gstin is not null),
      'documents', jsonb_build_object(
        'invoices', (select count(*) from public.sales where tenant_id = t and sold_at >= p_from and sold_at < p_to and document_type = 'tax_invoice'),
        'bills_of_supply', (select count(*) from public.sales where tenant_id = t and sold_at >= p_from and sold_at < p_to and document_type = 'bill_of_supply'),
        'first_invoice', (select min(invoice_number) from public.sales where tenant_id = t and sold_at >= p_from and sold_at < p_to),
        'last_invoice', (select max(invoice_number) from public.sales where tenant_id = t and sold_at >= p_from and sold_at < p_to),
        'credit_notes', (select count(*) from public.refunds where tenant_id = t and created_at >= p_from and created_at < p_to)
                      + (select count(*) from public.cancellations where tenant_id = t and created_at >= p_from and created_at < p_to)),
      'totals', (select jsonb_build_object(
          'outward_taxable', coalesce(sum(o_tv), 0), 'outward_tax', coalesce(sum(o_c + o_s + o_ig), 0),
          'credit_taxable', coalesce(sum(c_tv), 0), 'credit_tax', coalesce(sum(c_c + c_s + c_ig), 0),
          'net_taxable', coalesce(sum(o_tv - c_tv), 0),
          'net_cgst', coalesce(sum(o_c - c_c), 0), 'net_sgst', coalesce(sum(o_s - c_s), 0), 'net_igst', coalesce(sum(o_ig - c_ig), 0)
        ) from rates)
    )
  );
end;
$$;

grant execute on function public.report_gst(timestamptz, timestamptz) to authenticated;
