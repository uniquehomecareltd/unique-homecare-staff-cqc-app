-- Baseline schema exported from the existing Drizzle definitions.
-- Applied only when the users table is absent, so a production pg_dump can be imported first.

CREATE TABLE IF NOT EXISTS "domains" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"rating" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "kloes" (
	"id" serial PRIMARY KEY NOT NULL,
	"domain_id" integer NOT NULL,
	"code" text NOT NULL,
	"question" text NOT NULL,
	"rating" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "evidence" (
	"id" serial PRIMARY KEY NOT NULL,
	"kloe_id" integer NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"evidence_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "actions" (
	"id" serial PRIMARY KEY NOT NULL,
	"kloe_id" integer NOT NULL,
	"audit_finding_id" integer,
	"title" text NOT NULL,
	"description" text,
	"priority" text DEFAULT 'Medium' NOT NULL,
	"status" text DEFAULT 'Not Started' NOT NULL,
	"assignee" text,
	"due_date" date,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "audits" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"audit_date" date,
	"record_kind" text DEFAULT 'inspection' NOT NULL,
	"provenance" jsonb,
	"overall_rating" text,
	"notes" text,
	"conducted_by" text,
	"inspection_type" text,
	"report_document_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "audit_findings" (
	"id" serial PRIMARY KEY NOT NULL,
	"audit_id" integer NOT NULL,
	"kloe_id" integer NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"finding_type" text DEFAULT 'observation' NOT NULL,
	"document_id" integer,
	"evidence_id" integer,
	"ai_suggestion" boolean DEFAULT false NOT NULL,
	"source_citations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "action_proposals" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_key" text NOT NULL,
	"source_hash" text NOT NULL,
	"source_label" text NOT NULL,
	"source_href" text NOT NULL,
	"source_refs" text[] DEFAULT '{}' NOT NULL,
	"audit_finding_id" integer,
	"service_fingerprint" text,
	"kloe_id" integer NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"action_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_proposals_source_key_unique" UNIQUE("source_key")
);

CREATE TABLE IF NOT EXISTS "monthly_audit_actions" (
	"id" serial PRIMARY KEY NOT NULL,
	"audit_id" integer NOT NULL,
	"check_id" integer NOT NULL,
	"title" text NOT NULL,
	"owner" text NOT NULL,
	"deadline" date NOT NULL,
	"completed" text DEFAULT 'false' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "monthly_audit_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"audit_id" integer NOT NULL,
	"key" text NOT NULL,
	"section" text NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "monthly_audits" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_name" text NOT NULL,
	"client_identifier" text,
	"month" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"notes" text,
	"signed_off_at" timestamp with time zone,
	"signed_off_by_id" text,
	"signed_off_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "visit_spot_check_actions" (
	"id" serial PRIMARY KEY NOT NULL,
	"check_id" integer NOT NULL,
	"observation_key" text,
	"title" text NOT NULL,
	"owner" text NOT NULL,
	"due_date" date NOT NULL,
	"completed" boolean DEFAULT false NOT NULL,
	"completion_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "visit_spot_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"mentor_id" varchar NOT NULL,
	"mentor_name" text NOT NULL,
	"staff_observed" text,
	"client_identifier" text,
	"visit_date" date,
	"visit_time" text,
	"purpose" text,
	"consent_response" text DEFAULT 'pending' NOT NULL,
	"consent_notes" text,
	"strengths" text,
	"feedback" text,
	"training_assessment" text DEFAULT 'pending' NOT NULL,
	"training_needs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"observations" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"submitted_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_id" varchar,
	"reviewed_by_name" text,
	"review_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"file_name" text NOT NULL,
	"file_size" integer NOT NULL,
	"content_type" text NOT NULL,
	"object_path" text NOT NULL,
	"extracted_text" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"analysis_result" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "care_client_assignments" (
	"client_id" integer NOT NULL,
	"staff_id" varchar NOT NULL,
	CONSTRAINT "care_client_assignments_client_id_staff_id_pk" PRIMARY KEY("client_id","staff_id")
);

CREATE TABLE IF NOT EXISTS "client_document_drafts" (
	"profile_id" uuid PRIMARY KEY NOT NULL,
	"enabled" integer DEFAULT 0 NOT NULL,
	"consent_version" integer DEFAULT 0 NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" varchar,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"fingerprint" text,
	"profile_version" integer,
	"source_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"suggestions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"generated_at" timestamp with time zone,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"completed_passes" integer DEFAULT 0 NOT NULL,
	"total_passes" integer DEFAULT 0 NOT NULL,
	"pass_attempts" integer DEFAULT 0 NOT NULL,
	"intermediate" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "client_document_drafts_status_check" CHECK ("client_document_drafts"."status" in ('pending', 'running', 'ready', 'failed', 'rejected'))
);

CREATE TABLE IF NOT EXISTS "care_client_plans" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"file_size" integer NOT NULL,
	"content_type" varchar(120) NOT NULL,
	"object_key" varchar(100) DEFAULT gen_random_uuid() NOT NULL,
	"extracted_text" text NOT NULL,
	"scan_status" text DEFAULT 'unverified' NOT NULL,
	"plan_date" date,
	"malware_status" text DEFAULT 'pending' NOT NULL,
	"malware_scanned_at" timestamp with time zone,
	"malware_scan_started_at" timestamp with time zone,
	"malware_scan_token" uuid,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "care_client_plans_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "care_plan_malware_status_check" CHECK ("care_client_plans"."malware_status" in ('pending', 'clean', 'rejected', 'error'))
);

CREATE TABLE IF NOT EXISTS "client_profile_revisions" (
	"client_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"actor_id" varchar,
	"actor_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"action" text NOT NULL,
	"restored_from_version" integer,
	"snapshot" jsonb NOT NULL,
	CONSTRAINT "client_profile_revisions_client_id_version_pk" PRIMARY KEY("client_id","version"),
	CONSTRAINT "client_profile_revisions_version_check" CHECK ("client_profile_revisions"."version" >= 1),
	CONSTRAINT "client_profile_revisions_action_check" CHECK ("client_profile_revisions"."action" in ('baseline', 'create', 'update', 'restore'))
);

CREATE TABLE IF NOT EXISTS "client_profile_shares" (
	"profile_id" uuid PRIMARY KEY NOT NULL,
	"care_client_id" integer NOT NULL,
	CONSTRAINT "client_profile_shares_care_client_id_unique" UNIQUE("care_client_id")
);

CREATE TABLE IF NOT EXISTS "clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"preferred_name" text,
	"date_of_birth" date,
	"status" text DEFAULT 'draft' NOT NULL,
	"source_filename" text,
	"sections" jsonb DEFAULT '{"atAGlance":"","aboutMe":"","carePlan":"","dailyRoutines":"","healthMedication":"","risksSafeguarding":"","contacts":"","documentsReviews":""}'::jsonb NOT NULL,
	"review_notes" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clients_status_check" CHECK ("clients"."status" in ('draft', 'reviewed', 'archived')),
	CONSTRAINT "clients_version_check" CHECK ("clients"."version" >= 1)
);

