-- The "&" reads oddly in the app's font: the Billing role is shown as "Billing and Collections".
update public.roles set label = 'Billing and Collections' where key = 'billing';
