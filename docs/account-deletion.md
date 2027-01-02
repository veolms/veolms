# Deleting an account

Staff can close a learner's account in two ways (Students, a learner, the menu).

- **Deactivate** (`users.is_deleted`, `account_deactivations`): signs the person out, takes their access away and sends them nothing. Nothing is erased and it can be restored.
- **Delete permanently**: this document. It erases the person and can't be undone.

The code is `apps/api/src/modules/account-closing/`. `apps/api/test/flows/113-account-deletion-list.flow.test.ts` reads the real database and fails when a column that can hold a person is missing from the list below. When it does: decide, change `account-deletion.repository.ts`, and add the column here.

## How it runs

Everything happens in one transaction with the account's row held, so it is all or nothing, and whatever is being saved for the account meanwhile is refused.

Two nameless accounts can be made for each deletion, called "Deleted user", with new ids, no way to sign in, and hidden from lists as deactivated accounts are. One holds the payments. The other holds emptied posts and tickets, if there are any. They are separate because what others wrote under a post can name the person, and that must not lead to the payments.

Files are written to `account_deletion_files` in the same transaction and removed after it: at once, and again a day later for an upload that was under way. A failed removal is tried again until it works. A file that something else still uses (a forwarded chat file) is not on the list.

The audit entry `student.deleted` says which admin did it, when, and the numbers. Audit entries are removed after a year, as all are.

## Refused

- Yourself, the assistant's account, and anyone on the team or with a TA account.
- Anyone who made a course, coding question, quiz, uploaded media, or workshop.
- While a payment can still arrive, a refund or refund request is open, or something of theirs is on "Needs refund".

## Every place that holds a person

### Kept without the person

Moved to a new nameless account (see below). Amounts, dates, tax, currency, refunds and the payment company's own numbers stay.

`orders.user_id`, `emi_plans.user_id`, `credit_notes.user_id`, `coupon_redemptions.user_id`, `order_item_courses.user_id`, `refund_requests.user_id`, `manual_payment_requests.user_id`

### Emptied on what is kept

The payment stays; these fields lose what names or finds the person. Payment messages keep only fields on a list of harmless ones, so an unknown field is removed. One that arrives after the deletion (a later refund) is treated the same once it is worked off. `payments.payment_method` keeps only the kind ("upi"). Also emptied, though no name gives them away: the refund reasons and notes, the bank transfer's reference and proof, the order's `idempotency_key`, and the stored invoice (its next copy says "Deleted user").

`orders.gstin`, `payment_attempts.raw_payload`, `payments.payment_method`, `webhook_events.payload`

### Posts others answered

A question, comment or reply with someone else's answer under it stays, with "This comment was removed." as its text and a second nameless account as its author, so the answers stay. All others are deleted, with their likes, mentions and reports. In other people's posts, `@username` of the person becomes `@deleted-user`.

`learning_threads.user_id`, `learning_replies.user_id`, `learning_mentions.mentioned_user_id`, `learning_notes.doc`, `learning_notes.user_id`, `learning_likes.user_id`, `learning_reports.reporter_id`, `learning_attachments.metadata`, `learning_attachments.owner_id`

### Chat

Messages lose their text, files, mentions and sender, and show as deleted. Others keep their own messages; a mention of the person in them, also in one that still waits to be sent later, becomes "@Deleted user". Private chats with Veo AI and with the notices account are deleted as a whole. Reports about the person are deleted; their words quoted in other reports are cut out. A private chat's `direct_key` (both ids) is replaced.

`chat_messages.sender_id`, `chat_messages.attachments`, `chat_messages.mentions`, `chat_scheduled_messages.mentions`, `chat_messages.reaction_counts`, `chat_messages.pinned_by`, `chat_messages.deleted_by`, `chat_reports.handled_by`, `chat_reports.reported_user_id`, `chat_reports.reporter_id`, `chat_reports.snapshot`, `chat_moderation_log.actor_id`, `chat_moderation_log.details`, `chat_moderation_log.target_user_id`, `chat_uploads.owner_id`, `chat_uploads.waveform`, `chat_rooms.created_by`, `chat_rooms.requested_by`