CREATE TABLE IF NOT EXISTS "client_source_cleanup" (
	"object_key" uuid PRIMARY KEY NOT NULL,
	"enqueued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "client_source_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"file_size" integer NOT NULL,
	"content_type" varchar(120) NOT NULL,
	"object_key" uuid NOT NULL,
	"scan_status" text DEFAULT 'pending' NOT NULL,
	"scanned_at" timestamp with time zone,
	"scan_started_at" timestamp with time zone,
	"scan_token" uuid,
	"extracted_text" text,
	"extraction_error" text,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_source_documents_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "client_source_documents_scan_status_check" CHECK ("client_source_documents"."scan_status" in ('pending', 'clean', 'rejected', 'error'))
);

CREATE TABLE IF NOT EXISTS "care_clients" (
	"id" serial PRIMARY KEY NOT NULL,
	"reference" varchar(80) NOT NULL,
	"name" varchar(160) NOT NULL,
	"care_needs" text DEFAULT '' NOT NULL,
	"preferences" text DEFAULT '' NOT NULL,
	"communication_consent" text DEFAULT '' NOT NULL,
	"mobility" text DEFAULT '' NOT NULL,
	"personal_care" text DEFAULT '' NOT NULL,
	"nutrition" text DEFAULT '' NOT NULL,
	"medication_support" text DEFAULT '' NOT NULL,
	"risks_instructions" text DEFAULT '' NOT NULL,
	"review_date" date,
	"archived_at" timestamp with time zone,
	"archived_by" varchar,
	"archived_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "care_clients_reference_unique" UNIQUE("reference")
);

