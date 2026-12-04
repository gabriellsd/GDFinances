alter table public.accounts
  add column if not exists default_due_day int
  check (default_due_day is null or (default_due_day between 1 and 31));

comment on column public.accounts.default_due_day is
  'Dia do mês padrão para vencimento de lançamentos desta conta (caixa)';