### Support

A ticket the team answered stays with the team's words only, under the nameless account of the posts. One nobody answered is deleted. What the team corrected on either one, and the example Veo learned from it, is deleted too.

`support_tickets.user_id`, `support_tickets.technical`, `support_messages.author_id`, `support_messages.deleted_by`, `support_messages.edited_by`, `support_attachments.owner_id`

### Tasks

Tasks are the team's and stay. One made from the person's chat message starts as a copy of it: what is still the copy goes (the title becomes "From a removed message"), what the team wrote itself stays, and notices about that task go. If the message was edited after the task was made, the copy can no longer be recognised: the title and text then go, unless the team changed them since and the words the task was first named with are no longer in them. The person's files on tasks are deleted. A chat task they made moves to the nameless account.

`task_attachments.owner_id`, `chat_tasks.assigned_by`, `chat_tasks.assignee_id`, `chat_tasks.created_by`, `chat_tasks.done_by`, `chat_tasks.forwarded_by`, `chat_tasks.status_changed_by`

### Deleted by email, number or id

These have no link the database would follow, so each is deleted by hand: by account id, by email, or by confirmed number. An unconfirmed number may be a stranger's, so rows found only by it are left. A WhatsApp contact whose number is not, or no longer, the person's confirmed one is only unlinked: that chat may be someone else's by now. A delivery from WhatsApp can carry several people's messages: only the person's are taken out of it.

`otp_codes.identifier`, `otp_codes.identifier_type`, `otp_codes.requester_ip`, `otp_codes.requester_user_id`, `team_invitations.email`, `team_invitations.accepted_user_id`, `email_suppressions.email`, `marketing_email_optouts.email`, `marketing_email_recipients.email`, `marketing_email_recipients.email_id`, `marketing_email_recipients.person_id`, `marketing_email_recipients.person_name`, `marketing_email_recipients.user_id`, `marketing_list_people.email`, `marketing_list_people.phone_no`, `whatsapp_contacts.phone_no`, `whatsapp_contacts.profile_name`, `whatsapp_contacts.user_id`, `whatsapp_messages.phone_no`, `whatsapp_messages.user_id`, `whatsapp_messages.media`, `whatsapp_campaign_recipients.person_id`, `whatsapp_campaign_recipients.person_name`, `whatsapp_campaign_recipients.phone_no`, `whatsapp_campaign_recipients.user_id`, `whatsapp_webhook_events.payload`, `outgoing_webhook_events.facts`, `outgoing_webhook_events.user_id`, `learner_codes.learner_id`, `learner_codes.staff_id`, `veo_ai_drafts.previous`, `veo_ai_drafts.sources`, `veo_ai_drafts.user_id`, `pending_actions.input`, `pending_actions.result`, `pending_actions.user_id`, `site_visits.marketing_email_id`, `site_visits.user_id`, `site_visits.visitor_id`, `certificates.user_id`, `certificates.recipient_name`, `certificates.rule_snapshot`, `certificate_events.data`, `enrollments.user_id`

### Kept as a code: a "no" to marketing email

Someone who said no to marketing email must not get it again when their address comes back (a list, a checkout, a new account). So a keyed hash of the address is kept (HMAC-SHA256), and nothing else: no name, address, id or time. It is written when marketing email is off in their settings, when the address unsubscribed by a link, or when they complained about an email. A bounce is not a "no". A "yes" in their settings is their last word, over an earlier unsubscribe, and then no code is kept.

It is compared in the queries that read every other "no" (`markerOf` in `marketing-optout-markers.ts`), so it also stops old lists and copies already queued. It counts as an unsubscribe: marketing only, staff see "unsubscribed", and turning marketing on in a new account wins.

The key is made from `SESSION_SECRET`. If that secret changes, the codes no longer match and these people can be mailed again. The codes can't be made again, as the addresses are gone.