CREATE TABLE IF NOT EXISTS "care_plan_preview_calls" (
	"token" uuid PRIMARY KEY NOT NULL,
	"user_id" varchar NOT NULL,
	"preview_id" uuid NOT NULL,
	"step" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "care_plan_previews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"plan_id" integer NOT NULL,
	"user_id" varchar NOT NULL,
	"question" text NOT NULL,
	"fingerprint" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"outputs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"total_steps" integer NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"diagnostic" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "client_cross_checks" (
	"profile_id" uuid PRIMARY KEY NOT NULL,
	"enabled" integer DEFAULT 0 NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" varchar,
	"version" integer DEFAULT 1 NOT NULL,
	"consent_version" integer DEFAULT 1 NOT NULL,
	"source_ids" jsonb DEFAULT '{"feedback":[],"spotChecks":[],"audits":[],"familySurveys":[],"responsiveCare":[],"carePlans":[],"sourceDocuments":[]}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"fingerprint" text,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"analysed_at" timestamp with time zone,
	"model" text,
	"profile_version" integer,
	"lease_token" uuid,
	"lease_until" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "service_reviews" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" integer DEFAULT 0 NOT NULL,
	"consent_version" integer DEFAULT 0 NOT NULL,
	"acknowledged_by" text,
	"acknowledged_at" timestamp with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'off' NOT NULL,
	"error" text,
	"fingerprint" text,
	"cursor" integer DEFAULT 0 NOT NULL,
	"intermediate" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"synthesis_nodes" jsonb,
	"synthesis_passes" integer DEFAULT 0 NOT NULL,
	"step_attempts" integer DEFAULT 0 NOT NULL,
	"retry_available_at" timestamp with time zone,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"included" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"completed_at" timestamp with time zone,
	"lease_token" text,
	"lease_until" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "audit_draft_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"acknowledged_by" text
);

CREATE TABLE IF NOT EXISTS "audit_drafts" (
	"id" serial PRIMARY KEY NOT NULL,
	"review_key" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"title" text NOT NULL,
	"notes" text NOT NULL,
	"findings" jsonb NOT NULL,
	"provenance" jsonb NOT NULL,
	"audit_id" integer,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_drafts_review_key_unique" UNIQUE("review_key")
);

CREATE TABLE IF NOT EXISTS "service_file_scans" (
	"ref" text PRIMARY KEY NOT NULL,
	"metadata_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"text" text,
	"error" text,
	"scan_token" text,
	"scan_started_at" timestamp with time zone,
	"bytes" integer,
	"object_generation" text
);

