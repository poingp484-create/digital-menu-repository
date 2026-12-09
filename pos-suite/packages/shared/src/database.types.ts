
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "alerts": {
                  Row: {
                    "created_at": string,"dedupe_key": string,"entity_id": string | null,"entity_type": string | null,"id": string,"message": string,"resolved_at": string | null,"resolved_by": string | null,"severity": string,"status": string,"tenant_id": string,"title": string,"type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"dedupe_key": string,"entity_id"?: string | null,"entity_type"?: string | null,"id"?: string,"message"?: string,"resolved_at"?: string | null,"resolved_by"?: string | null,"severity"?: string,"status"?: string,"tenant_id": string,"title": string,"type": string
                  }
                  Update: {
                    "created_at"?: string,"dedupe_key"?: string,"entity_id"?: string | null,"entity_type"?: string | null,"id"?: string,"message"?: string,"resolved_at"?: string | null,"resolved_by"?: string | null,"severity"?: string,"status"?: string,"tenant_id"?: string,"title"?: string,"type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "alerts_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"approval_actions": {
                  Row: {
                    "action": string,"actor_id": string | null,"approval_request_id": string,"created_at": string,"id": string,"note": string | null,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"approval_request_id": string,"created_at"?: string,"id"?: string,"note"?: string | null,"tenant_id": string
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"approval_request_id"?: string,"created_at"?: string,"id"?: string,"note"?: string | null,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "approval_actions_approval_request_id_fkey"
      columns: ["approval_request_id"]
isOneToOne: false
      referencedRelation: "approval_requests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "approval_actions_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"approval_requests": {
                  Row: {
                    "amount": number | null,"consumed_at": string | null,"created_at": string,"decided_at": string | null,"decided_by": string | null,"decision_note": string | null,"entity_id": string | null,"entity_type": string | null,"id": string,"payload": NonNullable<Json>,"reason": string,"requested_by": string,"result": Json | null,"status": Database["public"]['Enums']["approval_status"],"tenant_id": string,"type": Database["public"]['Enums']["approval_type"],"approval_apply_cash_discrepancy": Json | null,"approval_apply_cost_change": Json | null,"approval_apply_damage_writeoff": Json | null,"approval_apply_permission_change": Json | null,"approval_apply_refund": Json | null,"approval_apply_sale_cancellation": Json | null,"approval_apply_stock_adjustment": Json | null,"approval_apply_stock_count_variance": Json | null,"approval_apply_supplier_return": Json | null
                  }
                  ComputedFields: "approval_apply_cash_discrepancy" | "approval_apply_cost_change" | "approval_apply_damage_writeoff" | "approval_apply_permission_change" | "approval_apply_refund" | "approval_apply_sale_cancellation" | "approval_apply_stock_adjustment" | "approval_apply_stock_count_variance" | "approval_apply_supplier_return"
                  Insert: {
                    "amount"?: number | null,"consumed_at"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"entity_id"?: string | null,"entity_type"?: string | null,"id"?: string,"payload"?: NonNullable<Json>,"reason": string,"requested_by": string,"result"?: Json | null,"status"?: Database["public"]['Enums']["approval_status"],"tenant_id": string,"type": Database["public"]['Enums']["approval_type"]
                  }
                  Update: {
                    "amount"?: number | null,"consumed_at"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"entity_id"?: string | null,"entity_type"?: string | null,"id"?: string,"payload"?: NonNullable<Json>,"reason"?: string,"requested_by"?: string,"result"?: Json | null,"status"?: Database["public"]['Enums']["approval_status"],"tenant_id"?: string,"type"?: Database["public"]['Enums']["approval_type"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "approval_requests_tenant_id_decided_by_fkey"
      columns: ["tenant_id","decided_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "approval_requests_tenant_id_decided_by_fkey"
      columns: ["tenant_id","decided_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "approval_requests_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "approval_requests_tenant_id_requested_by_fkey"
      columns: ["tenant_id","requested_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "approval_requests_tenant_id_requested_by_fkey"
      columns: ["tenant_id","requested_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"audit_logs": {
                  Row: {
                    "action": string,"actor_id": string | null,"after_data": Json | null,"before_data": Json | null,"created_at": string,"entity_id": string | null,"entity_type": string,"id": string,"metadata": NonNullable<Json>,"tenant_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"after_data"?: Json | null,"before_data"?: Json | null,"created_at"?: string,"entity_id"?: string | null,"entity_type": string,"id"?: string,"metadata"?: NonNullable<Json>,"tenant_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"after_data"?: Json | null,"before_data"?: Json | null,"created_at"?: string,"entity_id"?: string | null,"entity_type"?: string,"id"?: string,"metadata"?: NonNullable<Json>,"tenant_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_logs_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"business_profiles": {
                  Row: {
                    "address_line1": string,"address_line2": string,"city": string,"created_at": string,"credit_note_prefix": string,"currency": string,"display_name": string,"email": string,"gst_registered": boolean,"gstin": string | null,"id": string,"invoice_footer": string,"invoice_prefix": string,"legal_name": string,"phone": string,"postal_code": string,"round_to_rupee": boolean,"state": string,"state_code": string,"tenant_id": string,"timezone": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address_line1"?: string,"address_line2"?: string,"city"?: string,"created_at"?: string,"credit_note_prefix"?: string,"currency"?: string,"display_name": string,"email"?: string,"gst_registered"?: boolean,"gstin"?: string | null,"id"?: string,"invoice_footer"?: string,"invoice_prefix"?: string,"legal_name": string,"phone"?: string,"postal_code"?: string,"round_to_rupee"?: boolean,"state"?: string,"state_code"?: string,"tenant_id": string,"timezone"?: string,"updated_at"?: string
                  }
                  Update: {
                    "address_line1"?: string,"address_line2"?: string,"city"?: string,"created_at"?: string,"credit_note_prefix"?: string,"currency"?: string,"display_name"?: string,"email"?: string,"gst_registered"?: boolean,"gstin"?: string | null,"id"?: string,"invoice_footer"?: string,"invoice_prefix"?: string,"legal_name"?: string,"phone"?: string,"postal_code"?: string,"round_to_rupee"?: boolean,"state"?: string,"state_code"?: string,"tenant_id"?: string,"timezone"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_profiles_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: true
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"cancellations": {
                  Row: {
                    "approval_request_id": string | null,"approved_by": string | null,"created_at": string,"created_by": string,"credit_note_number": string,"id": string,"reason": string,"refund_amount": number,"refund_method_code": string,"refund_method_kind": string,"requested_by": string,"sale_id": string,"shift_id": string | null,"tax_amount": number,"taxable_value": number,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approval_request_id"?: string | null,"approved_by"?: string | null,"created_at"?: string,"created_by": string,"credit_note_number": string,"id"?: string,"reason": string,"refund_amount": number,"refund_method_code": string,"refund_method_kind": string,"requested_by": string,"sale_id": string,"shift_id"?: string | null,"tax_amount": number,"taxable_value": number,"tenant_id": string
                  }
                  Update: {
                    "approval_request_id"?: string | null,"approved_by"?: string | null,"created_at"?: string,"created_by"?: string,"credit_note_number"?: string,"id"?: string,"reason"?: string,"refund_amount"?: number,"refund_method_code"?: string,"refund_method_kind"?: string,"requested_by"?: string,"sale_id"?: string,"shift_id"?: string | null,"tax_amount"?: number,"taxable_value"?: number,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "cancellations_approval_request_id_fkey"
      columns: ["approval_request_id"]
isOneToOne: false
      referencedRelation: "approval_requests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cancellations_tenant_id_requested_by_fkey"
      columns: ["tenant_id","requested_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "cancellations_tenant_id_requested_by_fkey"
      columns: ["tenant_id","requested_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "cancellations_tenant_id_sale_id_fkey"
      columns: ["tenant_id","sale_id"]
isOneToOne: false
      referencedRelation: "sales"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "cancellations_tenant_id_shift_id_fkey"
      columns: ["tenant_id","shift_id"]
isOneToOne: false
      referencedRelation: "shifts"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"cash_movements": {
                  Row: {
                    "amount": number,"created_at": string,"created_by": string,"id": string,"reason": string,"shift_id": string,"tenant_id": string,"type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"created_at"?: string,"created_by": string,"id"?: string,"reason": string,"shift_id": string,"tenant_id": string,"type": string
                  }
                  Update: {
                    "amount"?: number,"created_at"?: string,"created_by"?: string,"id"?: string,"reason"?: string,"shift_id"?: string,"tenant_id"?: string,"type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "cash_movements_tenant_id_created_by_fkey"
      columns: ["tenant_id","created_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "cash_movements_tenant_id_created_by_fkey"
      columns: ["tenant_id","created_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "cash_movements_tenant_id_shift_id_fkey"
      columns: ["tenant_id","shift_id"]
isOneToOne: false
      referencedRelation: "shifts"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"cash_reconciliations": {
                  Row: {
                    "approval_request_id": string | null,"cash_expenses": number,"cash_refunds": number,"cash_sales": number,"counted_cash": number,"created_at": string,"created_by": string,"deposits": number,"difference": number,"expected_cash": number,"explanation": string,"id": string,"opening_cash": number,"shift_id": string,"status": string,"tenant_id": string,"withdrawals": number
                  }
                  ComputedFields: never
                  Insert: {
                    "approval_request_id"?: string | null,"cash_expenses": number,"cash_refunds": number,"cash_sales": number,"counted_cash": number,"created_at"?: string,"created_by": string,"deposits": number,"difference": number,"expected_cash": number,"explanation"?: string,"id"?: string,"opening_cash": number,"shift_id": string,"status": string,"tenant_id": string,"withdrawals": number
                  }
                  Update: {
                    "approval_request_id"?: string | null,"cash_expenses"?: number,"cash_refunds"?: number,"cash_sales"?: number,"counted_cash"?: number,"created_at"?: string,"created_by"?: string,"deposits"?: number,"difference"?: number,"expected_cash"?: number,"explanation"?: string,"id"?: string,"opening_cash"?: number,"shift_id"?: string,"status"?: string,"tenant_id"?: string,"withdrawals"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "cash_reconciliations_approval_request_id_fkey"
      columns: ["approval_request_id"]
isOneToOne: false
      referencedRelation: "approval_requests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cash_reconciliations_tenant_id_shift_id_fkey"
      columns: ["tenant_id","shift_id"]
isOneToOne: false
      referencedRelation: "shifts"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"damaged_goods": {
                  Row: {
                    "approval_request_id": string | null,"category": string,"created_at": string,"damage_number": string,"description": string,"group_id": string | null,"id": string,"image_paths": (string)[],"location_id": string,"product_id": string,"quantity": number,"recorded_at": string | null,"reported_by": string,"responsible_user_id": string | null,"status": string,"tenant_id": string,"value_at_cost": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "approval_request_id"?: string | null,"category": string,"created_at"?: string,"damage_number": string,"description": string,"group_id"?: string | null,"id"?: string,"image_paths"?: (string)[],"location_id": string,"product_id": string,"quantity": number,"recorded_at"?: string | null,"reported_by": string,"responsible_user_id"?: string | null,"status"?: string,"tenant_id": string,"value_at_cost"?: number | null
                  }
                  Update: {
                    "approval_request_id"?: string | null,"category"?: string,"created_at"?: string,"damage_number"?: string,"description"?: string,"group_id"?: string | null,"id"?: string,"image_paths"?: (string)[],"location_id"?: string,"product_id"?: string,"quantity"?: number,"recorded_at"?: string | null,"reported_by"?: string,"responsible_user_id"?: string | null,"status"?: string,"tenant_id"?: string,"value_at_cost"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "damaged_goods_approval_request_id_fkey"
      columns: ["approval_request_id"]
isOneToOne: false
      referencedRelation: "approval_requests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "damaged_goods_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "damaged_goods_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "damaged_goods_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "damaged_goods_tenant_id_responsible_user_id_fkey"
      columns: ["tenant_id","responsible_user_id"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "damaged_goods_tenant_id_responsible_user_id_fkey"
      columns: ["tenant_id","responsible_user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"default_role_permissions": {
                  Row: {
                    "permission": string,"role": Database["public"]['Enums']["app_role"]
                  }
                  ComputedFields: never
                  Insert: {
                    "permission": string,"role": Database["public"]['Enums']["app_role"]
                  }
                  Update: {
                    "permission"?: string,"role"?: Database["public"]['Enums']["app_role"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "default_role_permissions_permission_fkey"
      columns: ["permission"]
isOneToOne: false
      referencedRelation: "permissions"
      referencedColumns: ["key"]
    }
                  ]
                },"document_sequences": {
                  Row: {
                    "doc_type": string,"fiscal_year": string,"last_value": number,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "doc_type": string,"fiscal_year": string,"last_value"?: number,"tenant_id": string
                  }
                  Update: {
                    "doc_type"?: string,"fiscal_year"?: string,"last_value"?: number,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "document_sequences_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"expense_categories": {
                  Row: {
                    "active": boolean,"created_at": string,"employee_allowed": boolean,"id": string,"name": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"employee_allowed"?: boolean,"id"?: string,"name": string,"tenant_id": string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"employee_allowed"?: boolean,"id"?: string,"name"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "expense_categories_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"expense_revisions": {
                  Row: {
                    "changed_at": string,"changed_by": string | null,"data": NonNullable<Json>,"expense_id": string,"id": string,"tenant_id": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "changed_at"?: string,"changed_by"?: string | null,"data": NonNullable<Json>,"expense_id": string,"id"?: string,"tenant_id": string,"version": number
                  }
                  Update: {
                    "changed_at"?: string,"changed_by"?: string | null,"data"?: NonNullable<Json>,"expense_id"?: string,"id"?: string,"tenant_id"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "expense_revisions_expense_id_fkey"
      columns: ["expense_id"]
isOneToOne: false
      referencedRelation: "expenses"
      referencedColumns: ["id"]
    }
                  ]
                },"expenses": {
                  Row: {
                    "amount": number,"category_id": string,"created_at": string,"description": string,"expense_date": string,"id": string,"paid_from_drawer": boolean,"payment_method": string,"receipt_path": string | null,"recorded_by": string,"shift_id": string | null,"status": string,"tenant_id": string,"title": string,"updated_at": string,"version": number,"void_reason": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"category_id": string,"created_at"?: string,"description"?: string,"expense_date": string,"id"?: string,"paid_from_drawer"?: boolean,"payment_method": string,"receipt_path"?: string | null,"recorded_by": string,"shift_id"?: string | null,"status"?: string,"tenant_id": string,"title": string,"updated_at"?: string,"version"?: number,"void_reason"?: string | null
                  }
                  Update: {
                    "amount"?: number,"category_id"?: string,"created_at"?: string,"description"?: string,"expense_date"?: string,"id"?: string,"paid_from_drawer"?: boolean,"payment_method"?: string,"receipt_path"?: string | null,"recorded_by"?: string,"shift_id"?: string | null,"status"?: string,"tenant_id"?: string,"title"?: string,"updated_at"?: string,"version"?: number,"void_reason"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "expenses_tenant_id_category_id_fkey"
      columns: ["tenant_id","category_id"]
isOneToOne: false
      referencedRelation: "expense_categories"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "expenses_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_tenant_id_recorded_by_fkey"
      columns: ["tenant_id","recorded_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "expenses_tenant_id_recorded_by_fkey"
      columns: ["tenant_id","recorded_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "expenses_tenant_id_shift_id_fkey"
      columns: ["tenant_id","shift_id"]
isOneToOne: false
      referencedRelation: "shifts"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"goods_receipt_items": {
                  Row: {
                    "accepted_qty": number,"goods_receipt_id": string,"gst_rate": number,"id": string,"line_no": number,"line_tax": number,"line_value": number,"movement_id": string | null,"po_item_id": string | null,"product_id": string,"received_qty": number,"reject_reason": string | null,"rejected_qty": number,"tenant_id": string,"unit_cost": number
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_qty": number,"goods_receipt_id": string,"gst_rate": number,"id"?: string,"line_no": number,"line_tax": number,"line_value": number,"movement_id"?: string | null,"po_item_id"?: string | null,"product_id": string,"received_qty": number,"reject_reason"?: string | null,"rejected_qty": number,"tenant_id": string,"unit_cost": number
                  }
                  Update: {
                    "accepted_qty"?: number,"goods_receipt_id"?: string,"gst_rate"?: number,"id"?: string,"line_no"?: number,"line_tax"?: number,"line_value"?: number,"movement_id"?: string | null,"po_item_id"?: string | null,"product_id"?: string,"received_qty"?: number,"reject_reason"?: string | null,"rejected_qty"?: number,"tenant_id"?: string,"unit_cost"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "goods_receipt_items_movement_id_fkey"
      columns: ["movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movement_costs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "goods_receipt_items_movement_id_fkey"
      columns: ["movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "goods_receipt_items_tenant_id_goods_receipt_id_fkey"
      columns: ["tenant_id","goods_receipt_id"]
isOneToOne: false
      referencedRelation: "goods_receipts"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "goods_receipt_items_tenant_id_po_item_id_fkey"
      columns: ["tenant_id","po_item_id"]
isOneToOne: false
      referencedRelation: "purchase_order_items"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "goods_receipt_items_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"goods_receipts": {
                  Row: {
                    "amount_paid": number,"attachment_path": string | null,"client_txn_id": string,"grand_total": number,"grn_number": string,"id": string,"location_id": string,"notes": string,"payment_status": string,"purchase_order_id": string | null,"received_at": string,"received_by": string,"subtotal": number,"supplier_id": string,"supplier_invoice_date": string | null,"supplier_invoice_number": string,"tax_total": number,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_paid"?: number,"attachment_path"?: string | null,"client_txn_id": string,"grand_total"?: number,"grn_number": string,"id"?: string,"location_id": string,"notes"?: string,"payment_status"?: string,"purchase_order_id"?: string | null,"received_at"?: string,"received_by": string,"subtotal"?: number,"supplier_id": string,"supplier_invoice_date"?: string | null,"supplier_invoice_number"?: string,"tax_total"?: number,"tenant_id": string
                  }
                  Update: {
                    "amount_paid"?: number,"attachment_path"?: string | null,"client_txn_id"?: string,"grand_total"?: number,"grn_number"?: string,"id"?: string,"location_id"?: string,"notes"?: string,"payment_status"?: string,"purchase_order_id"?: string | null,"received_at"?: string,"received_by"?: string,"subtotal"?: number,"supplier_id"?: string,"supplier_invoice_date"?: string | null,"supplier_invoice_number"?: string,"tax_total"?: number,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "goods_receipts_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "goods_receipts_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "goods_receipts_tenant_id_purchase_order_id_fkey"
      columns: ["tenant_id","purchase_order_id"]
isOneToOne: false
      referencedRelation: "purchase_orders"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "goods_receipts_tenant_id_supplier_id_fkey"
      columns: ["tenant_id","supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"inventory": {
                  Row: {
                    "id": string,"location_id": string,"product_id": string,"qty_available": number | null,"qty_damaged": number,"qty_on_hand": number,"qty_pending_inspection": number,"qty_reserved": number,"tenant_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"location_id": string,"product_id": string,"qty_available"?: never,"qty_damaged"?: number,"qty_on_hand"?: number,"qty_pending_inspection"?: number,"qty_reserved"?: number,"tenant_id": string,"updated_at"?: string
                  }
                  Update: {
                    "id"?: string,"location_id"?: string,"product_id"?: string,"qty_available"?: never,"qty_damaged"?: number,"qty_on_hand"?: number,"qty_pending_inspection"?: number,"qty_reserved"?: number,"tenant_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "inventory_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "inventory_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"inventory_movements": {
                  Row: {
                    "approval_request_id": string | null,"bucket": Database["public"]['Enums']["stock_bucket"],"created_at": string,"created_by": string | null,"group_id": string | null,"id": string,"location_id": string,"movement_type": Database["public"]['Enums']["movement_type"],"previous_qty": number,"product_id": string,"quantity": number,"reason": string | null,"reference_id": string | null,"reference_number": string | null,"reference_type": string | null,"resulting_qty": number,"reverses_movement_id": string | null,"sale_id": string | null,"sale_item_id": string | null,"tenant_id": string,"unit_cost": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "approval_request_id"?: string | null,"bucket"?: Database["public"]['Enums']["stock_bucket"],"created_at"?: string,"created_by"?: string | null,"group_id"?: string | null,"id"?: string,"location_id": string,"movement_type": Database["public"]['Enums']["movement_type"],"previous_qty": number,"product_id": string,"quantity": number,"reason"?: string | null,"reference_id"?: string | null,"reference_number"?: string | null,"reference_type"?: string | null,"resulting_qty": number,"reverses_movement_id"?: string | null,"sale_id"?: string | null,"sale_item_id"?: string | null,"tenant_id": string,"unit_cost"?: number | null
                  }
                  Update: {
                    "approval_request_id"?: string | null,"bucket"?: Database["public"]['Enums']["stock_bucket"],"created_at"?: string,"created_by"?: string | null,"group_id"?: string | null,"id"?: string,"location_id"?: string,"movement_type"?: Database["public"]['Enums']["movement_type"],"previous_qty"?: number,"product_id"?: string,"quantity"?: number,"reason"?: string | null,"reference_id"?: string | null,"reference_number"?: string | null,"reference_type"?: string | null,"resulting_qty"?: number,"reverses_movement_id"?: string | null,"sale_id"?: string | null,"sale_item_id"?: string | null,"tenant_id"?: string,"unit_cost"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "inventory_movements_approval_request_id_fkey"
      columns: ["approval_request_id"]
isOneToOne: false
      referencedRelation: "approval_requests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_movements_reverses_movement_id_fkey"
      columns: ["reverses_movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movement_costs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_movements_reverses_movement_id_fkey"
      columns: ["reverses_movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_movements_sale_fk"
      columns: ["tenant_id","sale_id"]
isOneToOne: false
      referencedRelation: "sales"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "inventory_movements_sale_item_fk"
      columns: ["tenant_id","sale_item_id"]
isOneToOne: false
      referencedRelation: "sale_items"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "inventory_movements_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "inventory_movements_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"locations": {
                  Row: {
                    "active": boolean,"code": string,"created_at": string,"id": string,"is_default": boolean,"name": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"code": string,"created_at"?: string,"id"?: string,"is_default"?: boolean,"name": string,"tenant_id": string
                  }
                  Update: {
                    "active"?: boolean,"code"?: string,"created_at"?: string,"id"?: string,"is_default"?: boolean,"name"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "locations_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"offline_sync_rejections": {
                  Row: {
                    "attempts": number,"client_txn_id": string,"created_at": string,"device_id": string | null,"error_code": string,"error_detail": string | null,"id": string,"last_seen_at": string,"payload": NonNullable<Json>,"resolution": string | null,"resolved_at": string | null,"resolved_by": string | null,"status": string,"tenant_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"client_txn_id": string,"created_at"?: string,"device_id"?: string | null,"error_code": string,"error_detail"?: string | null,"id"?: string,"last_seen_at"?: string,"payload": NonNullable<Json>,"resolution"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: string,"tenant_id": string,"user_id": string
                  }
                  Update: {
                    "attempts"?: number,"client_txn_id"?: string,"created_at"?: string,"device_id"?: string | null,"error_code"?: string,"error_detail"?: string | null,"id"?: string,"last_seen_at"?: string,"payload"?: NonNullable<Json>,"resolution"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: string,"tenant_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "offline_sync_rejections_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offline_sync_rejections_tenant_id_user_id_fkey"
      columns: ["tenant_id","user_id"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "offline_sync_rejections_tenant_id_user_id_fkey"
      columns: ["tenant_id","user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"payment_methods": {
                  Row: {
                    "active": boolean,"code": string,"created_at": string,"id": string,"kind": string,"name": string,"requires_reference": boolean,"sort_order": number,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"code": string,"created_at"?: string,"id"?: string,"kind": string,"name": string,"requires_reference"?: boolean,"sort_order"?: number,"tenant_id": string
                  }
                  Update: {
                    "active"?: boolean,"code"?: string,"created_at"?: string,"id"?: string,"kind"?: string,"name"?: string,"requires_reference"?: boolean,"sort_order"?: number,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payment_methods_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"payments": {
                  Row: {
                    "amount": number,"change_given": number,"created_at": string,"id": string,"method_code": string,"method_kind": string,"reference": string,"sale_id": string,"tenant_id": string,"tendered": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"change_given"?: number,"created_at"?: string,"id"?: string,"method_code": string,"method_kind": string,"reference"?: string,"sale_id": string,"tenant_id": string,"tendered"?: number | null
                  }
                  Update: {
                    "amount"?: number,"change_given"?: number,"created_at"?: string,"id"?: string,"method_code"?: string,"method_kind"?: string,"reference"?: string,"sale_id"?: string,"tenant_id"?: string,"tendered"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "payments_tenant_id_sale_id_fkey"
      columns: ["tenant_id","sale_id"]
isOneToOne: false
      referencedRelation: "sales"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"permissions": {
                  Row: {
                    "app": string,"description": string,"key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "app": string,"description": string,"key": string
                  }
                  Update: {
                    "app"?: string,"description"?: string,"key"?: string
                  }
                  Relationships: [
                    
                  ]
                },"product_categories": {
                  Row: {
                    "active": boolean,"created_at": string,"id": string,"name": string,"parent_id": string | null,"sort_order": number,"tenant_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"id"?: string,"name": string,"parent_id"?: string | null,"sort_order"?: number,"tenant_id": string,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"id"?: string,"name"?: string,"parent_id"?: string | null,"sort_order"?: number,"tenant_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "product_categories_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "product_categories_tenant_id_parent_id_fkey"
      columns: ["tenant_id","parent_id"]
isOneToOne: false
      referencedRelation: "product_categories"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"product_cost_history": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"new_cost": number,"previous_cost": number | null,"product_id": string,"reference_id": string | null,"reference_type": string | null,"source": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"new_cost": number,"previous_cost"?: number | null,"product_id": string,"reference_id"?: string | null,"reference_type"?: string | null,"source": string,"tenant_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"new_cost"?: number,"previous_cost"?: number | null,"product_id"?: string,"reference_id"?: string | null,"reference_type"?: string | null,"source"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "product_cost_history_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"product_costs": {
                  Row: {
                    "average_cost": number,"last_purchase_cost": number | null,"product_id": string,"tenant_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "average_cost"?: number,"last_purchase_cost"?: number | null,"product_id": string,"tenant_id": string,"updated_at"?: string
                  }
                  Update: {
                    "average_cost"?: number,"last_purchase_cost"?: number | null,"product_id"?: string,"tenant_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "product_costs_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"product_suppliers": {
                  Row: {
                    "created_at": string,"id": string,"is_preferred": boolean,"product_id": string,"supplier_id": string,"supplier_sku": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"is_preferred"?: boolean,"product_id": string,"supplier_id": string,"supplier_sku"?: string,"tenant_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"is_preferred"?: boolean,"product_id"?: string,"supplier_id"?: string,"supplier_sku"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "product_suppliers_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "product_suppliers_tenant_id_supplier_id_fkey"
      columns: ["tenant_id","supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"products": {
                  Row: {
                    "allow_fractional_qty": boolean,"barcode": string | null,"brand": string,"category_id": string | null,"created_at": string,"created_by": string | null,"description": string,"gst_rate": number,"hsn_sac": string | null,"id": string,"image_path": string | null,"min_stock_level": number,"name": string,"price_includes_tax": boolean,"reorder_quantity": number,"selling_price": number,"sku": string,"status": Database["public"]['Enums']["product_status"],"tenant_id": string,"track_inventory": boolean,"unit": string,"updated_at": string,"inv_net_price": number | null
                  }
                  ComputedFields: "inv_net_price"
                  Insert: {
                    "allow_fractional_qty"?: boolean,"barcode"?: string | null,"brand"?: string,"category_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string,"gst_rate"?: number,"hsn_sac"?: string | null,"id"?: string,"image_path"?: string | null,"min_stock_level"?: number,"name": string,"price_includes_tax"?: boolean,"reorder_quantity"?: number,"selling_price": number,"sku": string,"status"?: Database["public"]['Enums']["product_status"],"tenant_id": string,"track_inventory"?: boolean,"unit"?: string,"updated_at"?: string
                  }
                  Update: {
                    "allow_fractional_qty"?: boolean,"barcode"?: string | null,"brand"?: string,"category_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string,"gst_rate"?: number,"hsn_sac"?: string | null,"id"?: string,"image_path"?: string | null,"min_stock_level"?: number,"name"?: string,"price_includes_tax"?: boolean,"reorder_quantity"?: number,"selling_price"?: number,"sku"?: string,"status"?: Database["public"]['Enums']["product_status"],"tenant_id"?: string,"track_inventory"?: boolean,"unit"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "products_tenant_id_category_id_fkey"
      columns: ["tenant_id","category_id"]
isOneToOne: false
      referencedRelation: "product_categories"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "products_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"purchase_order_items": {
                  Row: {
                    "gst_rate": number,"id": string,"line_no": number,"ordered_qty": number,"product_id": string,"purchase_order_id": string,"received_qty": number,"rejected_qty": number,"tenant_id": string,"unit_cost": number
                  }
                  ComputedFields: never
                  Insert: {
                    "gst_rate"?: number,"id"?: string,"line_no": number,"ordered_qty": number,"product_id": string,"purchase_order_id": string,"received_qty"?: number,"rejected_qty"?: number,"tenant_id": string,"unit_cost": number
                  }
                  Update: {
                    "gst_rate"?: number,"id"?: string,"line_no"?: number,"ordered_qty"?: number,"product_id"?: string,"purchase_order_id"?: string,"received_qty"?: number,"rejected_qty"?: number,"tenant_id"?: string,"unit_cost"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "purchase_order_items_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "purchase_order_items_tenant_id_purchase_order_id_fkey"
      columns: ["tenant_id","purchase_order_id"]
isOneToOne: false
      referencedRelation: "purchase_orders"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"purchase_orders": {
                  Row: {
                    "close_reason": string | null,"closed_at": string | null,"created_at": string,"created_by": string,"expected_date": string | null,"id": string,"location_id": string,"notes": string,"order_date": string,"ordered_at": string | null,"po_number": string,"status": string,"supplier_id": string,"tenant_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "close_reason"?: string | null,"closed_at"?: string | null,"created_at"?: string,"created_by": string,"expected_date"?: string | null,"id"?: string,"location_id": string,"notes"?: string,"order_date"?: string,"ordered_at"?: string | null,"po_number": string,"status"?: string,"supplier_id": string,"tenant_id": string,"updated_at"?: string
                  }
                  Update: {
                    "close_reason"?: string | null,"closed_at"?: string | null,"created_at"?: string,"created_by"?: string,"expected_date"?: string | null,"id"?: string,"location_id"?: string,"notes"?: string,"order_date"?: string,"ordered_at"?: string | null,"po_number"?: string,"status"?: string,"supplier_id"?: string,"tenant_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "purchase_orders_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "purchase_orders_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "purchase_orders_tenant_id_supplier_id_fkey"
      columns: ["tenant_id","supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"refund_items": {
                  Row: {
                    "amount": number,"cgst_amount": number,"disposition": string,"id": string,"igst_amount": number,"quantity": number,"refund_id": string,"sale_item_id": string,"sgst_amount": number,"taxable_value": number,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"cgst_amount": number,"disposition": string,"id"?: string,"igst_amount": number,"quantity": number,"refund_id": string,"sale_item_id": string,"sgst_amount": number,"taxable_value": number,"tenant_id": string
                  }
                  Update: {
                    "amount"?: number,"cgst_amount"?: number,"disposition"?: string,"id"?: string,"igst_amount"?: number,"quantity"?: number,"refund_id"?: string,"sale_item_id"?: string,"sgst_amount"?: number,"taxable_value"?: number,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "refund_items_tenant_id_refund_id_fkey"
      columns: ["tenant_id","refund_id"]
isOneToOne: false
      referencedRelation: "refunds"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "refund_items_tenant_id_sale_item_id_fkey"
      columns: ["tenant_id","sale_item_id"]
isOneToOne: false
      referencedRelation: "sale_items"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"refunds": {
                  Row: {
                    "amount": number,"approval_request_id": string | null,"approved_by": string | null,"cgst_amount": number,"created_at": string,"created_by": string,"credit_note_number": string,"id": string,"igst_amount": number,"reason": string,"refund_method_code": string,"refund_method_kind": string,"requested_by": string,"round_off": number,"sale_id": string,"sgst_amount": number,"shift_id": string | null,"taxable_value": number,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"approval_request_id"?: string | null,"approved_by"?: string | null,"cgst_amount": number,"created_at"?: string,"created_by": string,"credit_note_number": string,"id"?: string,"igst_amount": number,"reason": string,"refund_method_code": string,"refund_method_kind": string,"requested_by": string,"round_off"?: number,"sale_id": string,"sgst_amount": number,"shift_id"?: string | null,"taxable_value": number,"tenant_id": string
                  }
                  Update: {
                    "amount"?: number,"approval_request_id"?: string | null,"approved_by"?: string | null,"cgst_amount"?: number,"created_at"?: string,"created_by"?: string,"credit_note_number"?: string,"id"?: string,"igst_amount"?: number,"reason"?: string,"refund_method_code"?: string,"refund_method_kind"?: string,"requested_by"?: string,"round_off"?: number,"sale_id"?: string,"sgst_amount"?: number,"shift_id"?: string | null,"taxable_value"?: number,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "refunds_approval_request_id_fkey"
      columns: ["approval_request_id"]
isOneToOne: false
      referencedRelation: "approval_requests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "refunds_tenant_id_requested_by_fkey"
      columns: ["tenant_id","requested_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "refunds_tenant_id_requested_by_fkey"
      columns: ["tenant_id","requested_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "refunds_tenant_id_sale_id_fkey"
      columns: ["tenant_id","sale_id"]
isOneToOne: false
      referencedRelation: "sales"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "refunds_tenant_id_shift_id_fkey"
      columns: ["tenant_id","shift_id"]
isOneToOne: false
      referencedRelation: "shifts"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"registers": {
                  Row: {
                    "active": boolean,"created_at": string,"id": string,"location_id": string,"name": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"id"?: string,"location_id": string,"name": string,"tenant_id": string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"id"?: string,"location_id"?: string,"name"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "registers_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registers_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"role_permissions": {
                  Row: {
                    "permission": string,"role": Database["public"]['Enums']["app_role"],"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "permission": string,"role": Database["public"]['Enums']["app_role"],"tenant_id": string
                  }
                  Update: {
                    "permission"?: string,"role"?: Database["public"]['Enums']["app_role"],"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "role_permissions_permission_fkey"
      columns: ["permission"]
isOneToOne: false
      referencedRelation: "permissions"
      referencedColumns: ["key"]
    },{
      foreignKeyName: "role_permissions_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"sale_items": {
                  Row: {
                    "bill_discount_share": number,"cgst_amount": number,"gross_amount": number,"gst_rate": number,"hsn_sac": string | null,"id": string,"igst_amount": number,"line_discount": number,"line_no": number,"line_total": number,"price_includes_tax": boolean,"price_source": string,"product_id": string,"product_name": string,"quantity": number,"returned_qty": number,"sale_id": string,"sgst_amount": number,"sku": string,"tax_amount": number,"taxable_value": number,"tenant_id": string,"unit": string,"unit_price": number
                  }
                  ComputedFields: never
                  Insert: {
                    "bill_discount_share": number,"cgst_amount": number,"gross_amount": number,"gst_rate": number,"hsn_sac"?: string | null,"id"?: string,"igst_amount": number,"line_discount": number,"line_no": number,"line_total": number,"price_includes_tax": boolean,"price_source"?: string,"product_id": string,"product_name": string,"quantity": number,"returned_qty"?: number,"sale_id": string,"sgst_amount": number,"sku": string,"tax_amount": number,"taxable_value": number,"tenant_id": string,"unit": string,"unit_price": number
                  }
                  Update: {
                    "bill_discount_share"?: number,"cgst_amount"?: number,"gross_amount"?: number,"gst_rate"?: number,"hsn_sac"?: string | null,"id"?: string,"igst_amount"?: number,"line_discount"?: number,"line_no"?: number,"line_total"?: number,"price_includes_tax"?: boolean,"price_source"?: string,"product_id"?: string,"product_name"?: string,"quantity"?: number,"returned_qty"?: number,"sale_id"?: string,"sgst_amount"?: number,"sku"?: string,"tax_amount"?: number,"taxable_value"?: number,"tenant_id"?: string,"unit"?: string,"unit_price"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "sale_items_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "sale_items_tenant_id_sale_id_fkey"
      columns: ["tenant_id","sale_id"]
isOneToOne: false
      referencedRelation: "sales"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"sales": {
                  Row: {
                    "amount_paid": number,"bill_discount_amount": number,"bill_discount_type": string | null,"bill_discount_value": number,"cashier_id": string,"cgst_total": number,"change_given": number,"client_created_at": string | null,"client_txn_id": string,"created_at": string,"customer_gstin": string | null,"customer_name": string,"customer_phone": string,"device_id": string | null,"discount_approval_id": string | null,"discount_total": number,"document_type": string,"grand_total": number,"gross_total": number,"id": string,"igst_total": number,"invoice_number": string,"is_inter_state": boolean,"line_discount_total": number,"location_id": string,"notes": string,"place_of_supply": string,"refunded_total": number,"register_id": string | null,"round_off": number,"seller": NonNullable<Json>,"sgst_total": number,"shift_id": string | null,"sold_at": string,"source": string,"status": string,"synced_after_shift_close": boolean,"tax_total": number,"taxable_total": number,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_paid": number,"bill_discount_amount": number,"bill_discount_type"?: string | null,"bill_discount_value"?: number,"cashier_id": string,"cgst_total": number,"change_given"?: number,"client_created_at"?: string | null,"client_txn_id": string,"created_at"?: string,"customer_gstin"?: string | null,"customer_name"?: string,"customer_phone"?: string,"device_id"?: string | null,"discount_approval_id"?: string | null,"discount_total": number,"document_type": string,"grand_total": number,"gross_total": number,"id"?: string,"igst_total": number,"invoice_number": string,"is_inter_state": boolean,"line_discount_total": number,"location_id": string,"notes"?: string,"place_of_supply": string,"refunded_total"?: number,"register_id"?: string | null,"round_off": number,"seller": NonNullable<Json>,"sgst_total": number,"shift_id"?: string | null,"sold_at"?: string,"source"?: string,"status"?: string,"synced_after_shift_close"?: boolean,"tax_total": number,"taxable_total": number,"tenant_id": string
                  }
                  Update: {
                    "amount_paid"?: number,"bill_discount_amount"?: number,"bill_discount_type"?: string | null,"bill_discount_value"?: number,"cashier_id"?: string,"cgst_total"?: number,"change_given"?: number,"client_created_at"?: string | null,"client_txn_id"?: string,"created_at"?: string,"customer_gstin"?: string | null,"customer_name"?: string,"customer_phone"?: string,"device_id"?: string | null,"discount_approval_id"?: string | null,"discount_total"?: number,"document_type"?: string,"grand_total"?: number,"gross_total"?: number,"id"?: string,"igst_total"?: number,"invoice_number"?: string,"is_inter_state"?: boolean,"line_discount_total"?: number,"location_id"?: string,"notes"?: string,"place_of_supply"?: string,"refunded_total"?: number,"register_id"?: string | null,"round_off"?: number,"seller"?: NonNullable<Json>,"sgst_total"?: number,"shift_id"?: string | null,"sold_at"?: string,"source"?: string,"status"?: string,"synced_after_shift_close"?: boolean,"tax_total"?: number,"taxable_total"?: number,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sales_discount_approval_id_fkey"
      columns: ["discount_approval_id"]
isOneToOne: false
      referencedRelation: "approval_requests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_tenant_id_cashier_id_fkey"
      columns: ["tenant_id","cashier_id"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "sales_tenant_id_cashier_id_fkey"
      columns: ["tenant_id","cashier_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "sales_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "sales_tenant_id_register_id_fkey"
      columns: ["tenant_id","register_id"]
isOneToOne: false
      referencedRelation: "registers"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "sales_tenant_id_shift_id_fkey"
      columns: ["tenant_id","shift_id"]
isOneToOne: false
      referencedRelation: "shifts"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"shifts": {
                  Row: {
                    "closed_at": string | null,"closing_note": string | null,"id": string,"location_id": string,"opened_at": string,"opening_cash": number,"register_id": string | null,"status": string,"tenant_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "closed_at"?: string | null,"closing_note"?: string | null,"id"?: string,"location_id": string,"opened_at"?: string,"opening_cash": number,"register_id"?: string | null,"status"?: string,"tenant_id": string,"user_id": string
                  }
                  Update: {
                    "closed_at"?: string | null,"closing_note"?: string | null,"id"?: string,"location_id"?: string,"opened_at"?: string,"opening_cash"?: number,"register_id"?: string | null,"status"?: string,"tenant_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "shifts_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "shifts_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "shifts_tenant_id_register_id_fkey"
      columns: ["tenant_id","register_id"]
isOneToOne: false
      referencedRelation: "registers"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "shifts_tenant_id_user_id_fkey"
      columns: ["tenant_id","user_id"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "shifts_tenant_id_user_id_fkey"
      columns: ["tenant_id","user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"stock_adjustments": {
                  Row: {
                    "adjustment_number": string,"applied_at": string | null,"applied_by": string | null,"applied_previous_qty": number | null,"applied_resulting_qty": number | null,"approval_request_id": string | null,"bucket": Database["public"]['Enums']["stock_bucket"],"created_at": string,"id": string,"location_id": string,"movement_id": string | null,"previous_qty": number,"product_id": string,"proposed_qty": number,"quantity": number,"reason": string,"reason_code": string,"requested_by": string,"status": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "adjustment_number": string,"applied_at"?: string | null,"applied_by"?: string | null,"applied_previous_qty"?: number | null,"applied_resulting_qty"?: number | null,"approval_request_id"?: string | null,"bucket"?: Database["public"]['Enums']["stock_bucket"],"created_at"?: string,"id"?: string,"location_id": string,"movement_id"?: string | null,"previous_qty": number,"product_id": string,"proposed_qty": number,"quantity": number,"reason": string,"reason_code": string,"requested_by": string,"status"?: string,"tenant_id": string
                  }
                  Update: {
                    "adjustment_number"?: string,"applied_at"?: string | null,"applied_by"?: string | null,"applied_previous_qty"?: number | null,"applied_resulting_qty"?: number | null,"approval_request_id"?: string | null,"bucket"?: Database["public"]['Enums']["stock_bucket"],"created_at"?: string,"id"?: string,"location_id"?: string,"movement_id"?: string | null,"previous_qty"?: number,"product_id"?: string,"proposed_qty"?: number,"quantity"?: number,"reason"?: string,"reason_code"?: string,"requested_by"?: string,"status"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "stock_adjustments_approval_request_id_fkey"
      columns: ["approval_request_id"]
isOneToOne: false
      referencedRelation: "approval_requests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_adjustments_movement_id_fkey"
      columns: ["movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movement_costs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_adjustments_movement_id_fkey"
      columns: ["movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_adjustments_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_adjustments_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "stock_adjustments_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"stock_count_entries": {
                  Row: {
                    "counted_at": string,"counted_qty": number,"device_id": string | null,"device_time": string | null,"entered_by": string,"id": string,"is_resolution": boolean,"item_id": string,"received_at": string,"stock_count_id": string,"system_qty": number,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "counted_at": string,"counted_qty": number,"device_id"?: string | null,"device_time"?: string | null,"entered_by": string,"id": string,"is_resolution"?: boolean,"item_id": string,"received_at"?: string,"stock_count_id": string,"system_qty": number,"tenant_id": string
                  }
                  Update: {
                    "counted_at"?: string,"counted_qty"?: number,"device_id"?: string | null,"device_time"?: string | null,"entered_by"?: string,"id"?: string,"is_resolution"?: boolean,"item_id"?: string,"received_at"?: string,"stock_count_id"?: string,"system_qty"?: number,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "stock_count_entries_tenant_id_item_id_fkey"
      columns: ["tenant_id","item_id"]
isOneToOne: false
      referencedRelation: "stock_count_items"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "stock_count_entries_tenant_id_stock_count_id_fkey"
      columns: ["tenant_id","stock_count_id"]
isOneToOne: false
      referencedRelation: "stock_counts"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"stock_count_items": {
                  Row: {
                    "conflict": boolean,"counted_at": string | null,"counted_by": string | null,"counted_qty": number | null,"explanation": string | null,"id": string,"is_active": boolean,"location_id": string,"movement_id": string | null,"product_id": string,"status": string,"stock_count_id": string,"system_qty": number | null,"tenant_id": string,"variance": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "conflict"?: boolean,"counted_at"?: string | null,"counted_by"?: string | null,"counted_qty"?: number | null,"explanation"?: string | null,"id"?: string,"is_active"?: boolean,"location_id": string,"movement_id"?: string | null,"product_id": string,"status"?: string,"stock_count_id": string,"system_qty"?: number | null,"tenant_id": string,"variance"?: never
                  }
                  Update: {
                    "conflict"?: boolean,"counted_at"?: string | null,"counted_by"?: string | null,"counted_qty"?: number | null,"explanation"?: string | null,"id"?: string,"is_active"?: boolean,"location_id"?: string,"movement_id"?: string | null,"product_id"?: string,"status"?: string,"stock_count_id"?: string,"system_qty"?: number | null,"tenant_id"?: string,"variance"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "stock_count_items_movement_id_fkey"
      columns: ["movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movement_costs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_count_items_movement_id_fkey"
      columns: ["movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_count_items_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "stock_count_items_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "stock_count_items_tenant_id_stock_count_id_fkey"
      columns: ["tenant_id","stock_count_id"]
isOneToOne: false
      referencedRelation: "stock_counts"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"stock_counts": {
                  Row: {
                    "approval_request_id": string | null,"category_id": string | null,"completed_at": string | null,"count_number": string,"id": string,"location_id": string,"note": string,"scope": string,"started_at": string,"started_by": string,"status": string,"submitted_at": string | null,"submitted_by": string | null,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approval_request_id"?: string | null,"category_id"?: string | null,"completed_at"?: string | null,"count_number": string,"id"?: string,"location_id": string,"note"?: string,"scope": string,"started_at"?: string,"started_by": string,"status"?: string,"submitted_at"?: string | null,"submitted_by"?: string | null,"tenant_id": string
                  }
                  Update: {
                    "approval_request_id"?: string | null,"category_id"?: string | null,"completed_at"?: string | null,"count_number"?: string,"id"?: string,"location_id"?: string,"note"?: string,"scope"?: string,"started_at"?: string,"started_by"?: string,"status"?: string,"submitted_at"?: string | null,"submitted_by"?: string | null,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "stock_counts_approval_request_id_fkey"
      columns: ["approval_request_id"]
isOneToOne: false
      referencedRelation: "approval_requests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_counts_tenant_id_category_id_fkey"
      columns: ["tenant_id","category_id"]
isOneToOne: false
      referencedRelation: "product_categories"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "stock_counts_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_counts_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"supplier_payments": {
                  Row: {
                    "amount": number,"created_at": string,"created_by": string,"goods_receipt_id": string,"id": string,"method": string,"note": string,"paid_on": string,"reference": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"created_at"?: string,"created_by": string,"goods_receipt_id": string,"id"?: string,"method": string,"note"?: string,"paid_on": string,"reference"?: string,"tenant_id": string
                  }
                  Update: {
                    "amount"?: number,"created_at"?: string,"created_by"?: string,"goods_receipt_id"?: string,"id"?: string,"method"?: string,"note"?: string,"paid_on"?: string,"reference"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supplier_payments_tenant_id_goods_receipt_id_fkey"
      columns: ["tenant_id","goods_receipt_id"]
isOneToOne: false
      referencedRelation: "goods_receipts"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"supplier_return_items": {
                  Row: {
                    "bucket": Database["public"]['Enums']["stock_bucket"],"id": string,"line_no": number,"movement_id": string | null,"product_id": string,"quantity": number,"supplier_return_id": string,"tenant_id": string,"unit_cost": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket": Database["public"]['Enums']["stock_bucket"],"id"?: string,"line_no": number,"movement_id"?: string | null,"product_id": string,"quantity": number,"supplier_return_id": string,"tenant_id": string,"unit_cost"?: number | null
                  }
                  Update: {
                    "bucket"?: Database["public"]['Enums']["stock_bucket"],"id"?: string,"line_no"?: number,"movement_id"?: string | null,"product_id"?: string,"quantity"?: number,"supplier_return_id"?: string,"tenant_id"?: string,"unit_cost"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "supplier_return_items_movement_id_fkey"
      columns: ["movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movement_costs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_return_items_movement_id_fkey"
      columns: ["movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_return_items_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "supplier_return_items_tenant_id_supplier_return_id_fkey"
      columns: ["tenant_id","supplier_return_id"]
isOneToOne: false
      referencedRelation: "supplier_returns"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"supplier_returns": {
                  Row: {
                    "approval_request_id": string | null,"client_txn_id": string,"completed_at": string | null,"created_at": string,"credit_value": number | null,"goods_receipt_id": string | null,"id": string,"location_id": string,"reason": string,"requested_by": string,"return_number": string,"status": string,"supplier_id": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approval_request_id"?: string | null,"client_txn_id": string,"completed_at"?: string | null,"created_at"?: string,"credit_value"?: number | null,"goods_receipt_id"?: string | null,"id"?: string,"location_id": string,"reason": string,"requested_by": string,"return_number": string,"status"?: string,"supplier_id": string,"tenant_id": string
                  }
                  Update: {
                    "approval_request_id"?: string | null,"client_txn_id"?: string,"completed_at"?: string | null,"created_at"?: string,"credit_value"?: number | null,"goods_receipt_id"?: string | null,"id"?: string,"location_id"?: string,"reason"?: string,"requested_by"?: string,"return_number"?: string,"status"?: string,"supplier_id"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supplier_returns_approval_request_id_fkey"
      columns: ["approval_request_id"]
isOneToOne: false
      referencedRelation: "approval_requests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_returns_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_returns_tenant_id_goods_receipt_id_fkey"
      columns: ["tenant_id","goods_receipt_id"]
isOneToOne: false
      referencedRelation: "goods_receipts"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "supplier_returns_tenant_id_location_id_fkey"
      columns: ["tenant_id","location_id"]
isOneToOne: false
      referencedRelation: "locations"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "supplier_returns_tenant_id_supplier_id_fkey"
      columns: ["tenant_id","supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"suppliers": {
                  Row: {
                    "active": boolean,"address": string,"contact_person": string,"created_at": string,"created_by": string | null,"email": string,"gstin": string | null,"id": string,"name": string,"notes": string,"phone": string,"state_code": string | null,"tenant_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"address"?: string,"contact_person"?: string,"created_at"?: string,"created_by"?: string | null,"email"?: string,"gstin"?: string | null,"id"?: string,"name": string,"notes"?: string,"phone"?: string,"state_code"?: string | null,"tenant_id": string,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"address"?: string,"contact_person"?: string,"created_at"?: string,"created_by"?: string | null,"email"?: string,"gstin"?: string | null,"id"?: string,"name"?: string,"notes"?: string,"phone"?: string,"state_code"?: string | null,"tenant_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "suppliers_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"tenant_settings": {
                  Row: {
                    "cash_discrepancy_threshold": number,"cost_change_requires_approval": boolean,"damage_writeoff_approval_value": number,"discount_approval_percent": number,"low_stock_email_enabled": boolean,"offline_billing_enabled": boolean,"offline_stock_policy": string,"refund_approval_amount": number,"reorder_cover_days": number,"require_approval_permission_changes": boolean,"require_shift_for_billing": boolean,"stock_adjustment_approval_qty": number,"supplier_return_requires_approval": boolean,"tenant_id": string,"unusual_sales_multiplier": number,"updated_at": string,"valuation_method": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cash_discrepancy_threshold"?: number,"cost_change_requires_approval"?: boolean,"damage_writeoff_approval_value"?: number,"discount_approval_percent"?: number,"low_stock_email_enabled"?: boolean,"offline_billing_enabled"?: boolean,"offline_stock_policy"?: string,"refund_approval_amount"?: number,"reorder_cover_days"?: number,"require_approval_permission_changes"?: boolean,"require_shift_for_billing"?: boolean,"stock_adjustment_approval_qty"?: number,"supplier_return_requires_approval"?: boolean,"tenant_id": string,"unusual_sales_multiplier"?: number,"updated_at"?: string,"valuation_method"?: string
                  }
                  Update: {
                    "cash_discrepancy_threshold"?: number,"cost_change_requires_approval"?: boolean,"damage_writeoff_approval_value"?: number,"discount_approval_percent"?: number,"low_stock_email_enabled"?: boolean,"offline_billing_enabled"?: boolean,"offline_stock_policy"?: string,"refund_approval_amount"?: number,"reorder_cover_days"?: number,"require_approval_permission_changes"?: boolean,"require_shift_for_billing"?: boolean,"stock_adjustment_approval_qty"?: number,"supplier_return_requires_approval"?: boolean,"tenant_id"?: string,"unusual_sales_multiplier"?: number,"updated_at"?: string,"valuation_method"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tenant_settings_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: true
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"tenants": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string,"status"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"status"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_permission_overrides": {
                  Row: {
                    "created_at": string,"granted": boolean,"permission": string,"tenant_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"granted": boolean,"permission": string,"tenant_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"granted"?: boolean,"permission"?: string,"tenant_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_permission_overrides_permission_fkey"
      columns: ["permission"]
isOneToOne: false
      referencedRelation: "permissions"
      referencedColumns: ["key"]
    },{
      foreignKeyName: "user_permission_overrides_tenant_id_user_id_fkey"
      columns: ["tenant_id","user_id"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "user_permission_overrides_tenant_id_user_id_fkey"
      columns: ["tenant_id","user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"users": {
                  Row: {
                    "created_at": string,"email": string,"employee_code": string,"full_name": string,"id": string,"must_change_password": boolean,"phone": string,"role": Database["public"]['Enums']["app_role"],"status": Database["public"]['Enums']["user_status"],"tenant_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email": string,"employee_code": string,"full_name": string,"id": string,"must_change_password"?: boolean,"phone"?: string,"role": Database["public"]['Enums']["app_role"],"status"?: Database["public"]['Enums']["user_status"],"tenant_id": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"email"?: string,"employee_code"?: string,"full_name"?: string,"id"?: string,"must_change_password"?: boolean,"phone"?: string,"role"?: Database["public"]['Enums']["app_role"],"status"?: Database["public"]['Enums']["user_status"],"tenant_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "users_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "damaged_goods_costs": {
                  Row: {
                    "id": string,"tenant_id": string,"value_at_cost": number | null
                  }
                  ComputedFields: never
                  Insert: {
                           "id"?: string | null,"tenant_id"?: string | null,"value_at_cost"?: number | null
                         }
                        Update: {
                           "id"?: string | null,"tenant_id"?: string | null,"value_at_cost"?: number | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "damaged_goods_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"inventory_movement_costs": {
                  Row: {
                    "created_at": string,"id": string,"movement_type": Database["public"]['Enums']["movement_type"],"product_id": string,"quantity": number,"tenant_id": string,"unit_cost": number | null
                  }
                  ComputedFields: never
                  Insert: {
                           "created_at"?: string | null,"id"?: string | null,"movement_type"?: Database["public"]['Enums']["movement_type"] | null,"product_id"?: string | null,"quantity"?: number | null,"tenant_id"?: string | null,"unit_cost"?: number | null
                         }
                        Update: {
                           "created_at"?: string | null,"id"?: string | null,"movement_type"?: Database["public"]['Enums']["movement_type"] | null,"product_id"?: string | null,"quantity"?: number | null,"tenant_id"?: string | null,"unit_cost"?: number | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "inventory_movements_tenant_id_product_id_fkey"
      columns: ["tenant_id","product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"staff_directory": {
                  Row: {
                    "employee_code": string,"full_name": string,"id": string,"role": Database["public"]['Enums']["app_role"],"status": Database["public"]['Enums']["user_status"],"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                           "employee_code"?: string | null,"full_name"?: string | null,"id"?: string | null,"role"?: Database["public"]['Enums']["app_role"] | null,"status"?: Database["public"]['Enums']["user_status"] | null,"tenant_id"?: string | null
                         }
                        Update: {
                           "employee_code"?: string | null,"full_name"?: string | null,"id"?: string | null,"role"?: Database["public"]['Enums']["app_role"] | null,"status"?: Database["public"]['Enums']["user_status"] | null,"tenant_id"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "users_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "admin_authorize_password_reset":
{ Args: { "p_user_id": string }; Returns: string
                           },
"admin_change_permissions":
{ Args: { "p_overrides": Json,"p_reason": string,"p_role": Database["public"]['Enums']["app_role"],"p_user_id": string }; Returns: Json
                           },
"admin_register_employee":
{ Args: { "p_email": string,"p_employee_code": string,"p_full_name": string,"p_phone"?: string,"p_role": Database["public"]['Enums']["app_role"],"p_user_id": string }; Returns: {
              "created_at": string,
"email": string,
"employee_code": string,
"full_name": string,
"id": string,
"must_change_password": boolean,
"phone": string,
"role": Database["public"]['Enums']["app_role"],
"status": Database["public"]['Enums']["user_status"],
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "users"
        isOneToOne: true
        isSetofReturn: false
      } },
"admin_set_employee_status":
{ Args: { "p_reason": string,"p_status": Database["public"]['Enums']["user_status"],"p_user_id": string }; Returns: {
              "created_at": string,
"email": string,
"employee_code": string,
"full_name": string,
"id": string,
"must_change_password": boolean,
"phone": string,
"role": Database["public"]['Enums']["app_role"],
"status": Database["public"]['Enums']["user_status"],
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "users"
        isOneToOne: true
        isSetofReturn: false
      } },
"admin_update_employee":
{ Args: { "p_employee_code": string,"p_full_name": string,"p_phone": string,"p_user_id": string }; Returns: {
              "created_at": string,
"email": string,
"employee_code": string,
"full_name": string,
"id": string,
"must_change_password": boolean,
"phone": string,
"role": Database["public"]['Enums']["app_role"],
"status": Database["public"]['Enums']["user_status"],
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "users"
        isOneToOne: true
        isSetofReturn: false
      } },
"alert_resolve":
{ Args: { "p_alert_id": string }; Returns: undefined
                           },
"apply_permission_change":
{ Args: { "p_overrides": Json,"p_role": Database["public"]['Enums']["app_role"],"p_tenant_id": string,"p_user_id": string }; Returns: Json
                           },
"apply_stock_movement":
{ Args: { "p_approval_request_id"?: string,"p_bucket": Database["public"]['Enums']["stock_bucket"],"p_group_id"?: string,"p_location_id": string,"p_product_id": string,"p_quantity": number,"p_reason"?: string,"p_reference_id"?: string,"p_reference_number"?: string,"p_reference_type"?: string,"p_reverses_movement_id"?: string,"p_sale_id"?: string,"p_sale_item_id"?: string,"p_tenant_id": string,"p_type": Database["public"]['Enums']["movement_type"],"p_unit_cost"?: number }; Returns: {
              "approval_request_id": string | null,
"bucket": Database["public"]['Enums']["stock_bucket"],
"created_at": string,
"created_by": string | null,
"group_id": string | null,
"id": string,
"location_id": string,
"movement_type": Database["public"]['Enums']["movement_type"],
"previous_qty": number,
"product_id": string,
"quantity": number,
"reason": string | null,
"reference_id": string | null,
"reference_number": string | null,
"reference_type": string | null,
"resulting_qty": number,
"reverses_movement_id": string | null,
"sale_id": string | null,
"sale_item_id": string | null,
"tenant_id": string,
"unit_cost": number | null
            }
                          SetofOptions: {
        from: "*"
        to: "inventory_movements"
        isOneToOne: true
        isSetofReturn: false
      } },
"approval_apply_cash_discrepancy":
{ Args: { "p_req": Omit<Database["public"]['Tables']["approval_requests"]['Row'], Database["public"]['Tables']["approval_requests"]['ComputedFields']> }; Returns: Json
                           },
"approval_apply_cost_change":
{ Args: { "p_req": Omit<Database["public"]['Tables']["approval_requests"]['Row'], Database["public"]['Tables']["approval_requests"]['ComputedFields']> }; Returns: Json
                           },
"approval_apply_damage_writeoff":
{ Args: { "p_req": Omit<Database["public"]['Tables']["approval_requests"]['Row'], Database["public"]['Tables']["approval_requests"]['ComputedFields']> }; Returns: Json
                           },
"approval_apply_permission_change":
{ Args: { "p_req": Omit<Database["public"]['Tables']["approval_requests"]['Row'], Database["public"]['Tables']["approval_requests"]['ComputedFields']> }; Returns: Json
                           },
"approval_apply_refund":
{ Args: { "p_req": Omit<Database["public"]['Tables']["approval_requests"]['Row'], Database["public"]['Tables']["approval_requests"]['ComputedFields']> }; Returns: Json
                           },
"approval_apply_sale_cancellation":
{ Args: { "p_req": Omit<Database["public"]['Tables']["approval_requests"]['Row'], Database["public"]['Tables']["approval_requests"]['ComputedFields']> }; Returns: Json
                           },
"approval_apply_stock_adjustment":
{ Args: { "p_req": Omit<Database["public"]['Tables']["approval_requests"]['Row'], Database["public"]['Tables']["approval_requests"]['ComputedFields']> }; Returns: Json
                           },
"approval_apply_stock_count_variance":
{ Args: { "p_req": Omit<Database["public"]['Tables']["approval_requests"]['Row'], Database["public"]['Tables']["approval_requests"]['ComputedFields']> }; Returns: Json
                           },
"approval_apply_supplier_return":
{ Args: { "p_req": Omit<Database["public"]['Tables']["approval_requests"]['Row'], Database["public"]['Tables']["approval_requests"]['ComputedFields']> }; Returns: Json
                           },
"approval_cancel":
{ Args: { "p_request_id": string }; Returns: {
              "amount": number | null,
"consumed_at": string | null,
"created_at": string,
"decided_at": string | null,
"decided_by": string | null,
"decision_note": string | null,
"entity_id": string | null,
"entity_type": string | null,
"id": string,
"payload": NonNullable<Json>,
"reason": string,
"requested_by": string,
"result": Json | null,
"status": Database["public"]['Enums']["approval_status"],
"tenant_id": string,
"type": Database["public"]['Enums']["approval_type"]
            }
                          SetofOptions: {
        from: "*"
        to: "approval_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"approval_decide":
{ Args: { "p_approve": boolean,"p_note"?: string,"p_request_id": string }; Returns: {
              "amount": number | null,
"consumed_at": string | null,
"created_at": string,
"decided_at": string | null,
"decided_by": string | null,
"decision_note": string | null,
"entity_id": string | null,
"entity_type": string | null,
"id": string,
"payload": NonNullable<Json>,
"reason": string,
"requested_by": string,
"result": Json | null,
"status": Database["public"]['Enums']["approval_status"],
"tenant_id": string,
"type": Database["public"]['Enums']["approval_type"]
            }
                          SetofOptions: {
        from: "*"
        to: "approval_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"bootstrap_tenant":
{ Args: { "p_business": Json,"p_owner_email": string,"p_owner_id": string,"p_owner_name": string }; Returns: string
                           },
"business_snapshot":
{ Args: { "p_tenant_id": string }; Returns: Json
                           },
"calc_bill":
{ Args: { "p_bill_discount_type": string,"p_bill_discount_value": number,"p_inter_state": boolean,"p_lines": Json,"p_round_to_rupee": boolean,"p_tax_enabled": boolean }; Returns: Json
                           },
"can_execute_reversal":
{ Args: { "p_amount": number }; Returns: boolean
                           },
"can_view_sale":
{ Args: { "p_sale_id": string }; Returns: boolean
                           },
"cash_record_movement":
{ Args: { "p_amount": number,"p_reason": string,"p_shift_id": string,"p_type": string }; Returns: {
              "amount": number,
"created_at": string,
"created_by": string,
"id": string,
"reason": string,
"shift_id": string,
"tenant_id": string,
"type": string
            }
                          SetofOptions: {
        from: "*"
        to: "cash_movements"
        isOneToOne: true
        isSetofReturn: false
      } },
"compute_refund":
{ Args: { "p_items": Json,"p_sale_id": string }; Returns: Json
                           },
"create_approval_request":
{ Args: { "p_amount"?: number,"p_entity_id": string,"p_entity_type": string,"p_payload": Json,"p_reason": string,"p_type": Database["public"]['Enums']["approval_type"] }; Returns: {
              "amount": number | null,
"consumed_at": string | null,
"created_at": string,
"decided_at": string | null,
"decided_by": string | null,
"decision_note": string | null,
"entity_id": string | null,
"entity_type": string | null,
"id": string,
"payload": NonNullable<Json>,
"reason": string,
"requested_by": string,
"result": Json | null,
"status": Database["public"]['Enums']["approval_status"],
"tenant_id": string,
"type": Database["public"]['Enums']["approval_type"]
            }
                          SetofOptions: {
        from: "*"
        to: "approval_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"current_app_role":
{ Args: Record<PropertyKey, never>; Returns: Database["public"]['Enums']["app_role"]
                           },
"current_tenant_id":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"damage_report":
{ Args: { "p": Json }; Returns: Json
                           },
"damaged_dispose":
{ Args: { "p_product_id": string,"p_quantity": number,"p_reason": string }; Returns: {
              "approval_request_id": string | null,
"bucket": Database["public"]['Enums']["stock_bucket"],
"created_at": string,
"created_by": string | null,
"group_id": string | null,
"id": string,
"location_id": string,
"movement_type": Database["public"]['Enums']["movement_type"],
"previous_qty": number,
"product_id": string,
"quantity": number,
"reason": string | null,
"reference_id": string | null,
"reference_number": string | null,
"reference_type": string | null,
"resulting_qty": number,
"reverses_movement_id": string | null,
"sale_id": string | null,
"sale_item_id": string | null,
"tenant_id": string,
"unit_cost": number | null
            }
                          SetofOptions: {
        from: "*"
        to: "inventory_movements"
        isOneToOne: true
        isSetofReturn: false
      } },
"discount_request":
{ Args: { "p_cart_summary"?: Json,"p_max_discount_amount": number,"p_reason": string }; Returns: {
              "amount": number | null,
"consumed_at": string | null,
"created_at": string,
"decided_at": string | null,
"decided_by": string | null,
"decision_note": string | null,
"entity_id": string | null,
"entity_type": string | null,
"id": string,
"payload": NonNullable<Json>,
"reason": string,
"requested_by": string,
"result": Json | null,
"status": Database["public"]['Enums']["approval_status"],
"tenant_id": string,
"type": Database["public"]['Enums']["approval_type"]
            }
                          SetofOptions: {
        from: "*"
        to: "approval_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"execute_refund":
{ Args: { "p_approval_id": string,"p_items": Json,"p_reason": string,"p_refund_method": string,"p_requested_by": string,"p_sale_id": string }; Returns: {
              "amount": number,
"approval_request_id": string | null,
"approved_by": string | null,
"cgst_amount": number,
"created_at": string,
"created_by": string,
"credit_note_number": string,
"id": string,
"igst_amount": number,
"reason": string,
"refund_method_code": string,
"refund_method_kind": string,
"requested_by": string,
"round_off": number,
"sale_id": string,
"sgst_amount": number,
"shift_id": string | null,
"taxable_value": number,
"tenant_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "refunds"
        isOneToOne: true
        isSetofReturn: false
      } },
"execute_sale_cancellation":
{ Args: { "p_approval_id": string,"p_reason": string,"p_refund_method": string,"p_requested_by": string,"p_sale_id": string }; Returns: {
              "approval_request_id": string | null,
"approved_by": string | null,
"created_at": string,
"created_by": string,
"credit_note_number": string,
"id": string,
"reason": string,
"refund_amount": number,
"refund_method_code": string,
"refund_method_kind": string,
"requested_by": string,
"sale_id": string,
"shift_id": string | null,
"tax_amount": number,
"taxable_value": number,
"tenant_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "cancellations"
        isOneToOne: true
        isSetofReturn: false
      } },
"expense_create":
{ Args: { "p": Json }; Returns: {
              "amount": number,
"category_id": string,
"created_at": string,
"description": string,
"expense_date": string,
"id": string,
"paid_from_drawer": boolean,
"payment_method": string,
"receipt_path": string | null,
"recorded_by": string,
"shift_id": string | null,
"status": string,
"tenant_id": string,
"title": string,
"updated_at": string,
"version": number,
"void_reason": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "expenses"
        isOneToOne: true
        isSetofReturn: false
      } },
"expense_update":
{ Args: { "p": Json,"p_id": string }; Returns: {
              "amount": number,
"category_id": string,
"created_at": string,
"description": string,
"expense_date": string,
"id": string,
"paid_from_drawer": boolean,
"payment_method": string,
"receipt_path": string | null,
"recorded_by": string,
"shift_id": string | null,
"status": string,
"tenant_id": string,
"title": string,
"updated_at": string,
"version": number,
"void_reason": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "expenses"
        isOneToOne: true
        isSetofReturn: false
      } },
"expense_void":
{ Args: { "p_id": string,"p_reason": string }; Returns: {
              "amount": number,
"category_id": string,
"created_at": string,
"description": string,
"expense_date": string,
"id": string,
"paid_from_drawer": boolean,
"payment_method": string,
"receipt_path": string | null,
"recorded_by": string,
"shift_id": string | null,
"status": string,
"tenant_id": string,
"title": string,
"updated_at": string,
"version": number,
"void_reason": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "expenses"
        isOneToOne: true
        isSetofReturn: false
      } },
"fiscal_year_code":
{ Args: { "p_at"?: string }; Returns: string
                           },
"goods_receipt_create":
{ Args: { "p": Json }; Returns: Json
                           },
"goods_receipt_record_payment":
{ Args: { "p_amount": number,"p_goods_receipt_id": string,"p_method": string,"p_note"?: string,"p_paid_on": string,"p_reference": string }; Returns: {
              "amount_paid": number,
"attachment_path": string | null,
"client_txn_id": string,
"grand_total": number,
"grn_number": string,
"id": string,
"location_id": string,
"notes": string,
"payment_status": string,
"purchase_order_id": string | null,
"received_at": string,
"received_by": string,
"subtotal": number,
"supplier_id": string,
"supplier_invoice_date": string | null,
"supplier_invoice_number": string,
"tax_total": number,
"tenant_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "goods_receipts"
        isOneToOne: true
        isSetofReturn: false
      } },
"has_permission":
{ Args: { "p_permission": string }; Returns: boolean
                           },
"inspection_release":
{ Args: { "p_note"?: string,"p_product_id": string,"p_quantity": number,"p_to": string }; Returns: Json
                           },
"inv_apply_adjustment":
{ Args: { "p_approval_id": string,"p_id": string }; Returns: {
              "adjustment_number": string,
"applied_at": string | null,
"applied_by": string | null,
"applied_previous_qty": number | null,
"applied_resulting_qty": number | null,
"approval_request_id": string | null,
"bucket": Database["public"]['Enums']["stock_bucket"],
"created_at": string,
"id": string,
"location_id": string,
"movement_id": string | null,
"previous_qty": number,
"product_id": string,
"proposed_qty": number,
"quantity": number,
"reason": string,
"reason_code": string,
"requested_by": string,
"status": string,
"tenant_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "stock_adjustments"
        isOneToOne: true
        isSetofReturn: false
      } },
"inv_apply_count_lines":
{ Args: { "p_approval_id": string,"p_count_id": string,"p_item_ids": (string)[] }; Returns: number
                           },
"inv_apply_damage":
{ Args: { "p_approval_id": string,"p_id": string }; Returns: {
              "approval_request_id": string | null,
"category": string,
"created_at": string,
"damage_number": string,
"description": string,
"group_id": string | null,
"id": string,
"image_paths": (string)[],
"location_id": string,
"product_id": string,
"quantity": number,
"recorded_at": string | null,
"reported_by": string,
"responsible_user_id": string | null,
"status": string,
"tenant_id": string,
"value_at_cost": number | null
            }
                          SetofOptions: {
        from: "*"
        to: "damaged_goods"
        isOneToOne: true
        isSetofReturn: false
      } },
"inv_apply_supplier_return":
{ Args: { "p_approval_id": string,"p_id": string }; Returns: {
              "approval_request_id": string | null,
"client_txn_id": string,
"completed_at": string | null,
"created_at": string,
"credit_value": number | null,
"goods_receipt_id": string | null,
"id": string,
"location_id": string,
"reason": string,
"requested_by": string,
"return_number": string,
"status": string,
"supplier_id": string,
"tenant_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "supplier_returns"
        isOneToOne: true
        isSetofReturn: false
      } },
"inv_check_qty":
{ Args: { "p_allow_zero"?: boolean,"p_product": Omit<Database["public"]['Tables']["products"]['Row'], Database["public"]['Tables']["products"]['ComputedFields']>,"p_qty": number }; Returns: undefined
                           },
"inv_check_range":
{ Args: { "p_from": string,"p_to": string }; Returns: undefined
                           },
"inv_day_start":
{ Args: { "p_day": string }; Returns: string
                           },
"inv_default_location":
{ Args: { "p_tenant_id": string }; Returns: string
                           },
"inv_needs_approval":
{ Args: { "p_kind": string,"p_size"?: number }; Returns: boolean
                           },
"inv_net_price":
{ Args: { "p": Omit<Database["public"]['Tables']["products"]['Row'], Database["public"]['Tables']["products"]['ComputedFields']> }; Returns: number
                           },
"inv_on_hand_at":
{ Args: { "p_at": string,"p_location_id": string,"p_product_id": string }; Returns: number
                           },
"inv_parse_bool":
{ Args: { "p": string,"p_default": boolean }; Returns: boolean
                           },
"inv_product":
{ Args: { "p_allow_archived"?: boolean,"p_product_id": string,"p_tenant_id": string }; Returns: {
              "allow_fractional_qty": boolean,
"barcode": string | null,
"brand": string,
"category_id": string | null,
"created_at": string,
"created_by": string | null,
"description": string,
"gst_rate": number,
"hsn_sac": string | null,
"id": string,
"image_path": string | null,
"min_stock_level": number,
"name": string,
"price_includes_tax": boolean,
"reorder_quantity": number,
"selling_price": number,
"sku": string,
"status": Database["public"]['Enums']["product_status"],
"tenant_id": string,
"track_inventory": boolean,
"unit": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "products"
        isOneToOne: true
        isSetofReturn: false
      } },
"inv_receive_cost":
{ Args: { "p_cost": number,"p_product_id": string,"p_qty": number,"p_ref_id": string,"p_ref_type": string,"p_tenant_id": string }; Returns: number
                           },
"inv_set_average_cost":
{ Args: { "p_cost": number,"p_product_id": string,"p_ref": string,"p_source": string }; Returns: {
              "average_cost": number,
"last_purchase_cost": number | null,
"product_id": string,
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "product_costs"
        isOneToOne: true
        isSetofReturn: false
      } },
"inv_today":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"inventory_overview":
{ Args: { "p_category_id"?: string,"p_from": string,"p_to": string }; Returns: Json
                           },
"inventory_product_analytics":
{ Args: { "p_category_id"?: string,"p_from": string,"p_to": string }; Returns: Json
                           },
"inventory_refresh_alerts":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"inventory_set_opening_stock":
{ Args: { "p_location_id"?: string,"p_product_id": string,"p_quantity": number,"p_unit_cost"?: number }; Returns: {
              "id": string,
"location_id": string,
"product_id": string,
"qty_available": number | null,
"qty_damaged": number,
"qty_on_hand": number,
"qty_pending_inspection": number,
"qty_reserved": number,
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "inventory"
        isOneToOne: true
        isSetofReturn: false
      } },
"inventory_valuation":
{ Args: { "p_as_of"?: string }; Returns: Json
                           },
"lock_inventory_rows":
{ Args: { "p_location_id": string,"p_product_ids": (string)[] }; Returns: undefined
                           },
"log_login_failure":
{ Args: { "p_email": string,"p_reason": string,"p_user_agent"?: string }; Returns: undefined
                           },
"log_login_success":
{ Args: { "p_user_agent"?: string }; Returns: undefined
                           },
"my_permissions":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"my_recent_logins":
{ Args: { "p_limit"?: number }; Returns: Json
                           },
"next_document_number":
{ Args: { "p_doc_type": string,"p_prefix": string,"p_tenant_id": string }; Returns: string
                           },
"owner_set_role_permission":
{ Args: { "p_granted": boolean,"p_permission": string,"p_role": Database["public"]['Enums']["app_role"] }; Returns: undefined
                           },
"pos_create_sale":
{ Args: { "p_payload": Json }; Returns: Json
                           },
"pos_record_offline_rejection":
{ Args: { "p_error_code": string,"p_error_detail": string,"p_payload": Json }; Returns: {
              "attempts": number,
"client_txn_id": string,
"created_at": string,
"device_id": string | null,
"error_code": string,
"error_detail": string | null,
"id": string,
"last_seen_at": string,
"payload": NonNullable<Json>,
"resolution": string | null,
"resolved_at": string | null,
"resolved_by": string | null,
"status": string,
"tenant_id": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "offline_sync_rejections"
        isOneToOne: true
        isSetofReturn: false
      } },
"pos_resolve_offline_rejection":
{ Args: { "p_id": string,"p_resolution": string }; Returns: undefined
                           },
"product_cost_change":
{ Args: { "p_cost": number,"p_product_id": string,"p_reason": string }; Returns: Json
                           },
"product_import":
{ Args: { "p_commit"?: boolean,"p_rows": Json }; Returns: Json
                           },
"product_set_cost":
{ Args: { "p_cost": number,"p_product_id": string,"p_reason": string }; Returns: {
              "average_cost": number,
"last_purchase_cost": number | null,
"product_id": string,
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "product_costs"
        isOneToOne: true
        isSetofReturn: false
      } },
"product_suppliers_set":
{ Args: { "p_links": Json,"p_product_id": string }; Returns: number
                           },
"purchase_order_save":
{ Args: { "p": Json }; Returns: {
              "close_reason": string | null,
"closed_at": string | null,
"created_at": string,
"created_by": string,
"expected_date": string | null,
"id": string,
"location_id": string,
"notes": string,
"order_date": string,
"ordered_at": string | null,
"po_number": string,
"status": string,
"supplier_id": string,
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "purchase_orders"
        isOneToOne: true
        isSetofReturn: false
      } },
"purchase_order_set_status":
{ Args: { "p_action": string,"p_id": string,"p_reason"?: string }; Returns: {
              "close_reason": string | null,
"closed_at": string | null,
"created_at": string,
"created_by": string,
"expected_date": string | null,
"id": string,
"location_id": string,
"notes": string,
"order_date": string,
"ordered_at": string | null,
"po_number": string,
"status": string,
"supplier_id": string,
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "purchase_orders"
        isOneToOne: true
        isSetofReturn: false
      } },
"raise_alert":
{ Args: { "p_dedupe_key": string,"p_entity_id"?: string,"p_entity_type"?: string,"p_message": string,"p_severity"?: string,"p_tenant_id": string,"p_title": string,"p_type": string }; Returns: undefined
                           },
"receiving_open_orders":
{ Args: Record<PropertyKey, never>; Returns: {
              "expected_date": string,"id": string,"open_lines": number,"order_date": string,"po_number": string,"status": string,"supplier_id": string,"supplier_name": string
            }[]
                           },
"receiving_order_lines":
{ Args: { "p_po_id": string }; Returns: {
              "allow_fractional_qty": boolean,"barcode": string,"name": string,"ordered_qty": number,"po_item_id": string,"product_id": string,"received_qty": number,"rejected_qty": number,"remaining_qty": number,"sku": string,"unit": string
            }[]
                           },
"record_own_password_change":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"refund_preview":
{ Args: { "p_items": Json,"p_sale_id": string }; Returns: Json
                           },
"refund_request":
{ Args: { "p_items": Json,"p_reason": string,"p_refund_method": string,"p_sale_id": string }; Returns: Json
                           },
"report_employee_performance":
{ Args: { "p_from": string,"p_to": string }; Returns: Json
                           },
"report_expense_breakdown":
{ Args: { "p_from": string,"p_to": string }; Returns: Json
                           },
"report_gst":
{ Args: { "p_from": string,"p_to": string }; Returns: Json
                           },
"report_operational_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"report_product_performance":
{ Args: { "p_from": string,"p_limit"?: number,"p_to": string }; Returns: Json
                           },
"report_require_financial":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,
"email": string,
"employee_code": string,
"full_name": string,
"id": string,
"must_change_password": boolean,
"phone": string,
"role": Database["public"]['Enums']["app_role"],
"status": Database["public"]['Enums']["user_status"],
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "users"
        isOneToOne: true
        isSetofReturn: false
      } },
"report_summary":
{ Args: { "p_from": string,"p_to": string }; Returns: Json
                           },
"report_supplier_summary":
{ Args: { "p_from": string,"p_to": string }; Returns: Json
                           },
"report_timeseries":
{ Args: { "p_bucket": string,"p_from": string,"p_to": string }; Returns: Json
                           },
"require_permission":
{ Args: { "p_permission": string }; Returns: {
              "created_at": string,
"email": string,
"employee_code": string,
"full_name": string,
"id": string,
"must_change_password": boolean,
"phone": string,
"role": Database["public"]['Enums']["app_role"],
"status": Database["public"]['Enums']["user_status"],
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "users"
        isOneToOne: true
        isSetofReturn: false
      } },
"resolve_alert_key":
{ Args: { "p_dedupe_key": string,"p_tenant_id": string }; Returns: undefined
                           },
"resolve_refund_method":
{ Args: { "p_code": string,"p_tenant_id": string }; Returns: {
              "active": boolean,
"code": string,
"created_at": string,
"id": string,
"kind": string,
"name": string,
"requires_reference": boolean,
"sort_order": number,
"tenant_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "payment_methods"
        isOneToOne: true
        isSetofReturn: false
      } },
"reversal_payout_shift":
{ Args: { "p_executor": string,"p_requester": string,"p_tenant_id": string }; Returns: string
                           },
"sale_cancel":
{ Args: { "p_reason": string,"p_refund_method": string,"p_sale_id": string }; Returns: Json
                           },
"sale_document":
{ Args: { "p_sale_id": string }; Returns: Json
                           },
"shift_cash_figures":
{ Args: { "p_shift_id": string }; Returns: Json
                           },
"shift_close":
{ Args: { "p_counted_cash": number,"p_explanation"?: string,"p_note"?: string,"p_shift_id": string }; Returns: Json
                           },
"shift_start":
{ Args: { "p_opening_cash": number,"p_register_id"?: string }; Returns: {
              "closed_at": string | null,
"closing_note": string | null,
"id": string,
"location_id": string,
"opened_at": string,
"opening_cash": number,
"register_id": string | null,
"status": string,
"tenant_id": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "shifts"
        isOneToOne: true
        isSetofReturn: false
      } },
"shift_summary":
{ Args: { "p_shift_id"?: string }; Returns: Json
                           },
"stock_adjustment_request":
{ Args: { "p_bucket"?: string,"p_product_id": string,"p_quantity": number,"p_reason": string,"p_reason_code": string }; Returns: Json
                           },
"stock_count_cancel":
{ Args: { "p_count_id": string,"p_reason": string }; Returns: {
              "approval_request_id": string | null,
"category_id": string | null,
"completed_at": string | null,
"count_number": string,
"id": string,
"location_id": string,
"note": string,
"scope": string,
"started_at": string,
"started_by": string,
"status": string,
"submitted_at": string | null,
"submitted_by": string | null,
"tenant_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "stock_counts"
        isOneToOne: true
        isSetofReturn: false
      } },
"stock_count_record":
{ Args: { "p_count_id": string,"p_entries": Json }; Returns: Json
                           },
"stock_count_resolve":
{ Args: { "p_counted_qty": number,"p_item_id": string,"p_note": string }; Returns: {
              "conflict": boolean,
"counted_at": string | null,
"counted_by": string | null,
"counted_qty": number | null,
"explanation": string | null,
"id": string,
"is_active": boolean,
"location_id": string,
"movement_id": string | null,
"product_id": string,
"status": string,
"stock_count_id": string,
"system_qty": number | null,
"tenant_id": string,
"variance": number | null
            }
                          SetofOptions: {
        from: "*"
        to: "stock_count_items"
        isOneToOne: true
        isSetofReturn: false
      } },
"stock_count_start":
{ Args: { "p_category_id"?: string,"p_note"?: string,"p_product_ids"?: (string)[],"p_scope": string }; Returns: {
              "approval_request_id": string | null,
"category_id": string | null,
"completed_at": string | null,
"count_number": string,
"id": string,
"location_id": string,
"note": string,
"scope": string,
"started_at": string,
"started_by": string,
"status": string,
"submitted_at": string | null,
"submitted_by": string | null,
"tenant_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "stock_counts"
        isOneToOne: true
        isSetofReturn: false
      } },
"stock_count_submit":
{ Args: { "p_count_id": string,"p_explanations"?: Json }; Returns: Json
                           },
"supplier_return_create":
{ Args: { "p": Json }; Returns: Json
                           },
"update_my_profile":
{ Args: { "p_full_name": string,"p_phone": string }; Returns: {
              "created_at": string,
"email": string,
"employee_code": string,
"full_name": string,
"id": string,
"must_change_password": boolean,
"phone": string,
"role": Database["public"]['Enums']["app_role"],
"status": Database["public"]['Enums']["user_status"],
"tenant_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "users"
        isOneToOne: true
        isSetofReturn: false
      } },
"write_audit":
{ Args: { "p_action": string,"p_after"?: Json,"p_before"?: Json,"p_entity_id": string,"p_entity_type": string,"p_metadata"?: Json,"p_tenant_id": string }; Returns: undefined
                           }
          }
          Enums: {
            "app_role": "owner"|"admin"|"manager"|"supervisor"|"accountant"|"cashier"|"inventory_manager"|"stock_operator","approval_status": "pending"|"approved"|"rejected"|"cancelled","approval_type": "discount"|"sale_cancellation"|"refund"|"cash_discrepancy"|"permission_change"|"stock_adjustment"|"damage_writeoff"|"stock_count_variance"|"supplier_return"|"cost_change","movement_type": "opening_stock"|"purchase_receipt"|"sale"|"sale_cancellation"|"customer_return_restock"|"customer_return_damaged"|"customer_return_inspection"|"inspection_release"|"damage_writeoff"|"damaged_disposal"|"adjustment_increase"|"adjustment_decrease"|"count_adjustment"|"supplier_return"|"reservation"|"reservation_release"|"transfer_out"|"transfer_in"|"correction_reversal","product_status": "active"|"archived","stock_bucket": "on_hand"|"reserved"|"damaged"|"pending_inspection","user_status": "active"|"suspended"|"deactivated"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "app_role": ["owner", "admin", "manager", "supervisor", "accountant", "cashier", "inventory_manager", "stock_operator"],"approval_status": ["pending", "approved", "rejected", "cancelled"],"approval_type": ["discount", "sale_cancellation", "refund", "cash_discrepancy", "permission_change", "stock_adjustment", "damage_writeoff", "stock_count_variance", "supplier_return", "cost_change"],"movement_type": ["opening_stock", "purchase_receipt", "sale", "sale_cancellation", "customer_return_restock", "customer_return_damaged", "customer_return_inspection", "inspection_release", "damage_writeoff", "damaged_disposal", "adjustment_increase", "adjustment_decrease", "count_adjustment", "supplier_return", "reservation", "reservation_release", "transfer_out", "transfer_in", "correction_reversal"],"product_status": ["active", "archived"],"stock_bucket": ["on_hand", "reserved", "damaged", "pending_inspection"],"user_status": ["active", "suspended", "deactivated"]
          }
        }
} as const
