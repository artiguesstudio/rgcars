begin;

create schema rg_commercial_private;

revoke all on schema rg_commercial_private from public, anon, authenticated, service_role;

create table rg_commercial_private.drafts (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  kind text not null check (kind in ('available', 'sold')),
  revision integer not null default 1 check (revision > 0),
  data jsonb not null default '{}'::jsonb check (
    jsonb_typeof(data) = 'object'
    and octet_length(data::text) <= 65536
    and (data->>'mode' is null or data->>'mode' in ('own', 'consignment'))
  ),
  sale_snapshot jsonb,
  closed_at timestamptz,
  updated_at timestamptz not null default statement_timestamp(),
  check (
    (kind = 'available' and sale_snapshot is null and closed_at is null)
    or (kind = 'sold' and sale_snapshot is not null and jsonb_typeof(sale_snapshot) = 'object')
  )
);

alter table rg_commercial_private.drafts enable row level security;
revoke all on table rg_commercial_private.drafts from public, anon, authenticated, service_role;

create index drafts_vehicle on rg_commercial_private.drafts (vehicle_id);

create unique index drafts_available_vehicle
  on rg_commercial_private.drafts (vehicle_id)
  where kind = 'available';

create unique index drafts_current_sale
  on rg_commercial_private.drafts (vehicle_id)
  where kind = 'sold' and closed_at is null;

create function rg_commercial_private.require_access()
returns void
language plpgsql stable
set search_path = ''
as $$
begin
  -- Match the catalogue's existing backoffice vehicle-write policy.
  if auth.uid() is null or not coalesce(public.is_rg_admin(), false) or not exists (
    select 1
    from public.admin_access_profiles profile
    where profile.user_id = auth.uid()
      and profile.is_active
      and 'vehicles' = any(profile.allowed_views)
      and profile.role_key in ('full_admin', 'ventas')
  ) then
    raise exception 'Tu cuenta no tiene permiso para preparar contenido de vehículos.'
      using errcode = '42501';
  end if;
end;
$$;

create function rg_commercial_private.draft_response(draft rg_commercial_private.drafts)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', draft.id,
    'vehicle_id', draft.vehicle_id,
    'kind', draft.kind,
    'revision', draft.revision,
    'data', draft.data,
    'sale_snapshot', draft.sale_snapshot
  );
$$;

create function rg_commercial_private.capture_sale(vehicle public.vehicles, sold_on timestamptz)
returns void
language sql
set search_path = ''
as $$
  insert into rg_commercial_private.drafts (vehicle_id, kind, sale_snapshot)
  values (
    vehicle.id,
    'sold',
    jsonb_build_object(
      'id', vehicle.id,
      'status', 'sold',
      'title', vehicle.title,
      'brand', vehicle.brand,
      'model', vehicle.model,
      'version', vehicle.version,
      'year', vehicle.year,
      'km', vehicle.km,
      'category', vehicle.category,
      'images', coalesce(vehicle.images, '{}'::text[]),
      'sold_at', sold_on,
      -- The stock_source column defaults to own_stock even for unclassified
      -- units. Only a selection saved in the draft confirms the mode.
      'mode', (
        select draft.data->>'mode'
        from rg_commercial_private.drafts draft
        where draft.vehicle_id = vehicle.id and draft.kind = 'available'
      )
    )
  )
  on conflict (vehicle_id) where kind = 'sold' and closed_at is null do nothing;
$$;

create function rg_commercial_private.capture_vehicle_transition()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  sold_on timestamptz := statement_timestamp();
begin
  if tg_op = 'UPDATE' and old.status = 'available' then
    -- Invalidate an editor opened before the unit left available stock, even
    -- if it returns to available before the editor tries to save again.
    update rg_commercial_private.drafts
    set revision = revision + 1, updated_at = statement_timestamp()
    where vehicle_id = new.id and kind = 'available';
  end if;

  if new.status = 'sold' then
    if tg_op = 'INSERT' then
      sold_on := coalesce(new.sold_at, sold_on);
    elsif new.sold_at is distinct from old.sold_at then
      sold_on := coalesce(new.sold_at, sold_on);
    end if;
    perform rg_commercial_private.capture_sale(new, sold_on);
  elsif old.status = 'sold' then
    update rg_commercial_private.drafts
    set closed_at = statement_timestamp()
    where vehicle_id = new.id and kind = 'sold' and closed_at is null;
  end if;

  return new;
end;
$$;

