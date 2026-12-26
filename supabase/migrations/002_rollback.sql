-- Rollback for 002_drop_public_policies.sql. Recreates the pre-lockdown public
-- policies verbatim. Only use if the API-route deploy has to be reverted.

-- events
create policy "Allow public update access on events" on events for update using (true) with check (true);
create policy "Allow public insert access on events" on events for insert with check (true);
create policy "Allow public read access on events" on events for select using (true);

-- responses
create policy "Allow public update access" on responses for update using (true) with check (true);
create policy "Allow public delete access" on responses for delete using (true);
create policy "Allow public insert access" on responses for insert with check (true);
create policy "Allow public read access" on responses for select using (true);

-- event_followups
create policy "Allow public update access on followups" on event_followups for update using (true) with check (true);
create policy "Allow public insert access on followups" on event_followups for insert with check (true);
create policy "Allow public read access on followups" on event_followups for select using (true);

-- event_followup_invites
create policy "Allow public update access on followup invites" on event_followup_invites for update using (true) with check (true);
create policy "Allow public insert access on followup invites" on event_followup_invites for insert with check (true);
create policy "Allow public read access on followup invites" on event_followup_invites for select using (true);

-- event_followup_answers
create policy "Allow public update access on followup answers" on event_followup_answers for update using (true) with check (true);
create policy "Allow public insert access on followup answers" on event_followup_answers for insert with check (true);
create policy "Allow public read access on followup answers" on event_followup_answers for select using (true);
