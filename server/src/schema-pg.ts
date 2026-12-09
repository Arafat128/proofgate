/** Postgres schema. Append new migrations; never edit a released one. */
export const PG_MIGRATIONS: readonly { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      logo_url TEXT NOT NULL DEFAULT '',
      website_url TEXT NOT NULL DEFAULT '',
      max_age_seconds INTEGER NOT NULL,
      start_time BIGINT NOT NULL DEFAULT 0,
      end_time BIGINT NOT NULL DEFAULT 0,
      chain_campaign_id BIGINT,
      is_test INTEGER NOT NULL DEFAULT 0,
      show_public_handle INTEGER NOT NULL DEFAULT 0,
      owner_wallet TEXT,
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rules (
      campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      idx INTEGER NOT NULL,
      kind TEXT NOT NULL,
      label TEXT NOT NULL,
      template_id TEXT NOT NULL,
      att_conditions TEXT,
      addition_params TEXT,
      fingerprint TEXT,
      conditions_hash TEXT,
      pass_key TEXT,
      pass_value TEXT,
      source_key TEXT,
      PRIMARY KEY (campaign_id, idx)
    );
    CREATE TABLE IF NOT EXISTS submissions (
      campaign_id TEXT NOT NULL,
      rule_idx INTEGER NOT NULL,
      wallet TEXT NOT NULL,
      source_id TEXT,
      status TEXT NOT NULL,
      reason TEXT,
      attestation TEXT NOT NULL,
      checks_json TEXT NOT NULL DEFAULT '[]',
      tx_hash TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      PRIMARY KEY (campaign_id, rule_idx, wallet)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_source ON submissions(campaign_id, rule_idx, source_id)
      WHERE status = 'verified' AND source_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS sybil_blocks (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      rule_idx INTEGER NOT NULL,
      account_hash TEXT NOT NULL,
      attempted_wallet TEXT NOT NULL,
      existing_wallet TEXT NOT NULL,
      blocked_at TEXT NOT NULL,
      tx_hash TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS campaign_visits (
      campaign_id TEXT NOT NULL,
      visitor_hash TEXT NOT NULL,
      first_at BIGINT NOT NULL,
      last_at BIGINT NOT NULL,
      hits INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (campaign_id, visitor_hash)
    );
    CREATE TABLE IF NOT EXISTS proof_starts (
      id BIGSERIAL PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      rule_idx INTEGER NOT NULL,
      wallet TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS template_requests (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'request',
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      source_url TEXT NOT NULL,
      example_condition TEXT NOT NULL,
      project_name TEXT NOT NULL DEFAULT '',
      contact_x TEXT NOT NULL DEFAULT '',
      contact_telegram TEXT NOT NULL DEFAULT '',
      contact_email TEXT NOT NULL DEFAULT '',
      wallet TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new',
      owner_note TEXT NOT NULL DEFAULT '',
      template_id TEXT NOT NULL DEFAULT '',
      http_method TEXT NOT NULL DEFAULT '',
      fields_json TEXT NOT NULL DEFAULT '[]',
      test_steps TEXT NOT NULL DEFAULT '',
      sample_attestation TEXT NOT NULL DEFAULT '',
      public_fields TEXT NOT NULL DEFAULT '',
      app_id TEXT NOT NULL DEFAULT '',
      attested_no_secrets INTEGER NOT NULL DEFAULT 0,
      auto_checks TEXT NOT NULL DEFAULT '',
      fingerprint TEXT NOT NULL DEFAULT '',
      test_campaign_id TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS template_request_votes (
      request_id TEXT NOT NULL REFERENCES template_requests(id) ON DELETE CASCADE,
      voter_key TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (request_id, voter_key)
    );
    CREATE TABLE IF NOT EXISTS custom_templates (
      template_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'custom',
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      source_key TEXT,
      suggested_conditions TEXT,
      request_id TEXT,
      community INTEGER NOT NULL DEFAULT 0,
      credit TEXT NOT NULL DEFAULT '',
      fingerprint TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS organizers (
      wallet TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'active',
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_nonces (
      nonce TEXT PRIMARY KEY,
      address TEXT NOT NULL,
      domain TEXT NOT NULL,
      uri TEXT NOT NULL,
      chain_id INTEGER NOT NULL,
      issued_at TEXT NOT NULL,
      expires_at BIGINT NOT NULL,
      used_at BIGINT
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      wallet TEXT NOT NULL,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_campaigns_owner ON campaigns(owner_wallet);
    CREATE INDEX IF NOT EXISTS ix_sessions_expires ON auth_sessions(expires_at);
    `,
  },
];