`marketing_optout_markers.email_hash`

### Kept as a code: a stop of WhatsApp offers

The same for a mobile number, with a key of its own, so the two kinds can't be compared. The code is written for the confirmed number, when their last word was to stop offers: in their settings, by a message such as STOP, or in WhatsApp itself. A stop in a delivery that still waits to be processed is read first (`settleWaitingChoices`), as it would go with the delivery.

The time of the stop is kept with the code. A choice that waited counts only when it is not older than the one we have; in the same second as a choice in settings, a stop counts and a yes does not. After the deletion it is the other way round for that one second: Meta gives whole seconds, so a yes in the second of the stop removes the code.

Only their own yes removes it, and only one said after the stop (Meta may deliver an older one late): offers turned on in a new account, or START. Turning offers back on in WhatsApp removes it too, but is not a yes to offers. The yes an academy gives for a list never counts for such a number. Until then the number counts as "stopped" wherever a stop is read (`STOPPED` in `whatsapp-optout-markers.ts`). It stops offers only: codes, order messages and replies still go out.

A changed `SESSION_SECRET` loses these codes as well.

`whatsapp_optout_markers.phone_hash`, `whatsapp_optout_markers.stopped_at`

### Notices to others about the person

Events and notices that point at something of theirs are deleted, for everyone who got one. A notice that a learner was restricted stays, without the name.

`outbox_events.payload`, `notifications.recipient_user_id`, `notification_deliveries.destination`, `notification_deliveries.payload`, `push_deliveries.payload`, `push_deliveries.user_id`

### Emptied in logs

The entry stays, the detail and address go. `ai_usage.subject_id` is emptied too.

`learning_audit_logs.actor_user_id`, `learning_audit_logs.details`, `learning_audit_logs.ip_address`, `ai_usage.user_id`

### Deleted with the account

The database deletes these when the account's row goes.

`account_deactivations.user_id`, `access_grants.user_id`, `ai_auth_codes.user_id`, `ai_connections.user_id`, `assistant_cards.blocks`, `assistant_cards.links`, `assistant_cards.requester_id`, `assistant_cards.steps`, `assistant_conversations.assistant_id`, `assistant_conversations.user_id`, `carts.user_id`, `certificate_unlocks.user_id`, `chat_hidden_messages.user_id`, `chat_members.user_id`, `chat_profiles.user_id`, `chat_reactions.user_id`, `chat_receipt_marks.user_id`, `chat_restrictions.user_id`, `chat_scheduled_messages.sender_id`, `chat_speech_usage.user_id`, `chat_stars.user_id`, `chat_user_blocks.blocked_id`, `chat_user_blocks.blocker_id`, `coding_challenge_completions.user_id`, `coding_challenge_enrolments.user_id`, `coding_challenge_mock_starts.user_id`, `coding_challenge_picks.user_id`, `coding_challenge_solves.user_id`, `coding_drafts.files`, `coding_drafts.user_id`, `coding_learner_states.user_id`, `coding_quick_checks.questions`, `coding_quick_checks.user_id`, `coding_submissions.client_results`, `coding_submissions.files`, `coding_submissions.results`, `coding_submissions.user_id`, `contact_changes.user_id`, `course_completions.user_id`, `course_quiz_access_grants.user_id`, `editor_embed_codes.user_id`, `editor_tokens.user_id`, `learning_bookmarks.user_id`, `learning_daily_activity.user_id`, `learning_daily_course_activity.user_id`, `learning_follows.user_id`, `learning_progress.user_id`, `learning_suspensions.user_id`, `learning_watch_allowances.user_id`, `lesson_playback_records.user_id`, `live_attendance.user_id`, `mfa_backup_codes.user_id`, `notification_preferences.user_id`, `notification_quiet_hours_occurrences.user_id`, `notification_quiet_hours_overrides.user_id`, `notification_quiet_hours_schedules.user_id`, `oauth_accounts.provider_user_id`, `oauth_accounts.user_id`, `passkeys.user_id`, `pending_device_sign_ins.ip_address`, `pending_device_sign_ins.user_agent`, `pending_device_sign_ins.user_id`, `push_action_tokens.user_id`, `push_devices.user_id`, `quiz_attempts.user_id`, `quiz_attempt_answers.response_value`, `role_assignments.user_id`, `sessions.ip_address`, `sessions.user_agent`, `sessions.user_id`, `staff_audit_events.subject_user_id`, `staff_audit_events.details`, `staff_audit_events.ip_address`, `staff_audit_events.user_agent`, `storage_events.user_id`, `storage_requests.user_id`, `support_routes.user_id`, `user_avatars.user_id`, `user_learning_settings.user_id`, `user_learning_streaks.user_id`, `user_roles.user_id`, `user_settings.owner_id`, `user_settings.settings`, `user_settings_revisions.display_name`, `user_settings_revisions.owner_id`, `user_settings_revisions.settings`, `user_storage.user_id`, `user_themes.document`, `user_themes.owner_id`, `user_totp_credentials.user_id`, `users.display_name`, `users.email`, `users.email_public`, `users.email_verified_at`, `users.phone_no`, `users.phone_verified_at`, `users.username`, `veo_agent_conversations.user_id`, `veo_agent_proposals.draft`, `veo_agent_proposals.question`, `veo_agent_proposals.result`, `veo_agent_proposals.user_id`, `veo_agent_jobs.replies`, `veo_agent_jobs.user_id`, `support_away.user_id`, `webauthn_challenges.user_id`, `wishlist_items.user_id`, `workshop_registrations.user_id`