CREATE TABLE IF NOT EXISTS "kloe_questions" (
	"id" serial PRIMARY KEY NOT NULL,
	"kloe_id" integer NOT NULL,
	"question_text" text NOT NULL,
	"help_text" text,
	"options_json" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "questionnaires" (
	"id" serial PRIMARY KEY NOT NULL,
	"kloe_id" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"completed_by" text,
	"notes" text,
	"overall_rating" text,
	"share_token" text,
	"review_period" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "questionnaire_answers" (
	"id" serial PRIMARY KEY NOT NULL,
	"questionnaire_id" integer NOT NULL,
	"question_id" integer NOT NULL,
	"response" text,
	"evidence_notes" text,
	"actions_required" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "questionnaire_evidence_files" (
	"id" serial PRIMARY KEY NOT NULL,
	"questionnaire_id" integer NOT NULL,
	"question_id" integer NOT NULL,
	"object_path" text NOT NULL,
	"file_name" text NOT NULL,
	"file_type" text DEFAULT 'application/octet-stream' NOT NULL,
	"file_size" integer DEFAULT 0 NOT NULL,
	"uploaded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "staff_survey_answers" (
	"id" serial PRIMARY KEY NOT NULL,
	"survey_id" integer NOT NULL,
	"section" text NOT NULL,
	"question_key" text NOT NULL,
	"rating" integer,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "staff_surveys" (
	"id" serial PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"staff_name" text NOT NULL,
	"staff_role" text,
	"supervisor_name" text,
	"survey_type" text DEFAULT 'supervision' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"overall_notes" text,
	"agreed_actions" text,
	"next_review_date" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "staff_health_forms" (
	"id" serial PRIMARY KEY NOT NULL,
	"round_id" integer NOT NULL,
	"user_id" varchar NOT NULL,
	"status" text DEFAULT 'assigned' NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"acknowledged" boolean DEFAULT false NOT NULL,
	"submitted_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "staff_health_rounds" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"created_by" varchar NOT NULL,
	"title" text NOT NULL,
	"due_date" date,
	"instructions" text DEFAULT '' NOT NULL,
	"template_version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_health_rounds_request_id_unique" UNIQUE("request_id")
);

CREATE TABLE IF NOT EXISTS "personnel_commands" (
	"id" text PRIMARY KEY NOT NULL,
	"actor" text NOT NULL,
	"payload_hash" text NOT NULL
);

CREATE TABLE IF NOT EXISTS "personnel_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" integer NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"generation" text,
	"scan_token" text,
	"scan_started_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "personnel_form_versions" (
	"category" text NOT NULL,
	"version" integer NOT NULL,
	"custom_fields" jsonb NOT NULL,
	"next_key" integer NOT NULL,
	"created_by" varchar,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personnel_form_versions_category_version_pk" PRIMARY KEY("category","version")
);

CREATE TABLE IF NOT EXISTS "personnel_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"person_id" integer NOT NULL,
	"title" text NOT NULL,
	"category" text NOT NULL,
	"phase" text DEFAULT 'recruitment' NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"response_text" text DEFAULT '' NOT NULL,
	"form_draft" jsonb,
	"form_submissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"policy_version" text DEFAULT '' NOT NULL,
	"acknowledged_version" text DEFAULT '' NOT NULL,
	"verified_by" varchar,
	"verified_at" timestamp with time zone,
	"expiry_date" date,
	"retention_until" date,
	"retention_reason" text DEFAULT '' NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "personnel_items_request_id_unique" UNIQUE("request_id")
);

CREATE TABLE IF NOT EXISTS "personnel_references" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"person_id" integer NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"relationship" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"access_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"response" jsonb,
	"verified_by" varchar,
	"verified_at" timestamp with time zone,
	"verification_notes" text DEFAULT '' NOT NULL,
	CONSTRAINT "personnel_references_request_id_unique" UNIQUE("request_id"),
	CONSTRAINT "personnel_references_access_hash_unique" UNIQUE("access_hash")
);

CREATE TABLE IF NOT EXISTS "personnel_signing_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" integer NOT NULL,
	"action" text NOT NULL,
	"signer_user_id" varchar NOT NULL,
	"signer_name" text NOT NULL,
	"signer_role" text NOT NULL,
	"typed_name" text NOT NULL,
	"consent_text" text NOT NULL,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "personnel_signing_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"person_id" integer NOT NULL,
	"item_id" integer NOT NULL,
	"document_id" text NOT NULL,
	"document_file_name" text NOT NULL,
	"document_size" integer NOT NULL,
	"document_generation" text NOT NULL,
	"document_sha256" text NOT NULL,
	"mode" text NOT NULL,
	"require_manager_countersign" boolean DEFAULT false NOT NULL,
	"consent_text" text NOT NULL,
	"manager_consent_text" text NOT NULL,
	"status" text DEFAULT 'awaiting_staff' NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"assigned_by" varchar NOT NULL,
	"assigned_by_name" text NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_by" varchar,
	"withdrawn_by_name" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawal_reason" text DEFAULT '' NOT NULL,
	CONSTRAINT "personnel_signing_requests_request_id_unique" UNIQUE("request_id")
);

CREATE TABLE IF NOT EXISTS "personnel" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"user_id" varchar,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"role_applied" text NOT NULL,
	"stage" text DEFAULT 'invited' NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"application" jsonb,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"interview_notes" text DEFAULT '' NOT NULL,
	"reference_requirement" integer DEFAULT 2 NOT NULL,
	"reference_policy" text DEFAULT 'Organisation policy: two suitable references, including relevant recent care employment where applicable. Manager must assess applicability.' NOT NULL,
	"retention_until" date,
	"access_hash" text,
	"access_expires_at" timestamp with time zone,
	CONSTRAINT "personnel_request_id_unique" UNIQUE("request_id"),
	CONSTRAINT "personnel_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "personnel_access_hash_unique" UNIQUE("access_hash")
);

CREATE TABLE IF NOT EXISTS "family_surveys" (
	"id" serial PRIMARY KEY NOT NULL,
	"service_user_name" text NOT NULL,
	"respondent_name" text,
	"respondent_relationship" text,
	"token" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"punctuality_rating" integer,
	"punctuality_notes" text,
	"kindness_rating" integer,
	"kindness_notes" text,
	"professionalism_rating" integer,
	"professionalism_notes" text,
	"communication_rating" integer,
	"communication_notes" text,
	"care_quality_rating" integer,
	"care_quality_notes" text,
	"respected_rating" integer,
	"respected_notes" text,
	"overall_rating" integer,
	"additional_comments" text,
	"would_recommend" text,
	"submitted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "account_recovery_tokens" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_recovery_tokens_token_hash_unique" UNIQUE("token_hash")
);

