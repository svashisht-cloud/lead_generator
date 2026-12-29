-- Each mailbox can word the sentence before the unsubscribe link. The link itself is always added.
alter table public.mailboxes add column unsubscribe_text text not null
  default 'Don''t want emails from me? Unsubscribe:'
  check (btrim(unsubscribe_text) <> '' and unsubscribe_text !~ '[\r\n]' and length(unsubscribe_text) <= 200);

grant update (unsubscribe_text) on public.mailboxes to authenticated;
