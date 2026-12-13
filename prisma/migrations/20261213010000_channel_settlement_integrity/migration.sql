-- Upgrade 1 only. No Step 22 function or trigger is changed.
ALTER TABLE daily_sale_channel_breakdowns ADD CONSTRAINT channel_status_matches_balance CHECK (
  (settled_amount = net_receivable AND settlement_status = 'SETTLED')
  OR (settled_amount = 0 AND net_receivable > 0 AND settlement_status = 'PENDING')
  OR (settled_amount > 0 AND settled_amount < net_receivable AND settlement_status = 'PARTIAL'));
ALTER TABLE daily_sale_channel_breakdowns ADD CONSTRAINT channel_commission_matches_snapshot CHECK (
  commission_amount = ROUND(gross_amount * commission_rate_snapshot / 100, 2));

CREATE OR REPLACE FUNCTION shehry_biz_lock_channel_breakdowns()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent daily_pos_sales%ROWTYPE;
  channel sales_channels%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.daily_sale_id IS DISTINCT FROM NEW.daily_sale_id THEN
    RAISE EXCEPTION 'channel breakdown cannot move between sales' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO parent FROM daily_pos_sales
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.daily_sale_id ELSE NEW.daily_sale_id END FOR UPDATE;
  IF TG_OP = 'DELETE' THEN
    IF parent.is_locked THEN
      RAISE EXCEPTION 'channel breakdown of a locked sale cannot be deleted' USING ERRCODE = '55000';
    END IF;
    RETURN OLD;
  END IF;
  SELECT * INTO channel FROM sales_channels WHERE id = NEW.sales_channel_id FOR SHARE;
  IF parent.company_id IS DISTINCT FROM channel.company_id THEN
    RAISE EXCEPTION 'channel must belong to sale company' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF parent.is_locked OR NOT channel.is_active OR NEW.settled_amount <> 0 THEN
      RAISE EXCEPTION 'invalid channel breakdown insertion' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.settled_amount < OLD.settled_amount THEN
    RAISE EXCEPTION 'settled amount cannot decrease' USING ERRCODE = '55000';
  END IF;
  IF parent.is_locked AND (to_jsonb(NEW) - 'settled_amount' - 'settlement_status' - 'updated_at')
    IS DISTINCT FROM (to_jsonb(OLD) - 'settled_amount' - 'settlement_status' - 'updated_at') THEN
    RAISE EXCEPTION 'channel breakdown of a locked sale cannot be changed' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION shehry_biz_guard_channel_master()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.company_id IS DISTINCT FROM NEW.company_id OR
    (OLD.channel_type IS DISTINCT FROM NEW.channel_type AND EXISTS (
      SELECT 1 FROM daily_sale_channel_breakdowns WHERE sales_channel_id = OLD.id)) THEN
    RAISE EXCEPTION 'referenced channel scope and type are immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sales_channels_scope_guard BEFORE UPDATE ON sales_channels
FOR EACH ROW EXECUTE FUNCTION shehry_biz_guard_channel_master();

CREATE FUNCTION shehry_biz_validate_channel_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  s channel_settlements%ROWTYPE;
  b daily_sale_channel_breakdowns%ROWTYPE;
  p daily_pos_sales%ROWTYPE;
  kind "SalesChannelType";
BEGIN
  SELECT * INTO s FROM channel_settlements WHERE id = NEW.channel_settlement_id;
  SELECT * INTO b FROM daily_sale_channel_breakdowns WHERE id = NEW.channel_breakdown_id FOR UPDATE;
  SELECT * INTO p FROM daily_pos_sales WHERE id = b.daily_sale_id FOR SHARE;
  SELECT channel_type INTO kind FROM sales_channels WHERE id = s.sales_channel_id FOR SHARE;
  IF NOT p.is_locked OR p.company_id <> s.company_id OR p.shop_id <> s.shop_id
    OR b.sales_channel_id <> s.sales_channel_id OR p.sale_date > s.settlement_date
    OR s.settlement_type::text <> (CASE kind WHEN 'OWN_COD' THEN 'COD_DRIVER_HANDOVER'
      WHEN 'DELIVERY_APP' THEN 'DELIVERY_APP_PAYOUT' ELSE 'CREDIT_COLLECTION' END) THEN
    RAISE EXCEPTION 'invalid settlement allocation scope' USING ERRCODE = '23514';
  END IF;
  IF kind = 'OWN_COD' AND EXISTS (
    SELECT 1 FROM channel_settlement_allocations a
    JOIN daily_sale_channel_breakdowns d ON d.id = a.channel_breakdown_id
    JOIN daily_pos_sales sale ON sale.id = d.daily_sale_id
    WHERE a.channel_settlement_id = s.id AND sale.sale_date <> p.sale_date) THEN
    RAISE EXCEPTION 'COD handover must cover a single sale day' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER channel_allocations_scope_guard BEFORE INSERT ON channel_settlement_allocations
FOR EACH ROW EXECUTE FUNCTION shehry_biz_validate_channel_allocation();

-- Check final transaction state: allocation totals and progress cannot diverge.
CREATE FUNCTION shehry_biz_check_channel_totals()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  sid BIGINT;
  bid BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'channel_settlements' THEN sid := NEW.id;
  ELSIF TG_TABLE_NAME = 'channel_settlement_allocations' THEN
    sid := NEW.channel_settlement_id; bid := NEW.channel_breakdown_id;
  ELSE bid := NEW.id;
  END IF;
  IF sid IS NOT NULL AND EXISTS (
    SELECT 1 FROM channel_settlements s WHERE s.id = sid AND s.gross_settled_amount <>
    (SELECT COALESCE(SUM(allocated_amount), 0) FROM channel_settlement_allocations WHERE channel_settlement_id = sid)) THEN
    RAISE EXCEPTION 'settlement total differs from allocations' USING ERRCODE = '23514';
  END IF;
  IF bid IS NOT NULL AND EXISTS (
    SELECT 1 FROM daily_sale_channel_breakdowns b WHERE b.id = bid AND b.settled_amount <>
    (SELECT COALESCE(SUM(allocated_amount), 0) FROM channel_settlement_allocations WHERE channel_breakdown_id = bid)) THEN
    RAISE EXCEPTION 'settled balance differs from allocations' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER channel_settlements_totals_guard AFTER INSERT ON channel_settlements
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shehry_biz_check_channel_totals();
CREATE CONSTRAINT TRIGGER channel_allocations_totals_guard AFTER INSERT ON channel_settlement_allocations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shehry_biz_check_channel_totals();
CREATE CONSTRAINT TRIGGER channel_breakdowns_totals_guard AFTER INSERT OR UPDATE ON daily_sale_channel_breakdowns
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shehry_biz_check_channel_totals();
