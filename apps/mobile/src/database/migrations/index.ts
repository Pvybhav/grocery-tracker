export interface Migration {
  version: number;
  sql: string;
}

export const migrations: readonly Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id TEXT PRIMARY KEY NOT NULL,
        email TEXT UNIQUE,
        display_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE households (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE household_members (
        household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
        joined_at TEXT NOT NULL,
        PRIMARY KEY (household_id, user_id)
      );
      CREATE TABLE grocery_items (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        category TEXT,
        base_unit TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE inventory_batches (
        id TEXT PRIMARY KEY NOT NULL,
        grocery_item_id TEXT NOT NULL REFERENCES grocery_items(id) ON DELETE CASCADE,
        quantity REAL NOT NULL CHECK (quantity >= 0),
        expires_at TEXT,
        storage_location TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE stock_transactions (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
        grocery_item_id TEXT NOT NULL REFERENCES grocery_items(id) ON DELETE CASCADE,
        batch_id TEXT REFERENCES inventory_batches(id) ON DELETE SET NULL,
        change_amount REAL NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE shopping_lists (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE shopping_list_items (
        id TEXT PRIMARY KEY NOT NULL,
        shopping_list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
        grocery_item_id TEXT REFERENCES grocery_items(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 1 CHECK (quantity > 0),
        checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
        created_at TEXT NOT NULL
      );
      CREATE TABLE reminder_settings (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
        grocery_item_id TEXT REFERENCES grocery_items(id) ON DELETE CASCADE,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        lead_time_days INTEGER NOT NULL DEFAULT 1 CHECK (lead_time_days >= 0),
        updated_at TEXT NOT NULL
      );
      CREATE TABLE notifications (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        read_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE outbox (
        id TEXT PRIMARY KEY NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
      );
      CREATE TABLE sync_cursors (
        id TEXT PRIMARY KEY NOT NULL,
        scope TEXT NOT NULL UNIQUE,
        cursor TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE sync_conflicts (
        id TEXT PRIMARY KEY NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        local_data TEXT NOT NULL,
        remote_data TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE TABLE device_sync_states (
        id TEXT PRIMARY KEY NOT NULL,
        device_id TEXT NOT NULL UNIQUE,
        last_sync_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX idx_households_owner ON households(owner_user_id);
      CREATE INDEX idx_members_user ON household_members(user_id);
      CREATE INDEX idx_grocery_items_household ON grocery_items(household_id);
      CREATE INDEX idx_inventory_batches_item_expiry ON inventory_batches(grocery_item_id, expires_at);
      CREATE INDEX idx_stock_transactions_household_date ON stock_transactions(household_id, created_at);
      CREATE INDEX idx_shopping_lists_household_status ON shopping_lists(household_id, status);
      CREATE INDEX idx_shopping_list_items_list ON shopping_list_items(shopping_list_id);
      CREATE INDEX idx_reminder_settings_household ON reminder_settings(household_id);
      CREATE INDEX idx_notifications_household_date ON notifications(household_id, created_at);
      CREATE INDEX idx_outbox_created ON outbox(created_at);
      CREATE INDEX idx_sync_conflicts_entity ON sync_conflicts(entity_type, entity_id);
    `,
  },
  {
    version: 2,
    sql: `
      CREATE INDEX idx_grocery_items_household_name
        ON grocery_items(household_id, name COLLATE NOCASE);
      CREATE INDEX idx_inventory_batches_item_created
        ON inventory_batches(grocery_item_id, created_at);
      CREATE INDEX idx_stock_transactions_item_date
        ON stock_transactions(grocery_item_id, created_at);
    `,
  },
  {
    version: 3,
    sql: `
      CREATE UNIQUE INDEX idx_reminder_settings_item
        ON reminder_settings(household_id, grocery_item_id)
        WHERE grocery_item_id IS NOT NULL;
      CREATE TABLE expiry_notification_schedules (
        batch_id TEXT PRIMARY KEY NOT NULL
          REFERENCES inventory_batches(id) ON DELETE CASCADE,
        household_id TEXT NOT NULL
          REFERENCES households(id) ON DELETE CASCADE,
        notification_id TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        scheduled_for TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_expiry_schedules_household_date
        ON expiry_notification_schedules(household_id, scheduled_for);
    `,
  },
  {
    version: 4,
    sql: `
      ALTER TABLE grocery_items
        ADD COLUMN low_stock_threshold REAL NOT NULL DEFAULT 0
        CHECK (low_stock_threshold >= 0);
      ALTER TABLE shopping_list_items
        ADD COLUMN unit_price REAL
        CHECK (unit_price IS NULL OR unit_price >= 0);
      ALTER TABLE shopping_list_items
        ADD COLUMN checked_at TEXT;
      ALTER TABLE reminder_settings
        ADD COLUMN recurring_interval_days INTEGER NOT NULL DEFAULT 0
        CHECK (recurring_interval_days BETWEEN 0 AND 365);
      CREATE TABLE recurring_notification_schedules (
        grocery_item_id TEXT PRIMARY KEY NOT NULL
          REFERENCES grocery_items(id) ON DELETE CASCADE,
        household_id TEXT NOT NULL
          REFERENCES households(id) ON DELETE CASCADE,
        notification_id TEXT NOT NULL UNIQUE,
        interval_days INTEGER NOT NULL CHECK (interval_days BETWEEN 1 AND 365),
        scheduled_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_shopping_list_items_checked_at
        ON shopping_list_items(checked_at);
      CREATE INDEX idx_shopping_lists_household_status_date
        ON shopping_lists(household_id, status, updated_at);
    `,
  },
  {
    version: 5,
    sql: `
      ALTER TABLE outbox
        ADD COLUMN base_revision INTEGER NOT NULL DEFAULT 0
        CHECK (base_revision >= 0);
      ALTER TABLE outbox ADD COLUMN last_error TEXT;
      ALTER TABLE sync_conflicts ADD COLUMN server_conflict_id TEXT;
      ALTER TABLE sync_conflicts
        ADD COLUMN remote_revision INTEGER NOT NULL DEFAULT 0
        CHECK (remote_revision >= 0);
      CREATE TABLE sync_entity_revisions (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 0),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (entity_type, entity_id)
      );
      CREATE TABLE sync_runtime (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        suppress_outbox INTEGER NOT NULL DEFAULT 0
          CHECK (suppress_outbox IN (0, 1))
      );
      INSERT INTO sync_runtime (id, suppress_outbox) VALUES (1, 0);
      CREATE INDEX idx_outbox_entity ON outbox(entity_type, entity_id, created_at);
      CREATE INDEX idx_sync_conflicts_unresolved
        ON sync_conflicts(resolved_at, created_at);

      CREATE TRIGGER outbox_grocery_items_insert AFTER INSERT ON grocery_items
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'grocery_item', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', NEW.household_id, 'name', NEW.name,
            'category', NEW.category, 'base_unit', NEW.base_unit,
            'low_stock_threshold', NEW.low_stock_threshold,
            'created_at', NEW.created_at, 'updated_at', NEW.updated_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'grocery_item' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_grocery_items_update AFTER UPDATE ON grocery_items
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'grocery_item', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', NEW.household_id, 'name', NEW.name,
            'category', NEW.category, 'base_unit', NEW.base_unit,
            'low_stock_threshold', NEW.low_stock_threshold,
            'created_at', NEW.created_at, 'updated_at', NEW.updated_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'grocery_item' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_grocery_items_delete AFTER DELETE ON grocery_items
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'grocery_item', OLD.id, 'delete',
          json_object('id', OLD.id, 'household_id', OLD.household_id),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'grocery_item' AND entity_id = OLD.id), 0)
        );
      END;

      CREATE TRIGGER outbox_inventory_batches_insert AFTER INSERT ON inventory_batches
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'inventory_batch', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', (SELECT household_id FROM grocery_items WHERE id = NEW.grocery_item_id),
            'grocery_item_id', NEW.grocery_item_id, 'quantity', NEW.quantity,
            'expires_at', NEW.expires_at, 'storage_location', NEW.storage_location, 'created_at', NEW.created_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'inventory_batch' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_inventory_batches_update AFTER UPDATE ON inventory_batches
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'inventory_batch', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', (SELECT household_id FROM grocery_items WHERE id = NEW.grocery_item_id),
            'grocery_item_id', NEW.grocery_item_id, 'quantity', NEW.quantity,
            'expires_at', NEW.expires_at, 'storage_location', NEW.storage_location, 'created_at', NEW.created_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'inventory_batch' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_inventory_batches_delete AFTER DELETE ON inventory_batches
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'inventory_batch', OLD.id, 'delete',
          json_object('id', OLD.id, 'household_id', (SELECT household_id FROM grocery_items WHERE id = OLD.grocery_item_id)),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'inventory_batch' AND entity_id = OLD.id), 0)
        );
      END;

      CREATE TRIGGER outbox_stock_transactions_insert AFTER INSERT ON stock_transactions
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'stock_transaction', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', NEW.household_id,
            'grocery_item_id', NEW.grocery_item_id, 'batch_id', NEW.batch_id,
            'change_amount', NEW.change_amount, 'reason', NEW.reason, 'created_at', NEW.created_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'stock_transaction' AND entity_id = NEW.id), 0)
        );
      END;

      CREATE TRIGGER outbox_shopping_lists_insert AFTER INSERT ON shopping_lists
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'shopping_list', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', NEW.household_id, 'title', NEW.title,
            'status', NEW.status, 'created_at', NEW.created_at, 'updated_at', NEW.updated_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'shopping_list' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_shopping_lists_update AFTER UPDATE ON shopping_lists
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'shopping_list', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', NEW.household_id, 'title', NEW.title,
            'status', NEW.status, 'created_at', NEW.created_at, 'updated_at', NEW.updated_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'shopping_list' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_shopping_lists_delete AFTER DELETE ON shopping_lists
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'shopping_list', OLD.id, 'delete',
          json_object('id', OLD.id, 'household_id', OLD.household_id),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'shopping_list' AND entity_id = OLD.id), 0)
        );
      END;

      CREATE TRIGGER outbox_shopping_list_items_insert AFTER INSERT ON shopping_list_items
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'shopping_list_item', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', (SELECT household_id FROM shopping_lists WHERE id = NEW.shopping_list_id),
            'shopping_list_id', NEW.shopping_list_id, 'grocery_item_id', NEW.grocery_item_id,
            'name', NEW.name, 'quantity', NEW.quantity, 'checked', NEW.checked,
            'unit_price', NEW.unit_price, 'checked_at', NEW.checked_at, 'created_at', NEW.created_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'shopping_list_item' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_shopping_list_items_update AFTER UPDATE ON shopping_list_items
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'shopping_list_item', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', (SELECT household_id FROM shopping_lists WHERE id = NEW.shopping_list_id),
            'shopping_list_id', NEW.shopping_list_id, 'grocery_item_id', NEW.grocery_item_id,
            'name', NEW.name, 'quantity', NEW.quantity, 'checked', NEW.checked,
            'unit_price', NEW.unit_price, 'checked_at', NEW.checked_at, 'created_at', NEW.created_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'shopping_list_item' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_shopping_list_items_delete AFTER DELETE ON shopping_list_items
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'shopping_list_item', OLD.id, 'delete',
          json_object('id', OLD.id, 'household_id', (SELECT household_id FROM shopping_lists WHERE id = OLD.shopping_list_id)),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'shopping_list_item' AND entity_id = OLD.id), 0)
        );
      END;

      CREATE TRIGGER outbox_reminder_settings_insert AFTER INSERT ON reminder_settings
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'reminder_setting', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', NEW.household_id,
            'grocery_item_id', NEW.grocery_item_id, 'enabled', NEW.enabled,
            'lead_time_days', NEW.lead_time_days,
            'recurring_interval_days', NEW.recurring_interval_days, 'updated_at', NEW.updated_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'reminder_setting' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_reminder_settings_update AFTER UPDATE ON reminder_settings
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'reminder_setting', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', NEW.household_id,
            'grocery_item_id', NEW.grocery_item_id, 'enabled', NEW.enabled,
            'lead_time_days', NEW.lead_time_days,
            'recurring_interval_days', NEW.recurring_interval_days, 'updated_at', NEW.updated_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'reminder_setting' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_reminder_settings_delete AFTER DELETE ON reminder_settings
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'reminder_setting', OLD.id, 'delete',
          json_object('id', OLD.id, 'household_id', OLD.household_id),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'reminder_setting' AND entity_id = OLD.id), 0)
        );
      END;
    `,
  },
  {
    version: 6,
    sql: `
      ALTER TABLE sync_conflicts
        ADD COLUMN household_id TEXT REFERENCES households(id) ON DELETE CASCADE;
      CREATE INDEX idx_sync_conflicts_household_unresolved
        ON sync_conflicts(household_id, resolved_at, created_at);
      CREATE INDEX idx_outbox_household_created
        ON outbox(json_extract(payload, '$.household_id'), created_at);
      CREATE UNIQUE INDEX idx_sync_conflicts_server_id
        ON sync_conflicts(server_conflict_id)
        WHERE server_conflict_id IS NOT NULL;
    `,
  },
  {
    version: 7,
    sql: `
      ALTER TABLE shopping_list_items
        ADD COLUMN base_unit TEXT NOT NULL DEFAULT 'pcs';
      UPDATE shopping_list_items
      SET base_unit = COALESCE(
        (SELECT base_unit FROM grocery_items WHERE id = shopping_list_items.grocery_item_id),
        'pcs'
      );
      ALTER TABLE shopping_list_items
        ADD COLUMN stock_added INTEGER NOT NULL DEFAULT 0
        CHECK (stock_added IN (0, 1));

      DROP TRIGGER outbox_shopping_list_items_insert;
      DROP TRIGGER outbox_shopping_list_items_update;

      CREATE TRIGGER outbox_shopping_list_items_insert AFTER INSERT ON shopping_list_items
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'shopping_list_item', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', (SELECT household_id FROM shopping_lists WHERE id = NEW.shopping_list_id),
            'shopping_list_id', NEW.shopping_list_id, 'grocery_item_id', NEW.grocery_item_id,
            'name', NEW.name, 'quantity', NEW.quantity, 'base_unit', NEW.base_unit,
            'checked', NEW.checked, 'stock_added', NEW.stock_added,
            'unit_price', NEW.unit_price, 'checked_at', NEW.checked_at, 'created_at', NEW.created_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'shopping_list_item' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_shopping_list_items_update AFTER UPDATE ON shopping_list_items
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'shopping_list_item', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', (SELECT household_id FROM shopping_lists WHERE id = NEW.shopping_list_id),
            'shopping_list_id', NEW.shopping_list_id, 'grocery_item_id', NEW.grocery_item_id,
            'name', NEW.name, 'quantity', NEW.quantity, 'base_unit', NEW.base_unit,
            'checked', NEW.checked, 'stock_added', NEW.stock_added,
            'unit_price', NEW.unit_price, 'checked_at', NEW.checked_at, 'created_at', NEW.created_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'shopping_list_item' AND entity_id = NEW.id), 0)
        );
      END;
    `,
  },
  {
    version: 8,
    sql: `
      CREATE TRIGGER outbox_stock_transactions_delete AFTER DELETE ON stock_transactions
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'stock_transaction', OLD.id, 'delete',
          json_object('id', OLD.id, 'household_id', OLD.household_id),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'stock_transaction' AND entity_id = OLD.id), 0)
        );
      END;
    `,
  },
  {
    version: 9,
    sql: `
      ALTER TABLE grocery_items ADD COLUMN current_unit_price REAL
        CHECK (current_unit_price IS NULL OR current_unit_price >= 0);

      DROP TRIGGER outbox_grocery_items_insert;
      DROP TRIGGER outbox_grocery_items_update;

      CREATE TRIGGER outbox_grocery_items_insert AFTER INSERT ON grocery_items
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'grocery_item', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', NEW.household_id, 'name', NEW.name,
            'category', NEW.category, 'base_unit', NEW.base_unit,
            'low_stock_threshold', NEW.low_stock_threshold,
            'current_unit_price', NEW.current_unit_price,
            'created_at', NEW.created_at, 'updated_at', NEW.updated_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'grocery_item' AND entity_id = NEW.id), 0)
        );
      END;
      CREATE TRIGGER outbox_grocery_items_update AFTER UPDATE ON grocery_items
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'grocery_item', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', NEW.household_id, 'name', NEW.name,
            'category', NEW.category, 'base_unit', NEW.base_unit,
            'low_stock_threshold', NEW.low_stock_threshold,
            'current_unit_price', NEW.current_unit_price,
            'created_at', NEW.created_at, 'updated_at', NEW.updated_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'grocery_item' AND entity_id = NEW.id), 0)
        );
      END;
    `,
  },
  {
    version: 10,
    sql: `
      ALTER TABLE stock_transactions
        ADD COLUMN purchase_unit_price REAL
        CHECK (purchase_unit_price IS NULL OR purchase_unit_price >= 0);

      UPDATE stock_transactions
      SET purchase_unit_price = (
        SELECT i.unit_price
        FROM shopping_list_items i
        WHERE i.grocery_item_id = stock_transactions.grocery_item_id
          AND i.checked = 1 AND i.stock_added = 1
          AND i.checked_at = stock_transactions.created_at
          AND i.unit_price IS NOT NULL
        LIMIT 1
      )
      WHERE EXISTS (
        SELECT 1
        FROM shopping_list_items i
        WHERE i.grocery_item_id = stock_transactions.grocery_item_id
          AND i.checked = 1 AND i.stock_added = 1
          AND i.checked_at = stock_transactions.created_at
          AND i.unit_price IS NOT NULL
      );

      DROP TRIGGER outbox_stock_transactions_insert;
      CREATE TRIGGER outbox_stock_transactions_insert AFTER INSERT ON stock_transactions
      WHEN COALESCE((SELECT suppress_outbox FROM sync_runtime WHERE id = 1), 0) = 0
      BEGIN
        INSERT INTO outbox (id, entity_type, entity_id, operation, payload, created_at, base_revision)
        VALUES (
          lower(hex(randomblob(16))), 'stock_transaction', NEW.id, 'upsert',
          json_object('id', NEW.id, 'household_id', NEW.household_id,
            'grocery_item_id', NEW.grocery_item_id, 'batch_id', NEW.batch_id,
            'change_amount', NEW.change_amount, 'reason', NEW.reason,
            'created_at', NEW.created_at,
            'purchase_unit_price', NEW.purchase_unit_price),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          COALESCE((SELECT revision FROM sync_entity_revisions WHERE entity_type = 'stock_transaction' AND entity_id = NEW.id), 0)
        );
      END;
    `,
  },
];

export const latestSchemaVersion = migrations.at(-1)?.version ?? 0;