### Refused first

Whoever has a row here is not deleted: it would take courses, questions, files or workshops with it, or the person is on the team, or a refund is still open.

`courses.creator_id`, `coding_exercises.creator_id`, `quizzes.creator_id`, `media_assets.owner_id`, `workshops.created_by`, `workshops.host_user_id`, `course_include_options.owner_id`, `youtube_import_jobs.owner_id`, `creator_payment_configs.creator_id`, `ta_accounts.created_by`, `ta_accounts.main_user_id`, `ta_accounts.user_id`, `refund_held_access.user_id`

### Who did something

Only the team does these, so a learner is hardly ever here. If one is, the database empties the column.

`ai_provider_keys.updated_by`, `ai_settings.updated_by`, `certificate_academy_settings.updated_by`, `chat_settings.updated_by`, `course_lesson_notes.updated_by`, `home_page_settings.updated_by`, `legal_pages.updated_by`, `outgoing_webhook_endpoints.updated_by`, `platform_settings.updated_by`, `storage_settings.updated_by`, `ai_custom_models.created_by`, `certificate_designs.created_by`, `chat_restrictions.created_by`, `coupons.created_by`, `marketing_email_templates.created_by`, `marketing_emails.created_by`, `outgoing_webhook_endpoints.created_by`, `page_links.created_by`, `question_generation_jobs.created_by`, `refunds.created_by`, `role_assignments.created_by`, `short_links.created_by`, `tasks.created_by`, `whatsapp_campaigns.created_by`, `whatsapp_template_media.created_by`, `whatsapp_templates.created_by`, `certificates.revoked_by`, `chat_restrictions.revoked_by`, `storage_requests.decided_by`, `user_storage.blocked_by`, `lesson_confusion_summaries.built_by`, `whatsapp_messages.sent_by`, `task_comments.deleted_by`, `whatsapp_templates.deleted_by`, `access_grants.extended_by`, `account_deactivations.deactivated_by`, `support_tickets.assigned_by`, `tasks.assigned_by`, `tasks.forwarded_by`, `tasks.done_by`, `tasks.status_changed_by`, `task_comments.edited_by`, `team_invitations.invited_by`, `manual_payment_requests.verified_by`, `certificates.issued_by`, `marketing_lists.consent_confirmed_by`, `certificate_events.actor_id`, `chat_task_events.actor_id`, `storage_events.actor_id`, `support_events.actor_id`, `task_events.actor_id`, `staff_audit_events.actor_user_id`, `support_tickets.assignee_id`, `tasks.assignee_id`, `task_comments.author_id`, `learning_replies.hearted_by_user_id`, `learning_threads.hearted_by_user_id`, `learning_threads.locked_by_user_id`, `learning_threads.pinned_by_user_id`, `learning_replies.reply_to_user_id`, `learning_reports.reviewed_by_user_id`, `learning_suspensions.suspended_by_user_id`, `support_away.set_by`, `veo_agent_conversations.taken_by`, `veo_agent_corrections.changed_by`, `veo_agent_corrections.new_owner_id`, `veo_agent_corrections.old_owner_id`, `veo_agent_corrections.reviewed_by`, `veo_agent_features.updated_by`, `veo_agent_team_messages.sender_id`, `veo_help_answers.approved_by`, `veo_help_answers.created_by`

