-- date = vencimento (quando deve pagar)
-- payment_date = quando pagou de fato (null se pendente)
alter table public.transactions
  add column if not exists payment_date date;

comment on column public.transactions.date is 'Vencimento / data prevista do lançamento';
comment on column public.transactions.payment_date is 'Data em que o pagamento foi efetuado (null se pendente)';

update public.transactions
set payment_date = date
where is_paid = true
  and payment_date is null;

create index if not exists transactions_user_payment_date_idx
  on public.transactions (user_id, payment_date)
  where payment_date is not null;