CREATE TABLE IF NOT EXISTS "sessions" (
	"sid" varchar PRIMARY KEY NOT NULL,
	"sess" jsonb NOT NULL,
	"expire" timestamp NOT NULL
);

CREATE TABLE IF NOT EXISTS "staff_invites" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar NOT NULL,
	"name" varchar NOT NULL,
	"staff_code" varchar,
	"token" varchar NOT NULL,
	"invited_by_id" varchar,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_id" varchar,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_invites_staff_code_unique" UNIQUE("staff_code"),
	CONSTRAINT "staff_invites_token_unique" UNIQUE("token")
);

CREATE TABLE IF NOT EXISTS "users" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar,
	"staff_code" varchar,
	"first_name" varchar,
	"last_name" varchar,
	"profile_image_url" varchar,
	"password_hash" varchar,
	"role" varchar DEFAULT 'staff' NOT NULL,
	"is_visit_mentor" boolean DEFAULT false NOT NULL,
	"archived_at" timestamp with time zone,
	"force_password_change" varchar DEFAULT 'true' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);

CREATE TABLE IF NOT EXISTS "recovery_request_windows" (
	"key" varchar(64) PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS "readiness_reports" (
	"id" serial PRIMARY KEY NOT NULL,
	"overall_rating" text NOT NULL,
	"overall_summary" text NOT NULL,
	"domain_summaries" jsonb NOT NULL,
	"key_strengths" jsonb NOT NULL,
	"priority_improvements" jsonb NOT NULL,
	"inspection_readiness" text NOT NULL,
	"inspection_readiness_explanation" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "feedback_actions" (
	"id" serial PRIMARY KEY NOT NULL,
	"feedback_id" integer NOT NULL,
	"title" text NOT NULL,
	"owner" text,
	"due_date" date,
	"status" text DEFAULT 'Not Started' NOT NULL,
	"completion_notes" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "feedback_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"feedback_date" date NOT NULL,
	"title" text NOT NULL,
	"source_name" text,
	"source_relationship" text,
	"category" text,
	"details" text NOT NULL,
	"priority" text DEFAULT 'Medium' NOT NULL,
	"status" text DEFAULT 'Open' NOT NULL,
	"response_notes" text,
	"outcome" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "improvement_evidence_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"improvement_id" integer NOT NULL,
	"evidence_id" integer NOT NULL
);

CREATE TABLE IF NOT EXISTS "improvements" (
	"id" serial PRIMARY KEY NOT NULL,
	"identified_date" date NOT NULL,
	"title" text NOT NULL,
	"source" text NOT NULL,
	"learning" text,
	"action_taken" text,
	"people_involved" text,
	"responsible_person" text,
	"target_review_date" date,
	"impact" text NOT NULL,
	"impact_measure" text,
	"review_result" text,
	"learning_shared" text,
	"status" text DEFAULT 'Open' NOT NULL,
	"kloe_id" integer,
	"staff_led" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "improvements_status_check" CHECK ("improvements"."status" in ('Open', 'Monitoring', 'Completed')),
	CONSTRAINT "improvements_source_check" CHECK ("improvements"."source" in ('Audit', 'Complaint', 'Incident', 'Supervision', 'Client feedback', 'Relative feedback', 'Staff suggestion', 'Research / best practice', 'CQC learning', 'Safeguarding', 'Other'))
);

CREATE TABLE IF NOT EXISTS "app_data_seeds" (
	"key" text PRIMARY KEY NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "responsive_care_evidence_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"responsive_care_id" integer NOT NULL,
	"evidence_id" integer NOT NULL
);

CREATE TABLE IF NOT EXISTS "responsive_care" (
	"id" serial PRIMARY KEY NOT NULL,
	"seed_key" text,
	"client_name" text NOT NULL,
	"identified_date" date,
	"request_identified" text NOT NULL,
	"raised_by" text NOT NULL,
	"trigger_type" text NOT NULL,
	"action_taken" text NOT NULL,
	"implemented_date" date,
	"decision_participants" text,
	"response_speed" text,
	"difference_made" text NOT NULL,
	"outcome_direction" text DEFAULT 'Not yet known' NOT NULL,
	"impact_areas" text[] DEFAULT '{}' NOT NULL,
	"status" text DEFAULT 'Open' NOT NULL,
	"kloe_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "responsive_care_seed_key_unique" UNIQUE("seed_key"),
	CONSTRAINT "responsive_care_status_check" CHECK ("responsive_care"."status" in ('Open', 'Monitoring', 'Completed')),
	CONSTRAINT "responsive_care_raised_by_check" CHECK ("responsive_care"."raised_by" in ('Client', 'Family', 'Staff', 'Professional', 'Audit', 'Other')),
	CONSTRAINT "responsive_care_trigger_type_check" CHECK ("responsive_care"."trigger_type" in ('Client request', 'Family feedback', 'Deterioration', 'Increased risk', 'Changing circumstances', 'Audit finding', 'Other')),
	CONSTRAINT "responsive_care_outcome_direction_check" CHECK ("responsive_care"."outcome_direction" in ('Improved', 'Maintained', 'No change', 'Deteriorated', 'Not yet known'))
);

CREATE TABLE IF NOT EXISTS "safeguarding_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"incident_id" integer NOT NULL,
	"uploaded_by" varchar,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"generation" text,
	"scan_token" text,
	"scan_started_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "safeguarding_incidents" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"reported_by" varchar,
	"reporter_name" text NOT NULL,
	"occurred_on" date NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"people_involved" text NOT NULL,
	"concern_type" text NOT NULL,
	"description" text NOT NULL,
	"immediate_action" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'reported' NOT NULL,
	"risk_level" text DEFAULT 'not_assessed' NOT NULL,
	"local_authority_referral" text DEFAULT '' NOT NULL,
	"cqc_notification" text DEFAULT '' NOT NULL,
	"police_notification" text DEFAULT '' NOT NULL,
	"other_agencies" text DEFAULT '' NOT NULL,
	"manager_notes" text DEFAULT '' NOT NULL,
	"outcome" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "safeguarding_incidents_request_id_unique" UNIQUE("request_id")
);

CREATE TABLE IF NOT EXISTS "care_client_form_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"form_keys" text[] NOT NULL,
	"token_hash" text NOT NULL,
	"recipient_name" text NOT NULL,
	"created_by" varchar,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_opened_at" timestamp with time zone,
	"submissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "care_client_form_links_token_hash_unique" UNIQUE("token_hash")
);