### Left, and why

`notification_digests` (others' bundled emails, which can name the person) are not searched. The two AI logs can't be changed by design and keep a bare id that leads nowhere, and so do audiences picked by hand. AI summaries of a lesson's questions can repeat a thought, without a name.

`notification_digests.destination`, `notification_digests.payload`, `veo_agent_audit.detail`, `veo_agent_audit.user_id`, `veo_ai_tool_calls.user_id`, `marketing_emails.audience`, `whatsapp_campaigns.audience`, `course_completion_fill.last_user_id`, `lesson_confusion_summaries.summary`, `callback_inbox.payload`, `support_events.data`, `task_events.was`

### Not a person

Settings, course content, or a word that only looks like one.

`ai_clients.redirect_uris`, `ai_settings.tier_models`, `ai_settings.use_learner_comments`, `assistant_heartbeats.assistant_id`, `assistant_heartbeats.info`, `certificate_designs.layout`, `chat_messages.mention_all`, `chat_messages.sender_role`, `chat_scheduled_messages.mention_all`, `chat_settings.max_scheduled_per_person`, `coding_challenge_items.pick_options`, `coding_challenges.definition`, `coding_exercise_versions.entry`, `coding_exercise_versions.hints`, `coding_exercise_versions.settings`, `coding_exercise_versions.slow_solution_files`, `coding_exercise_versions.solution_files`, `coding_exercise_versions.starter_files`, `coding_exercise_versions.tests`, `coupons.per_user_limit`, `course_lesson_notes.doc`, `course_lesson_notes.published_doc`, `home_page_settings.settings`, `marketing_email_templates.blocks`, `marketing_email_templates.design`, `marketing_emails.blocks`, `marketing_emails.design`, `marketing_emails.settings`, `media_assets.metadata`, `media_assets.veo_media_playback`, `order_sources.marketing_email_id`, `platform_settings.settings`, `question_generation_jobs.settings`, `quiz_questions.configuration`, `quotes.author`, `short_links.destination`, `support_messages.author_role`, `veo_agent_conversations.last_staff_at`, `veo_agent_conversations.staff_from_seq`, `veo_help_answers.draft`, `veo_help_answers.live`, `support_tickets.staff_unread`, `support_tickets.user_unread`, `video_jobs.video_metadata`, `whatsapp_campaigns.variables`, `whatsapp_templates.components`, `whatsapp_templates.draft`, `workshops.resources`, `youtube_import_jobs.lease_owner`, `youtube_import_jobs.qualities`

## What can't be erased from here

- Database backups, until they expire.
- The payment company's own records (Razorpay).
- Emails, WhatsApp messages and push notifications already sent.
- The person's words in a task's text, in one case: the team named the task itself, added to the copied text, and the person then edited their message. What was copied can no longer be told from what the team wrote.
- Events already sent to connected websites (webhooks).
- Outside analytics.
- What other people wrote about the person in their own words, and copies they forwarded or downloaded. Only mentions are replaced.