create trigger rg_commercial_vehicle_sold_insert
after insert on public.vehicles
for each row when (new.status = 'sold')
execute function rg_commercial_private.capture_vehicle_transition();

create trigger rg_commercial_vehicle_status_changed
after update on public.vehicles
for each row when (
  old.status is distinct from new.status
  and (old.status in ('available', 'sold') or new.status = 'sold')
)
execute function rg_commercial_private.capture_vehicle_transition();

create function public.rg_commercial_read(p_vehicle_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  vehicle_status text;
  current_draft rg_commercial_private.drafts;
begin
  perform rg_commercial_private.require_access();

  select status into vehicle_status from public.vehicles where id = p_vehicle_id;
  if not found then
    raise exception 'No se encontró la unidad.' using errcode = 'PT404';
  end if;

  if vehicle_status is null or vehicle_status not in ('available', 'sold') then
    raise exception 'El estado de la unidad cambió. Volvé al stock para continuar.'
      using errcode = 'PT409';
  end if;

  select * into current_draft
  from rg_commercial_private.drafts
  where vehicle_id = p_vehicle_id and kind = vehicle_status and closed_at is null;
  if not found then
    return null;
  end if;

  return rg_commercial_private.draft_response(current_draft);
end;
$$;

create function public.rg_commercial_open(p_vehicle_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  vehicle public.vehicles;
  current_draft rg_commercial_private.drafts;
begin
  perform rg_commercial_private.require_access();

  -- The transition trigger, open and save all hold the vehicle lock before
  -- writing a draft, so a status change cannot cross a draft write.
  select * into vehicle from public.vehicles where id = p_vehicle_id for no key update;
  if not found then
    raise exception 'No se encontró la unidad.' using errcode = 'PT404';
  end if;

  case vehicle.status
    when 'available' then
      insert into rg_commercial_private.drafts (vehicle_id, kind)
      values (p_vehicle_id, 'available')
      on conflict (vehicle_id) where kind = 'available' do nothing;
    when 'sold' then
      perform rg_commercial_private.capture_sale(
        vehicle, coalesce(vehicle.sold_at, vehicle.updated_at, vehicle.created_at, statement_timestamp())
      );
    else
      raise exception 'El estado de la unidad cambió. Volvé al stock para continuar.'
        using errcode = 'PT409';
  end case;

  select * into strict current_draft
  from rg_commercial_private.drafts
  where vehicle_id = p_vehicle_id and kind = vehicle.status and closed_at is null;

  return rg_commercial_private.draft_response(current_draft);
end;
$$;

create function public.rg_commercial_save(p_draft_id uuid, p_revision integer, p_data jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  draft_vehicle_id uuid;
  vehicle_status text;
  saved rg_commercial_private.drafts;
begin
  perform rg_commercial_private.require_access();

  if jsonb_typeof(p_data) is distinct from 'object'
    or octet_length(p_data::text) > 65536
    or (p_data->>'mode' is not null and p_data->>'mode' not in ('own', 'consignment')) then
    raise exception 'El contenido o la modalidad del borrador no son válidos.'
      using errcode = '22023';
  end if;

  select vehicle_id into draft_vehicle_id from rg_commercial_private.drafts where id = p_draft_id;
  if not found then
    raise exception 'No se encontró el borrador.' using errcode = 'PT404';
  end if;

  select status into vehicle_status
  from public.vehicles where id = draft_vehicle_id for no key update;
  if not found then
    raise exception 'No se encontró la unidad.' using errcode = 'PT404';
  end if;

  update rg_commercial_private.drafts
  set data = p_data, revision = revision + 1, updated_at = statement_timestamp()
  where id = p_draft_id
    and revision = p_revision
    and kind = vehicle_status
    and closed_at is null
  returning * into saved;

  if not found then
    raise exception 'El borrador cambió o ya no corresponde a la operación actual. Volvé a abrirlo.'
      using errcode = 'PT409';
  end if;

  return rg_commercial_private.draft_response(saved);
end;
$$;

revoke all on all functions in schema rg_commercial_private from public, anon, authenticated, service_role;

revoke all on function public.rg_commercial_read(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rg_commercial_open(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rg_commercial_save(uuid, integer, jsonb) from public, anon, authenticated, service_role;

grant execute on function public.rg_commercial_read(uuid) to authenticated;
grant execute on function public.rg_commercial_open(uuid) to authenticated;
grant execute on function public.rg_commercial_save(uuid, integer, jsonb) to authenticated;

commit;