CREATE TABLE IF NOT EXISTS "care_client_forms" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"form_key" text NOT NULL,
	"template_version" integer NOT NULL,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" varchar,
	"updated_by_name" text DEFAULT '' NOT NULL,
	"completed_by_name" text,
	"completed_at" timestamp with time zone,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "portal_email_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"actor_id" varchar NOT NULL,
	"kind" text NOT NULL,
	"target_id" integer NOT NULL,
	"recipient_name" text NOT NULL,
	"recipient_email" text NOT NULL,
	"subject" text NOT NULL,
	"message_text" text NOT NULL,
	"preview_digest" text NOT NULL,
	"link_hash" text,
	"status" text DEFAULT 'sending' NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"provider_status" integer,
	"provider_message_id" text,
	"detail" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "manager_data_reviews" (
	"id" serial PRIMARY KEY NOT NULL,
	"record_type" text NOT NULL,
	"record_id" integer NOT NULL,
	"decision" text NOT NULL,
	"note" text,
	"decided_by_id" varchar,
	"decided_by_name" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manager_data_reviews_type_check" CHECK ("manager_data_reviews"."record_type" in ('action', 'evidence', 'audit', 'responsive_care')),
	CONSTRAINT "manager_data_reviews_decision_check" CHECK ("manager_data_reviews"."decision" in ('confirmed_real', 'archived', 'misfiled_hr'))
);

CREATE TABLE IF NOT EXISTS "incidents" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_name" text NOT NULL,
	"incident_date" date NOT NULL,
	"category" text DEFAULT 'Health Concern' NOT NULL,
	"severity" text DEFAULT 'Monitoring' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"actions_taken" text DEFAULT '' NOT NULL,
	"cqc_reg18_notifiable" text DEFAULT 'pending' NOT NULL,
	"cqc_reg18_rationale" text DEFAULT '' NOT NULL,
	"cqc_notified_date" date,
	"status" text DEFAULT 'Open' NOT NULL,
	"created_by" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "paper_mar_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_name" text NOT NULL,
	"month" text NOT NULL,
	"paper_mar_received" boolean DEFAULT false NOT NULL,
	"reconciled_with_emar" boolean DEFAULT false NOT NULL,
	"discrepancies" text DEFAULT '' NOT NULL,
	"checked_by" text DEFAULT '' NOT NULL,
	"checked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "monthly_audit_actions" ADD CONSTRAINT "monthly_audit_actions_audit_id_monthly_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."monthly_audits"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "monthly_audit_actions" ADD CONSTRAINT "monthly_audit_actions_check_id_monthly_audit_checks_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."monthly_audit_checks"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "monthly_audit_checks" ADD CONSTRAINT "monthly_audit_checks_audit_id_monthly_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."monthly_audits"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "visit_spot_check_actions" ADD CONSTRAINT "visit_spot_check_actions_check_id_visit_spot_checks_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."visit_spot_checks"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "visit_spot_checks" ADD CONSTRAINT "visit_spot_checks_mentor_id_users_id_fk" FOREIGN KEY ("mentor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "visit_spot_checks" ADD CONSTRAINT "visit_spot_checks_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "care_client_assignments" ADD CONSTRAINT "care_client_assignments_client_id_care_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."care_clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "care_client_assignments" ADD CONSTRAINT "care_client_assignments_staff_id_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "client_document_drafts" ADD CONSTRAINT "client_document_drafts_profile_id_clients_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "care_client_plans" ADD CONSTRAINT "care_client_plans_client_id_care_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."care_clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "client_profile_revisions" ADD CONSTRAINT "client_profile_revisions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "client_profile_shares" ADD CONSTRAINT "client_profile_shares_profile_id_clients_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "client_profile_shares" ADD CONSTRAINT "client_profile_shares_care_client_id_care_clients_id_fk" FOREIGN KEY ("care_client_id") REFERENCES "public"."care_clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "client_source_documents" ADD CONSTRAINT "client_source_documents_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "care_plan_previews" ADD CONSTRAINT "care_plan_previews_client_id_care_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."care_clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "care_plan_previews" ADD CONSTRAINT "care_plan_previews_plan_id_care_client_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."care_client_plans"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "care_plan_previews" ADD CONSTRAINT "care_plan_previews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "client_cross_checks" ADD CONSTRAINT "client_cross_checks_profile_id_clients_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "client_cross_checks" ADD CONSTRAINT "client_cross_checks_acknowledged_by_users_id_fk" FOREIGN KEY ("acknowledged_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "staff_health_forms" ADD CONSTRAINT "staff_health_forms_round_id_staff_health_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."staff_health_rounds"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "staff_health_forms" ADD CONSTRAINT "staff_health_forms_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "staff_health_rounds" ADD CONSTRAINT "staff_health_rounds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_documents" ADD CONSTRAINT "personnel_documents_item_id_personnel_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."personnel_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_form_versions" ADD CONSTRAINT "personnel_form_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_items" ADD CONSTRAINT "personnel_items_person_id_personnel_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."personnel"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_items" ADD CONSTRAINT "personnel_items_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_references" ADD CONSTRAINT "personnel_references_person_id_personnel_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."personnel"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_references" ADD CONSTRAINT "personnel_references_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_signing_events" ADD CONSTRAINT "personnel_signing_events_request_id_personnel_signing_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."personnel_signing_requests"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_signing_events" ADD CONSTRAINT "personnel_signing_events_signer_user_id_users_id_fk" FOREIGN KEY ("signer_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_signing_requests" ADD CONSTRAINT "personnel_signing_requests_person_id_personnel_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."personnel"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_signing_requests" ADD CONSTRAINT "personnel_signing_requests_item_id_personnel_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."personnel_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_signing_requests" ADD CONSTRAINT "personnel_signing_requests_document_id_personnel_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."personnel_documents"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "personnel_signing_requests" ADD CONSTRAINT "personnel_signing_requests_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel_signing_requests" ADD CONSTRAINT "personnel_signing_requests_withdrawn_by_users_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personnel" ADD CONSTRAINT "personnel_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "account_recovery_tokens" ADD CONSTRAINT "account_recovery_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_invited_by_id_users_id_fk" FOREIGN KEY ("invited_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_cancelled_by_id_users_id_fk" FOREIGN KEY ("cancelled_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "feedback_actions" ADD CONSTRAINT "feedback_actions_feedback_id_feedback_records_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback_records"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "improvement_evidence_links" ADD CONSTRAINT "improvement_evidence_links_improvement_id_improvements_id_fk" FOREIGN KEY ("improvement_id") REFERENCES "public"."improvements"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "improvement_evidence_links" ADD CONSTRAINT "improvement_evidence_links_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "improvements" ADD CONSTRAINT "improvements_kloe_id_kloes_id_fk" FOREIGN KEY ("kloe_id") REFERENCES "public"."kloes"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "responsive_care_evidence_links" ADD CONSTRAINT "responsive_care_evidence_links_responsive_care_id_responsive_care_id_fk" FOREIGN KEY ("responsive_care_id") REFERENCES "public"."responsive_care"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "responsive_care_evidence_links" ADD CONSTRAINT "responsive_care_evidence_links_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "responsive_care" ADD CONSTRAINT "responsive_care_kloe_id_kloes_id_fk" FOREIGN KEY ("kloe_id") REFERENCES "public"."kloes"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "safeguarding_documents" ADD CONSTRAINT "safeguarding_documents_incident_id_safeguarding_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."safeguarding_incidents"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "safeguarding_documents" ADD CONSTRAINT "safeguarding_documents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "safeguarding_incidents" ADD CONSTRAINT "safeguarding_incidents_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "care_client_form_links" ADD CONSTRAINT "care_client_form_links_client_id_care_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."care_clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "care_client_form_links" ADD CONSTRAINT "care_client_form_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "care_client_forms" ADD CONSTRAINT "care_client_forms_client_id_care_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."care_clients"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "care_client_forms" ADD CONSTRAINT "care_client_forms_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "portal_email_deliveries" ADD CONSTRAINT "portal_email_deliveries_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
CREATE UNIQUE INDEX IF NOT EXISTS "monthly_audit_checks_audit_key_idx" ON "monthly_audit_checks" USING btree ("audit_id","key");
CREATE UNIQUE INDEX IF NOT EXISTS "monthly_audits_identifier_month_idx" ON "monthly_audits" USING btree (lower("client_identifier"),"month") WHERE "monthly_audits"."client_identifier" is not null and btrim("monthly_audits"."client_identifier") <> '';
CREATE UNIQUE INDEX IF NOT EXISTS "monthly_audits_client_month_idx" ON "monthly_audits" USING btree (lower("client_name"),"month") WHERE "monthly_audits"."client_identifier" is null or btrim("monthly_audits"."client_identifier") = '';
CREATE INDEX IF NOT EXISTS "care_assignment_staff_idx" ON "care_client_assignments" USING btree ("staff_id");
CREATE INDEX IF NOT EXISTS "care_plan_client_idx" ON "care_client_plans" USING btree ("client_id");
CREATE INDEX IF NOT EXISTS "client_source_documents_client_idx" ON "client_source_documents" USING btree ("client_id");
CREATE INDEX IF NOT EXISTS "care_plan_preview_calls_user_idx" ON "care_plan_preview_calls" USING btree ("user_id","started_at");
CREATE INDEX IF NOT EXISTS "care_plan_preview_calls_lease_idx" ON "care_plan_preview_calls" USING btree ("lease_until");
CREATE INDEX IF NOT EXISTS "care_plan_previews_owner_idx" ON "care_plan_previews" USING btree ("user_id","client_id","plan_id");
CREATE UNIQUE INDEX IF NOT EXISTS "staff_health_form_round_owner" ON "staff_health_forms" USING btree ("round_id","user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "personnel_signing_request_action_unique" ON "personnel_signing_events" USING btree ("request_id","action");
CREATE INDEX IF NOT EXISTS "account_recovery_tokens_user_idx" ON "account_recovery_tokens" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "account_recovery_tokens_expiry_idx" ON "account_recovery_tokens" USING btree ("expires_at");
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "sessions" USING btree ("expire");
CREATE INDEX IF NOT EXISTS "recovery_request_windows_expiry_idx" ON "recovery_request_windows" USING btree ("expires_at");
CREATE UNIQUE INDEX IF NOT EXISTS "improvement_evidence_links_unique" ON "improvement_evidence_links" USING btree ("improvement_id","evidence_id");
CREATE UNIQUE INDEX IF NOT EXISTS "responsive_care_evidence_links_unique" ON "responsive_care_evidence_links" USING btree ("responsive_care_id","evidence_id");
CREATE UNIQUE INDEX IF NOT EXISTS "care_client_forms_client_form_idx" ON "care_client_forms" USING btree ("client_id","form_key");
CREATE INDEX IF NOT EXISTS "portal_email_target_idx" ON "portal_email_deliveries" USING btree ("kind","target_id");
CREATE UNIQUE INDEX IF NOT EXISTS "manager_data_reviews_record_unique" ON "manager_data_reviews" USING btree ("record_type","record_id");
CREATE UNIQUE INDEX IF NOT EXISTS "paper_mar_checks_client_month_idx" ON "paper_mar_checks" USING btree ("client_name","month");
